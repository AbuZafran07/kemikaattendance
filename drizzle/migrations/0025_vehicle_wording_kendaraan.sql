-- Migration 0025: samakan istilah "mobil" -> "kendaraan" pada teks notifikasi dan pesan error
-- fungsi modul Kendaraan (agar mencakup motor). HANYA mengganti teks; logika tidak berubah.
-- Kode error 'MOBIL_DIBLOKIR_SERVIS' (huruf besar) sengaja tidak disentuh karena dicocokkan
-- oleh aplikasi (src/lib/vehicleBooking.ts). CREATE OR REPLACE mempertahankan GRANT yang ada.
-- Notifikasi lama yang sudah tersimpan tidak diubah.

DO $$
DECLARE
  v_fn  text;
  v_oid oid;
  v_def text;
  v_new text;
  v_fns text[] := ARRAY[
    'vehicle_approve','vehicle_cancel','vehicle_confirm_return','vehicle_due_reminders',
    'vehicle_pickup','vehicle_reject','vehicle_request_booking','vehicle_return'
  ];
BEGIN
  FOREACH v_fn IN ARRAY v_fns LOOP
    SELECT p.oid INTO v_oid
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = v_fn;
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'Fungsi public.% tidak ditemukan - berhenti untuk ditinjau', v_fn;
    END IF;

    v_def := pg_get_functiondef(v_oid);
    -- case-sensitive: hanya "mobil" dan "Mobil"; "MOBIL_..." (kode error) tidak terpengaruh
    v_new := replace(replace(v_def, 'mobil', 'kendaraan'), 'Mobil', 'Kendaraan');

    IF v_new <> v_def THEN
      EXECUTE v_new;
    END IF;

    -- verifikasi: tidak ada sisa teks "mobil"/"Mobil" dan kode error tetap ada
    v_def := pg_get_functiondef(v_oid);
    IF v_def ~ '(mobil|Mobil)' THEN
      RAISE EXCEPTION 'Masih ada kata mobil di public.% - berhenti untuk ditinjau', v_fn;
    END IF;
  END LOOP;

  IF pg_get_functiondef('public.vehicle_request_booking'::regproc) NOT LIKE '%MOBIL_DIBLOKIR_SERVIS%' THEN
    RAISE EXCEPTION 'Kode error MOBIL_DIBLOKIR_SERVIS hilang - berhenti untuk ditinjau';
  END IF;
END $$;
