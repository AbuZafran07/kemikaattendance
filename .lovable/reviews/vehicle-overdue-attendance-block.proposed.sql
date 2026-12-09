-- PROPOSAL ONLY: no production execution. Historical day storage approved; production application still requires user instruction.
-- Migration journal is managed by the database tool; this is intentionally outside drizzle/migrations.
BEGIN;
ALTER TABLE public.vehicle_bookings
 ADD COLUMN IF NOT EXISTS block_waived_by uuid REFERENCES public.profiles(id),
 ADD COLUMN IF NOT EXISTS block_waived_at timestamptz,
 ADD COLUMN IF NOT EXISTS block_waive_reason text;

-- Immutable day ledger; booking_id deliberately has no cascading booking FK:
-- removing a booking must not remove already-earned discipline exemptions.
CREATE TABLE IF NOT EXISTS public.vehicle_attendance_block_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 booking_id uuid NOT NULL,
 user_id uuid NOT NULL REFERENCES public.profiles(id),
 blocked_date date NOT NULL,
 end_date date NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(booking_id,user_id,blocked_date),
 CHECK(blocked_date >= end_date + 2)
);
GRANT SELECT ON public.vehicle_attendance_block_history TO authenticated;
GRANT ALL ON public.vehicle_attendance_block_history TO service_role;
REVOKE INSERT,UPDATE,DELETE ON public.vehicle_attendance_block_history FROM authenticated,anon;
ALTER TABLE public.vehicle_attendance_block_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vehicle_block_history_read ON public.vehicle_attendance_block_history;
CREATE POLICY vehicle_block_history_read ON public.vehicle_attendance_block_history
 FOR SELECT TO authenticated USING(user_id=auth.uid() OR public.is_vehicle_manager(auth.uid()));
CREATE INDEX IF NOT EXISTS vehicle_block_history_user_date ON public.vehicle_attendance_block_history(user_id,blocked_date);

-- Activation boundary never moves on re-application; don't invent pre-deployment blocked days.
CREATE TABLE IF NOT EXISTS public.vehicle_attendance_block_activation (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled_from date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Jakarta')::date)
);
GRANT SELECT ON public.vehicle_attendance_block_activation TO authenticated;
GRANT ALL ON public.vehicle_attendance_block_activation TO service_role;
REVOKE INSERT,UPDATE,DELETE ON public.vehicle_attendance_block_activation FROM authenticated,anon;
ALTER TABLE public.vehicle_attendance_block_activation ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vehicle_block_activation_read ON public.vehicle_attendance_block_activation;
CREATE POLICY vehicle_block_activation_read ON public.vehicle_attendance_block_activation
 FOR SELECT TO authenticated USING(auth.uid() IS NOT NULL);
INSERT INTO public.vehicle_attendance_block_activation(singleton) VALUES(true) ON CONFLICT(singleton) DO NOTHING;

-- Only privileged server code and the row trigger call this writer.
CREATE OR REPLACE FUNCTION public.record_vehicle_block_days(p_booking public.vehicle_bookings)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE first_day date; last_day date:=clock_timestamp() AT TIME ZONE 'Asia/Jakarta';
BEGIN
 IF p_booking.status IS DISTINCT FROM 'dipakai' OR p_booking.block_waived_at IS NOT NULL THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=p_booking.user_id AND role IN ('admin','hr')) THEN RETURN; END IF;
 SELECT GREATEST(p_booking.end_date+2,enabled_from,COALESCE((p_booking.pickup_at AT TIME ZONE 'Asia/Jakarta')::date,enabled_from)) INTO first_day
 FROM public.vehicle_attendance_block_activation WHERE singleton;
 IF first_day IS NULL OR first_day>last_day THEN RETURN; END IF;
 INSERT INTO public.vehicle_attendance_block_history(booking_id,user_id,blocked_date,end_date)
 SELECT p_booking.id,p_booking.user_id,first_day+day_offset,p_booking.end_date
 FROM generate_series(0,last_day-first_day) AS day_offset
 ON CONFLICT(booking_id,user_id,blocked_date) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.record_vehicle_block_days(public.vehicle_bookings) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_vehicle_block_days(public.vehicle_bookings) TO service_role;

-- Persist OLD state on return/waiver/deletion, independently of a rejected attendance transaction.
CREATE OR REPLACE FUNCTION public.preserve_vehicle_block_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF TG_OP IN ('UPDATE','DELETE') THEN PERFORM public.record_vehicle_block_days(OLD); END IF;
 IF TG_OP IN ('INSERT','UPDATE') THEN PERFORM public.record_vehicle_block_days(NEW); RETURN NEW; END IF;
 RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.preserve_vehicle_block_history() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS preserve_vehicle_block_history ON public.vehicle_bookings;
CREATE TRIGGER preserve_vehicle_block_history BEFORE INSERT OR UPDATE OR DELETE ON public.vehicle_bookings
 FOR EACH ROW EXECUTE FUNCTION public.preserve_vehicle_block_history();

CREATE OR REPLACE FUNCTION public.snapshot_vehicle_block_history()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE b public.vehicle_bookings;
BEGIN
 FOR b IN SELECT * FROM public.vehicle_bookings WHERE status='dipakai' AND block_waived_at IS NULL FOR UPDATE LOOP
  PERFORM public.record_vehicle_block_days(b);
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.snapshot_vehicle_block_history() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.snapshot_vehicle_block_history() TO service_role;

-- Distinct from current check-in blocking: historical exemption MUST survive a return/waiver.
CREATE OR REPLACE FUNCTION public.vehicle_attendance_day_exempt(p_user uuid,p_date date)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' AND
    (auth.uid() IS NULL OR (p_user IS DISTINCT FROM auth.uid() AND NOT public.is_vehicle_manager(auth.uid()))) THEN
  RAISE EXCEPTION 'Not authorized';
 END IF;
 RETURN EXISTS(SELECT 1 FROM public.vehicle_attendance_block_history WHERE user_id=p_user AND blocked_date=p_date)
 OR EXISTS(
  SELECT 1 FROM public.vehicle_bookings b CROSS JOIN public.vehicle_attendance_block_activation a
  WHERE b.user_id=p_user AND b.status='dipakai' AND b.block_waived_at IS NULL
  AND p_date BETWEEN GREATEST(b.end_date+2,a.enabled_from,COALESCE((b.pickup_at AT TIME ZONE 'Asia/Jakarta')::date,a.enabled_from))
      AND (now() AT TIME ZONE 'Asia/Jakarta')::date
  AND NOT EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=b.user_id AND r.role IN ('admin','hr'))
 );
END $$;
REVOKE ALL ON FUNCTION public.vehicle_attendance_day_exempt(uuid,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.vehicle_attendance_day_exempt(uuid,date) TO authenticated,service_role;

-- Every production absence writer uses this RPC, including the daily worker and HR rejection rechecks.
-- Preserve all existing validation/audit/threshold logic; skip only absence-type violations.
DO $$ DECLARE original text; patched text;
BEGIN
 SELECT pg_get_functiondef('public.create_attendance_violation(uuid,uuid,date,text,text,text,uuid)'::regprocedure) INTO original;
 IF position('vehicle_attendance_day_exempt' IN original)>0 THEN RETURN; END IF;
 patched:=replace(original,$old$  SELECT id INTO v_violation_id$old$,$new$  IF p_violation_type IN ('absent_without_permission','no_attendance_record','permission_rejected','leave_rejected')
    AND public.vehicle_attendance_day_exempt(p_user_id,p_violation_date) THEN RETURN NULL; END IF;

  SELECT id INTO v_violation_id$new$);
 IF patched=original THEN RAISE EXCEPTION 'Unexpected create_attendance_violation body; stop for review'; END IF;
 EXECUTE patched;
END $$;

CREATE OR REPLACE FUNCTION public.vehicle_attendance_block_status(p_user uuid,p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE b record;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' AND
    (auth.uid() IS NULL OR (p_user IS DISTINCT FROM auth.uid() AND NOT public.is_vehicle_manager(auth.uid()))) THEN
   RAISE EXCEPTION 'Not authorized';
 END IF;
 SELECT id,end_date,(p_date-end_date)::integer AS days_overdue INTO b
 FROM public.vehicle_bookings WHERE user_id=p_user AND status='dipakai' AND block_waived_at IS NULL
 ORDER BY end_date,id LIMIT 1;
 IF NOT FOUND THEN RETURN jsonb_build_object('blocked',false,'warn',false,'booking_id',NULL,'end_date',NULL,'days_overdue',0); END IF;
 RETURN jsonb_build_object('blocked',b.days_overdue>=2,'warn',b.days_overdue=1,'booking_id',b.id,'end_date',b.end_date,'days_overdue',b.days_overdue);
END $$;
REVOKE ALL ON FUNCTION public.vehicle_attendance_block_status(uuid,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.vehicle_attendance_block_status(uuid,date) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.vehicle_waive_block(p_booking_id uuid,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_vehicle_manager(auth.uid()) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF char_length(trim(COALESCE(p_reason,'')))<10 THEN RAISE EXCEPTION 'Alasan pembebasan minimal 10 karakter'; END IF;
 PERFORM 1 FROM public.vehicle_bookings WHERE id=p_booking_id AND status='dipakai' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Status peminjaman harus sedang dipakai'; END IF;
 UPDATE public.vehicle_bookings SET block_waived_by=auth.uid(),block_waived_at=now(),block_waive_reason=trim(p_reason)
 WHERE id=p_booking_id AND block_waived_at IS NULL;
END $$;
REVOKE ALL ON FUNCTION public.vehicle_waive_block(uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.vehicle_waive_block(uuid,text) TO authenticated;

-- Expand the LIVE constraint without dropping any existing allowed value.
DO $$ DECLARE definition text;
BEGIN
 SELECT pg_get_constraintdef(oid) INTO definition FROM pg_constraint
 WHERE conrelid='public.attendance_notifications'::regclass AND conname='attendance_notifications_notif_type_check';
 IF definition IS NULL THEN RAISE EXCEPTION 'Notification constraint not found'; END IF;
 ALTER TABLE public.attendance_notifications DROP CONSTRAINT attendance_notifications_notif_type_check;
 EXECUTE 'ALTER TABLE public.attendance_notifications ADD CONSTRAINT attendance_notifications_notif_type_check CHECK ((' ||
   substring(definition FROM 8 FOR char_length(definition)-8) ||
   ') OR notif_type IN (''vehicle_return_overdue_warning'',''vehicle_return_overdue_blocked'',''vehicle_return_overdue_blocked_hr''))';
END $$;
CREATE OR REPLACE FUNCTION public.enforce_employee_attendance_clock()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE server_now timestamptz:=clock_timestamp(); local_now timestamp; wh jsonb; minutes_now integer; deadline integer; actor uuid:=auth.uid(); calc jsonb; clean_reason text;
BEGIN
 IF auth.role()='service_role' OR public.is_discipline_admin() THEN RETURN NEW; END IF;
 IF actor IS NULL OR NEW.user_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF TG_OP='UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN RAISE EXCEPTION 'Attendance owner cannot change'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND status='Active' AND (TG_OP='UPDATE' OR account_status<>'locked') AND COALESCE(departemen,'') NOT IN ('BOD','Komisaris')) THEN RAISE EXCEPTION 'Attendance is unavailable for this account'; END IF;
 local_now:=server_now AT TIME ZONE 'Asia/Jakarta';
 IF TG_OP='INSERT' AND (public.vehicle_attendance_block_status(actor, local_now::date)->>'blocked')::boolean THEN RAISE EXCEPTION 'KENDARAAN_BELUM_DIKEMBALIKAN'; END IF;
 wh:=public.get_work_hours_for_date(local_now::date); minutes_now:=extract(hour FROM local_now)::integer*60+extract(minute FROM local_now)::integer;
 IF TG_OP='INSERT' THEN
 NEW.check_in_time:=server_now; NEW.created_at:=server_now; NEW.check_out_time:=NULL; NEW.duration_minutes:=NULL;
 calc:=public.compute_attendance_timing('checkin', local_now, wh);
 NEW.late_minutes:=(calc->>'late_minutes')::integer; NEW.status:=(calc->>'status')::public.attendance_status;
 clean_reason:=NULLIF(left(regexp_replace(trim(COALESCE(NEW.check_in_reason,'')),E'[\\x00-\\x1F\\x7F]','','g'),500),'');
 IF NEW.status='terlambat'::public.attendance_status THEN
  IF clean_reason IS NULL OR char_length(clean_reason)<20 THEN RAISE EXCEPTION 'ALASAN_WAJIB_TERLAMBAT'; END IF;
  NEW.check_in_reason:=clean_reason;
 ELSE NEW.check_in_reason:=NULL; END IF;
 NEW.check_out_reason:=NULL;
 ELSE
 NEW.check_in_time:=OLD.check_in_time; NEW.created_at:=OLD.created_at; NEW.late_minutes:=OLD.late_minutes; NEW.status:=OLD.status; NEW.duration_minutes:=OLD.duration_minutes;
 IF OLD.check_out_time IS NULL AND NEW.check_out_time IS NOT NULL THEN
 NEW.check_in_reason:=OLD.check_in_reason;
 NEW.check_out_time:=server_now; NEW.duration_minutes:=GREATEST(0,floor(extract(epoch FROM (server_now-OLD.check_in_time))/60)::integer);
 calc:=public.compute_attendance_timing('checkout', local_now, wh);
 IF calc->>'status'='pulang_cepat' THEN
  NEW.status:='pulang_cepat';
  clean_reason:=NULLIF(left(regexp_replace(trim(COALESCE(NEW.check_out_reason,'')),E'[\\x00-\\x1F\\x7F]','','g'),500),'');
  IF clean_reason IS NULL OR char_length(clean_reason)<20 THEN RAISE EXCEPTION 'ALASAN_WAJIB_PULANG_CEPAT'; END IF;
  NEW.check_out_reason:=clean_reason;
 ELSE NEW.check_out_reason:=NULL; END IF;
 ELSE
  NEW.check_out_time:=OLD.check_out_time; NEW.check_in_reason:=OLD.check_in_reason; NEW.check_out_reason:=OLD.check_out_reason;
 END IF;
 END IF; RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.vehicle_due_reminders()
 RETURNS TABLE(user_id uuid, notif_type text, title text, message text, related_id uuid, event_key text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_now_wib TIMESTAMP := (now() AT TIME ZONE 'Asia/Jakarta');
BEGIN
  RETURN QUERY
  SELECT vb.user_id, 'vehicle_pickup_reminder_h1'::text, 'Pengingat Ambil Kunci Besok'::text,
    'Jangan lupa ambil kunci dan foto kondisi awal mobil besok'::text, vb.id,
    'vehicle_pickup_h1:' || vb.id
  FROM public.vehicle_bookings vb
  WHERE vb.status = 'disetujui' AND vb.start_date = (v_now_wib::date + 1)

  UNION ALL
  SELECT vb.user_id, 'vehicle_pickup_reminder_1h', 'Pengingat Ambil Kunci 1 Jam Lagi',
    'Saatnya ambil kunci dan foto kondisi awal mobil', vb.id,
    'vehicle_pickup_1h:' || vb.id
  FROM public.vehicle_bookings vb
  WHERE vb.status = 'disetujui'
    AND (vb.start_date + vb.start_time) BETWEEN v_now_wib AND v_now_wib + INTERVAL '1 hour'

  UNION ALL
  SELECT vb.user_id, 'vehicle_pickup_overdue', 'Kunci Belum Diambil',
    'Sudah lewat 30 menit dari jam mulai, kunci belum diambil', vb.id,
    'vehicle_pickup_overdue:' || vb.id
  FROM public.vehicle_bookings vb
  WHERE vb.status = 'disetujui'
    AND (vb.start_date + vb.start_time) <= v_now_wib - INTERVAL '30 minutes'

  UNION ALL
  SELECT vb.user_id, 'vehicle_return_reminder_1h', 'Siapkan Pengembalian Mobil',
    'Siapkan pengembalian kunci, foto KM, BBM, dan kunci', vb.id,
    'vehicle_return_1h:' || vb.id
  FROM public.vehicle_bookings vb
  WHERE vb.status = 'dipakai'
    AND (vb.end_date + vb.end_time) BETWEEN v_now_wib AND v_now_wib + INTERVAL '1 hour'

  UNION ALL
  SELECT vb.user_id, 'vehicle_return_overdue', 'Pengembalian Mobil Terlambat',
    'Mobil sudah melewati jam selesai dan belum dikembalikan', vb.id,
    'vehicle_return_overdue:' || vb.id || ':'
      || (floor(extract(epoch FROM (v_now_wib - (vb.end_date + vb.end_time))) / 1800))::text
  FROM public.vehicle_bookings vb
  WHERE vb.status = 'dipakai' AND (vb.end_date + vb.end_time) < v_now_wib

  UNION ALL
  SELECT m.user_id, 'vehicle_return_overdue_critical', 'Peringatan: Mobil Sangat Terlambat',
    vb.plate || ' sudah lebih dari 1 jam terlambat dikembalikan', vb.id,
    'vehicle_return_critical:' || vb.id || ':' || m.user_id
  FROM (
    SELECT vbk.id, v.plate_number AS plate FROM public.vehicle_bookings vbk
    JOIN public.vehicles v ON v.id = vbk.vehicle_id
    WHERE vbk.status = 'dipakai' AND (vbk.end_date + vbk.end_time) < v_now_wib - INTERVAL '1 hour'
  ) vb
  CROSS JOIN (
    SELECT vm.user_id FROM public.vehicle_managers vm
    UNION SELECT ur.user_id FROM public.user_roles ur WHERE ur.role IN ('admin', 'hr')
  ) m

  UNION ALL
  SELECT m.user_id, 'vehicle_document_expiring', 'Dokumen Kendaraan Akan Kedaluwarsa',
    v.name || ' (' || d.doc_type || ') kedaluwarsa ' || d.expiry_date::text, d.id,
    'vehicle_doc_expiring:' || d.id || ':' || v_now_wib::date::text || ':' || m.user_id
  FROM public.vehicle_documents d
  JOIN public.vehicles v ON v.id = d.vehicle_id
  CROSS JOIN (
    SELECT vm.user_id FROM public.vehicle_managers vm
    UNION SELECT ur.user_id FROM public.user_roles ur WHERE ur.role IN ('admin', 'hr')
  ) m
  WHERE d.expiry_date IS NOT NULL AND (d.expiry_date - v_now_wib::date) IN (30, 7)

  UNION ALL
  SELECT m.user_id, 'vehicle_service_due', 'Servis Kendaraan Segera',
    v.name || ' sudah mendekati jarak servis berikutnya', v.id,
    'vehicle_service_due:' || v.id || ':' || v_now_wib::date::text || ':' || m.user_id
  FROM public.vehicles v
  JOIN public.vehicle_service_settings s ON s.vehicle_id = v.id
  CROSS JOIN (
    SELECT vm.user_id FROM public.vehicle_managers vm
    UNION SELECT ur.user_id FROM public.user_roles ur WHERE ur.role IN ('admin', 'hr')
  ) m
  WHERE (s.last_service_km + s.service_interval_km) - v.current_km <= s.remind_before_km
 UNION ALL
 SELECT vb.user_id, 'vehicle_return_overdue_warning', 'Pengembalian Mobil H+1',
 'Mobil belum dikembalikan. Selesaikan pengembalian hari ini agar absen Anda tidak diblokir.', vb.id,
 'vehicle_return_overdue_warning:' || vb.id || ':' || v_now_wib::date
 FROM public.vehicle_bookings vb WHERE vb.status='dipakai' AND vb.block_waived_at IS NULL AND v_now_wib::date-vb.end_date=1
 UNION ALL
 SELECT vb.user_id, 'vehicle_return_overdue_blocked', 'Absen Diblokir',
 'Absen Anda diblokir sampai pengembalian mobil diselesaikan', vb.id,
 'vehicle_return_overdue_blocked:' || vb.id || ':' || v_now_wib::date
 FROM public.vehicle_bookings vb WHERE vb.status='dipakai' AND vb.block_waived_at IS NULL AND v_now_wib::date-vb.end_date>=2
 UNION ALL
 SELECT m.user_id, 'vehicle_return_overdue_blocked_hr', 'Absen Peminjam Diblokir',
 'Peminjam belum mengembalikan mobil setelah dua hari jatuh tempo', vb.id,
 'vehicle_return_overdue_blocked_hr:' || vb.id || ':' || v_now_wib::date || ':' || m.user_id
 FROM public.vehicle_bookings vb
 CROSS JOIN (SELECT vm.user_id FROM public.vehicle_managers vm UNION SELECT ur.user_id FROM public.user_roles ur WHERE ur.role IN ('admin','hr')) m
 WHERE vb.status='dipakai' AND vb.block_waived_at IS NULL AND v_now_wib::date-vb.end_date>=2;
END $function$;

-- Minimal target-role correction in the existing sender; candidate/event-key logic stays unchanged.
DO $$ DECLARE body text; original text;
BEGIN
 SELECT pg_get_functiondef('public.send_vehicle_reminders()'::regprocedure) INTO original;
 body:=replace(original,$old$'employee', event_key$old$,$new$CASE WHEN notif_type = 'vehicle_return_overdue_blocked_hr' THEN 'hr' ELSE 'employee' END, event_key$new$);
 IF body=original AND position('vehicle_return_overdue_blocked_hr' IN original)=0 THEN RAISE EXCEPTION 'Unexpected send_vehicle_reminders body; stop for review'; END IF;
 IF position('snapshot_vehicle_block_history' IN body)=0 THEN
  original:=body;
  body:=replace(body,'  WITH inserted AS (','  PERFORM public.snapshot_vehicle_block_history();
  WITH inserted AS (');
  IF body=original THEN RAISE EXCEPTION 'Unexpected reminder snapshot insertion; stop for review'; END IF;
 END IF;
 EXECUTE body;
END $$;
-- Initial capture only covers days since activation; no rewrite of historical violations.
SELECT public.snapshot_vehicle_block_history();
REVOKE ALL ON FUNCTION public.vehicle_due_reminders() FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.send_vehicle_reminders() FROM PUBLIC,anon;
COMMIT;
