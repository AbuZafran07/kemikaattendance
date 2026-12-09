-- LOCAL-ONLY regression SQL. Requires the isolated bootstrap schema; never run the bootstrap in production.
-- Each fixture is identified by its own generated UUID; all test writes roll back.
BEGIN;
CREATE TEMP TABLE actors(employee uuid,manager uuid,admin uuid,hr uuid,car uuid,booking uuid,attendance uuid);
INSERT INTO actors SELECT gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid();
GRANT ALL ON actors TO authenticated,service_role;
INSERT INTO public.profiles(id,full_name) SELECT employee,'Test Employee' FROM actors UNION ALL SELECT manager,'Test GA' FROM actors UNION ALL SELECT admin,'Test Admin' FROM actors UNION ALL SELECT hr,'Test HR' FROM actors;
INSERT INTO public.user_roles SELECT employee,'employee'::public.app_role FROM actors UNION ALL SELECT admin,'admin'::public.app_role FROM actors UNION ALL SELECT hr,'hr'::public.app_role FROM actors;
INSERT INTO public.vehicle_managers SELECT manager FROM actors;
INSERT INTO public.vehicles(id,name,plate_number,current_km) SELECT car,'Test car','TEST-ONLY',100 FROM actors;
INSERT INTO public.vehicle_bookings(id,user_id,vehicle_id,start_date,end_date,purpose,status) SELECT booking,employee,car,(now() AT TIME ZONE 'Asia/Jakarta')::date-4,(now() AT TIME ZONE 'Asia/Jakarta')::date,'Test booking','dipakai' FROM actors;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',employee,'role','authenticated')::text,true) FROM actors;
SET LOCAL ROLE authenticated;
DO $$ DECLARE a record; s jsonb; caught boolean:=false;
BEGIN
 SELECT * INTO a FROM actors;
 -- H+0, H+1 INSERT are accepted by the actual clock trigger.
 s:=public.vehicle_attendance_block_status(a.employee,(now() AT TIME ZONE 'Asia/Jakarta')::date);
 IF (s->>'blocked')::boolean OR (s->>'warn')::boolean THEN RAISE EXCEPTION 'HASIL H+0 salah'; END IF;
 INSERT INTO public.attendance(user_id) VALUES(a.employee);
 UPDATE public.vehicle_bookings SET end_date=(now() AT TIME ZONE 'Asia/Jakarta')::date-1 WHERE id=a.booking;
 s:=public.vehicle_attendance_block_status(a.employee,(now() AT TIME ZONE 'Asia/Jakarta')::date);
 IF (s->>'blocked')::boolean OR NOT (s->>'warn')::boolean THEN RAISE EXCEPTION 'HASIL H+1 salah'; END IF;
 INSERT INTO public.attendance(id,user_id) VALUES(a.attendance,a.employee);
 UPDATE public.vehicle_bookings SET end_date=(now() AT TIME ZONE 'Asia/Jakarta')::date-2 WHERE id=a.booking;
 BEGIN INSERT INTO public.attendance(user_id) VALUES(a.employee); EXCEPTION WHEN OTHERS THEN IF SQLERRM='KENDARAAN_BELUM_DIKEMBALIKAN' THEN caught:=true; ELSE RAISE; END IF; END;
 IF NOT caught THEN RAISE EXCEPTION 'HASIL H+2 check-in tidak ditolak'; END IF;
 -- UPDATE check-out must not trap an employee who checked in earlier.
 UPDATE public.attendance SET check_out_time=now() WHERE id=a.attendance;
 IF NOT EXISTS(SELECT 1 FROM public.attendance WHERE id=a.attendance AND check_out_time IS NOT NULL) THEN RAISE EXCEPTION 'HASIL checkout gagal'; END IF;
 UPDATE public.vehicle_bookings SET status='menunggu_konfirmasi' WHERE id=a.booking;
 IF (public.vehicle_attendance_block_status(a.employee,(now() AT TIME ZONE 'Asia/Jakarta')::date)->>'blocked')::boolean THEN RAISE EXCEPTION 'HASIL menunggu_konfirmasi diblokir'; END IF;
 UPDATE public.vehicle_bookings SET status='dipakai' WHERE id=a.booking;
 caught:=false;
 BEGIN PERFORM public.vehicle_waive_block(a.booking,'Darurat sakit karyawan'); EXCEPTION WHEN OTHERS THEN IF SQLERRM='Not authorized' THEN caught:=true; ELSE RAISE; END IF; END;
 IF NOT caught THEN RAISE EXCEPTION 'HASIL employee dapat membebaskan'; END IF;
END $$;
RESET ROLE;
INSERT INTO storage.objects(bucket_id,name) SELECT 'vehicle-photos',booking||'/odometer' FROM actors UNION ALL SELECT 'vehicle-photos',booking||'/fuel' FROM actors UNION ALL SELECT 'vehicle-photos',booking||'/key' FROM actors;
SET LOCAL ROLE authenticated;
DO $$ DECLARE a record; photos jsonb;
BEGIN
 SELECT * INTO a FROM actors;
 photos:=jsonb_build_array(jsonb_build_object('kind','odometer_akhir','storage_path',a.booking||'/odometer'),jsonb_build_object('kind','bbm_akhir','storage_path',a.booking||'/fuel'),jsonb_build_object('kind','kunci_kembali','storage_path',a.booking||'/key'));
 PERFORM public.vehicle_return(a.booking,100,4,photos,NULL,NULL,NULL);
 IF (public.vehicle_attendance_block_status(a.employee,(now() AT TIME ZONE 'Asia/Jakarta')::date)->>'blocked')::boolean THEN RAISE EXCEPTION 'HASIL setelah vehicle_return masih diblokir'; END IF;
 IF NOT public.vehicle_attendance_day_exempt(a.employee,(now() AT TIME ZONE 'Asia/Jakarta')::date) THEN RAISE EXCEPTION 'HASIL riwayat hilang setelah pengembalian'; END IF;
 INSERT INTO public.attendance(user_id) VALUES(a.employee);
END $$;
RESET ROLE;
UPDATE public.vehicle_bookings SET status='dipakai' WHERE id=(SELECT booking FROM actors);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',manager,'role','authenticated')::text,true) FROM actors;
SET LOCAL ROLE authenticated;
DO $$ DECLARE a record; caught boolean:=false;
BEGIN
 SELECT * INTO a FROM actors;
 BEGIN PERFORM public.vehicle_waive_block(a.booking,'pendek'); EXCEPTION WHEN OTHERS THEN IF SQLERRM='Alasan pembebasan minimal 10 karakter' THEN caught:=true; ELSE RAISE; END IF; END;
 IF NOT caught THEN RAISE EXCEPTION 'HASIL alasan kurang dari 10 diterima'; END IF;
 PERFORM public.vehicle_waive_block(a.booking,'Darurat sakit karyawan');
 IF (public.vehicle_attendance_block_status(a.employee,(now() AT TIME ZONE 'Asia/Jakarta')::date)->>'blocked')::boolean THEN RAISE EXCEPTION 'HASIL setelah pembebasan GA masih diblokir'; END IF;
 IF NOT public.vehicle_attendance_day_exempt(a.employee,(now() AT TIME ZONE 'Asia/Jakarta')::date) THEN RAISE EXCEPTION 'HASIL riwayat hilang setelah pembebasan'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.vehicle_bookings WHERE id=a.booking AND block_waived_by=a.manager AND block_waived_at IS NOT NULL AND block_waive_reason='Darurat sakit karyawan') THEN RAISE EXCEPTION 'HASIL audit pembebasan salah'; END IF;
END $$;
RESET ROLE;
UPDATE public.vehicle_bookings SET block_waived_at=NULL WHERE id=(SELECT booking FROM actors);
-- Admin, HR and service-role bypass the existing clock trigger.
DO $$ DECLARE a record; actor uuid;
BEGIN
 SELECT * INTO a FROM actors;
 FOREACH actor IN ARRAY ARRAY[a.admin,a.hr] LOOP
  INSERT INTO public.vehicle_bookings(id,user_id,vehicle_id,start_date,end_date,purpose,status) VALUES(gen_random_uuid(),actor,a.car,(now() AT TIME ZONE 'Asia/Jakarta')::date-4,(now() AT TIME ZONE 'Asia/Jakarta')::date-2,'Test bypass','dipakai');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  INSERT INTO public.attendance(user_id) VALUES(actor);
  EXECUTE 'RESET ROLE';
 END LOOP;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a.employee,'role','service_role')::text,true);
 EXECUTE 'SET LOCAL ROLE service_role';
 INSERT INTO public.attendance(user_id) VALUES(a.employee);
 EXECUTE 'RESET ROLE';
END $$;
-- New candidates preserve old types and deduplicate; manager recipient gets hr role.
SELECT public.send_vehicle_reminders();
SELECT public.send_vehicle_reminders();
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.attendance_notifications WHERE notif_type='vehicle_return_overdue_blocked_hr' AND target_role='hr') THEN RAISE EXCEPTION 'HASIL target_role HR salah'; END IF;
 IF EXISTS(SELECT 1 FROM public.attendance_notifications GROUP BY user_id,event_key HAVING count(*)>1) THEN RAISE EXCEPTION 'HASIL pengingat dobel'; END IF;
 IF has_function_privilege('anon','public.vehicle_attendance_block_status(uuid,date)','EXECUTE') OR has_function_privilege('anon','public.vehicle_waive_block(uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'HASIL anon diizinkan'; END IF;
 IF has_function_privilege('service_role','public.vehicle_waive_block(uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'HASIL waive service_role diizinkan'; END IF;
END $$;
ROLLBACK;
