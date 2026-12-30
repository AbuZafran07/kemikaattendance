-- Migration 0044: batas jam lembur hari istirahat/libur (UU 27/2026) — prompt 08 bagian E.
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0043. Idempoten.
--
-- Parameter berversi (Pusat Parameter, grup baru "overtime"):
--   overtime.max_hours_holiday  jam lembur maksimal pada hari istirahat mingguan / libur nasional untuk
--                               minggu kerja 5 hari (12). Minggu kerja 6 hari memakai nilai ini − 1 (11).
-- Berlaku sejak uu27_effective_from (2026-10-28). Periode sebelum tanggal itu tidak punya nilai, sehingga
-- perhitungan lama tidak dibatasi. Validasi ada di calculateOvertimePayPP35 & form pengajuan lembur.
-- Cuti bersama tetap dihitung hari kerja biasa (overtimeDayType di src/lib/holidays.ts).
-- Tidak mengubah payroll yang sudah final.

INSERT INTO public.policy_parameter_definitions
  (key, group_key, value_kind, min_value, max_value, allowed_values, required_from, is_public, display_order)
VALUES
  ('overtime.max_hours_holiday', 'overtime', 'integer', 1, 24, NULL, NULL, true, 10)
ON CONFLICT (key) DO UPDATE SET
  group_key = EXCLUDED.group_key, value_kind = EXCLUDED.value_kind, min_value = EXCLUDED.min_value,
  max_value = EXCLUDED.max_value, allowed_values = EXCLUDED.allowed_values,
  required_from = EXCLUDED.required_from, is_public = EXCLUDED.is_public, display_order = EXCLUDED.display_order;

DO $$
DECLARE
  v_from date := COALESCE(
    (SELECT (value->>'uu27_effective_from')::date FROM public.system_settings WHERE key = 'policy_parameters_config'),
    DATE '2026-10-28');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'overtime.max_hours_holiday') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('overtime.max_hours_holiday', '12'::jsonb, v_from,
       'UU 27/2026 — 5 hari kerja maks 12 jam, 6 hari kerja maks 11 jam; versi awal dari migrasi 0044, mohon diperiksa HR');
  END IF;
END $$;
