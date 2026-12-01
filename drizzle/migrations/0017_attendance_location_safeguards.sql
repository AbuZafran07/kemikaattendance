-- Tahap 1: pencatatan & penandaan (tidak pernah menolak absen) + Tahap 2: validasi jarak
-- sisi server dengan saklar bertahap (default log_only, tidak pernah menolak absen).

-- Helper murni: jarak haversine dalam meter. Tidak menyentuh tabel apa pun.
CREATE OR REPLACE FUNCTION public.haversine_distance_meters(lat1 double precision, lon1 double precision, lat2 double precision, lon2 double precision)
RETURNS double precision LANGUAGE sql IMMUTABLE AS $$
  SELECT 6371000 * 2 * asin(sqrt(
    sin(radians(lat2 - lat1) / 2) ^ 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(radians(lon2 - lon1) / 2) ^ 2
  ));
$$;
REVOKE ALL ON FUNCTION public.haversine_distance_meters(double precision, double precision, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.haversine_distance_meters(double precision, double precision, double precision, double precision) TO authenticated, service_role;

-- 1.1 Kolom GPS tambahan (nullable, tanpa default yang mengubah perilaku)
ALTER TABLE public.attendance
  ADD COLUMN IF NOT EXISTS check_in_gps_accuracy numeric,
  ADD COLUMN IF NOT EXISTS check_in_gps_timestamp timestamptz,
  ADD COLUMN IF NOT EXISTS check_out_gps_accuracy numeric,
  ADD COLUMN IF NOT EXISTS check_out_gps_timestamp timestamptz;

-- 1.2 Tabel log keamanan lokasi — khusus admin, karyawan tidak boleh melihat sama sekali
CREATE TABLE public.attendance_security_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id uuid NOT NULL REFERENCES public.attendance(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('check_in', 'check_out')),
  gps_accuracy numeric,
  gps_timestamp timestamptz,
  ip_address text,
  flags text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text
);
ALTER TABLE public.attendance_security_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admin can view attendance_security_log"
ON public.attendance_security_log FOR SELECT TO authenticated
USING (public.has_role(auth.uid(), 'admin'::public.app_role));

CREATE POLICY "Admin can review attendance_security_log"
ON public.attendance_security_log FOR UPDATE TO authenticated
USING (public.has_role(auth.uid(), 'admin'::public.app_role))
WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

CREATE POLICY "Require authentication on attendance_security_log"
ON public.attendance_security_log AS RESTRICTIVE FOR ALL TO public
USING (auth.uid() IS NOT NULL);

-- Admin hanya boleh mengubah kolom review_*; kolom lain terkunci (ditulis sekali oleh trigger).
CREATE OR REPLACE FUNCTION public.lock_attendance_security_log_core_columns()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.attendance_id IS DISTINCT FROM OLD.attendance_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.event IS DISTINCT FROM OLD.event
     OR NEW.gps_accuracy IS DISTINCT FROM OLD.gps_accuracy
     OR NEW.gps_timestamp IS DISTINCT FROM OLD.gps_timestamp
     OR NEW.ip_address IS DISTINCT FROM OLD.ip_address
     OR NEW.flags IS DISTINCT FROM OLD.flags
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Hanya kolom review_by/review_at/review_note yang dapat diubah';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.lock_attendance_security_log_core_columns() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_lock_attendance_security_log_core_columns
BEFORE UPDATE ON public.attendance_security_log
FOR EACH ROW EXECUTE FUNCTION public.lock_attendance_security_log_core_columns();

-- 1.3 Trigger pencatat — AFTER, fail-safe total: kegagalan apa pun tidak pernah
-- menggagalkan absen (seluruh isi dibungkus EXCEPTION WHEN OTHERS).
CREATE OR REPLACE FUNCTION public.log_attendance_security_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  is_wfa boolean := false;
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

  SELECT work_type = 'wfa' INTO is_wfa FROM public.profiles WHERE id = NEW.user_id;
  is_wfa := COALESCE(is_wfa, false);

  ip := NULLIF(trim(split_part(COALESCE((current_setting('request.headers', true)::json) ->> 'x-forwarded-for', ''), ',', 1)), '');

  IF g_acc IS NOT NULL AND g_acc < 1 THEN
    flags := array_append(flags, 'AKURASI_TERLALU_SEMPURNA');
  END IF;
  IF g_acc IS NOT NULL AND g_acc > 200 AND NOT is_wfa THEN
    flags := array_append(flags, 'AKURASI_BURUK');
  END IF;
  IF g_ts IS NOT NULL AND abs(extract(epoch FROM (g_ts - clock_timestamp()))) > 300 THEN
    flags := array_append(flags, 'WAKTU_GPS_JANGGAL');
  END IF;

  IF g_lat IS NULL OR g_lon IS NULL THEN
    IF NOT is_wfa THEN flags := array_append(flags, 'KOORDINAT_KOSONG'); END IF;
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

  -- Diisi oleh trg_attendance_geofence (BEFORE) lewat session marker bila mode log_only
  -- menemukan lokasi di luar radius kantor pada baris ini.
  IF current_setting('kemika.attendance_geofence_out_of_range', true) = 'true' THEN
    flags := array_append(flags, 'DI_LUAR_RADIUS_SERVER');
  END IF;

  INSERT INTO public.attendance_security_log (attendance_id, user_id, event, gps_accuracy, gps_timestamp, ip_address, flags)
  VALUES (NEW.id, NEW.user_id, ev, g_acc, g_ts, ip, flags);

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION public.log_attendance_security_event() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_attendance_security_log
AFTER INSERT OR UPDATE ON public.attendance
FOR EACH ROW EXECUTE FUNCTION public.log_attendance_security_event();

-- 2.1 Pengaturan geofence server-side. Default mode WAJIB log_only (tidak pernah menolak absen).
INSERT INTO public.system_settings (key, value, description)
VALUES (
  'attendance_geofence_enforcement',
  jsonb_build_object('mode', 'log_only', 'tolerance_m', 25, 'max_accuracy_credit_m', 50),
  'Validasi jarak absensi sisi server: mode off/log_only/enforce, toleransi meter, dan kredit akurasi GPS maksimum'
)
ON CONFLICT (key) DO NOTHING;

-- 2.2 Trigger validasi — BEFORE, nama sengaja berurutan sesudah enforce_employee_attendance_clock
-- (alfabetis: enforce_... < trg_...) supaya jam/status absen sudah final sebelum geofence dicek.
-- Hanya me-raise EXCEPTION pada jalur yang sudah lolos seluruh perhitungan dengan bersih;
-- kegagalan tak terduga di perhitungan jarak TIDAK PERNAH menolak absen (lihat sub-block EXCEPTION di dalam).
CREATE OR REPLACE FUNCTION public.enforce_attendance_geofence()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  cfg jsonb;
  mode text := 'log_only';
  tolerance_m numeric := 25;
  max_credit_m numeric := 50;
  is_wfa boolean := false;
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
    SELECT work_type = 'wfa' INTO is_wfa FROM public.profiles WHERE id = NEW.user_id;
  EXCEPTION WHEN OTHERS THEN
    is_wfa := false;
  END;
  is_wfa := COALESCE(is_wfa, false);
  IF is_wfa THEN RETURN NEW; END IF;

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
      out_of_area := true; -- koordinat kosong untuk non-WFA = di luar area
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
        out_of_area := true; -- tidak ada kantor terkonfigurasi
      ELSIF best_dist > best_radius + tolerance_m + LEAST(COALESCE(g_acc, 0), max_credit_m) THEN
        out_of_area := true;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RETURN NEW; -- kegagalan tak terduga saat menghitung jarak TIDAK PERNAH menolak absen
  END;

  IF NOT out_of_area THEN RETURN NEW; END IF;

  IF mode = 'enforce' THEN
    RAISE EXCEPTION 'LOKASI_DI_LUAR_AREA_KANTOR';
  END IF;

  PERFORM set_config('kemika.attendance_geofence_out_of_range', 'true', true);
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.enforce_attendance_geofence() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_attendance_geofence
BEFORE INSERT OR UPDATE ON public.attendance
FOR EACH ROW EXECUTE FUNCTION public.enforce_attendance_geofence();
