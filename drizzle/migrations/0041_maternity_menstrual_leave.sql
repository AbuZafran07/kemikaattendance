-- Migration 0041: cuti melahirkan, istirahat keguguran, istirahat haid (UU 27/2026 Ps 120–124,
-- UU 4/2024 KIA) — prompt 08 bagian B.
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0040. Idempoten.
--
-- Parameter berversi (Pusat Parameter), tidak di-hard-code:
--   leave.maternity_months            cuti melahirkan dasar, bulan kalender (3)
--   leave.maternity_extension_months  perpanjangan bila kondisi khusus, wajib surat dokter (3)
--   leave.maternity_pay_schedule      persentase upah per bulan ke-n sejak mulai cuti melahirkan
--                                     ([1–4: 100%, 5–6: 75%]); dipakai payroll (Payroll.tsx)
--   leave.miscarriage_days            istirahat keguguran default, hari kalender (45)
--   leave.menstrual_days              istirahat haid maks per siklus (2)
--
-- Isi:
--   1. profiles.gender (L/P). Jenis cuti di bagian ini hanya untuk gender = 'P'.
--   2. Jenis nilai baru 'pay_schedule' (CHECK value_kind + policy_param_validate salinan 0037 + cabang baru).
--   3. Parameter + nilai awal.
--   4. leave_requests.maternity_parent_id (perpanjangan cuti melahirkan = pengajuan lanjutan).
--   5. Validasi pengajuan. Semua jenis ini hari kalender, tidak memotong cuti tahunan, tidak mangkir.
--   6. Kolom payroll potongan_cuti_melahirkan, hari_cuti_melahirkan_75, cuti_melahirkan_detail
--      (mengurangi bruto seperti mangkir; BPJS tetap dari upah tetap penuh).

-- =========================================================================
-- 1. Jenis kelamin
-- =========================================================================
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS gender text;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_gender_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_gender_check CHECK (gender IS NULL OR gender IN ('L', 'P'));
COMMENT ON COLUMN public.profiles.gender IS 'L = laki-laki, P = perempuan. Cuti melahirkan/keguguran/haid hanya untuk P.';

-- Kebijakan 0036 + gender: karyawan tidak bisa mengubah jenis kelaminnya sendiri (menentukan jenis cuti).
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
    AND NOT (gender IS DISTINCT FROM (SELECT p.gender FROM public.profiles p WHERE p.id = auth.uid()))
  );

-- =========================================================================
-- 2. Jenis nilai pay_schedule
-- =========================================================================
ALTER TABLE public.policy_parameter_definitions DROP CONSTRAINT IF EXISTS policy_parameter_definitions_value_kind_check;
ALTER TABLE public.policy_parameter_definitions ADD CONSTRAINT policy_parameter_definitions_value_kind_check
  CHECK (value_kind IN (
    'rupiah', 'integer', 'decimal', 'percent', 'boolean', 'integer_list', 'string_list',
    'region_amounts', 'grade_ranges', 'fine_tiers', 'severance_table', 'tenure_months', 'pay_schedule'
  ));

-- (policy_param_validate: salinan 0037 + pay_schedule)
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

  RETURN 'JENIS_TIDAK_DIKENAL';
END;
$$;
-- =========================================================================
-- 3. Parameter
-- =========================================================================
INSERT INTO public.policy_parameter_definitions
  (key, group_key, value_kind, min_value, max_value, allowed_values, required_from, is_public, display_order)
VALUES
  ('leave.maternity_months',           'leave', 'integer',      1, 12,  NULL, NULL, true, 110),
  ('leave.maternity_extension_months', 'leave', 'integer',      0, 12,  NULL, NULL, true, 120),
  ('leave.maternity_pay_schedule',     'leave', 'pay_schedule', NULL, NULL, NULL, NULL, true, 130),
  ('leave.miscarriage_days',           'leave', 'integer',      1, 180, NULL, NULL, true, 140),
  ('leave.menstrual_days',             'leave', 'integer',      0, 5,   NULL, NULL, true, 150)
ON CONFLICT (key) DO UPDATE SET
  group_key = EXCLUDED.group_key, value_kind = EXCLUDED.value_kind, min_value = EXCLUDED.min_value,
  max_value = EXCLUDED.max_value, allowed_values = EXCLUDED.allowed_values,
  required_from = EXCLUDED.required_from, is_public = EXCLUDED.is_public, display_order = EXCLUDED.display_order;

DO $$
DECLARE
  v_from date := COALESCE(
    (SELECT (value->>'pp2027_effective_from')::date FROM public.system_settings WHERE key = 'policy_parameters_config'),
    DATE '2026-12-21');
  v_note text := 'UU 27/2026 Ps 120–124 & UU 4/2024 — versi awal dari migrasi 0041, mohon diperiksa HR';
BEGIN
  INSERT INTO public.policy_parameters (key, value, effective_from, note)
  SELECT v.key, v.value, v_from, v_note
    FROM (VALUES
      ('leave.maternity_months', '3'::jsonb),
      ('leave.maternity_extension_months', '3'::jsonb),
      ('leave.maternity_pay_schedule',
        '[{"from_month": 1, "to_month": 4, "percent": 100}, {"from_month": 5, "to_month": 6, "percent": 75}]'::jsonb),
      ('leave.miscarriage_days', '45'::jsonb),
      ('leave.menstrual_days', '2'::jsonb)
    ) AS v(key, value)
   WHERE NOT EXISTS (SELECT 1 FROM public.policy_parameters p WHERE p.key = v.key);
END $$;

-- =========================================================================
-- 4. Perpanjangan cuti melahirkan
-- =========================================================================
ALTER TABLE public.leave_requests ADD COLUMN IF NOT EXISTS maternity_parent_id uuid
  REFERENCES public.leave_requests(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.leave_requests.maternity_parent_id IS
  'Perpanjangan cuti melahirkan: id cuti melahirkan dasar yang diperpanjang. Bulan ke-n upah dihitung dari tanggal mulai cuti dasar.';

-- =========================================================================
-- 5. Validasi
-- =========================================================================
-- Error: KHUSUS_KARYAWATI, CUTI_UU27_BELUM_BERLAKU, TANGGAL_TIDAK_VALID, LAMPIRAN_WAJIB,
--        CUTI_MELAHIRKAN_MAKS_<n>_BULAN, CUTI_MELAHIRKAN_INDUK_TIDAK_VALID, PERPANJANGAN_HARUS_BERSAMBUNG,
--        PERPANJANGAN_SUDAH_DIAJUKAN, PERPANJANGAN_TIDAK_BERLAKU, PERPANJANGAN_MAKS_<n>_BULAN,
--        ISTIRAHAT_HAID_MAKS_<n>_HARI, ISTIRAHAT_HAID_BERURUTAN
CREATE OR REPLACE FUNCTION public.validate_women_leave_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  is_staff boolean;
  v_gender text;
  v_months integer; v_ext integer; v_days integer;
  parent public.leave_requests;
BEGIN
  IF NEW.leave_type NOT IN ('cuti_melahirkan'::public.leave_type, 'istirahat_keguguran'::public.leave_type,
                            'istirahat_haid'::public.leave_type) OR NEW.status = 'rejected' THEN
    IF NEW.maternity_parent_id IS NOT NULL AND NEW.leave_type IS DISTINCT FROM 'cuti_melahirkan'::public.leave_type THEN
      RAISE EXCEPTION 'CUTI_MELAHIRKAN_INDUK_TIDAK_VALID';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.end_date < NEW.start_date THEN RAISE EXCEPTION 'TANGGAL_TIDAK_VALID'; END IF;
  is_staff := actor IS NULL OR public.has_role(actor, 'admin'::public.app_role) OR public.has_role(actor, 'hr'::public.app_role);
  SELECT gender INTO v_gender FROM public.profiles WHERE id = NEW.user_id;
  IF v_gender IS DISTINCT FROM 'P' THEN RAISE EXCEPTION 'KHUSUS_KARYAWATI'; END IF;

  -- Hari kalender.
  NEW.total_days := NEW.end_date - NEW.start_date + 1;

  IF NEW.leave_type = 'cuti_melahirkan'::public.leave_type THEN
    IF NEW.maternity_parent_id IS NULL THEN
      v_months := (public.policy_param_internal('leave.maternity_months', NEW.start_date) #>> '{}')::integer;
      IF v_months IS NULL THEN RAISE EXCEPTION 'CUTI_UU27_BELUM_BERLAKU'; END IF;
      IF NEW.end_date > (NEW.start_date + make_interval(months => v_months))::date - 1 THEN
        RAISE EXCEPTION 'CUTI_MELAHIRKAN_MAKS_%_BULAN', v_months;
      END IF;
    ELSE
      SELECT * INTO parent FROM public.leave_requests WHERE id = NEW.maternity_parent_id;
      IF parent.id IS NULL OR parent.user_id IS DISTINCT FROM NEW.user_id
         OR parent.leave_type IS DISTINCT FROM 'cuti_melahirkan'::public.leave_type
         OR parent.maternity_parent_id IS NOT NULL OR parent.status IS DISTINCT FROM 'approved'::public.leave_status THEN
        RAISE EXCEPTION 'CUTI_MELAHIRKAN_INDUK_TIDAK_VALID';
      END IF;
      v_months := (public.policy_param_internal('leave.maternity_months', parent.start_date) #>> '{}')::integer;
      v_ext := (public.policy_param_internal('leave.maternity_extension_months', parent.start_date) #>> '{}')::integer;
      IF v_months IS NULL THEN RAISE EXCEPTION 'CUTI_UU27_BELUM_BERLAKU'; END IF;
      IF COALESCE(v_ext, 0) <= 0 THEN RAISE EXCEPTION 'PERPANJANGAN_TIDAK_BERLAKU'; END IF;
      IF NEW.start_date <> parent.end_date + 1 THEN RAISE EXCEPTION 'PERPANJANGAN_HARUS_BERSAMBUNG'; END IF;
      IF EXISTS (SELECT 1 FROM public.leave_requests l
                  WHERE l.maternity_parent_id = parent.id AND l.id <> NEW.id AND l.status IN ('pending', 'approved')) THEN
        RAISE EXCEPTION 'PERPANJANGAN_SUDAH_DIAJUKAN';
      END IF;
      IF NEW.end_date > (parent.start_date + make_interval(months => v_months + v_ext))::date - 1 THEN
        RAISE EXCEPTION 'PERPANJANGAN_MAKS_%_BULAN', v_ext;
      END IF;
      -- Perpanjangan wajib surat dokter, juga bila dibuat HR/admin.
      IF NEW.attachment_url IS NULL THEN RAISE EXCEPTION 'LAMPIRAN_WAJIB'; END IF;
    END IF;
  ELSIF NEW.leave_type = 'istirahat_keguguran'::public.leave_type THEN
    v_days := (public.policy_param_internal('leave.miscarriage_days', NEW.start_date) #>> '{}')::integer;
    IF v_days IS NULL THEN RAISE EXCEPTION 'CUTI_UU27_BELUM_BERLAKU'; END IF;
    -- Lama default dari parameter; boleh berbeda sesuai surat dokter/bidan (wajib dilampirkan).
    IF NEW.attachment_url IS NULL AND NOT is_staff THEN RAISE EXCEPTION 'LAMPIRAN_WAJIB'; END IF;
  ELSE
    v_days := (public.policy_param_internal('leave.menstrual_days', NEW.start_date) #>> '{}')::integer;
    IF v_days IS NULL THEN RAISE EXCEPTION 'CUTI_UU27_BELUM_BERLAKU'; END IF;
    IF NEW.total_days > v_days THEN RAISE EXCEPTION 'ISTIRAHAT_HAID_MAKS_%_HARI', v_days; END IF;
    -- Satu siklus = satu rangkaian hari; pengajuan yang bersambung/tumpang tindih dihitung siklus yang sama.
    IF EXISTS (SELECT 1 FROM public.leave_requests l
                WHERE l.user_id = NEW.user_id AND l.id <> NEW.id AND l.leave_type = 'istirahat_haid'::public.leave_type
                  AND l.status IN ('pending', 'approved')
                  AND l.start_date <= NEW.end_date + 1 AND l.end_date >= NEW.start_date - 1) THEN
      RAISE EXCEPTION 'ISTIRAHAT_HAID_BERURUTAN';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_women_leave_request() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_women_leave_request ON public.leave_requests;
CREATE TRIGGER trg_validate_women_leave_request
BEFORE INSERT OR UPDATE ON public.leave_requests
FOR EACH ROW EXECUTE FUNCTION public.validate_women_leave_request();

-- =========================================================================
-- 6. Payroll
-- =========================================================================
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS potongan_cuti_melahirkan numeric NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS hari_cuti_melahirkan_75 integer NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS cuti_melahirkan_detail jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.payroll DROP CONSTRAINT IF EXISTS payroll_cuti_melahirkan_check;
ALTER TABLE public.payroll ADD CONSTRAINT payroll_cuti_melahirkan_check
  CHECK (potongan_cuti_melahirkan >= 0 AND hari_cuti_melahirkan_75 >= 0);
COMMENT ON COLUMN public.payroll.potongan_cuti_melahirkan IS
  'Σ (100% − persen) × upah tetap × hari kerja ÷ divisor.daily_wage untuk hari cuti melahirkan bulan ke-n dengan upah < 100% (leave.maternity_pay_schedule). Mengurangi bruto.';
COMMENT ON COLUMN public.payroll.hari_cuti_melahirkan_75 IS 'Hari kerja cuti melahirkan yang dibayar kurang dari 100% (default bulan ke-5–6, 75%).';
COMMENT ON COLUMN public.payroll.cuti_melahirkan_detail IS '[{month, percent, days, amount}] per bulan ke-n, untuk baris slip.';
