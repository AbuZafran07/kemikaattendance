-- Read-only live function snapshot for isolated regression tests. Never deploy this fixture.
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
END; $function$;
