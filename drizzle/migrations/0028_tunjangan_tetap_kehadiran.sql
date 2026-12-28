-- Migration 0028: Tunjangan Tetap Kehadiran, rapikan pola kerja (work_type), dan hentikan
-- tunjangan kehadiran lama (prompt 02/07). Dijalankan MANUAL di SQL Editor Lovable Cloud
-- SETELAH 0027_policy_parameters.sql. Idempoten.
--
-- Nominal default & pola kerja yang dikecualikan TIDAK disimpan di sini: keduanya parameter
-- berversi dari 0027 (allowance.fixed_attendance_default, allowance.fixed_attendance_excluded_work_types).
-- Tanggal mulai berlaku dibaca dari system_settings.policy_parameters_config.pp2027_effective_from.

-- =========================================================================
-- A2. Pola kerja: nilai resmi 'wfo' dan 'hybrid' ('wfa' lama = hybrid)
-- =========================================================================
UPDATE public.profiles SET work_type = 'hybrid' WHERE work_type = 'wfa';

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_work_type_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_work_type_check CHECK (work_type IN ('wfo', 'hybrid'));
COMMENT ON COLUMN public.profiles.work_type IS
  'Pola kerja: wfo (wajib di kantor) atau hybrid (tidak wajib ke kantor; ke kantor/pelanggan bila ditugaskan). Hybrid tetap wajib absen, geofence dilonggarkan.';

-- Geofence: sama persis dengan definisi produksi, hanya 'wfa' → 'hybrid'.
CREATE OR REPLACE FUNCTION public.enforce_attendance_geofence()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  cfg jsonb;
  mode text := 'log_only';
  tolerance_m numeric := 25;
  max_credit_m numeric := 50;
  is_hybrid boolean := false;
  g_lat double precision;
  g_lon double precision;
  g_acc numeric;
  should_check boolean := false;
  offices jsonb;
  office jsonb;
  best_dist double precision;
  best_radius numeric;
  d double precision;
  out_of_area boolean := false;
BEGIN
  IF auth.role() = 'service_role' OR public.is_discipline_admin() THEN
    RETURN NEW;
  END IF;

  BEGIN
    SELECT value INTO cfg FROM public.system_settings WHERE key = 'attendance_geofence_enforcement';
    mode := COALESCE(cfg ->> 'mode', 'log_only');
    tolerance_m := COALESCE((cfg ->> 'tolerance_m')::numeric, 25);
    max_credit_m := COALESCE((cfg ->> 'max_accuracy_credit_m')::numeric, 50);
  EXCEPTION WHEN OTHERS THEN
    mode := 'log_only';
  END;

  IF mode = 'off' THEN RETURN NEW; END IF;

  BEGIN
    SELECT work_type = 'hybrid' INTO is_hybrid FROM public.profiles WHERE id = NEW.user_id;
  EXCEPTION WHEN OTHERS THEN
    is_hybrid := false;
  END;
  is_hybrid := COALESCE(is_hybrid, false);
  IF is_hybrid THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    g_lat := NEW.check_in_latitude; g_lon := NEW.check_in_longitude; g_acc := NEW.check_in_gps_accuracy;
    should_check := true;
  ELSIF TG_OP = 'UPDATE' AND (OLD.check_out_latitude IS DISTINCT FROM NEW.check_out_latitude
                               OR OLD.check_out_longitude IS DISTINCT FROM NEW.check_out_longitude) THEN
    g_lat := NEW.check_out_latitude; g_lon := NEW.check_out_longitude; g_acc := NEW.check_out_gps_accuracy;
    should_check := true;
  END IF;
  IF NOT should_check THEN RETURN NEW; END IF;

  PERFORM set_config('kemika.attendance_geofence_out_of_range', 'false', true);

  BEGIN
    IF g_lat IS NULL OR g_lon IS NULL THEN
      out_of_area := true;
    ELSE
      SELECT value INTO offices FROM public.system_settings WHERE key = 'office_locations';
      best_dist := NULL;
      FOR office IN SELECT * FROM jsonb_array_elements(COALESCE(offices, '[]'::jsonb)) LOOP
        d := public.haversine_distance_meters(g_lat, g_lon, (office ->> 'latitude')::double precision, (office ->> 'longitude')::double precision);
        IF best_dist IS NULL OR d < best_dist THEN
          best_dist := d; best_radius := (office ->> 'radius')::numeric;
        END IF;
      END LOOP;
      IF best_dist IS NULL THEN
        out_of_area := true;
      ELSIF best_dist > best_radius + tolerance_m + LEAST(COALESCE(g_acc, 0), max_credit_m) THEN
        out_of_area := true;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
  END;

  IF NOT out_of_area THEN RETURN NEW; END IF;

  IF mode = 'enforce' THEN
    RAISE EXCEPTION 'LOKASI_DI_LUAR_AREA_KANTOR';
  END IF;

  PERFORM set_config('kemika.attendance_geofence_out_of_range', 'true', true);
  RETURN NEW;
END; $function$;

-- Log keamanan absensi: sama persis dengan definisi produksi, hanya 'wfa' → 'hybrid'.
CREATE OR REPLACE FUNCTION public.log_attendance_security_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  is_hybrid boolean := false;
  ev text;
  g_lat double precision;
  g_lon double precision;
  g_acc numeric;
  g_ts timestamptz;
  ip text;
  flags text[] := '{}';
  prior_identical_count integer;
  dist_m double precision;
  hours_elapsed double precision;
  speed_kmh double precision;
BEGIN
  IF auth.role() = 'service_role' OR public.is_discipline_admin() THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    ev := 'check_in';
    g_lat := NEW.check_in_latitude; g_lon := NEW.check_in_longitude;
    g_acc := NEW.check_in_gps_accuracy; g_ts := NEW.check_in_gps_timestamp;
  ELSIF TG_OP = 'UPDATE' AND OLD.check_out_time IS NULL AND NEW.check_out_time IS NOT NULL THEN
    ev := 'check_out';
    g_lat := NEW.check_out_latitude; g_lon := NEW.check_out_longitude;
    g_acc := NEW.check_out_gps_accuracy; g_ts := NEW.check_out_gps_timestamp;
  ELSE
    RETURN NULL;
  END IF;

  SELECT work_type = 'hybrid' INTO is_hybrid FROM public.profiles WHERE id = NEW.user_id;
  is_hybrid := COALESCE(is_hybrid, false);

  ip := NULLIF(trim(split_part(COALESCE((current_setting('request.headers', true)::json) ->> 'x-forwarded-for', ''), ',', 1)), '');

  IF g_acc IS NOT NULL AND g_acc < 1 THEN
    flags := array_append(flags, 'AKURASI_TERLALU_SEMPURNA');
  END IF;
  IF g_acc IS NOT NULL AND g_acc > 200 AND NOT is_hybrid THEN
    flags := array_append(flags, 'AKURASI_BURUK');
  END IF;
  IF g_ts IS NOT NULL AND abs(extract(epoch FROM (g_ts - clock_timestamp()))) > 300 THEN
    flags := array_append(flags, 'WAKTU_GPS_JANGGAL');
  END IF;

  IF g_lat IS NULL OR g_lon IS NULL THEN
    IF NOT is_hybrid THEN flags := array_append(flags, 'KOORDINAT_KOSONG'); END IF;
  ELSE
    SELECT count(*) INTO prior_identical_count FROM (
      SELECT round(a.check_in_latitude::numeric, 6) AS rlat, round(a.check_in_longitude::numeric, 6) AS rlon
      FROM public.attendance a
      WHERE a.user_id = NEW.user_id AND a.id <> NEW.id
      ORDER BY a.check_in_time DESC
      LIMIT 10
    ) recent
    WHERE recent.rlat = round(g_lat::numeric, 6) AND recent.rlon = round(g_lon::numeric, 6);
    IF COALESCE(prior_identical_count, 0) >= 3 THEN
      flags := array_append(flags, 'KOORDINAT_IDENTIK');
    END IF;
  END IF;

  IF ev = 'check_out'
     AND NEW.check_in_latitude IS NOT NULL AND NEW.check_in_longitude IS NOT NULL
     AND g_lat IS NOT NULL AND g_lon IS NOT NULL AND NEW.check_out_time IS NOT NULL THEN
    dist_m := public.haversine_distance_meters(NEW.check_in_latitude, NEW.check_in_longitude, g_lat, g_lon);
    hours_elapsed := GREATEST(extract(epoch FROM (NEW.check_out_time - NEW.check_in_time)) / 3600.0, 0.001);
    speed_kmh := (dist_m / 1000.0) / hours_elapsed;
    IF dist_m > 1000 AND speed_kmh > 150 THEN
      flags := array_append(flags, 'PERPINDAHAN_MUSTAHIL');
    END IF;
  END IF;

  IF current_setting('kemika.attendance_geofence_out_of_range', true) = 'true' THEN
    flags := array_append(flags, 'DI_LUAR_RADIUS_SERVER');
  END IF;

  INSERT INTO public.attendance_security_log (attendance_id, user_id, event, gps_accuracy, gps_timestamp, ip_address, flags)
  VALUES (NEW.id, NEW.user_id, ev, g_acc, g_ts, ip, flags);

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END; $function$;

-- Parameter 0027: pilihan pola kerja & pengecualian tunjangan memakai nilai resmi.
DO $$
BEGIN
  IF to_regclass('public.policy_parameter_definitions') IS NOT NULL THEN
    UPDATE public.policy_parameter_definitions
       SET allowed_values = '["wfo","hybrid"]'::jsonb
     WHERE key = 'allowance.fixed_attendance_excluded_work_types';

    UPDATE public.policy_parameters
       SET value = CASE WHEN (value - 'wfa') ? 'hybrid' THEN value - 'wfa'
                        ELSE (value - 'wfa') || '["hybrid"]'::jsonb END
     WHERE key = 'allowance.fixed_attendance_excluded_work_types'
       AND value ? 'wfa';
  END IF;
END $$;
