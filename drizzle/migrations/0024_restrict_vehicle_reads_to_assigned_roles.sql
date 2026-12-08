ALTER POLICY "Authenticated view vehicles" ON public.vehicles
  TO authenticated
  USING (
    public.has_role((SELECT auth.uid()), 'employee'::public.app_role)
    OR public.is_vehicle_manager((SELECT auth.uid()))
  );

-- Actual RLS regression tests; every fixture mutation is rolled back.
DO $tests$
DECLARE
  v_vehicle uuid;
  v_actor uuid;
  v_role text;
  v_visible integer;
BEGIN
  BEGIN
    SELECT user_id INTO v_actor FROM public.user_roles WHERE role = 'employee' LIMIT 1;
    IF v_actor IS NULL THEN
      RAISE EXCEPTION 'Missing fixture actor for vehicle access tests';
    END IF;
    INSERT INTO public.vehicles (name, plate_number)
    VALUES ('Vehicle access regression fixture', 'RLS-' || gen_random_uuid()::text)
    RETURNING id INTO v_vehicle;
    DELETE FROM public.vehicle_managers WHERE user_id = v_actor;
    DELETE FROM public.user_roles WHERE user_id = v_actor;
    PERFORM set_config('request.jwt.claim.sub', v_actor::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_actor, 'role', 'authenticated')::text, true);

    FOREACH v_role IN ARRAY ARRAY['employee', 'admin', 'hr'] LOOP
      INSERT INTO public.user_roles (user_id, role) VALUES (v_actor, v_role::public.app_role);
      EXECUTE 'SET LOCAL ROLE authenticated';
      SELECT count(*) INTO v_visible FROM public.vehicles WHERE id = v_vehicle;
      EXECUTE 'RESET ROLE';
      IF v_visible <> 1 THEN
        RAISE EXCEPTION 'Authorized role % could not read vehicle', v_role;
      END IF;
      DELETE FROM public.user_roles WHERE user_id = v_actor;
    END LOOP;

    INSERT INTO public.vehicle_managers (user_id) VALUES (v_actor);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT count(*) INTO v_visible FROM public.vehicles WHERE id = v_vehicle;
    EXECUTE 'RESET ROLE';
    IF v_visible <> 1 THEN
      RAISE EXCEPTION 'GA manager without employee role could not read vehicle';
    END IF;
    DELETE FROM public.vehicle_managers WHERE user_id = v_actor;

    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT count(*) INTO v_visible FROM public.vehicles WHERE id = v_vehicle;
    EXECUTE 'RESET ROLE';
    IF v_visible <> 0 THEN
      RAISE EXCEPTION 'Account with profile but no assigned role could read vehicle';
    END IF;

    v_actor := gen_random_uuid();
    PERFORM set_config('request.jwt.claim.sub', v_actor::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_actor, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT count(*) INTO v_visible FROM public.vehicles WHERE id = v_vehicle;
    EXECUTE 'RESET ROLE';
    IF v_visible <> 0 THEN
      RAISE EXCEPTION 'Unprovisioned account could read vehicle';
    END IF;

    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT count(*) INTO v_visible FROM public.vehicles WHERE id = v_vehicle;
    EXECUTE 'RESET ROLE';
    IF v_visible <> 0 THEN
      RAISE EXCEPTION 'Missing identity could read vehicle';
    END IF;

    RAISE EXCEPTION 'VEHICLE_READ_ACCESS_TESTS_PASSED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'VEHICLE_READ_ACCESS_TESTS_PASSED' THEN
      RAISE NOTICE 'Seven vehicle read access tests passed; all fixture changes rolled back';
    ELSE
      RAISE;
    END IF;
  END;
END;
$tests$;