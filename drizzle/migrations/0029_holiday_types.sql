-- Migration 0029: jenis hari libur (libur nasional vs cuti bersama), prompt 03/07 bagian C.
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0028. Idempoten.
--
-- Daftar libur tetap satu: system_settings.overtime_policy.holidays, dibaca oleh
-- split_leave_days_by_year (hari cuti), attendance-end-of-day-check (notifikasi absen),
-- dan kode aplikasi (lembur, laporan). Setiap elemen kini punya "type":
--   libur_nasional | cuti_bersama.
-- Kedua jenis sama-sama bukan hari kerja, jadi split_leave_days_by_year (mengecualikan
-- SEMUA tanggal di daftar) tidak perlu diubah. Cuti bersama tidak memotong cuti tahunan
-- (UU 27/2026 Ps 118 ayat 6): tidak ada logika yang membuat cuti tahunan untuk tanggal itu.
-- Tarif lembur hari libur hanya untuk libur_nasional (diatur di kode aplikasi).

-- Data lama tanpa jenis = libur nasional (perilaku 2026 tidak berubah).
UPDATE public.system_settings s
   SET value = jsonb_set(s.value, '{holidays}', (
         SELECT COALESCE(jsonb_agg(
                  CASE WHEN h ? 'type' AND h->>'type' IN ('libur_nasional', 'cuti_bersama') THEN h
                       ELSE h || '{"type": "libur_nasional"}'::jsonb END
                  ORDER BY ord), '[]'::jsonb)
           FROM jsonb_array_elements(s.value -> 'holidays') WITH ORDINALITY AS t(h, ord)))
 WHERE s.key = 'overtime_policy'
   AND jsonb_typeof(s.value -> 'holidays') = 'array'
   AND EXISTS (
     SELECT 1 FROM jsonb_array_elements(s.value -> 'holidays') h
      WHERE NOT (h ? 'type') OR h->>'type' NOT IN ('libur_nasional', 'cuti_bersama'));

COMMENT ON FUNCTION public.split_leave_days_by_year(date, date) IS
  'Hari cuti per tahun: Senin–Jumat di luar overtime_policy.holidays (libur nasional DAN cuti bersama). Cuti bersama tidak memotong cuti tahunan.';
