DO $migration$
DECLARE
  v_oid regprocedure;
  v_definition text;
  v_old text;
  v_required text;
BEGIN
  FOREACH v_oid IN ARRAY ARRAY[
    'public.vehicle_pickup(uuid,integer,integer,jsonb,double precision,double precision)'::regprocedure,
    'public.vehicle_return(uuid,integer,integer,jsonb,text,double precision,double precision)'::regprocedure
  ] LOOP
    v_definition := pg_get_functiondef(v_oid);
    IF v_oid = 'public.vehicle_pickup(uuid,integer,integer,jsonb,double precision,double precision)'::regprocedure THEN
      v_old := 'IF NOT (''odometer_awal'' = ANY(v_kinds)) OR NOT (''bbm_awal'' = ANY(v_kinds)) THEN';
      v_required := 'ARRAY[''odometer_awal'',''bbm_awal'']::text[]';
      IF position('  IF p_fuel_start < 1 OR p_fuel_start > 8 THEN' IN v_definition) = 0 THEN
        RAISE EXCEPTION 'Pickup date insertion anchor missing';
      END IF;
      v_definition := replace(v_definition,
        '  IF p_fuel_start < 1 OR p_fuel_start > 8 THEN',
        E'  IF (now() AT TIME ZONE ''Asia/Jakarta'')::date NOT BETWEEN v_row.start_date AND v_row.end_date THEN\n    RAISE EXCEPTION ''Pengambilan hanya boleh pada tanggal peminjaman'';\n  END IF;\n  IF p_fuel_start < 1 OR p_fuel_start > 8 THEN');
    ELSE
      v_old := 'IF NOT (''odometer_akhir'' = ANY(v_kinds)) OR NOT (''bbm_akhir'' = ANY(v_kinds)) OR NOT (''kunci_kembali'' = ANY(v_kinds)) THEN';
      v_required := 'ARRAY[''odometer_akhir'',''bbm_akhir'',''kunci_kembali'']::text[]';
    END IF;
    IF position(v_old IN v_definition) = 0 THEN
      RAISE EXCEPTION 'Required photo validation anchor missing for %', v_oid;
    END IF;
    v_definition := replace(v_definition, v_old,
      'IF NOT (COALESCE(v_kinds, ''{}''::text[]) @> ' || v_required || ') THEN');
    v_old := E'  SELECT array_agg(DISTINCT elem ->> ''kind'') INTO v_kinds';
    v_definition := replace(v_definition, v_old,
      E'  IF jsonb_typeof(COALESCE(p_photos, ''[]''::jsonb)) IS DISTINCT FROM ''array'' THEN\n    RAISE EXCEPTION ''Daftar foto harus berupa array'';\n  END IF;\n\n' || v_old);
    v_old := E'  END IF;\n\n  ' || CASE WHEN v_required LIKE '%odometer_awal%' THEN 'SELECT * INTO v_vehicle' ELSE 'v_flags := v_row.flags;' END;
    IF position(v_old IN v_definition) = 0 THEN
      RAISE EXCEPTION 'Storage validation insertion anchor missing for %', v_oid;
    END IF;
    v_definition := replace(v_definition, v_old,
      E'  END IF;\n\n  FOR v_photo IN SELECT * FROM jsonb_array_elements(COALESCE(p_photos, ''[]''::jsonb)) LOOP\n    IF left(COALESCE(v_photo ->> ''storage_path'', ''''), length(p_booking_id::text) + 1) <> p_booking_id::text || ''/'' THEN\n      RAISE EXCEPTION ''Path foto harus diawali ID peminjaman yang sama'';\n    END IF;\n    IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = ''vehicle-photos'' AND o.name = v_photo ->> ''storage_path'') THEN\n      RAISE EXCEPTION ''Objek foto tidak ditemukan di bucket vehicle-photos'';\n    END IF;\n  END LOOP;\n\n  ' || CASE WHEN v_required LIKE '%odometer_awal%' THEN 'SELECT * INTO v_vehicle' ELSE 'v_flags := v_row.flags;' END);
    EXECUTE v_definition;
  END LOOP;
END
$migration$;

-- Regression tests: real RPC calls with a caller identity and rollback-only fixtures.
DO $tests$
DECLARE
  v_user uuid;
  v_vehicle uuid := gen_random_uuid();
  v_booking uuid := gen_random_uuid();
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_case record;
  v_photos jsonb;
  v_error text;
  v_claims text := current_setting('request.jwt.claims', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
BEGIN
  SELECT id INTO v_user FROM public.profiles ORDER BY id LIMIT 1;
  IF v_user IS NULL THEN RAISE EXCEPTION 'Vehicle regression tests require one existing profile'; END IF;
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', v_user::text, true);
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',v_user,'role','authenticated')::text,true);
    INSERT INTO public.vehicles(id,name,plate_number,current_km) VALUES(v_vehicle,'Rollback-only handover test',v_vehicle::text,100);
    INSERT INTO public.vehicle_bookings(id,vehicle_id,user_id,start_date,end_date,start_time,end_time,purpose,status,km_start,fuel_start)
    VALUES(v_booking,v_vehicle,v_user,v_today,v_today,'08:00','17:00','Rollback-only regression test','disetujui',100,4);
    FOR v_case IN SELECT * FROM (VALUES
      ('pickup_empty','pickup','[]'::jsonb,0,0,'Foto odometer awal dan BBM awal wajib diambil'),
      ('return_empty','return','[]'::jsonb,0,0,'Foto odometer akhir, BBM akhir, dan kunci wajib diambil'),
      ('pickup_null','pickup',NULL::jsonb,0,0,'Foto odometer awal dan BBM awal wajib diambil'),
      ('return_null','return',NULL::jsonb,0,0,'Foto odometer akhir, BBM akhir, dan kunci wajib diambil'),
      ('pickup_missing_odometer','pickup','[{"kind":"bbm_awal"}]'::jsonb,0,0,'Foto odometer awal dan BBM awal wajib diambil'),
      ('pickup_missing_fuel','pickup','[{"kind":"odometer_awal"}]'::jsonb,0,0,'Foto odometer awal dan BBM awal wajib diambil'),
      ('return_missing_odometer','return','[{"kind":"bbm_akhir"},{"kind":"kunci_kembali"}]'::jsonb,0,0,'Foto odometer akhir, BBM akhir, dan kunci wajib diambil'),
      ('return_missing_fuel','return','[{"kind":"odometer_akhir"},{"kind":"kunci_kembali"}]'::jsonb,0,0,'Foto odometer akhir, BBM akhir, dan kunci wajib diambil'),
      ('return_missing_key','return','[{"kind":"odometer_akhir"},{"kind":"bbm_akhir"}]'::jsonb,0,0,'Foto odometer akhir, BBM akhir, dan kunci wajib diambil'),
      ('pickup_before_start','pickup','[]'::jsonb,1,2,'Pengambilan hanya boleh pada tanggal peminjaman'),
      ('pickup_after_end','pickup','[]'::jsonb,-2,-1,'Pengambilan hanya boleh pada tanggal peminjaman'),
      ('pickup_wrong_path','pickup','[{"kind":"odometer_awal","storage_path":"wrong/file.jpg"},{"kind":"bbm_awal","storage_path":"wrong/file.jpg"}]'::jsonb,0,0,'Path foto harus diawali ID peminjaman yang sama'),
      ('return_wrong_path','return','[{"kind":"odometer_akhir","storage_path":"wrong/file.jpg"},{"kind":"bbm_akhir","storage_path":"wrong/file.jpg"},{"kind":"kunci_kembali","storage_path":"wrong/file.jpg"}]'::jsonb,0,0,'Path foto harus diawali ID peminjaman yang sama'),
      ('pickup_missing_object','pickup','[{"kind":"odometer_awal","storage_path":"BOOKING/missing.jpg"},{"kind":"bbm_awal","storage_path":"BOOKING/missing.jpg"}]'::jsonb,0,0,'Objek foto tidak ditemukan di bucket vehicle-photos'),
      ('return_missing_object','return','[{"kind":"odometer_akhir","storage_path":"BOOKING/missing.jpg"},{"kind":"bbm_akhir","storage_path":"BOOKING/missing.jpg"},{"kind":"kunci_kembali","storage_path":"BOOKING/missing.jpg"}]'::jsonb,0,0,'Objek foto tidak ditemukan di bucket vehicle-photos'),
      ('pickup_start_boundary','pickup','[]'::jsonb,0,1,'Foto odometer awal dan BBM awal wajib diambil'),
      ('pickup_end_boundary','pickup','[]'::jsonb,-1,0,'Foto odometer awal dan BBM awal wajib diambil')
    ) AS cases(label,action,photos,start_offset,end_offset,expected) LOOP
      UPDATE public.vehicle_bookings SET status=CASE WHEN v_case.action='pickup' THEN 'disetujui' ELSE 'dipakai' END,
        start_date=v_today+v_case.start_offset,end_date=v_today+v_case.end_offset WHERE id=v_booking;
      v_photos := replace(v_case.photos::text,'BOOKING',v_booking::text)::jsonb;
      v_error := NULL;
      BEGIN
        IF v_case.action='pickup' THEN
          PERFORM public.vehicle_pickup(v_booking,100,4,v_photos,NULL,NULL);
        ELSE
          PERFORM public.vehicle_return(v_booking,101,4,v_photos,NULL,NULL,NULL);
        END IF;
      EXCEPTION WHEN OTHERS THEN v_error := SQLERRM;
      END;
      IF v_error IS DISTINCT FROM v_case.expected THEN
        RAISE EXCEPTION 'Test % failed: expected %, got %',v_case.label,v_case.expected,COALESCE(v_error,'RPC accepted invalid request');
      END IF;
      IF EXISTS(SELECT 1 FROM public.vehicle_photos WHERE booking_id=v_booking) OR
        EXISTS(SELECT 1 FROM public.attendance_notifications WHERE related_id=v_booking) OR
        EXISTS(SELECT 1 FROM public.vehicle_bookings WHERE id=v_booking AND (pickup_at IS NOT NULL OR return_at IS NOT NULL)) THEN
        RAISE EXCEPTION 'Test % left handover side effects',v_case.label;
      END IF;
    END LOOP;
    RAISE EXCEPTION USING ERRCODE='PZ001', MESSAGE='rollback test fixtures';
  EXCEPTION WHEN SQLSTATE 'PZ001' THEN NULL;
  END;
  PERFORM set_config('request.jwt.claims',COALESCE(v_claims,''),true);
  PERFORM set_config('request.jwt.claim.sub',COALESCE(v_sub,''),true);
  IF EXISTS(SELECT 1 FROM public.vehicles WHERE id=v_vehicle) OR EXISTS(SELECT 1 FROM public.vehicle_bookings WHERE id=v_booking) THEN
    RAISE EXCEPTION 'Regression fixtures were not rolled back';
  END IF;
  RAISE NOTICE '17 vehicle pickup/return regression tests passed; fixtures rolled back';
END
$tests$;