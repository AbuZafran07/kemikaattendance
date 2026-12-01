-- Alasan wajib untuk terlambat (check-in) & pulang cepat (check-out), diisi SEBELUM
-- absen tersimpan. Batal = tidak ada baris attendance yang dibuat/diubah sama sekali.
-- Tidak menyentuh data attendance/late_reasons lama, rumus toleransi, atau jalur admin/HR.

-- 1.1 Dua kolom baru di attendance (nullable, tanpa default)
ALTER TABLE public.attendance
  ADD COLUMN IF NOT EXISTS check_in_reason text,
  ADD COLUMN IF NOT EXISTS check_out_reason text;

-- 1.2 Helper murni: rumus status/late_minutes, dipakai BERSAMA oleh trigger penegak
-- (enforce_employee_attendance_clock) dan RPC pratinjau (preview_attendance_status)
-- supaya kedua sisi TIDAK PERNAH punya rumus yang bisa berbeda.
CREATE OR REPLACE FUNCTION public.compute_attendance_timing(p_action text, p_local_now timestamp, p_wh jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE minutes_now integer; deadline integer; late_minutes integer; status text;
BEGIN
  minutes_now := extract(hour FROM p_local_now)::integer * 60 + extract(minute FROM p_local_now)::integer;
  IF p_action = 'checkin' THEN
    deadline := extract(hour FROM COALESCE(p_wh->>'check_in_end','09:00')::time)::integer * 60
              + extract(minute FROM COALESCE(p_wh->>'check_in_end','09:00')::time)::integer
              + COALESCE((p_wh->>'late_tolerance_minutes')::integer, 15);
    late_minutes := GREATEST(0, minutes_now - deadline);
    status := CASE WHEN late_minutes > 0 THEN 'terlambat' ELSE 'hadir' END;
    RETURN jsonb_build_object('status', status, 'late_minutes', late_minutes);
  ELSIF p_action = 'checkout' THEN
    deadline := extract(hour FROM COALESCE(p_wh->>'check_out_start','17:00')::time)::integer * 60
              + extract(minute FROM COALESCE(p_wh->>'check_out_start','17:00')::time)::integer
              - COALESCE((p_wh->>'early_leave_tolerance_minutes')::integer, 15);
    status := CASE WHEN minutes_now < deadline THEN 'pulang_cepat' ELSE 'hadir' END;
    RETURN jsonb_build_object('status', status, 'late_minutes', 0);
  ELSE
    RAISE EXCEPTION 'Invalid action: %', p_action;
  END IF;
END; $$;
REVOKE ALL ON FUNCTION public.compute_attendance_timing(text, timestamp, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.compute_attendance_timing(text, timestamp, jsonb) TO authenticated, service_role;

-- 1.3 RPC pratinjau — dipanggil client SEBELUM menyimpan. Hanya baca, tidak menulis apa pun.
CREATE OR REPLACE FUNCTION public.preview_attendance_status(p_action text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  server_now timestamptz := clock_timestamp();
  local_now timestamp;
  wh jsonb;
  calc jsonb;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_action NOT IN ('checkin', 'checkout') THEN
    RAISE EXCEPTION 'Invalid action';
  END IF;
  local_now := server_now AT TIME ZONE 'Asia/Jakarta';
  wh := public.get_work_hours_for_date(local_now::date);
  calc := public.compute_attendance_timing(p_action, local_now, wh);
  RETURN jsonb_build_object(
    'status', calc->>'status',
    'late_minutes', COALESCE((calc->>'late_minutes')::integer, 0),
    'requires_reason', (NOT public.is_discipline_admin())
      AND ((p_action = 'checkin' AND calc->>'status' = 'terlambat')
        OR (p_action = 'checkout' AND calc->>'status' = 'pulang_cepat')),
    'min_reason_length', 20,
    'server_now', server_now
  );
END; $$;
REVOKE ALL ON FUNCTION public.preview_attendance_status(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_attendance_status(text) TO authenticated;

-- 1.4 Penegakan di server. CREATE OR REPLACE atas enforce_employee_attendance_clock:
-- seluruh isi fungsi yang sekarang dipertahankan (bypass admin/service_role, validasi
-- pemilik, validasi akun aktif, penghitungan check_in_time/check_out_time/duration_minutes
-- tidak berubah sama sekali); late_minutes & status kini dihitung lewat helper bersama di
-- atas (nilai yang dihasilkan identik dengan rumus lama), ditambah validasi alasan wajib
-- dan penguncian kolom reason agar tidak bisa diubah setelah tersimpan.
CREATE OR REPLACE FUNCTION public.enforce_employee_attendance_clock() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE server_now timestamptz:=clock_timestamp(); local_now timestamp; wh jsonb; minutes_now integer; deadline integer; actor uuid:=auth.uid(); calc jsonb; clean_reason text;
BEGIN
 IF auth.role()='service_role' OR public.is_discipline_admin() THEN RETURN NEW; END IF;
 IF actor IS NULL OR NEW.user_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF TG_OP='UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN RAISE EXCEPTION 'Attendance owner cannot change'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND status='Active' AND (TG_OP='UPDATE' OR account_status<>'locked') AND COALESCE(departemen,'') NOT IN ('BOD','Komisaris')) THEN RAISE EXCEPTION 'Attendance is unavailable for this account'; END IF;
 local_now:=server_now AT TIME ZONE 'Asia/Jakarta'; wh:=public.get_work_hours_for_date(local_now::date); minutes_now:=extract(hour FROM local_now)::integer*60+extract(minute FROM local_now)::integer;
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
END; $$;
REVOKE ALL ON FUNCTION public.enforce_employee_attendance_clock() FROM PUBLIC,anon,authenticated;

-- 1.5 Trigger AFTER INSERT: buat late_reasons('pending') + notifikasi HR otomatis dari
-- check_in_reason yang baru saja divalidasi & tersimpan di atas. Pola insert notifikasi
-- disalin persis dari submit_late_reason. Tidak membuat duplikat per attendance_id.
CREATE OR REPLACE FUNCTION public.create_late_reason_from_attendance()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
  IF NEW.status <> 'terlambat'::public.attendance_status OR NEW.check_in_reason IS NULL OR length(trim(NEW.check_in_reason)) = 0 THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.late_reasons WHERE attendance_id = NEW.id) THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.late_reasons(attendance_id, user_id, reason, submitted_at)
  VALUES (NEW.id, NEW.user_id, NEW.check_in_reason, clock_timestamp())
  RETURNING id INTO v_id;
  INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role)
  SELECT ur.user_id, 'late_reason_pending', 'Alasan Keterlambatan Baru', 'Ada alasan keterlambatan baru menunggu persetujuan HR.', v_id, 'hr'
  FROM public.user_roles ur WHERE ur.role IN ('admin','hr');
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.create_late_reason_from_attendance() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_attendance_create_late_reason
AFTER INSERT ON public.attendance
FOR EACH ROW EXECUTE FUNCTION public.create_late_reason_from_attendance();

NOTIFY pgrst, 'reload schema';
