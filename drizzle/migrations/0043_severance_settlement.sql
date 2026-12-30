-- Migration 0043: pesangon otomatis di Final Settlement (UU 27/2026 Ps 232–249) — prompt 08 bagian D.
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0042 (butuh 0037 untuk jenis nilai tenure_months). Idempoten.
--
-- Parameter berversi (Pusat Parameter), tidak di-hard-code:
--   compensation.separation_pay_table           uang pisah: masa kerja >= N tahun -> N bulan upah tetap
--                                               (PP Kemika 2027–2029 Pasal 35 ayat 3; UU 27/2026 Ps 233 ayat 2:
--                                               paling sedikit 1 bulan). Dipakai untuk mengundurkan diri (1×)
--                                               dan mangkir 5 hari (Pasal 34).
--   compensation.separation_pay_absent_percent  persentase uang pisah untuk PHK karena mangkir 5 hari (50)
-- Pengali UP/UPMK per alasan PHK tetap dari compensation.severance_table (0027/0037), tabel bulan dari
-- compensation.severance_pesangon_months & compensation.severance_upmk_months (0037).
--
-- Isi:
--   1. Parameter + nilai awal.
--   2. final_settlements.severance_reason & severance_detail (rincian UP, UPMK, UPH, uang pisah, koreksi HR).
-- Rumus ada di src/lib/severance.ts. Koreksi nominal oleh HR wajib alasan (catatan settlement +
-- approval_audit_logs). Tidak mengubah payroll.

-- =========================================================================
-- 1. Parameter
-- =========================================================================
INSERT INTO public.policy_parameter_definitions
  (key, group_key, value_kind, min_value, max_value, allowed_values, required_from, is_public, display_order)
VALUES
  ('compensation.separation_pay_table',          'compensation', 'tenure_months', NULL, NULL, NULL, NULL, false, 50),
  ('compensation.separation_pay_absent_percent', 'compensation', 'percent',       0,    100,  NULL, NULL, false, 60)
ON CONFLICT (key) DO UPDATE SET
  group_key = EXCLUDED.group_key, value_kind = EXCLUDED.value_kind, min_value = EXCLUDED.min_value,
  max_value = EXCLUDED.max_value, allowed_values = EXCLUDED.allowed_values,
  required_from = EXCLUDED.required_from, is_public = EXCLUDED.is_public, display_order = EXCLUDED.display_order;

DO $$
DECLARE
  v_from date := COALESCE(
    (SELECT (value->>'pp2027_effective_from')::date FROM public.system_settings WHERE key = 'policy_parameters_config'),
    DATE '2026-12-21');
  v_note text := 'PP Kemika 2027–2029 Pasal 34–35 & UU 27/2026 Ps 233 — versi awal dari migrasi 0043, mohon diperiksa HR';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'compensation.separation_pay_table') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('compensation.separation_pay_table',
       '[{"from_years": 0, "months": 1}, {"from_years": 6, "months": 1.5}, {"from_years": 9, "months": 2}]'::jsonb,
       v_from, v_note);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'compensation.separation_pay_absent_percent') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('compensation.separation_pay_absent_percent', '50'::jsonb, v_from, v_note);
  END IF;
END $$;

-- =========================================================================
-- 2. Rincian di final settlement
-- =========================================================================
ALTER TABLE public.final_settlements ADD COLUMN IF NOT EXISTS severance_reason text;
ALTER TABLE public.final_settlements ADD COLUMN IF NOT EXISTS severance_detail jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN public.final_settlements.severance_reason IS
  'Alasan PHK (kunci compensation.severance_table) atau "Mengundurkan diri" / "Mangkir 5 hari berturut-turut".';
COMMENT ON COLUMN public.final_settlements.severance_detail IS
  'Rincian rekomendasi sistem: UP, UPMK, UPH, uang pisah, rumus, nominal akhir, alasan koreksi HR (src/lib/severance.ts).';

-- =========================================================================
-- 3. Jejak koreksi nominal pesangon oleh HR (admin sudah boleh insert sejak awal)
-- =========================================================================
DROP POLICY IF EXISTS "HR can insert final settlement audit logs" ON public.approval_audit_logs;
CREATE POLICY "HR can insert final settlement audit logs"
  ON public.approval_audit_logs FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(auth.uid(), 'hr'::public.app_role)
    AND request_type = 'final_settlement'
    AND performed_by = auth.uid()
  );
