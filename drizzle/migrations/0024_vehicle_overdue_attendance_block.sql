-- Migration 0024: blokir absen (check-in) jika kunci/mobil belum dikembalikan >= 2 hari
-- setelah jatuh tempo (end_date pada vehicle_bookings, status 'dipakai').
-- Lihat juga enforce_employee_attendance_clock (didefinisikan terakhir di 0018) dan
-- vehicle_due_reminders/send_vehicle_reminders (0022). 0023 (cabut EXECUTE anon untuk
-- vehicle_calendar/vehicle_due_reminders/send_vehicle_reminders) sudah diterapkan
-- langsung oleh Lovable sebelumnya dan tidak ada file terpisah di repo ini — nomor
-- migrasi ini langsung memakai 0024 agar tidak bertabrakan dengan itu.

-- =========================================================================
-- 1. Kolom waiver pada vehicle_bookings (GA bisa membebaskan blokir untuk kasus darurat)
-- =========================================================================

ALTER TABLE public.vehicle_bookings
  ADD COLUMN IF NOT EXISTS block_waived_by UUID REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS block_waived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS block_waive_reason TEXT;

-- =========================================================================
-- 2. Status blokir absen untuk satu user pada satu tanggal (JSONB skalar, bukan
--    TABLE, agar bisa dipakai langsung sebagai `(...->>'blocked')::boolean` di
--    trigger absensi). Hanya booking 'dipakai' yang belum dibebaskan GA dihitung.
--    Booking paling terlambat (end_date paling kecil) yang dipakai bila lebih dari satu.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.vehicle_attendance_block_status(p_user UUID, p_date DATE)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    (
      SELECT jsonb_build_object(
        'blocked', (p_date - vb.end_date) >= 2,
        'warn', (p_date - vb.end_date) = 1,
        'booking_id', vb.id,
        'end_date', vb.end_date,
        'days_overdue', (p_date - vb.end_date)
      )
      FROM public.vehicle_bookings vb
      WHERE vb.user_id = p_user
        AND vb.status = 'dipakai'
        AND vb.block_waived_at IS NULL
        AND vb.end_date <= p_date
      ORDER BY vb.end_date ASC
      LIMIT 1
    ),
    jsonb_build_object('blocked', false, 'warn', false, 'booking_id', NULL, 'end_date', NULL, 'days_overdue', NULL)
  );
$$;

REVOKE ALL ON FUNCTION public.vehicle_attendance_block_status(UUID, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vehicle_attendance_block_status(UUID, DATE) TO authenticated, service_role;

-- =========================================================================
-- 3. enforce_employee_attendance_clock(): CREATE OR REPLACE yang mempertahankan
--    SELURUH isi fungsi dari 0018 (definisi terbaru), ditambah SATU pemeriksaan
--    baru di cabang TG_OP='INSERT' (check-in), tepat setelah masuk cabang itu —
--    yaitu setelah pemeriksaan akun aktif (sudah terjadi sebelum cabang ini) dan
--    sebelum perhitungan waktu/status check-in. Tidak menyentuh urutan geofence,
--    security log, atau alasan wajib terlambat di tempat lain.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.enforce_employee_attendance_clock() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE server_now timestamptz:=clock_timestamp(); local_now timestamp; wh jsonb; minutes_now integer; deadline integer; actor uuid:=auth.uid(); calc jsonb; clean_reason text;
BEGIN
 IF auth.role()='service_role' OR public.is_discipline_admin() THEN RETURN NEW; END IF;
 IF actor IS NULL OR NEW.user_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF TG_OP='UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN RAISE EXCEPTION 'Attendance owner cannot change'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND status='Active' AND (TG_OP='UPDATE' OR account_status<>'locked') AND COALESCE(departemen,'') NOT IN ('BOD','Komisaris')) THEN RAISE EXCEPTION 'Attendance is unavailable for this account'; END IF;
 local_now:=server_now AT TIME ZONE 'Asia/Jakarta'; wh:=public.get_work_hours_for_date(local_now::date); minutes_now:=extract(hour FROM local_now)::integer*60+extract(minute FROM local_now)::integer;
 IF TG_OP='INSERT' THEN
 IF (public.vehicle_attendance_block_status(actor, local_now::date)->>'blocked')::boolean THEN RAISE EXCEPTION 'KENDARAAN_BELUM_DIKEMBALIKAN'; END IF;
 NEW.check_in_time:=server_now; NEW.created_at:=server_now; NEW.check_out_time:=NULL; NEW.duration_minutes:=NULL;
 calc:=public.compute_attendance_timing('checkin', local_now, wh);
 NEW.late_minutes:=(calc->>'late_minutes')::integer; NEW.status:=(calc->>'status')::public.attendance_status;
 clean_reason:=NULLIF(left(regexp_replace(trim(COALESCE(NEW.check_in_reason,'')),E'[\\x00-\\x1F\\x7F]','','g'),500),'');
 IF NEW.status='terlambat'::public.attendance_status THEN
  IF clean_reason IS NULL OR char_length(clean_reason)<20 THEN RAISE EXCEPTION 'ALASAN_WAJIB_TERLAMBAT'; END IF;
  NEW.check_in_reason:=clean_reason;
 ELSE NEW.check_in_reason:=NULL; END IF;
 NEW.check_out_reason:=NULL;
 ELSE
 NEW.check_in_time:=OLD.check_in_time; NEW.created_at:=OLD.created_at; NEW.late_minutes:=OLD.late_minutes; NEW.status:=OLD.status; NEW.duration_minutes:=OLD.duration_minutes;
 IF OLD.check_out_time IS NULL AND NEW.check_out_time IS NOT NULL THEN
 NEW.check_in_reason:=OLD.check_in_reason;
 NEW.check_out_time:=server_now; NEW.duration_minutes:=GREATEST(0,floor(extract(epoch FROM (server_now-OLD.check_in_time))/60)::integer);
 calc:=public.compute_attendance_timing('checkout', local_now, wh);
 IF calc->>'status'='pulang_cepat' THEN
  NEW.status:='pulang_cepat';
  clean_reason:=NULLIF(left(regexp_replace(trim(COALESCE(NEW.check_out_reason,'')),E'[\\x00-\\x1F\\x7F]','','g'),500),'');
  IF clean_reason IS NULL OR char_length(clean_reason)<20 THEN RAISE EXCEPTION 'ALASAN_WAJIB_PULANG_CEPAT'; END IF;
  NEW.check_out_reason:=clean_reason;
 ELSE NEW.check_out_reason:=NULL; END IF;
 ELSE
  NEW.check_out_time:=OLD.check_out_time; NEW.check_in_reason:=OLD.check_in_reason; NEW.check_out_reason:=OLD.check_out_reason;
 END IF;
 END IF; RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.enforce_employee_attendance_clock() FROM PUBLIC,anon,authenticated;

-- =========================================================================
-- 4. RPC: GA/manager kendaraan membebaskan blokir untuk kasus darurat (mobil
--    rusak, karyawan sakit/cuti, dsb). Alasan wajib >= 10 karakter. Hanya untuk
--    booking yang masih 'dipakai' (sudah dikembalikan/dikonfirmasi tidak relevan lagi).
-- =========================================================================

CREATE OR REPLACE FUNCTION public.vehicle_waive_block(p_booking_id UUID, p_reason TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_row public.vehicle_bookings; v_clean_reason TEXT;
BEGIN
  IF NOT public.is_vehicle_manager(auth.uid()) THEN
    RAISE EXCEPTION 'Hanya GA/manager kendaraan yang bisa membebaskan blokir';
  END IF;

  v_clean_reason := NULLIF(trim(COALESCE(p_reason, '')), '');
  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 10 THEN
    RAISE EXCEPTION 'Alasan pembebasan blokir wajib diisi minimal 10 karakter';
  END IF;

  SELECT * INTO v_row FROM public.vehicle_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Peminjaman tidak ditemukan';
  END IF;
  IF v_row.status <> 'dipakai' THEN
    RAISE EXCEPTION 'Pembebasan blokir hanya untuk peminjaman yang sedang dipakai';
  END IF;

  UPDATE public.vehicle_bookings SET
    block_waived_by = auth.uid(), block_waived_at = now(), block_waive_reason = v_clean_reason, updated_at = now()
  WHERE id = p_booking_id;
END $$;

REVOKE ALL ON FUNCTION public.vehicle_waive_block(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vehicle_waive_block(UUID, TEXT) TO authenticated;

-- =========================================================================
-- 5. Perluas attendance_notifications_notif_type_check — PERTAHANKAN seluruh
--    nilai yang sudah ada (diambil utuh dari 0022, migrasi terakhir yang mengubah
--    constraint ini), tambahkan 3 nilai baru di akhir. Drop-by-introspection sama
--    seperti pola di 0022, supaya nama constraint tidak perlu ditebak.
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
  'vehicle_document_expiring', 'vehicle_service_due',
  'vehicle_return_overdue_warning', 'vehicle_return_overdue_blocked', 'vehicle_return_overdue_blocked_hr'
));

-- =========================================================================
-- 6. vehicle_due_reminders(): tambahan kolom target_role pada RETURNS TABLE
--    (dibutuhkan agar notifikasi "diblokir" ke GA bisa diberi target_role 'hr',
--    bukan 'employee' seperti semua baris lama). Perubahan RETURNS TABLE tidak
--    bisa lewat CREATE OR REPLACE biasa, jadi DROP dulu. Semua pengingat lama
--    DIPERTAHANKAN apa adanya, hanya menambah ,'employee'::text di akhir SELECT
--    masing-masing, lalu menambah 3 blok UNION ALL baru di akhir.
-- =========================================================================

DROP FUNCTION IF EXISTS public.vehicle_due_reminders();
CREATE FUNCTION public.vehicle_due_reminders()
RETURNS TABLE(user_id UUID, notif_type TEXT, title TEXT, message TEXT, related_id UUID, event_key TEXT, target_role TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_now_wib TIMESTAMP := (now() AT TIME ZONE 'Asia/Jakarta');
BEGIN
  RETURN QUERY
  SELECT vb.user_id, 'vehicle_pickup_reminder_h1'::text, 'Pengingat Ambil Kunci Besok'::text,
    'Jangan lupa ambil kunci dan foto kondisi awal mobil besok'::text, vb.id,
    'vehicle_pickup_h1:' || vb.id, 'employee'::text
  FROM public.vehicle_bookings vb
  WHERE vb.status = 'disetujui' AND vb.start_date = (v_now_wib::date + 1)

  UNION ALL
  SELECT vb.user_id, 'vehicle_pickup_reminder_1h', 'Pengingat Ambil Kunci 1 Jam Lagi',
    'Saatnya ambil kunci dan foto kondisi awal mobil', vb.id,
    'vehicle_pickup_1h:' || vb.id, 'employee'
  FROM public.vehicle_bookings vb
  WHERE vb.status = 'disetujui'
    AND (vb.start_date + vb.start_time) BETWEEN v_now_wib AND v_now_wib + INTERVAL '1 hour'

  UNION ALL
  SELECT vb.user_id, 'vehicle_pickup_overdue', 'Kunci Belum Diambil',
    'Sudah lewat 30 menit dari jam mulai, kunci belum diambil', vb.id,
    'vehicle_pickup_overdue:' || vb.id, 'employee'
  FROM public.vehicle_bookings vb
  WHERE vb.status = 'disetujui'
    AND (vb.start_date + vb.start_time) <= v_now_wib - INTERVAL '30 minutes'

  UNION ALL
  SELECT vb.user_id, 'vehicle_return_reminder_1h', 'Siapkan Pengembalian Mobil',
    'Siapkan pengembalian kunci, foto KM, BBM, dan kunci', vb.id,
    'vehicle_return_1h:' || vb.id, 'employee'
  FROM public.vehicle_bookings vb
  WHERE vb.status = 'dipakai'
    AND (vb.end_date + vb.end_time) BETWEEN v_now_wib AND v_now_wib + INTERVAL '1 hour'

  UNION ALL
  SELECT vb.user_id, 'vehicle_return_overdue', 'Pengembalian Mobil Terlambat',
    'Mobil sudah melewati jam selesai dan belum dikembalikan', vb.id,
    'vehicle_return_overdue:' || vb.id || ':'
      || (floor(extract(epoch FROM (v_now_wib - (vb.end_date + vb.end_time))) / 1800))::text,
    'employee'
  FROM public.vehicle_bookings vb
  WHERE vb.status = 'dipakai' AND (vb.end_date + vb.end_time) < v_now_wib

  UNION ALL
  SELECT m.user_id, 'vehicle_return_overdue_critical', 'Peringatan: Mobil Sangat Terlambat',
    vb.plate || ' sudah lebih dari 1 jam terlambat dikembalikan', vb.id,
    'vehicle_return_critical:' || vb.id || ':' || m.user_id, 'employee'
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
    'vehicle_doc_expiring:' || d.id || ':' || v_now_wib::date::text || ':' || m.user_id, 'employee'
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
    'vehicle_service_due:' || v.id || ':' || v_now_wib::date::text || ':' || m.user_id, 'employee'
  FROM public.vehicles v
  JOIN public.vehicle_service_settings s ON s.vehicle_id = v.id
  CROSS JOIN (
    SELECT user_id FROM public.vehicle_managers
    UNION SELECT user_id FROM public.user_roles WHERE role IN ('admin', 'hr')
  ) m
  WHERE (s.last_service_km + s.service_interval_km) - v.current_km <= s.remind_before_km

  -- ===== Baru (0024): pengingat/peringatan terkait blokir absen karena mobil
  -- belum dikembalikan. days_overdue dihitung dengan rumus yang sama persis
  -- dengan vehicle_attendance_block_status, agar pesan & blokir selalu sinkron. =====

  UNION ALL
  SELECT vb.user_id, 'vehicle_return_overdue_warning'::text, 'Mobil Belum Dikembalikan'::text,
    'Mobil belum dikembalikan. Selesaikan pengembalian hari ini agar absen Anda tidak diblokir.'::text,
    vb.id, 'vehicle_overdue_warn:' || vb.id || ':' || v_now_wib::date::text, 'employee'::text
  FROM public.vehicle_bookings vb
  WHERE vb.status = 'dipakai' AND vb.block_waived_at IS NULL
    AND (v_now_wib::date - vb.end_date) = 1

  UNION ALL
  SELECT vb.user_id, 'vehicle_return_overdue_blocked'::text, 'Absen Diblokir'::text,
    'Absen Anda diblokir sampai pengembalian mobil diselesaikan.'::text,
    vb.id, 'vehicle_overdue_blocked:' || vb.id || ':' || v_now_wib::date::text, 'employee'::text
  FROM public.vehicle_bookings vb
  WHERE vb.status = 'dipakai' AND vb.block_waived_at IS NULL
    AND (v_now_wib::date - vb.end_date) >= 2

  UNION ALL
  SELECT m.user_id, 'vehicle_return_overdue_blocked_hr'::text, 'Absen Peminjam Diblokir'::text,
    v.name || ' (' || v.plate_number || ') belum dikembalikan ' || (v_now_wib::date - vb.end_date)::text
      || ' hari, absen peminjam diblokir.',
    vb.id, 'vehicle_overdue_blocked_hr:' || vb.id || ':' || v_now_wib::date::text || ':' || m.user_id, 'hr'::text
  FROM public.vehicle_bookings vb
  JOIN public.vehicles v ON v.id = vb.vehicle_id
  CROSS JOIN (
    SELECT user_id FROM public.vehicle_managers
    UNION SELECT user_id FROM public.user_roles WHERE role IN ('admin', 'hr')
  ) m
  WHERE vb.status = 'dipakai' AND vb.block_waived_at IS NULL
    AND (v_now_wib::date - vb.end_date) >= 2;
END $$;

REVOKE ALL ON FUNCTION public.vehicle_due_reminders() FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.vehicle_due_reminders() TO service_role;
REVOKE ALL ON FUNCTION public.vehicle_due_reminders() FROM anon;

-- send_vehicle_reminders(): pakai target_role dari vehicle_due_reminders() alih-alih
-- hardcode 'employee', agar notifikasi *_blocked_hr benar-benar tercatat sebagai 'hr'.
CREATE OR REPLACE FUNCTION public.send_vehicle_reminders()
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_count INT;
BEGIN
  WITH inserted AS (
    INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, event_key)
    SELECT user_id, notif_type, title, message, related_id, target_role, event_key
    FROM public.vehicle_due_reminders()
    ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO v_count FROM inserted;
  RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION public.send_vehicle_reminders() FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.send_vehicle_reminders() TO service_role;
REVOKE ALL ON FUNCTION public.send_vehicle_reminders() FROM anon;

-- =========================================================================
-- ROLLBACK TEST: DO $$ sentinel yang selalu meng-abort (RAISE EXCEPTION di akhir),
-- jadi semua data uji di dalamnya otomatis dibatalkan dalam transaksi statement ini.
-- Pola identik dengan rollback test di 0022 (set_config request.jwt.claims +
-- SET LOCAL ROLE authenticated via EXECUTE, RESET ROLE biasa).
-- =========================================================================

DO $$
DECLARE
  v_user1 UUID;        -- peminjam yang diuji sampai diblokir
  v_user2 UUID;         -- karyawan lain: uji waive ditolak, lalu dipromosikan jadi manager
  v_admin UUID;         -- admin/hr (jika ada): uji tidak pernah diblokir
  v_vehicle_id UUID;
  v_booking_a UUID;     -- maju dari days_overdue 0 -> 1 -> 2, lalu ditutup lewat vehicle_return asli
  v_booking_c UUID;     -- khusus uji vehicle_waive_block
  v_booking_d UUID;     -- khusus uji admin/hr tidak diblokir
  v_attendance_id UUID;
  v_status JSONB;
  v_failed BOOLEAN;
  v_errm TEXT;
BEGIN
  SELECT id INTO v_user1 FROM public.profiles
    WHERE status = 'Active' AND account_status <> 'locked' AND COALESCE(departemen,'') NOT IN ('BOD','Komisaris')
    ORDER BY id LIMIT 1;
  SELECT id INTO v_user2 FROM public.profiles
    WHERE status = 'Active' AND account_status <> 'locked' AND COALESCE(departemen,'') NOT IN ('BOD','Komisaris')
      AND id <> v_user1
    ORDER BY id LIMIT 1;
  IF v_user1 IS NULL OR v_user2 IS NULL THEN
    RAISE NOTICE 'Rollback test dilewati: butuh minimal 2 profil aktif non-BOD/Komisaris';
    RAISE EXCEPTION 'VEHICLE_BLOCK_TEST_SKIPPED';
  END IF;

  INSERT INTO public.vehicles(name, plate_number) VALUES ('Test Car Overdue', 'TEST-0003-ROLLBACK')
  RETURNING id INTO v_vehicle_id;

  -- ===== Booking A: days_overdue 0 -> 1 -> 2, lalu ditutup via vehicle_return asli =====
  INSERT INTO public.vehicle_bookings(vehicle_id, user_id, start_date, end_date, start_time, end_time, purpose, status, km_start, fuel_start, pickup_at)
  VALUES (v_vehicle_id, v_user1, CURRENT_DATE - 10, CURRENT_DATE, '08:00', '17:00', 'Test booking A overdue', 'dipakai', 1000, 4, now())
  RETURNING id INTO v_booking_a;

  -- (1) days_overdue = 0: tidak warn, tidak blocked
  v_status := public.vehicle_attendance_block_status(v_user1, CURRENT_DATE);
  IF (v_status->>'blocked')::boolean OR (v_status->>'warn')::boolean THEN
    RAISE EXCEPTION 'TEST GAGAL: days_overdue 0 seharusnya tidak warn/blocked, got %', v_status;
  END IF;
  RAISE NOTICE 'OK: days_overdue 0 -> tidak warn, tidak blocked';

  -- (2) hari ke-0: check-in sebagai peminjam harus LOLOS
  v_failed := false; v_errm := NULL;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user1::text, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    INSERT INTO public.attendance(user_id, check_in_latitude, check_in_longitude, gps_validated, face_recognition_validated, status, notes)
    VALUES (v_user1, 0, 0, true, false, 'hadir', 'VEHICLE_BLOCK_TEST')
    RETURNING id INTO v_attendance_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_errm := SQLERRM;
  END;
  RESET ROLE;
  IF v_failed THEN
    RAISE EXCEPTION 'TEST GAGAL: check-in hari ke-0 seharusnya lolos, tapi ditolak: %', v_errm;
  END IF;
  RAISE NOTICE 'OK: check-in hari ke-0 lolos';

  -- (3) hari ke-1 (days_overdue 1): peringatan saja, belum blocked
  UPDATE public.vehicle_bookings SET end_date = CURRENT_DATE - 1 WHERE id = v_booking_a;
  v_status := public.vehicle_attendance_block_status(v_user1, CURRENT_DATE);
  IF NOT (v_status->>'warn')::boolean OR (v_status->>'blocked')::boolean THEN
    RAISE EXCEPTION 'TEST GAGAL: days_overdue 1 seharusnya warn=true, blocked=false, got %', v_status;
  END IF;
  RAISE NOTICE 'OK: days_overdue 1 -> warn, belum blocked';

  -- (4) mulai hari ke-2 (days_overdue >= 2): blocked
  UPDATE public.vehicle_bookings SET end_date = CURRENT_DATE - 2 WHERE id = v_booking_a;
  v_status := public.vehicle_attendance_block_status(v_user1, CURRENT_DATE);
  IF NOT (v_status->>'blocked')::boolean THEN
    RAISE EXCEPTION 'TEST GAGAL: days_overdue 2 seharusnya blocked=true, got %', v_status;
  END IF;
  RAISE NOTICE 'OK: days_overdue 2 -> blocked';

  -- (5) check-in (INSERT baru) sebagai peminjam harus DITOLAK KENDARAAN_BELUM_DIKEMBALIKAN
  v_failed := false; v_errm := NULL;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user1::text, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    INSERT INTO public.attendance(user_id, check_in_latitude, check_in_longitude, gps_validated, face_recognition_validated, status, notes)
    VALUES (v_user1, 0, 0, true, false, 'hadir', 'VEHICLE_BLOCK_TEST_2');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_errm := SQLERRM;
  END;
  RESET ROLE;
  IF NOT v_failed OR v_errm IS DISTINCT FROM 'KENDARAAN_BELUM_DIKEMBALIKAN' THEN
    RAISE EXCEPTION 'TEST GAGAL: check-in saat blocked seharusnya ditolak KENDARAAN_BELUM_DIKEMBALIKAN, got failed=%, errm=%', v_failed, v_errm;
  END IF;
  RAISE NOTICE 'OK: check-in ditolak saat blocked (%)', v_errm;

  -- (6) check-out (UPDATE) pada attendance yang SUDAH ADA tetap lolos walau terblokir
  v_failed := false; v_errm := NULL;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user1::text, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    UPDATE public.attendance SET check_out_time = now() WHERE id = v_attendance_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_errm := SQLERRM;
  END;
  RESET ROLE;
  IF v_failed THEN
    RAISE EXCEPTION 'TEST GAGAL: check-out (UPDATE) seharusnya tetap lolos saat blocked, tapi ditolak: %', v_errm;
  END IF;
  RAISE NOTICE 'OK: check-out (UPDATE) tetap lolos saat blocked';

  -- (7) vehicle_return (RPC asli, tidak diubah) membuka blokir secara otomatis
  v_failed := false; v_errm := NULL;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user1::text, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.vehicle_return(
      v_booking_a, 1010, 4,
      '[{"kind":"odometer_akhir","storage_path":"test/o.jpg"},{"kind":"bbm_akhir","storage_path":"test/b.jpg"},{"kind":"kunci_kembali","storage_path":"test/k.jpg"}]'::jsonb,
      'test rollback', NULL, NULL
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_errm := SQLERRM;
  END;
  RESET ROLE;
  IF v_failed THEN
    RAISE EXCEPTION 'TEST GAGAL: vehicle_return seharusnya berhasil, tapi: %', v_errm;
  END IF;
  v_status := public.vehicle_attendance_block_status(v_user1, CURRENT_DATE);
  IF (v_status->>'blocked')::boolean THEN
    RAISE EXCEPTION 'TEST GAGAL: setelah vehicle_return, seharusnya tidak blocked lagi, got %', v_status;
  END IF;
  RAISE NOTICE 'OK: setelah vehicle_return (status jadi menunggu_konfirmasi), blokir terbuka otomatis';

  -- ===== Booking C: khusus uji vehicle_waive_block =====
  INSERT INTO public.vehicle_bookings(vehicle_id, user_id, start_date, end_date, start_time, end_time, purpose, status, km_start, fuel_start, pickup_at)
  VALUES (v_vehicle_id, v_user1, CURRENT_DATE - 10, CURRENT_DATE - 2, '08:00', '17:00', 'Test booking C waive', 'dipakai', 1000, 4, now())
  RETURNING id INTO v_booking_c;

  v_status := public.vehicle_attendance_block_status(v_user1, CURRENT_DATE);
  IF NOT (v_status->>'blocked')::boolean THEN
    RAISE EXCEPTION 'TEST GAGAL: booking C seharusnya membuat v_user1 blocked lagi, got %', v_status;
  END IF;

  -- (8) vehicle_waive_block oleh KARYAWAN BIASA (bukan manager) harus ditolak
  v_failed := false;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user2::text, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.vehicle_waive_block(v_booking_c, 'alasan uji oleh karyawan biasa');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  RESET ROLE;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'TEST GAGAL: vehicle_waive_block oleh karyawan biasa seharusnya ditolak';
  END IF;
  RAISE NOTICE 'OK: vehicle_waive_block ditolak untuk non-manager';

  -- (9) promosikan v_user2 jadi manager kendaraan (ikut rollback), lalu waive berhasil
  INSERT INTO public.vehicle_managers(user_id) VALUES (v_user2);
  v_failed := false; v_errm := NULL;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user2::text, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.vehicle_waive_block(v_booking_c, 'mobil rusak, dibebaskan untuk servis darurat');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_errm := SQLERRM;
  END;
  RESET ROLE;
  IF v_failed THEN
    RAISE EXCEPTION 'TEST GAGAL: vehicle_waive_block oleh manager seharusnya berhasil, tapi: %', v_errm;
  END IF;

  v_status := public.vehicle_attendance_block_status(v_user1, CURRENT_DATE);
  IF (v_status->>'blocked')::boolean THEN
    RAISE EXCEPTION 'TEST GAGAL: setelah vehicle_waive_block oleh manager, seharusnya tidak blocked lagi, got %', v_status;
  END IF;
  RAISE NOTICE 'OK: vehicle_waive_block oleh manager membuka blokir';

  -- (10) status menunggu_konfirmasi tidak ikut dihitung sebagai blokir
  UPDATE public.vehicle_bookings SET status = 'menunggu_konfirmasi', block_waived_at = NULL, block_waived_by = NULL, block_waive_reason = NULL
  WHERE id = v_booking_c;
  v_status := public.vehicle_attendance_block_status(v_user1, CURRENT_DATE);
  IF (v_status->>'blocked')::boolean THEN
    RAISE EXCEPTION 'TEST GAGAL: status menunggu_konfirmasi seharusnya tidak blocked, got %', v_status;
  END IF;
  RAISE NOTICE 'OK: status menunggu_konfirmasi tidak dihitung sebagai blokir';

  -- ===== Booking D: admin/HR tidak pernah diblokir (jika ada profil admin/hr) =====
  SELECT ur.user_id INTO v_admin FROM public.user_roles ur
  JOIN public.profiles p ON p.id = ur.user_id
  WHERE ur.role IN ('admin', 'hr') AND p.status = 'Active' AND p.account_status <> 'locked'
    AND COALESCE(p.departemen,'') NOT IN ('BOD','Komisaris')
  LIMIT 1;

  IF v_admin IS NULL THEN
    RAISE NOTICE 'Lewati uji admin/HR: tidak ada profil admin/hr yang memenuhi syarat ditemukan';
  ELSE
    INSERT INTO public.vehicle_bookings(vehicle_id, user_id, start_date, end_date, start_time, end_time, purpose, status, km_start, fuel_start, pickup_at)
    VALUES (v_vehicle_id, v_admin, CURRENT_DATE - 10, CURRENT_DATE - 5, '08:00', '17:00', 'Test booking D admin overdue', 'dipakai', 1000, 4, now())
    RETURNING id INTO v_booking_d;

    v_failed := false; v_errm := NULL;
    BEGIN
      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      INSERT INTO public.attendance(user_id, check_in_latitude, check_in_longitude, gps_validated, face_recognition_validated, status, notes)
      VALUES (v_admin, 0, 0, true, false, 'hadir', 'VEHICLE_BLOCK_TEST_ADMIN');
    EXCEPTION WHEN OTHERS THEN
      v_failed := true; v_errm := SQLERRM;
    END;
    RESET ROLE;
    IF v_failed THEN
      RAISE EXCEPTION 'TEST GAGAL: admin/HR seharusnya tidak pernah diblokir, tapi check-in ditolak: %', v_errm;
    END IF;
    RAISE NOTICE 'OK: admin/HR tidak diblokir walau punya booking overdue';
  END IF;

  RAISE EXCEPTION 'VEHICLE_BLOCK_TEST_PASSED';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM IN ('VEHICLE_BLOCK_TEST_PASSED', 'VEHICLE_BLOCK_TEST_SKIPPED') THEN
    RAISE NOTICE '%', SQLERRM;
  ELSE
    RAISE;
  END IF;
END $$;
