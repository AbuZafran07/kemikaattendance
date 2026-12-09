-- Read-only live function snapshot for isolated regression tests. Never deploy this fixture.
CREATE OR REPLACE FUNCTION public.vehicle_return(p_booking_id uuid, p_km_end integer, p_fuel_end integer, p_photos jsonb, p_notes text, p_lat double precision, p_lng double precision)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  IF jsonb_typeof(COALESCE(p_photos, '[]'::jsonb)) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Daftar foto harus berupa array';
  END IF;

  SELECT array_agg(DISTINCT elem ->> 'kind') INTO v_kinds
  FROM jsonb_array_elements(COALESCE(p_photos, '[]'::jsonb)) elem;
  IF NOT (COALESCE(v_kinds, '{}'::text[]) @> ARRAY['odometer_akhir','bbm_akhir','kunci_kembali']::text[]) THEN
    RAISE EXCEPTION 'Foto odometer akhir, BBM akhir, dan kunci wajib diambil';
  END IF;

  FOR v_photo IN SELECT * FROM jsonb_array_elements(COALESCE(p_photos, '[]'::jsonb)) LOOP
    IF left(COALESCE(v_photo ->> 'storage_path', ''), length(p_booking_id::text) + 1) <> p_booking_id::text || '/' THEN
      RAISE EXCEPTION 'Path foto harus diawali ID peminjaman yang sama';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'vehicle-photos' AND o.name = v_photo ->> 'storage_path') THEN
      RAISE EXCEPTION 'Objek foto tidak ditemukan di bucket vehicle-photos';
    END IF;
  END LOOP;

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
END $function$;
