-- Migration 0046: PPh 21 final atas pesangon di Final Settlement — prompt 09 bagian A.
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0045 (butuh 0041 untuk policy_param_validate
-- dan 0043 untuk final_settlements.severance_detail). Idempoten.
--
-- Dasar: PP 68/2009 & PMK 16/PMK.03/2010 (tetap dirujuk PMK 168/2023): uang pesangon, UPMK, dan uang
-- penggantian hak yang dibayar sekaligus karena PHK dikenai PPh 21 FINAL, terpisah dari PPh 21 bulanan/TER.
--
-- Parameter berversi (Pusat Parameter, grup BPJS & pajak):
--   tax.severance_final_brackets    lapisan tarif progresif atas jumlah bruto (persen), jenis nilai baru tax_brackets
--   tax.severance_final_components  komponen settlement yang masuk dasar PPh final (up, upmk, uph, separation)
--
-- Isi:
--   1. Jenis nilai tax_brackets (+ validasi).
--   2. Parameter + nilai awal (berlaku 2026-12-21).
--   3. final_settlements.pph21_final_pesangon (rincian lapisan di severance_detail.tax).
--   4. Settlement yang sudah dibayar (status paid) tidak bisa diubah/dihapus.
-- Rumus di src/lib/severance.ts (calculateSeveranceFinalTax). Tidak mengubah payroll maupun settlement lama:
-- baris yang sudah ada mendapat pph21_final_pesangon = 0 dan tidak dihitung ulang.

-- =========================================================================
-- 1. Jenis nilai tax_brackets
-- =========================================================================
ALTER TABLE public.policy_parameter_definitions DROP CONSTRAINT IF EXISTS policy_parameter_definitions_value_kind_check;
ALTER TABLE public.policy_parameter_definitions ADD CONSTRAINT policy_parameter_definitions_value_kind_check
  CHECK (value_kind IN (
    'rupiah', 'integer', 'decimal', 'percent', 'boolean', 'integer_list', 'string_list',
    'region_amounts', 'grade_ranges', 'fine_tiers', 'severance_table', 'tenure_months', 'pay_schedule', 'tax_brackets'
  ));

-- (policy_param_validate: salinan 0041 + tax_brackets)
CREATE OR REPLACE FUNCTION public.policy_param_validate(
  p_kind text, p_value jsonb, p_min numeric, p_max numeric, p_allowed jsonb
) RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_item jsonb;
  v_key text;
  v_num numeric;
  v_prev numeric;
  v_seen text[] := ARRAY[]::text[];
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) = 'null' THEN
    RETURN 'NILAI_KOSONG';
  END IF;

  IF p_kind IN ('rupiah', 'integer', 'decimal', 'percent') THEN
    IF jsonb_typeof(p_value) <> 'number' THEN RETURN 'HARUS_ANGKA'; END IF;
    v_num := p_value::text::numeric;
    IF p_kind IN ('rupiah', 'integer') AND v_num <> trunc(v_num) THEN RETURN 'HARUS_BILANGAN_BULAT'; END IF;
    IF p_kind = 'percent' AND (v_num < 0 OR v_num > 100) THEN RETURN 'PERSEN_0_100'; END IF;
    IF v_num < COALESCE(p_min, 0) THEN RETURN 'DI_BAWAH_MINIMUM'; END IF;
    IF p_max IS NOT NULL AND v_num > p_max THEN RETURN 'DI_ATAS_MAKSIMUM'; END IF;
    RETURN NULL;
  END IF;

  IF p_kind = 'boolean' THEN
    RETURN CASE WHEN jsonb_typeof(p_value) = 'boolean' THEN NULL ELSE 'HARUS_YA_TIDAK' END;
  END IF;

  IF p_kind = 'integer_list' THEN
    IF jsonb_typeof(p_value) <> 'array' OR jsonb_array_length(p_value) = 0 THEN RETURN 'DAFTAR_KOSONG'; END IF;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_value) LOOP
      IF jsonb_typeof(v_item) <> 'number' THEN RETURN 'HARUS_ANGKA'; END IF;
      v_num := v_item::text::numeric;
      IF v_num <> trunc(v_num) THEN RETURN 'HARUS_BILANGAN_BULAT'; END IF;
      IF v_num < COALESCE(p_min, 0) THEN RETURN 'DI_BAWAH_MINIMUM'; END IF;
      IF p_max IS NOT NULL AND v_num > p_max THEN RETURN 'DI_ATAS_MAKSIMUM'; END IF;
      IF v_item::text = ANY (v_seen) THEN RETURN 'NILAI_GANDA'; END IF;
      v_seen := v_seen || v_item::text;
    END LOOP;
    RETURN NULL;
  END IF;

  IF p_kind = 'string_list' THEN
    IF jsonb_typeof(p_value) <> 'array' THEN RETURN 'HARUS_DAFTAR'; END IF;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_value) LOOP
      IF jsonb_typeof(v_item) <> 'string' THEN RETURN 'HARUS_TEKS'; END IF;
      IF p_allowed IS NOT NULL AND NOT (p_allowed @> jsonb_build_array(v_item)) THEN RETURN 'PILIHAN_TIDAK_DIKENAL'; END IF;
      IF v_item::text = ANY (v_seen) THEN RETURN 'NILAI_GANDA'; END IF;
      v_seen := v_seen || v_item::text;
    END LOOP;
    RETURN NULL;
  END IF;

  IF p_kind = 'region_amounts' THEN
    IF jsonb_typeof(p_value) <> 'object' OR p_value = '{}'::jsonb THEN RETURN 'DAFTAR_KOSONG'; END IF;
    FOR v_key, v_item IN SELECT * FROM jsonb_each(p_value) LOOP
      IF btrim(v_key) = '' THEN RETURN 'NAMA_WAJIB'; END IF;
      IF jsonb_typeof(v_item) <> 'number' THEN RETURN 'HARUS_ANGKA'; END IF;
      v_num := v_item::text::numeric;
      IF v_num <> round(v_num, 2) THEN RETURN 'MAKS_2_DESIMAL'; END IF;
      IF v_num <= 0 THEN RETURN 'DI_BAWAH_MINIMUM'; END IF;
    END LOOP;
    RETURN NULL;
  END IF;

  IF p_kind = 'grade_ranges' THEN
    IF jsonb_typeof(p_value) <> 'array' OR jsonb_array_length(p_value) = 0 THEN RETURN 'DAFTAR_KOSONG'; END IF;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_value) LOOP
      IF jsonb_typeof(v_item) <> 'object' OR btrim(COALESCE(v_item->>'grade', '')) = '' THEN RETURN 'NAMA_WAJIB'; END IF;
      IF jsonb_typeof(v_item->'min') <> 'number' OR jsonb_typeof(v_item->'mid') <> 'number'
         OR jsonb_typeof(v_item->'max') <> 'number' THEN RETURN 'HARUS_ANGKA'; END IF;
      IF (v_item->>'min')::numeric < 0 THEN RETURN 'DI_BAWAH_MINIMUM'; END IF;
      IF NOT ((v_item->>'min')::numeric <= (v_item->>'mid')::numeric
              AND (v_item->>'mid')::numeric <= (v_item->>'max')::numeric) THEN
        RETURN 'RENTANG_TIDAK_URUT';
      END IF;
      IF (v_item->>'grade') = ANY (v_seen) THEN RETURN 'NILAI_GANDA'; END IF;
      v_seen := v_seen || (v_item->>'grade');
    END LOOP;
    RETURN NULL;
  END IF;

  IF p_kind = 'fine_tiers' THEN
    IF jsonb_typeof(p_value) <> 'array' OR jsonb_array_length(p_value) = 0 THEN RETURN 'DAFTAR_KOSONG'; END IF;
    v_prev := 0;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_value) LOOP
      IF jsonb_typeof(v_item) <> 'object' OR jsonb_typeof(v_item->'from_occurrence') <> 'number'
         OR jsonb_typeof(v_item->'amount') <> 'number' THEN RETURN 'HARUS_ANGKA'; END IF;
      v_num := (v_item->>'from_occurrence')::numeric;
      IF v_num <> trunc(v_num) OR (v_item->>'amount')::numeric <> trunc((v_item->>'amount')::numeric) THEN
        RETURN 'HARUS_BILANGAN_BULAT';
      END IF;
      IF v_num < 1 OR (v_item->>'amount')::numeric < 0 THEN RETURN 'DI_BAWAH_MINIMUM'; END IF;
      IF v_num <= v_prev THEN RETURN 'RENTANG_TIDAK_URUT'; END IF;
      v_prev := v_num;
    END LOOP;
    RETURN NULL;
  END IF;

  IF p_kind = 'severance_table' THEN
    IF jsonb_typeof(p_value) <> 'object' OR p_value = '{}'::jsonb THEN RETURN 'DAFTAR_KOSONG'; END IF;
    FOR v_key, v_item IN SELECT * FROM jsonb_each(p_value) LOOP
      IF btrim(v_key) = '' THEN RETURN 'NAMA_WAJIB'; END IF;
      IF jsonb_typeof(v_item) <> 'object'
         OR jsonb_typeof(v_item->'pesangon') <> 'number'
         OR jsonb_typeof(v_item->'upmk') <> 'number'
         OR jsonb_typeof(v_item->'uang_pisah') <> 'number' THEN RETURN 'HARUS_ANGKA'; END IF;
      IF (v_item->>'pesangon')::numeric < 0 OR (v_item->>'upmk')::numeric < 0
         OR (v_item->>'uang_pisah')::numeric < 0 THEN RETURN 'DI_BAWAH_MINIMUM'; END IF;
    END LOOP;
    RETURN NULL;
  END IF;

  IF p_kind = 'tenure_months' THEN
    -- [{from_years, months}]: masa kerja >= from_years tahun penuh -> months bulan upah.
    IF jsonb_typeof(p_value) <> 'array' OR jsonb_array_length(p_value) = 0 THEN RETURN 'DAFTAR_KOSONG'; END IF;
    v_prev := -1;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_value) LOOP
      IF jsonb_typeof(v_item) <> 'object' OR jsonb_typeof(v_item->'from_years') <> 'number'
         OR jsonb_typeof(v_item->'months') <> 'number' THEN RETURN 'HARUS_ANGKA'; END IF;
      v_num := (v_item->>'from_years')::numeric;
      IF v_num <> trunc(v_num) THEN RETURN 'HARUS_BILANGAN_BULAT'; END IF;
      IF v_num < 0 OR (v_item->>'months')::numeric < 0 THEN RETURN 'DI_BAWAH_MINIMUM'; END IF;
      IF v_num <= v_prev THEN RETURN 'RENTANG_TIDAK_URUT'; END IF;
      v_prev := v_num;
    END LOOP;
    RETURN NULL;
  END IF;

  IF p_kind = 'pay_schedule' THEN
    -- [{from_month, to_month|null, percent}]: bulan ke-from..to sejak tanggal mulai dibayar percent%.
    -- Urut naik tanpa tumpang tindih; to_month null (seterusnya) hanya boleh di baris terakhir.
    IF jsonb_typeof(p_value) <> 'array' OR jsonb_array_length(p_value) = 0 THEN RETURN 'DAFTAR_KOSONG'; END IF;
    v_prev := 0;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_value) LOOP
      IF v_prev IS NULL THEN RETURN 'RENTANG_TIDAK_URUT'; END IF; -- baris setelah "seterusnya"
      IF jsonb_typeof(v_item) <> 'object' OR jsonb_typeof(v_item->'from_month') <> 'number'
         OR jsonb_typeof(v_item->'percent') <> 'number'
         OR jsonb_typeof(COALESCE(v_item->'to_month', 'null'::jsonb)) NOT IN ('number', 'null') THEN RETURN 'HARUS_ANGKA'; END IF;
      v_num := (v_item->>'from_month')::numeric;
      IF v_num <> trunc(v_num) OR (jsonb_typeof(v_item->'to_month') = 'number'
         AND (v_item->>'to_month')::numeric <> trunc((v_item->>'to_month')::numeric)) THEN RETURN 'HARUS_BILANGAN_BULAT'; END IF;
      IF v_num < 1 THEN RETURN 'DI_BAWAH_MINIMUM'; END IF;
      IF (v_item->>'percent')::numeric < 0 OR (v_item->>'percent')::numeric > 100 THEN RETURN 'PERSEN_0_100'; END IF;
      IF v_num <= v_prev THEN RETURN 'RENTANG_TIDAK_URUT'; END IF;
      IF jsonb_typeof(v_item->'to_month') = 'number' THEN
        IF (v_item->>'to_month')::numeric < v_num THEN RETURN 'RENTANG_TIDAK_URUT'; END IF;
        v_prev := (v_item->>'to_month')::numeric;
      ELSE
        v_prev := NULL;
      END IF;
    END LOOP;
    RETURN NULL;
  END IF;

  IF p_kind = 'tax_brackets' THEN
    -- [{up_to|null, rate}]: lapisan tarif progresif. up_to naik; null (seterusnya) wajib dan hanya di baris terakhir.
    IF jsonb_typeof(p_value) <> 'array' OR jsonb_array_length(p_value) = 0 THEN RETURN 'DAFTAR_KOSONG'; END IF;
    v_prev := 0;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_value) LOOP
      IF v_prev IS NULL THEN RETURN 'RENTANG_TIDAK_URUT'; END IF; -- baris setelah "seterusnya"
      IF jsonb_typeof(v_item) <> 'object' OR jsonb_typeof(v_item->'rate') <> 'number'
         OR jsonb_typeof(COALESCE(v_item->'up_to', 'null'::jsonb)) NOT IN ('number', 'null') THEN RETURN 'HARUS_ANGKA'; END IF;
      IF jsonb_typeof(v_item->'up_to') = 'number'
         AND (v_item->>'up_to')::numeric <> trunc((v_item->>'up_to')::numeric) THEN RETURN 'HARUS_BILANGAN_BULAT'; END IF;
      IF (v_item->>'rate')::numeric < 0 OR (v_item->>'rate')::numeric > 100 THEN RETURN 'PERSEN_0_100'; END IF;
      IF jsonb_typeof(v_item->'up_to') = 'number' THEN
        IF (v_item->>'up_to')::numeric <= v_prev THEN RETURN 'RENTANG_TIDAK_URUT'; END IF;
        v_prev := (v_item->>'up_to')::numeric;
      ELSE
        v_prev := NULL;
      END IF;
    END LOOP;
    RETURN CASE WHEN v_prev IS NULL THEN NULL ELSE 'LAPISAN_TERAKHIR_TANPA_BATAS' END;
  END IF;

  RETURN 'JENIS_TIDAK_DIKENAL';
END;
$$;

-- =========================================================================
-- 2. Parameter
-- =========================================================================
INSERT INTO public.policy_parameter_definitions
  (key, group_key, value_kind, min_value, max_value, allowed_values, required_from, is_public, display_order)
VALUES
  ('tax.severance_final_brackets',   'bpjs_tax', 'tax_brackets', NULL, NULL, NULL, NULL, false, 10),
  ('tax.severance_final_components', 'bpjs_tax', 'string_list',  NULL, NULL, '["up","upmk","uph","separation"]'::jsonb, NULL, false, 20)
ON CONFLICT (key) DO UPDATE SET
  group_key = EXCLUDED.group_key, value_kind = EXCLUDED.value_kind, min_value = EXCLUDED.min_value,
  max_value = EXCLUDED.max_value, allowed_values = EXCLUDED.allowed_values,
  required_from = EXCLUDED.required_from, is_public = EXCLUDED.is_public, display_order = EXCLUDED.display_order;

DO $$
DECLARE
  v_note text := 'PP 68/2009 & PMK 16/PMK.03/2010 (dirujuk PMK 168/2023) — versi awal dari migrasi 0046, mohon dikonfirmasi konsultan pajak';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'tax.severance_final_brackets') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('tax.severance_final_brackets',
       '[{"up_to": 50000000, "rate": 0}, {"up_to": 100000000, "rate": 5}, {"up_to": 500000000, "rate": 15}, {"up_to": null, "rate": 25}]'::jsonb,
       DATE '2026-12-21', v_note);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'tax.severance_final_components') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('tax.severance_final_components', '["up", "upmk", "uph", "separation"]'::jsonb, DATE '2026-12-21', v_note);
  END IF;
END $$;

-- =========================================================================
-- 3. PPh 21 final di final settlement
-- =========================================================================
ALTER TABLE public.final_settlements ADD COLUMN IF NOT EXISTS pph21_final_pesangon numeric NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.final_settlements.pph21_final_pesangon IS
  'PPh 21 final atas pesangon/UPMK/UPH (PP 68/2009). net_amount = pesangon_amount (bruto) − pph21_final_pesangon − loan_payoff. Rincian lapisan di severance_detail.tax. Tidak masuk bruto payroll/TER/1721-A1.';

-- =========================================================================
-- 4. Settlement yang sudah dibayar terkunci
-- =========================================================================
CREATE OR REPLACE FUNCTION public.guard_paid_final_settlement()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF OLD.status = 'paid' THEN
    RAISE EXCEPTION 'SETTLEMENT_SUDAH_DIBAYAR: final settlement yang sudah dibayar tidak bisa diubah';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END; $function$;
REVOKE ALL ON FUNCTION public.guard_paid_final_settlement() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_paid_final_settlement ON public.final_settlements;
CREATE TRIGGER guard_paid_final_settlement
BEFORE UPDATE OR DELETE ON public.final_settlements
FOR EACH ROW EXECUTE FUNCTION public.guard_paid_final_settlement();
