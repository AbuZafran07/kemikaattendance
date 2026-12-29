-- 0037 — Cadangan pesangon & UPMK (prompt 06/07 bagian M).
-- Idempoten: aman dijalankan ulang. Jalankan SETELAH 0036.
--
--   1. Jenis nilai baru 'tenure_months' (masa kerja >= N tahun -> N bulan upah):
--      CHECK value_kind + policy_param_validate (salinan 0036 + cabang tenure_months).
--   2. Definisi compensation.severance_pesangon_months & compensation.severance_upmk_months.
--   3. Nilai awal (bila belum ada versi sama sekali), berlaku mulai pp2027_effective_from:
--      - tabel bulan upah pesangon & UPMK (PP 35/2021 Pasal 40 ayat 2 & 3);
--      - compensation.severance_table: pengali per alasan PHK (PP 35/2021).
--      HR wajib memeriksa ulang nilai ini di Pusat Pengaturan Parameter.
-- Tidak ada perubahan pada payroll; laporan cadangan hanya membaca data.

-- =========================================================================
-- 1. Jenis nilai tenure_months
-- =========================================================================
ALTER TABLE public.policy_parameter_definitions DROP CONSTRAINT IF EXISTS policy_parameter_definitions_value_kind_check;
ALTER TABLE public.policy_parameter_definitions ADD CONSTRAINT policy_parameter_definitions_value_kind_check
  CHECK (value_kind IN (
    'rupiah', 'integer', 'decimal', 'percent', 'boolean', 'integer_list', 'string_list',
    'region_amounts', 'grade_ranges', 'fine_tiers', 'severance_table', 'tenure_months'
  ));

-- (policy_param_validate: salinan 0036 + tenure_months)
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

  RETURN 'JENIS_TIDAK_DIKENAL';
END;
$$;

-- =========================================================================
-- 2. Definisi parameter
-- =========================================================================
INSERT INTO public.policy_parameter_definitions
  (key, group_key, value_kind, min_value, max_value, allowed_values, required_from, is_public, display_order)
VALUES
  ('compensation.severance_pesangon_months', 'compensation', 'tenure_months', NULL, NULL, NULL, NULL, false, 30),
  ('compensation.severance_upmk_months',     'compensation', 'tenure_months', NULL, NULL, NULL, NULL, false, 40)
ON CONFLICT (key) DO UPDATE SET
  group_key = EXCLUDED.group_key,
  value_kind = EXCLUDED.value_kind,
  min_value = EXCLUDED.min_value,
  max_value = EXCLUDED.max_value,
  allowed_values = EXCLUDED.allowed_values,
  required_from = EXCLUDED.required_from,
  is_public = EXCLUDED.is_public,
  display_order = EXCLUDED.display_order;

-- =========================================================================
-- 3. Nilai awal (hanya bila parameter belum pernah diisi)
-- =========================================================================
DO $$
DECLARE
  v_from date := COALESCE(
    (SELECT (value->>'pp2027_effective_from')::date FROM public.system_settings WHERE key = 'policy_parameters_config'),
    DATE '2026-12-21');
  v_note text := 'PP 35/2021 (Pasal 40 & pengali per alasan PHK) — versi awal dari migrasi 0037, mohon diperiksa HR';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'compensation.severance_pesangon_months') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('compensation.severance_pesangon_months', '[
        {"from_years": 0, "months": 1}, {"from_years": 1, "months": 2}, {"from_years": 2, "months": 3},
        {"from_years": 3, "months": 4}, {"from_years": 4, "months": 5}, {"from_years": 5, "months": 6},
        {"from_years": 6, "months": 7}, {"from_years": 7, "months": 8}, {"from_years": 8, "months": 9}
      ]'::jsonb, v_from, v_note);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'compensation.severance_upmk_months') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('compensation.severance_upmk_months', '[
        {"from_years": 3, "months": 2}, {"from_years": 6, "months": 3}, {"from_years": 9, "months": 4},
        {"from_years": 12, "months": 5}, {"from_years": 15, "months": 6}, {"from_years": 18, "months": 7},
        {"from_years": 21, "months": 8}, {"from_years": 24, "months": 10}
      ]'::jsonb, v_from, v_note);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'compensation.severance_table') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('compensation.severance_table', '{
        "Dasar cadangan (Pasal 40)":                         {"pesangon": 1,    "upmk": 1, "uang_pisah": 0},
        "Efisiensi karena perusahaan merugi":                {"pesangon": 0.5,  "upmk": 1, "uang_pisah": 0},
        "Efisiensi untuk mencegah kerugian":                 {"pesangon": 1,    "upmk": 1, "uang_pisah": 0},
        "Perusahaan tutup karena merugi / pailit":           {"pesangon": 0.5,  "upmk": 1, "uang_pisah": 0},
        "Pensiun":                                           {"pesangon": 1.75, "upmk": 1, "uang_pisah": 0},
        "Meninggal dunia":                                   {"pesangon": 2,    "upmk": 1, "uang_pisah": 0},
        "Sakit berkepanjangan / cacat akibat kecelakaan kerja": {"pesangon": 2, "upmk": 1, "uang_pisah": 0},
        "Mengundurkan diri":                                 {"pesangon": 0,    "upmk": 0, "uang_pisah": 0}
      }'::jsonb, v_from, v_note);
  END IF;
END $$;
