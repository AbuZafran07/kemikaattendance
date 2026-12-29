-- Migration 0036: Grade, UMK, dan peringatan skala upah (prompt 06/07 bagian K).
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0035. Idempoten.
--
-- UMK dan rentang grade disimpan sebagai parameter berversi (prompt 01), bukan tabel terpisah:
--   wage.umk_by_region  {"Kota Tangerang": 5750389.31}
--   wage.grade_ranges   [{grade, min, mid, max}, ...] G1–G6
-- Keduanya non-publik (hanya admin/HR). Karyawan membaca grade-nya sendiri lewat get_my_wage_grade().
--
-- Isi:
--   1. policy_param_validate: nominal per wilayah boleh 2 desimal (UMK berupa rupiah + sen).
--   2. Nilai 2027 (UMK Kota Tangerang & G1–G6), hanya bila belum ada versi yang mencakup tanggal berlaku.
--   3. profiles.wage_grade (G1–G6; Direksi/Komisaris kosong).
--   4. Kebijakan "Users can update their own profile": tambah wage_grade, probation_end_date, dan
--      kolom kontrak (karyawan tidak bisa mengubahnya sendiri).
--   5. profile_wage_changes: log perubahan gaji pokok & tunjangan tetap (untuk peringatan "turun").
--   6. get_my_wage_grade(): grade & rentang milik karyawan sendiri (pemberitahuan skala upah).

-- =========================================================================
-- 1. Validasi: nominal wilayah boleh 2 desimal (selain itu sama dengan 0027)
-- =========================================================================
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

  RETURN 'JENIS_TIDAK_DIKENAL';
END;
$$;


-- =========================================================================
-- 2. Nilai 2027
-- =========================================================================
DO $$
DECLARE
  v_from date := COALESCE(
    (SELECT (value->>'pp2027_effective_from')::date FROM public.system_settings WHERE key = 'policy_parameters_config'),
    DATE '2026-12-21');
  v_note text := 'UMK Kota Tangerang 2027 & skala upah G1–G6 (PP 2027–2029) — versi awal dari migrasi 0036';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'wage.umk_by_region'
                  AND effective_from <= v_from AND (effective_until IS NULL OR effective_until >= v_from))
     AND NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'wage.umk_by_region' AND effective_from > v_from) THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note)
    VALUES ('wage.umk_by_region', '{"Kota Tangerang": 5750389.31}'::jsonb, v_from, v_note);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'wage.grade_ranges'
                  AND effective_from <= v_from AND (effective_until IS NULL OR effective_until >= v_from))
     AND NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'wage.grade_ranges' AND effective_from > v_from) THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note)
    VALUES ('wage.grade_ranges', '[
      {"grade": "G1", "min": 5751000,  "mid": 6326000,  "max": 6901000},
      {"grade": "G2", "min": 5923000,  "mid": 6664000,  "max": 7404000},
      {"grade": "G3", "min": 6326000,  "mid": 7275000,  "max": 8224000},
      {"grade": "G4", "min": 7188000,  "mid": 8446000,  "max": 9704000},
      {"grade": "G5", "min": 8339000,  "mid": 10007000, "max": 11675000},
      {"grade": "G6", "min": 11501000, "mid": 14377000, "max": 17252000}
    ]'::jsonb, v_from, v_note);
  END IF;
END $$;

-- =========================================================================
-- 3. Grade per karyawan
-- =========================================================================
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS wage_grade text;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_wage_grade_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_wage_grade_check
  CHECK (wage_grade IS NULL OR (btrim(wage_grade) <> '' AND length(wage_grade) <= 20));
COMMENT ON COLUMN public.profiles.wage_grade IS
  'Kode grade skala upah (wage.grade_ranges), mis. G1–G6. NULL untuk Direksi/Komisaris atau belum ditetapkan.';

-- =========================================================================
-- 4. Karyawan tidak boleh mengubah kolom HR di profilnya sendiri
--    (sama dengan 0028 + wage_grade, probation_end_date, kolom kontrak)
-- =========================================================================
DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
CREATE POLICY "Users can update their own profile" ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (
    auth.uid() = id
    AND NOT (basic_salary IS DISTINCT FROM (SELECT p.basic_salary FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (tunjangan_jabatan IS DISTINCT FROM (SELECT p.tunjangan_jabatan FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (tunjangan_komunikasi IS DISTINCT FROM (SELECT p.tunjangan_komunikasi FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (tunjangan_operasional IS DISTINCT FROM (SELECT p.tunjangan_operasional FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (tunjangan_kehadiran_tetap IS DISTINCT FROM (SELECT p.tunjangan_kehadiran_tetap FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (ptkp_status IS DISTINCT FROM (SELECT p.ptkp_status FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (jabatan IS DISTINCT FROM (SELECT p.jabatan FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (departemen IS DISTINCT FROM (SELECT p.departemen FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (nik IS DISTINCT FROM (SELECT p.nik FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (status IS DISTINCT FROM (SELECT p.status FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (contract_type IS DISTINCT FROM (SELECT p.contract_type FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (contract_number IS DISTINCT FROM (SELECT p.contract_number FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (contract_start_date IS DISTINCT FROM (SELECT p.contract_start_date FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (contract_end_date IS DISTINCT FROM (SELECT p.contract_end_date FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (probation_end_date IS DISTINCT FROM (SELECT p.probation_end_date FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (wage_grade IS DISTINCT FROM (SELECT p.wage_grade FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (join_date IS DISTINCT FROM (SELECT p.join_date FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (resign_date IS DISTINCT FROM (SELECT p.resign_date FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (annual_leave_quota IS DISTINCT FROM (SELECT p.annual_leave_quota FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (remaining_leave IS DISTINCT FROM (SELECT p.remaining_leave FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (bpjs_kesehatan_enabled IS DISTINCT FROM (SELECT p.bpjs_kesehatan_enabled FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (bpjs_ketenagakerjaan_enabled IS DISTINCT FROM (SELECT p.bpjs_ketenagakerjaan_enabled FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (work_type IS DISTINCT FROM (SELECT p.work_type FROM public.profiles p WHERE p.id = auth.uid()))
    AND NOT (email IS DISTINCT FROM (SELECT p.email FROM public.profiles p WHERE p.id = auth.uid()))
  );

-- =========================================================================
-- 5. Log perubahan upah (gaji pokok & tunjangan tetap)
-- =========================================================================
CREATE TABLE IF NOT EXISTS public.profile_wage_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  field text NOT NULL CHECK (field IN ('basic_salary', 'tunjangan_jabatan', 'tunjangan_operasional', 'tunjangan_kehadiran_tetap')),
  old_value numeric,
  new_value numeric,
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_profile_wage_changes_employee ON public.profile_wage_changes (employee_id, changed_at DESC);
ALTER TABLE public.profile_wage_changes ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON public.profile_wage_changes FROM authenticated, anon;
GRANT SELECT ON public.profile_wage_changes TO authenticated;
GRANT ALL ON public.profile_wage_changes TO service_role;
DROP POLICY IF EXISTS "Admin/HR read wage changes" ON public.profile_wage_changes;
CREATE POLICY "Admin/HR read wage changes" ON public.profile_wage_changes
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'hr'::public.app_role));

CREATE OR REPLACE FUNCTION public.log_profile_wage_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profile_wage_changes (employee_id, field, old_value, new_value, changed_by)
  SELECT NEW.id, c.field, c.old_value, c.new_value, auth.uid()
    FROM (VALUES
      ('basic_salary', OLD.basic_salary::numeric, NEW.basic_salary::numeric),
      ('tunjangan_jabatan', OLD.tunjangan_jabatan::numeric, NEW.tunjangan_jabatan::numeric),
      ('tunjangan_operasional', OLD.tunjangan_operasional::numeric, NEW.tunjangan_operasional::numeric),
      ('tunjangan_kehadiran_tetap', OLD.tunjangan_kehadiran_tetap::numeric, NEW.tunjangan_kehadiran_tetap::numeric)
    ) AS c(field, old_value, new_value)
   WHERE c.old_value IS DISTINCT FROM c.new_value;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.log_profile_wage_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_log_profile_wage_change ON public.profiles;
CREATE TRIGGER trg_log_profile_wage_change
AFTER UPDATE OF basic_salary, tunjangan_jabatan, tunjangan_operasional, tunjangan_kehadiran_tetap ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.log_profile_wage_change();

-- =========================================================================
-- 6. Grade milik sendiri (pemberitahuan skala upah perorangan)
--    Mengembalikan NULL bila belum ada grade, grade tidak dikenal, atau akun super admin.
-- =========================================================================
CREATE OR REPLACE FUNCTION public.get_my_wage_grade()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_grade text;
  v_row jsonb;
  v_from date;
BEGIN
  IF v_uid IS NULL OR public.is_admin_account(v_uid) THEN RETURN NULL; END IF;
  SELECT wage_grade INTO v_grade FROM public.profiles WHERE id = v_uid;
  IF v_grade IS NULL THEN RETURN NULL; END IF;

  SELECT r, p.effective_from INTO v_row, v_from
    FROM public.policy_parameters p, jsonb_array_elements(p.value) r
   WHERE p.key = 'wage.grade_ranges'
     AND p.effective_from <= v_today AND (p.effective_until IS NULL OR p.effective_until >= v_today)
     AND jsonb_typeof(p.value) = 'array'
     AND r->>'grade' = v_grade
   ORDER BY p.effective_from DESC
   LIMIT 1;
  IF v_row IS NULL THEN
    RETURN jsonb_build_object('grade', v_grade);
  END IF;
  RETURN jsonb_build_object('grade', v_grade, 'min', v_row->'min', 'max', v_row->'max', 'effective_from', v_from);
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_wage_grade() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_wage_grade() TO authenticated;
