-- Read-only live function snapshot for isolated regression tests. Never deploy this fixture.
CREATE OR REPLACE FUNCTION public.vehicle_due_reminders()
 RETURNS TABLE(user_id uuid, notif_type text, title text, message text, related_id uuid, event_key text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
END $function$;
