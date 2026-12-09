-- Read-only live function snapshot for isolated regression tests. Never deploy this fixture.
CREATE OR REPLACE FUNCTION public.recheck_rejected_attendance_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE d date; local_now timestamp:=clock_timestamp() AT TIME ZONE 'Asia/Jakarta'; wh jsonb; holidays jsonb; p public.profiles;
BEGIN
 IF NEW.status<>'rejected' OR OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
 IF NOT public.is_discipline_admin() THEN RAISE EXCEPTION 'Only admin/HR can reject requests'; END IF;
 SELECT * INTO p FROM public.profiles WHERE id=NEW.user_id;
 IF p.id IS NULL OR p.status IS DISTINCT FROM 'Active' OR p.departemen IN ('BOD','Komisaris') OR public.has_role(p.id,'admin'::public.app_role) THEN RETURN NEW; END IF;
 SELECT COALESCE(value->'holidays','[]'::jsonb) INTO holidays FROM public.system_settings WHERE key='overtime_policy';
 d:=GREATEST(NEW.start_date,p.join_date);
 WHILE d<=LEAST(NEW.end_date,local_now::date,COALESCE(p.resign_date,NEW.end_date)) LOOP
  wh:=public.get_work_hours_for_date(d);
  IF extract(dow FROM d) NOT IN (0,6)
   AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(holidays,'[]'::jsonb)) h WHERE h->>'date'=d::text)
   AND (d<local_now::date OR local_now::time>=COALESCE(wh->>'check_out_end','17:00')::time)
   AND NOT EXISTS(SELECT 1 FROM public.attendance a WHERE a.user_id=NEW.user_id AND a.check_in_time>=d::timestamp AT TIME ZONE 'Asia/Jakarta' AND a.check_in_time<(d+1)::timestamp AT TIME ZONE 'Asia/Jakarta')
   AND NOT EXISTS(SELECT 1 FROM public.leave_requests r WHERE r.user_id=NEW.user_id AND d BETWEEN r.start_date AND r.end_date AND r.status IN ('pending','approved'))
   AND NOT EXISTS(SELECT 1 FROM public.business_travel_requests r WHERE r.user_id=NEW.user_id AND d BETWEEN r.start_date AND r.end_date AND r.status IN ('pending','approved')) THEN
    PERFORM public.create_attendance_violation(NEW.user_id,NULL,d,'absent_without_permission','Tidak hadir pada hari kerja; pengajuan izin/cuti/dinas ditolak HR.','hr',NULL);
  END IF;
  d:=d+1;
 END LOOP;
 RETURN NEW;
END; $function$;
