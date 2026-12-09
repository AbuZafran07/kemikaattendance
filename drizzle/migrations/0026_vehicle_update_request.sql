-- Migration 0026: peminjam boleh MENGUBAH pengajuan kendaraan yang masih berstatus 'menunggu'
-- (tanggal, jam, jumlah penumpang, tujuan). Kendaraan tidak bisa diganti (batalkan lalu ajukan ulang).
-- Aturan sama dengan vehicle_request_booking: tanggal tidak boleh lewat, tujuan >= 5 karakter,
-- tidak boleh menimpa blokir servis, anti-bentrok lewat EXCLUDE constraint (BENTROK_JADWAL).
-- Notifikasi ke GA/admin/HR memakai notif_type 'vehicle_booking_requested' yang sudah ada
-- (tidak mengubah CHECK constraint), dengan event_key unik per perubahan.

CREATE OR REPLACE FUNCTION public.vehicle_update_request(
  p_booking_id uuid,
  p_start_date date,
  p_end_date date,
  p_start_time time without time zone,
  p_end_time time without time zone,
  p_purpose text,
  p_passengers integer DEFAULT 1
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_row public.vehicle_bookings;
  v_block_reason TEXT;
  v_conflict_name TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Anda harus login';
  END IF;

  SELECT * INTO v_row FROM public.vehicle_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Peminjaman tidak ditemukan';
  END IF;
  IF v_row.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Hanya peminjam yang bisa mengubah pengajuan ini';
  END IF;
  IF v_row.status <> 'menunggu' THEN
    RAISE EXCEPTION 'Pengajuan hanya bisa diubah selama masih menunggu persetujuan';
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

  PERFORM pg_advisory_xact_lock(hashtext(v_row.vehicle_id::text));

  SELECT b.reason INTO v_block_reason FROM public.vehicle_blocks b
   WHERE b.vehicle_id = v_row.vehicle_id
     AND daterange(b.start_date, b.end_date, '[]') && daterange(p_start_date, p_end_date, '[]')
   LIMIT 1;
  IF v_block_reason IS NOT NULL THEN
    RAISE EXCEPTION 'MOBIL_DIBLOKIR_SERVIS: %', v_block_reason;
  END IF;

  BEGIN
    UPDATE public.vehicle_bookings
       SET start_date = p_start_date,
           end_date = p_end_date,
           start_time = p_start_time,
           end_time = p_end_time,
           purpose = trim(p_purpose),
           passengers = COALESCE(p_passengers, 1),
           updated_at = now()
     WHERE id = p_booking_id;
  EXCEPTION WHEN exclusion_violation THEN
    SELECT p.full_name INTO v_conflict_name FROM public.vehicle_bookings vb
      JOIN public.profiles p ON p.id = vb.user_id
      WHERE vb.vehicle_id = v_row.vehicle_id
        AND vb.id <> p_booking_id
        AND vb.status IN ('menunggu', 'disetujui', 'dipakai', 'menunggu_konfirmasi')
        AND daterange(vb.start_date, vb.end_date, '[]') && daterange(p_start_date, p_end_date, '[]')
      LIMIT 1;
    RAISE EXCEPTION 'BENTROK_JADWAL: %', COALESCE(v_conflict_name, 'karyawan lain');
  END;

  INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, event_key)
  SELECT m.user_id, 'vehicle_booking_requested',
    'Pengajuan Peminjaman Kendaraan Diubah',
    (SELECT full_name FROM public.profiles WHERE id = auth.uid()) || ' mengubah pengajuan peminjaman kendaraan',
    p_booking_id, 'employee',
    'vehicle_booking_updated:' || p_booking_id || ':' || m.user_id || ':' || extract(epoch FROM clock_timestamp())::bigint
  FROM (
    SELECT user_id FROM public.vehicle_managers
    UNION SELECT user_id FROM public.user_roles WHERE role IN ('admin', 'hr')
  ) m
  ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;
END
$function$;

REVOKE ALL ON FUNCTION public.vehicle_update_request(uuid, date, date, time, time, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vehicle_update_request(uuid, date, date, time, time, text, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.vehicle_update_request(uuid, date, date, time, time, text, integer) TO authenticated;
