-- Modul Kendaraan (Peminjaman Mobil GA).
-- Karyawan mengajukan peminjaman mobil kantor untuk rentang tanggal tertentu, GA
-- menyetujui/menolak, peminjam mendokumentasikan pengambilan & pengembalian dengan
-- foto+GPS (odometer, BBM, kunci), dan GA mengonfirmasi pengembalian. Anti-bentrok
-- jadwal ditegakkan di level database (exclusion constraint + advisory lock untuk
-- konflik lintas tabel dengan vehicle_blocks), bukan hanya di UI. Tidak menambah
-- value baru ke enum app_role — staf GA ditandai lewat tabel vehicle_managers agar
-- tidak mengubah semantik admin/hr/employee yang sudah ada.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- =========================================================================
-- TABEL
-- =========================================================================

CREATE TABLE public.vehicles (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  plate_number TEXT NOT NULL UNIQUE,
  year INT,
  color TEXT,
  current_km INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.vehicle_documents (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  vehicle_id UUID NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('stnk', 'pajak', 'asuransi')),
  expiry_date DATE,
  policy_number TEXT,
  file_path TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (vehicle_id, doc_type)
);

CREATE TABLE public.vehicle_service_settings (
  vehicle_id UUID NOT NULL PRIMARY KEY REFERENCES public.vehicles(id) ON DELETE CASCADE,
  last_service_km INT NOT NULL DEFAULT 0,
  service_interval_km INT NOT NULL DEFAULT 10000,
  remind_before_km INT NOT NULL DEFAULT 500,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.vehicle_bookings (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  vehicle_id UUID NOT NULL REFERENCES public.vehicles(id),
  user_id UUID NOT NULL REFERENCES public.profiles(id),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  purpose TEXT NOT NULL CHECK (char_length(trim(purpose)) >= 5),
  passengers INT NOT NULL DEFAULT 1 CHECK (passengers >= 1),
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'menunggu' CHECK (status IN (
    'menunggu', 'disetujui', 'ditolak', 'dipakai', 'menunggu_konfirmasi', 'selesai', 'dibatalkan'
  )),
  approved_by UUID,
  approved_at TIMESTAMPTZ,
  reject_reason TEXT,
  pickup_at TIMESTAMPTZ,
  km_start INT,
  fuel_start INT CHECK (fuel_start BETWEEN 1 AND 8),
  pickup_lat DOUBLE PRECISION,
  pickup_lng DOUBLE PRECISION,
  return_at TIMESTAMPTZ,
  km_end INT,
  fuel_end INT CHECK (fuel_end BETWEEN 1 AND 8),
  return_lat DOUBLE PRECISION,
  return_lng DOUBLE PRECISION,
  return_notes TEXT,
  confirmed_by UUID,
  confirmed_at TIMESTAMPTZ,
  confirm_notes TEXT,
  flags TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  CHECK (km_start IS NULL OR km_end IS NULL OR km_end >= km_start),
  EXCLUDE USING gist (
    vehicle_id WITH =,
    daterange(start_date, end_date, '[]') WITH &&
  ) WHERE (status IN ('menunggu', 'disetujui', 'dipakai', 'menunggu_konfirmasi'))
);

CREATE INDEX idx_vehicle_bookings_user ON public.vehicle_bookings(user_id);
CREATE INDEX idx_vehicle_bookings_vehicle ON public.vehicle_bookings(vehicle_id);
CREATE INDEX idx_vehicle_bookings_status ON public.vehicle_bookings(status);

CREATE TABLE public.vehicle_blocks (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  vehicle_id UUID NOT NULL REFERENCES public.vehicles(id),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  reason TEXT NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);

CREATE INDEX idx_vehicle_blocks_vehicle ON public.vehicle_blocks(vehicle_id);

CREATE TABLE public.vehicle_photos (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES public.vehicle_bookings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (
    'odometer_awal', 'bbm_awal', 'odometer_akhir', 'bbm_akhir', 'kunci_kembali', 'kerusakan'
  )),
  storage_path TEXT NOT NULL,
  taken_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_vehicle_photos_booking ON public.vehicle_photos(booking_id);

CREATE TABLE public.vehicle_managers (
  user_id UUID NOT NULL PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.vehicles, public.vehicle_documents,
  public.vehicle_service_settings, public.vehicle_bookings, public.vehicle_blocks,
  public.vehicle_photos, public.vehicle_managers TO authenticated;
GRANT ALL ON public.vehicles, public.vehicle_documents, public.vehicle_service_settings,
  public.vehicle_bookings, public.vehicle_blocks, public.vehicle_photos,
  public.vehicle_managers TO service_role;

CREATE TRIGGER update_vehicles_updated_at BEFORE UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_vehicle_documents_updated_at BEFORE UPDATE ON public.vehicle_documents
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_vehicle_service_settings_updated_at BEFORE UPDATE ON public.vehicle_service_settings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_vehicle_bookings_updated_at BEFORE UPDATE ON public.vehicle_bookings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- =========================================================================
-- HELPER: siapa yang berhak mengelola modul kendaraan (admin, hr, atau anggota GA)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.is_vehicle_manager(p_uid UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.has_role(p_uid, 'admin'::public.app_role)
    OR public.has_role(p_uid, 'hr'::public.app_role)
    OR EXISTS (SELECT 1 FROM public.vehicle_managers WHERE user_id = p_uid);
$$;

-- =========================================================================
-- PENCEGAHAN BENTROK LINTAS TABEL (vehicle_bookings <-> vehicle_blocks)
-- Exclusion constraint hanya berlaku dalam satu tabel, jadi konflik lintas tabel
-- (booking aktif vs blok servis) diamankan lewat advisory lock + trigger di kedua
-- tabel, menyerialkan percobaan INSERT/UPDATE bersamaan untuk vehicle_id yang sama.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.check_vehicle_booking_block_overlap()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.vehicle_id::text));
  IF NEW.status IN ('menunggu', 'disetujui', 'dipakai', 'menunggu_konfirmasi') THEN
    IF EXISTS (
      SELECT 1 FROM public.vehicle_blocks b
      WHERE b.vehicle_id = NEW.vehicle_id
        AND daterange(b.start_date, b.end_date, '[]') && daterange(NEW.start_date, NEW.end_date, '[]')
    ) THEN
      RAISE EXCEPTION 'MOBIL_DIBLOKIR_SERVIS';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_vehicle_booking_block_overlap
  BEFORE INSERT OR UPDATE ON public.vehicle_bookings
  FOR EACH ROW EXECUTE FUNCTION public.check_vehicle_booking_block_overlap();

CREATE OR REPLACE FUNCTION public.check_vehicle_block_booking_overlap()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.vehicle_id::text));
  IF EXISTS (
    SELECT 1 FROM public.vehicle_bookings vb
    WHERE vb.vehicle_id = NEW.vehicle_id
      AND vb.status IN ('menunggu', 'disetujui', 'dipakai', 'menunggu_konfirmasi')
      AND daterange(vb.start_date, vb.end_date, '[]') && daterange(NEW.start_date, NEW.end_date, '[]')
  ) THEN
    RAISE EXCEPTION 'BENTROK_DENGAN_PEMINJAMAN_AKTIF';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_vehicle_block_booking_overlap
  BEFORE INSERT OR UPDATE ON public.vehicle_blocks
  FOR EACH ROW EXECUTE FUNCTION public.check_vehicle_block_booking_overlap();

-- =========================================================================
-- RPC: satu-satunya jalur tulis untuk vehicle_bookings/vehicle_photos.
-- Tidak ada policy RLS INSERT/UPDATE/DELETE untuk kedua tabel itu (lihat bawah) —
-- hanya fungsi SECURITY DEFINER di bawah ini yang bisa menulis.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.vehicle_request_booking(
  p_vehicle_id UUID, p_start_date DATE, p_end_date DATE,
  p_start_time TIME, p_end_time TIME, p_purpose TEXT, p_passengers INT DEFAULT 1
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id UUID;
  v_block_reason TEXT;
  v_conflict_name TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Anda harus login';
  END IF;
  IF p_end_date < p_start_date THEN
    RAISE EXCEPTION 'Tanggal selesai tidak boleh sebelum tanggal mulai';
  END IF;
  IF p_start_date < (now() AT TIME ZONE 'Asia/Jakarta')::date THEN
    RAISE EXCEPTION 'Tanggal mulai tidak boleh sudah lewat';
  END IF;
  IF char_length(trim(p_purpose)) < 5 THEN
    RAISE EXCEPTION 'Tujuan peminjaman minimal 5 karakter';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_vehicle_id::text));

  SELECT b.reason INTO v_block_reason FROM public.vehicle_blocks b
   WHERE b.vehicle_id = p_vehicle_id
     AND daterange(b.start_date, b.end_date, '[]') && daterange(p_start_date, p_end_date, '[]')
   LIMIT 1;
  IF v_block_reason IS NOT NULL THEN
    RAISE EXCEPTION 'MOBIL_DIBLOKIR_SERVIS: %', v_block_reason;
  END IF;

  BEGIN
    INSERT INTO public.vehicle_bookings(
      vehicle_id, user_id, start_date, end_date, start_time, end_time, purpose, passengers
    ) VALUES (
      p_vehicle_id, auth.uid(), p_start_date, p_end_date, p_start_time, p_end_time,
      trim(p_purpose), COALESCE(p_passengers, 1)
    ) RETURNING id INTO v_id;
  EXCEPTION WHEN exclusion_violation THEN
    SELECT p.full_name INTO v_conflict_name FROM public.vehicle_bookings vb
      JOIN public.profiles p ON p.id = vb.user_id
      WHERE vb.vehicle_id = p_vehicle_id
        AND vb.status IN ('menunggu', 'disetujui', 'dipakai', 'menunggu_konfirmasi')
        AND daterange(vb.start_date, vb.end_date, '[]') && daterange(p_start_date, p_end_date, '[]')
      LIMIT 1;
    RAISE EXCEPTION 'BENTROK_JADWAL: %', COALESCE(v_conflict_name, 'karyawan lain');
  END;

  INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, event_key)
  SELECT m.user_id, 'vehicle_booking_requested',
    'Pengajuan Peminjaman Mobil Baru',
    (SELECT full_name FROM public.profiles WHERE id = auth.uid()) || ' mengajukan peminjaman mobil',
    v_id, 'employee', 'vehicle_booking_requested:' || v_id || ':' || m.user_id
  FROM (
    SELECT user_id FROM public.vehicle_managers
    UNION SELECT user_id FROM public.user_roles WHERE role IN ('admin', 'hr')
  ) m
  ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;

  RETURN v_id;
END $$;

REVOKE ALL ON FUNCTION public.vehicle_request_booking(UUID, DATE, DATE, TIME, TIME, TEXT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vehicle_request_booking(UUID, DATE, DATE, TIME, TIME, TEXT, INT) TO authenticated;

CREATE OR REPLACE FUNCTION public.vehicle_approve(p_booking_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_row public.vehicle_bookings;
BEGIN
  IF NOT public.is_vehicle_manager(auth.uid()) THEN
    RAISE EXCEPTION 'Khusus admin GA';
  END IF;
  SELECT * INTO v_row FROM public.vehicle_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Peminjaman tidak ditemukan';
  END IF;
  IF v_row.status <> 'menunggu' THEN
    RAISE EXCEPTION 'Hanya status menunggu yang bisa disetujui';
  END IF;

  UPDATE public.vehicle_bookings
  SET status = 'disetujui', approved_by = auth.uid(), approved_at = now(), updated_at = now()
  WHERE id = p_booking_id;

  INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, event_key)
  VALUES (v_row.user_id, 'vehicle_booking_approved', 'Peminjaman Mobil Disetujui',
    'Pengajuan peminjaman mobil Anda telah disetujui', p_booking_id, 'employee',
    'vehicle_booking_approved:' || p_booking_id)
  ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;
END $$;

REVOKE ALL ON FUNCTION public.vehicle_approve(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vehicle_approve(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.vehicle_reject(p_booking_id UUID, p_reason TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_row public.vehicle_bookings;
BEGIN
  IF NOT public.is_vehicle_manager(auth.uid()) THEN
    RAISE EXCEPTION 'Khusus admin GA';
  END IF;
  IF p_reason IS NULL OR char_length(trim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'Alasan penolakan wajib diisi';
  END IF;
  SELECT * INTO v_row FROM public.vehicle_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Peminjaman tidak ditemukan';
  END IF;
  IF v_row.status <> 'menunggu' THEN
    RAISE EXCEPTION 'Hanya status menunggu yang bisa ditolak';
  END IF;

  UPDATE public.vehicle_bookings
  SET status = 'ditolak', approved_by = auth.uid(), approved_at = now(), reject_reason = p_reason, updated_at = now()
  WHERE id = p_booking_id;

  INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, event_key)
  VALUES (v_row.user_id, 'vehicle_booking_rejected', 'Peminjaman Mobil Ditolak',
    'Alasan: ' || p_reason, p_booking_id, 'employee', 'vehicle_booking_rejected:' || p_booking_id)
  ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;
END $$;

REVOKE ALL ON FUNCTION public.vehicle_reject(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vehicle_reject(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.vehicle_cancel(p_booking_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_row public.vehicle_bookings;
BEGIN
  SELECT * INTO v_row FROM public.vehicle_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Peminjaman tidak ditemukan';
  END IF;
  IF NOT (v_row.user_id IS NOT DISTINCT FROM auth.uid() OR public.is_vehicle_manager(auth.uid())) THEN
    RAISE EXCEPTION 'Tidak berhak membatalkan peminjaman ini';
  END IF;
  IF v_row.status NOT IN ('menunggu', 'disetujui') THEN
    RAISE EXCEPTION 'Hanya status menunggu atau disetujui yang bisa dibatalkan';
  END IF;

  UPDATE public.vehicle_bookings SET status = 'dibatalkan', updated_at = now() WHERE id = p_booking_id;

  IF v_row.user_id = auth.uid() THEN
    INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, event_key)
    SELECT m.user_id, 'vehicle_booking_cancelled', 'Peminjaman Mobil Dibatalkan',
      (SELECT full_name FROM public.profiles WHERE id = auth.uid()) || ' membatalkan peminjaman mobil',
      p_booking_id, 'employee', 'vehicle_booking_cancelled:' || p_booking_id || ':' || m.user_id
    FROM (
      SELECT user_id FROM public.vehicle_managers
      UNION SELECT user_id FROM public.user_roles WHERE role IN ('admin', 'hr')
    ) m
    ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.vehicle_cancel(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vehicle_cancel(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.vehicle_pickup(
  p_booking_id UUID, p_km_start INT, p_fuel_start INT, p_photos JSONB,
  p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row public.vehicle_bookings;
  v_vehicle public.vehicles;
  v_flags TEXT[] := '{}';
  v_kinds TEXT[];
  v_photo JSONB;
BEGIN
  SELECT * INTO v_row FROM public.vehicle_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Peminjaman tidak ditemukan';
  END IF;
  IF v_row.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Hanya peminjam yang bisa mengambil kunci';
  END IF;
  IF v_row.status <> 'disetujui' THEN
    RAISE EXCEPTION 'Status peminjaman harus disetujui';
  END IF;
  IF p_fuel_start < 1 OR p_fuel_start > 8 THEN
    RAISE EXCEPTION 'BBM harus bernilai 1 sampai 8 garis';
  END IF;

  SELECT array_agg(DISTINCT elem ->> 'kind') INTO v_kinds
  FROM jsonb_array_elements(COALESCE(p_photos, '[]'::jsonb)) elem;
  IF NOT ('odometer_awal' = ANY(v_kinds)) OR NOT ('bbm_awal' = ANY(v_kinds)) THEN
    RAISE EXCEPTION 'Foto odometer awal dan BBM awal wajib diambil';
  END IF;

  SELECT * INTO v_vehicle FROM public.vehicles WHERE id = v_row.vehicle_id FOR UPDATE;
  IF p_km_start < v_vehicle.current_km THEN
    v_flags := array_append(v_flags, 'km_tidak_wajar');
  END IF;

  UPDATE public.vehicle_bookings SET
    status = 'dipakai', pickup_at = now(), km_start = p_km_start, fuel_start = p_fuel_start,
    pickup_lat = p_lat, pickup_lng = p_lng, flags = v_flags, updated_at = now()
  WHERE id = p_booking_id;

  FOR v_photo IN SELECT * FROM jsonb_array_elements(COALESCE(p_photos, '[]'::jsonb)) LOOP
    INSERT INTO public.vehicle_photos(booking_id, kind, storage_path, lat, lng, created_by)
    VALUES (p_booking_id, v_photo ->> 'kind', v_photo ->> 'storage_path', p_lat, p_lng, auth.uid());
  END LOOP;

  INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, event_key)
  SELECT m.user_id, 'vehicle_pickup_done', 'Kunci Mobil Diambil',
    (SELECT full_name FROM public.profiles WHERE id = auth.uid()) || ' telah mengambil kunci mobil',
    p_booking_id, 'employee', 'vehicle_pickup_done:' || p_booking_id || ':' || m.user_id
  FROM (
    SELECT user_id FROM public.vehicle_managers
    UNION SELECT user_id FROM public.user_roles WHERE role IN ('admin', 'hr')
  ) m
  ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;
END $$;

REVOKE ALL ON FUNCTION public.vehicle_pickup(UUID, INT, INT, JSONB, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vehicle_pickup(UUID, INT, INT, JSONB, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated;

CREATE OR REPLACE FUNCTION public.vehicle_return(
  p_booking_id UUID, p_km_end INT, p_fuel_end INT, p_photos JSONB, p_notes TEXT,
  p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row public.vehicle_bookings;
  v_flags TEXT[];
  v_kinds TEXT[];
  v_photo JSONB;
  v_next_user UUID;
  v_is_warning BOOLEAN;
BEGIN
  SELECT * INTO v_row FROM public.vehicle_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Peminjaman tidak ditemukan';
  END IF;
  IF v_row.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Hanya peminjam yang bisa mengembalikan mobil';
  END IF;
  IF v_row.status <> 'dipakai' THEN
    RAISE EXCEPTION 'Status peminjaman harus sedang dipakai';
  END IF;
  IF p_fuel_end < 1 OR p_fuel_end > 8 THEN
    RAISE EXCEPTION 'BBM harus bernilai 1 sampai 8 garis';
  END IF;
  IF p_km_end < v_row.km_start THEN
    RAISE EXCEPTION 'KM akhir tidak boleh kurang dari KM awal';
  END IF;

  SELECT array_agg(DISTINCT elem ->> 'kind') INTO v_kinds
  FROM jsonb_array_elements(COALESCE(p_photos, '[]'::jsonb)) elem;
  IF NOT ('odometer_akhir' = ANY(v_kinds)) OR NOT ('bbm_akhir' = ANY(v_kinds)) OR NOT ('kunci_kembali' = ANY(v_kinds)) THEN
    RAISE EXCEPTION 'Foto odometer akhir, BBM akhir, dan kunci wajib diambil';
  END IF;

  v_flags := v_row.flags;
  IF p_fuel_end < v_row.fuel_start THEN
    v_flags := array_append(v_flags, 'bbm_kurang');
  END IF;
  IF (now() AT TIME ZONE 'Asia/Jakarta') > (v_row.end_date + v_row.end_time) THEN
    v_flags := array_append(v_flags, 'telat_kembali');
  END IF;
  v_is_warning := ('bbm_kurang' = ANY(v_flags)) OR ('telat_kembali' = ANY(v_flags));

  UPDATE public.vehicle_bookings SET
    status = 'menunggu_konfirmasi', return_at = now(), km_end = p_km_end, fuel_end = p_fuel_end,
    return_lat = p_lat, return_lng = p_lng, return_notes = p_notes, flags = v_flags, updated_at = now()
  WHERE id = p_booking_id;

  FOR v_photo IN SELECT * FROM jsonb_array_elements(COALESCE(p_photos, '[]'::jsonb)) LOOP
    INSERT INTO public.vehicle_photos(booking_id, kind, storage_path, lat, lng, created_by)
    VALUES (p_booking_id, v_photo ->> 'kind', v_photo ->> 'storage_path', p_lat, p_lng, auth.uid());
  END LOOP;

  INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, event_key)
  SELECT m.user_id,
    CASE WHEN v_is_warning THEN 'vehicle_return_warning' ELSE 'vehicle_return_pending_confirmation' END,
    CASE WHEN v_is_warning THEN 'Peringatan Pengembalian Mobil' ELSE 'Mobil Dikembalikan, Perlu Konfirmasi' END,
    'Mobil sudah dikembalikan dan menunggu konfirmasi GA.'
      || CASE WHEN 'bbm_kurang' = ANY(v_flags) THEN ' BBM kurang dari saat diambil.' ELSE '' END
      || CASE WHEN 'telat_kembali' = ANY(v_flags) THEN ' Pengembalian terlambat.' ELSE '' END,
    p_booking_id, 'employee', 'vehicle_return_pending:' || p_booking_id || ':' || m.user_id
  FROM (
    SELECT user_id FROM public.vehicle_managers
    UNION SELECT user_id FROM public.user_roles WHERE role IN ('admin', 'hr')
  ) m
  ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;

  IF 'telat_kembali' = ANY(v_flags) THEN
    FOR v_next_user IN
      SELECT vb.user_id FROM public.vehicle_bookings vb
      WHERE vb.vehicle_id = v_row.vehicle_id AND vb.status IN ('menunggu', 'disetujui')
        AND vb.start_date >= v_row.end_date
      ORDER BY vb.start_date ASC LIMIT 3
    LOOP
      INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, event_key)
      VALUES (v_next_user, 'vehicle_next_booking_delayed', 'Jadwal Mobil Mungkin Terpengaruh',
        'Peminjaman sebelumnya terlambat dikembalikan, jadwal Anda mungkin terpengaruh',
        p_booking_id, 'employee', 'vehicle_next_delayed:' || p_booking_id || ':' || v_next_user)
      ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;
    END LOOP;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.vehicle_return(UUID, INT, INT, JSONB, TEXT, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vehicle_return(UUID, INT, INT, JSONB, TEXT, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated;

CREATE OR REPLACE FUNCTION public.vehicle_confirm_return(p_booking_id UUID, p_notes TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_row public.vehicle_bookings;
BEGIN
  IF NOT public.is_vehicle_manager(auth.uid()) THEN
    RAISE EXCEPTION 'Khusus admin GA';
  END IF;
  SELECT * INTO v_row FROM public.vehicle_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Peminjaman tidak ditemukan';
  END IF;
  IF v_row.status <> 'menunggu_konfirmasi' THEN
    RAISE EXCEPTION 'Hanya status menunggu konfirmasi yang bisa dikonfirmasi';
  END IF;

  UPDATE public.vehicle_bookings
  SET status = 'selesai', confirmed_by = auth.uid(), confirmed_at = now(), confirm_notes = p_notes, updated_at = now()
  WHERE id = p_booking_id;

  UPDATE public.vehicles SET current_km = v_row.km_end, updated_at = now() WHERE id = v_row.vehicle_id;

  INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, event_key)
  VALUES (v_row.user_id, 'vehicle_return_confirmed', 'Pengembalian Mobil Dikonfirmasi',
    'GA telah mengonfirmasi mobil diterima' || COALESCE('. Catatan: ' || p_notes, ''),
    p_booking_id, 'employee', 'vehicle_return_confirmed:' || p_booking_id)
  ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;
END $$;

REVOKE ALL ON FUNCTION public.vehicle_confirm_return(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vehicle_confirm_return(UUID, TEXT) TO authenticated;

-- =========================================================================
-- RPC BACA: jalur resmi bagi SEMUA karyawan melihat kalender pakai mobil tanpa
-- membuka langsung tabel vehicle_bookings (yang RLS-nya membatasi SELECT hanya
-- untuk pemilik baris dan manager). Hanya kolom minimal yang aman ditampilkan.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.vehicle_calendar(p_vehicle_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE(
  booking_id UUID, start_date DATE, end_date DATE, start_time TIME, end_time TIME,
  borrower_name TEXT, departemen TEXT, purpose TEXT, status TEXT
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT vb.id, vb.start_date, vb.end_date, vb.start_time, vb.end_time,
    p.full_name, p.departemen, vb.purpose, vb.status
  FROM public.vehicle_bookings vb
  JOIN public.profiles p ON p.id = vb.user_id
  WHERE vb.vehicle_id = p_vehicle_id
    AND vb.status IN ('menunggu', 'disetujui', 'dipakai', 'menunggu_konfirmasi', 'selesai')
    AND daterange(vb.start_date, vb.end_date, '[]') && daterange(p_from, p_to, '[]')
  UNION ALL
  SELECT b.id, b.start_date, b.end_date, NULL::time, NULL::time,
    NULL::text, NULL::text, b.reason, 'blokir_servis'
  FROM public.vehicle_blocks b
  WHERE b.vehicle_id = p_vehicle_id
    AND daterange(b.start_date, b.end_date, '[]') && daterange(p_from, p_to, '[]')
  ORDER BY start_date;
$$;

REVOKE ALL ON FUNCTION public.vehicle_calendar(UUID, DATE, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vehicle_calendar(UUID, DATE, DATE) TO authenticated;

-- =========================================================================
-- RPC: kandidat pengingat (dipanggil secara berkala oleh edge function
-- vehicle-reminders). Setiap baris sudah membawa event_key yang membuat index unik
-- (user_id, event_key) di attendance_notifications menangani dedup/pengulangan
-- tanpa kolom pelacak tambahan: key berbasis tanggal untuk pengingat harian
-- (otomatis berhenti begitu data diperbarui), key berbasis blok 30 menit untuk
-- pengingat "ulang tiap 30 menit" selama belum diselesaikan.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.vehicle_due_reminders()
RETURNS TABLE(user_id UUID, notif_type TEXT, title TEXT, message TEXT, related_id UUID, event_key TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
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
    SELECT user_id FROM public.vehicle_managers
    UNION SELECT user_id FROM public.user_roles WHERE role IN ('admin', 'hr')
  ) m

  UNION ALL
  SELECT m.user_id, 'vehicle_document_expiring', 'Dokumen Kendaraan Akan Kedaluwarsa',
    v.name || ' (' || d.doc_type || ') kedaluwarsa ' || d.expiry_date::text, d.id,
    'vehicle_doc_expiring:' || d.id || ':' || v_now_wib::date::text || ':' || m.user_id
  FROM public.vehicle_documents d
  JOIN public.vehicles v ON v.id = d.vehicle_id
  CROSS JOIN (
    SELECT user_id FROM public.vehicle_managers
    UNION SELECT user_id FROM public.user_roles WHERE role IN ('admin', 'hr')
  ) m
  WHERE d.expiry_date IS NOT NULL AND (d.expiry_date - v_now_wib::date) IN (30, 7)

  UNION ALL
  SELECT m.user_id, 'vehicle_service_due', 'Servis Kendaraan Segera',
    v.name || ' sudah mendekati jarak servis berikutnya', v.id,
    'vehicle_service_due:' || v.id || ':' || v_now_wib::date::text || ':' || m.user_id
  FROM public.vehicles v
  JOIN public.vehicle_service_settings s ON s.vehicle_id = v.id
  CROSS JOIN (
    SELECT user_id FROM public.vehicle_managers
    UNION SELECT user_id FROM public.user_roles WHERE role IN ('admin', 'hr')
  ) m
  WHERE (s.last_service_km + s.service_interval_km) - v.current_km <= s.remind_before_km;
END $$;

REVOKE ALL ON FUNCTION public.vehicle_due_reminders() FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.vehicle_due_reminders() TO service_role;

-- Wrapper yang benar-benar melakukan INSERT ... ON CONFLICT (user_id, event_key) WHERE
-- event_key IS NOT NULL DO NOTHING. Ini WAJIB dilakukan di dalam fungsi SQL seperti ini
-- (bukan lewat .upsert() client PostgREST dari edge function) karena index unik di atas
-- bersifat partial — PostgREST tidak bisa mengirim predikat WHERE pada klausa ON CONFLICT,
-- sehingga Postgres akan menolak index tersebut sebagai arbiter bila INSERT dikirim dari luar.
CREATE OR REPLACE FUNCTION public.send_vehicle_reminders()
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_count INT;
BEGIN
  WITH inserted AS (
    INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, event_key)
    SELECT user_id, notif_type, title, message, related_id, 'employee', event_key
    FROM public.vehicle_due_reminders()
    ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO v_count FROM inserted;
  RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION public.send_vehicle_reminders() FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.send_vehicle_reminders() TO service_role;

-- Default ACL Supabase memberi EXECUTE langsung ke anon pada fungsi baru, jadi
-- REVOKE dari PUBLIC saja tidak mencabutnya untuk anon. Cabut eksplisit di sini
-- untuk 3 fungsi yang membaca/menulis data (vehicle_calendar membocorkan nama
-- peminjam; vehicle_due_reminders & send_vehicle_reminders membaca/menulis
-- notifikasi) jika dipanggil tanpa login.
REVOKE ALL ON FUNCTION public.vehicle_calendar(UUID, DATE, DATE) FROM anon;
REVOKE ALL ON FUNCTION public.vehicle_due_reminders() FROM anon;
REVOKE ALL ON FUNCTION public.send_vehicle_reminders() FROM anon;

-- =========================================================================
-- RLS
-- =========================================================================

ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Authenticated view vehicles" ON public.vehicles
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "Managers manage vehicles" ON public.vehicles
  FOR ALL TO authenticated
  USING (public.is_vehicle_manager(auth.uid())) WITH CHECK (public.is_vehicle_manager(auth.uid()));

ALTER TABLE public.vehicle_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Managers manage vehicle documents" ON public.vehicle_documents
  FOR ALL TO authenticated
  USING (public.is_vehicle_manager(auth.uid())) WITH CHECK (public.is_vehicle_manager(auth.uid()));

ALTER TABLE public.vehicle_service_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Managers manage vehicle service settings" ON public.vehicle_service_settings
  FOR ALL TO authenticated
  USING (public.is_vehicle_manager(auth.uid())) WITH CHECK (public.is_vehicle_manager(auth.uid()));

ALTER TABLE public.vehicle_blocks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Managers manage vehicle blocks" ON public.vehicle_blocks
  FOR ALL TO authenticated
  USING (public.is_vehicle_manager(auth.uid())) WITH CHECK (public.is_vehicle_manager(auth.uid()));

ALTER TABLE public.vehicle_managers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins manage vehicle managers" ON public.vehicle_managers
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));
CREATE POLICY "Managers view vehicle managers list" ON public.vehicle_managers
  FOR SELECT TO authenticated USING (public.is_vehicle_manager(auth.uid()));

-- vehicle_bookings & vehicle_photos: HANYA SELECT. Tidak ada policy INSERT/UPDATE/
-- DELETE sama sekali — penulisan hanya lewat RPC SECURITY DEFINER di atas, yang
-- berjalan sebagai pemilik fungsi dan melewati RLS.
ALTER TABLE public.vehicle_bookings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Borrower views own vehicle bookings" ON public.vehicle_bookings
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Managers view all vehicle bookings" ON public.vehicle_bookings
  FOR SELECT TO authenticated USING (public.is_vehicle_manager(auth.uid()));

ALTER TABLE public.vehicle_photos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Borrower views own booking photos" ON public.vehicle_photos
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.vehicle_bookings vb WHERE vb.id = booking_id AND vb.user_id = auth.uid())
  );
CREATE POLICY "Managers view all booking photos" ON public.vehicle_photos
  FOR SELECT TO authenticated USING (public.is_vehicle_manager(auth.uid()));

-- =========================================================================
-- STORAGE: bucket privat untuk foto pickup/return, path {booking_id}/{kind}-{epoch}.jpg
-- =========================================================================

INSERT INTO storage.buckets (id, name, public) VALUES ('vehicle-photos', 'vehicle-photos', false)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Borrower uploads own booking photos" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (
    bucket_id = 'vehicle-photos'
    AND EXISTS (
      SELECT 1 FROM public.vehicle_bookings vb
      WHERE vb.id::text = (storage.foldername(name))[1] AND vb.user_id = auth.uid()
    )
  );

CREATE POLICY "Borrower and managers view booking photos" ON storage.objects
  FOR SELECT TO authenticated USING (
    bucket_id = 'vehicle-photos'
    AND EXISTS (
      SELECT 1 FROM public.vehicle_bookings vb
      WHERE vb.id::text = (storage.foldername(name))[1]
        AND (vb.user_id = auth.uid() OR public.is_vehicle_manager(auth.uid()))
    )
  );

CREATE POLICY "Managers delete booking photos" ON storage.objects
  FOR DELETE TO authenticated USING (
    bucket_id = 'vehicle-photos' AND public.is_vehicle_manager(auth.uid())
  );

-- =========================================================================
-- NOTIFIKASI: perluas CHECK notif_type (daftar lama dipertahankan persis dari
-- 0019_annual_leave_balance_per_year.sql, tidak ada yang dihapus).
-- =========================================================================

DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'attendance_notifications' AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%notif_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.attendance_notifications DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.attendance_notifications ADD CONSTRAINT attendance_notifications_notif_type_check CHECK (notif_type IN (
  'late_reason_pending', 'monthly_violation_progress', 'sp1_issued', 'sp2_issued',
  'lock_warning', 'account_locked', 'account_unlocked', 'rolling_3month_warning', 'unlock_letter_submitted',
  'unlock_letter_approved', 'unlock_letter_rejected', 'warning_corrected', 'late_reason_approved',
  'late_reason_rejected', 'late_reason_reminder', 'violation_recorded',
  'leave_expiry_reminder',
  'vehicle_booking_requested', 'vehicle_booking_approved', 'vehicle_booking_rejected', 'vehicle_booking_cancelled',
  'vehicle_pickup_done', 'vehicle_return_pending_confirmation', 'vehicle_return_warning', 'vehicle_return_confirmed',
  'vehicle_next_booking_delayed', 'vehicle_pickup_reminder_h1', 'vehicle_pickup_reminder_1h', 'vehicle_pickup_overdue',
  'vehicle_return_reminder_1h', 'vehicle_return_overdue', 'vehicle_return_overdue_critical',
  'vehicle_document_expiring', 'vehicle_service_due'
));

-- =========================================================================
-- ROLLBACK TEST: DO $$ sentinel yang selalu meng-abort (RAISE EXCEPTION di akhir),
-- jadi semua data uji di dalamnya otomatis dibatalkan dalam transaksi statement ini.
-- =========================================================================

DO $$
DECLARE
  v_vehicle_id UUID;
  v_user1 UUID;
  v_user2 UUID;
  v_booking1 UUID;
  v_booking2 UUID;
  v_failed BOOLEAN;
BEGIN
  SELECT id INTO v_user1 FROM public.profiles LIMIT 1;
  SELECT id INTO v_user2 FROM public.profiles WHERE id <> v_user1 LIMIT 1;
  IF v_user1 IS NULL OR v_user2 IS NULL THEN
    RAISE NOTICE 'Rollback test dilewati: butuh minimal 2 baris profiles';
    RAISE EXCEPTION 'VEHICLE_ROLLBACK_TEST_SKIPPED';
  END IF;

  INSERT INTO public.vehicles(name, plate_number) VALUES ('Test Car', 'TEST-0001-ROLLBACK')
  RETURNING id INTO v_vehicle_id;

  -- (1) dua booking aktif bentrok tanggal pada mobil yang sama harus ditolak oleh
  -- exclusion constraint, bukan hanya oleh validasi aplikasi.
  INSERT INTO public.vehicle_bookings(vehicle_id, user_id, start_date, end_date, start_time, end_time, purpose)
  VALUES (v_vehicle_id, v_user1, CURRENT_DATE + 5, CURRENT_DATE + 6, '08:00', '17:00', 'Test booking 1')
  RETURNING id INTO v_booking1;

  v_failed := false;
  BEGIN
    INSERT INTO public.vehicle_bookings(vehicle_id, user_id, start_date, end_date, start_time, end_time, purpose)
    VALUES (v_vehicle_id, v_user2, CURRENT_DATE + 5, CURRENT_DATE + 6, '08:00', '17:00', 'Test booking 2 (bentrok)');
  EXCEPTION WHEN exclusion_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'TEST GAGAL: booking bentrok seharusnya ditolak oleh exclusion constraint';
  END IF;
  RAISE NOTICE 'OK: exclusion constraint mencegah booking bentrok tanggal';

  -- (2) lompatan status ilegal: RPC vehicle_confirm_return harus menolak booking
  -- yang belum berstatus menunggu_konfirmasi (di sini masih 'menunggu').
  v_failed := false;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user1::text, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.vehicle_confirm_return(v_booking1, 'test');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  RESET ROLE;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'TEST GAGAL: vehicle_confirm_return seharusnya menolak booking yang masih menunggu';
  END IF;
  RAISE NOTICE 'OK: RPC menolak lompatan status ilegal';

  -- (3) karyawan lain tidak boleh SELECT langsung booking/photo milik orang lain.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user2::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF EXISTS (SELECT 1 FROM public.vehicle_bookings WHERE id = v_booking1) THEN
    RESET ROLE;
    RAISE EXCEPTION 'TEST GAGAL: karyawan lain seharusnya tidak bisa membaca booking ini langsung';
  END IF;
  RESET ROLE;
  RAISE NOTICE 'OK: RLS mencegah karyawan lain membaca booking orang lain';

  RAISE EXCEPTION 'VEHICLE_ROLLBACK_TEST_PASSED';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM IN ('VEHICLE_ROLLBACK_TEST_PASSED', 'VEHICLE_ROLLBACK_TEST_SKIPPED') THEN
    RAISE NOTICE '%', SQLERRM;
  ELSE
    RAISE;
  END IF;
END $$;
