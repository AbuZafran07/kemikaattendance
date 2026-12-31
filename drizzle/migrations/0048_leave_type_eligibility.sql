-- Migration 0048: pilihan pengajuan cuti/izin hanya sesuai hak karyawan — prompt 10.
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0047. Idempoten.
--
-- Peraturan Perusahaan 2027–2029:
--   Pasal 11       cuti tahunan baru timbul setelah leave.first_entitlement_months (12) bulan bekerja.
--   Pasal 15       izin berupah hanya untuk keperluan di special_leave_types (izin khusus).
--   Pasal 16 ay. 2 keperluan pribadi lain memakai cuti tahunan atau izin tanpa upah.
--
-- Isi:
--   1. Jenis nilai baru 'date' (+ validasi).
--   2. Parameter leave.general_permission_disabled_from = 2026-12-21: izin umum berbayar ('izin')
--      tidak bisa diajukan untuk tanggal mulai >= tanggal ini. Bisa dibaca karyawan (is_public).
--   3. Trigger validate_leave_type_eligibility pada leave_requests (hanya pengajuan oleh karyawan sendiri;
--      admin/HR tetap bisa membuat semua jenis untuk koreksi):
--        CUTI_TAHUNAN_BELUM_TIMBUL_<tanggal aktif>, IZIN_UMUM_TIDAK_BERLAKU, KHUSUS_KARYAWATI.
-- Pengajuan lama tidak diubah dan tidak divalidasi ulang (trigger hanya saat jenis/tanggal mulai berubah).

-- =========================================================================
-- 1. Jenis nilai date
-- =========================================================================
ALTER TABLE public.policy_parameter_definitions DROP CONSTRAINT IF EXISTS policy_parameter_definitions_value_kind_check;
ALTER TABLE public.policy_parameter_definitions ADD CONSTRAINT policy_parameter_definitions_value_kind_check
  CHECK (value_kind IN (
    'rupiah', 'integer', 'decimal', 'percent', 'boolean', 'integer_list', 'string_list',
    'region_amounts', 'grade_ranges', 'fine_tiers', 'severance_table', 'tenure_months', 'pay_schedule', 'tax_brackets', 'date'
  ));

-- (policy_param_validate: salinan 0046 + date)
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

  IF p_kind = 'date' THEN
    -- Tanggal ISO YYYY-MM-DD.
    IF jsonb_typeof(p_value) <> 'string' OR (p_value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' THEN RETURN 'HARUS_TANGGAL'; END IF;
    BEGIN
      IF to_char((p_value #>> '{}')::date, 'YYYY-MM-DD') <> (p_value #>> '{}') THEN RETURN 'HARUS_TANGGAL'; END IF;
    EXCEPTION WHEN others THEN
      RETURN 'HARUS_TANGGAL';
    END;
    RETURN NULL;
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
  ('leave.general_permission_disabled_from', 'leave', 'date', NULL, NULL, NULL, NULL, true, 70)
ON CONFLICT (key) DO UPDATE SET
  group_key = EXCLUDED.group_key, value_kind = EXCLUDED.value_kind, min_value = EXCLUDED.min_value,
  max_value = EXCLUDED.max_value, allowed_values = EXCLUDED.allowed_values,
  required_from = EXCLUDED.required_from, is_public = EXCLUDED.is_public, display_order = EXCLUDED.display_order;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'leave.general_permission_disabled_from') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('leave.general_permission_disabled_from', '"2026-12-21"'::jsonb, DATE '2026-12-21',
       'PP Kemika 2027–2029 Pasal 15–16: izin umum berbayar diganti izin khusus / cuti tahunan / izin tanpa upah — versi awal dari migrasi 0048');
  END IF;
END $$;

-- =========================================================================
-- 3. Validasi jenis pengajuan oleh karyawan
-- =========================================================================
CREATE OR REPLACE FUNCTION public.validate_leave_type_eligibility()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_join date;
  v_gender text;
  v_months integer;
  v_active date;
  v_disabled date;
BEGIN
  -- Hanya pengajuan oleh karyawan sendiri. Admin/HR (koreksi) dan proses sistem tidak dibatasi.
  IF v_uid IS NULL OR v_uid IS DISTINCT FROM NEW.user_id
     OR public.has_role(v_uid, 'admin'::public.app_role) OR public.has_role(v_uid, 'hr'::public.app_role) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.leave_type IS NOT DISTINCT FROM OLD.leave_type
     AND NEW.start_date IS NOT DISTINCT FROM OLD.start_date THEN
    RETURN NEW;
  END IF;

  SELECT join_date, gender INTO v_join, v_gender FROM public.profiles WHERE id = NEW.user_id;

  IF NEW.leave_type::text = 'cuti_tahunan' AND v_join IS NOT NULL THEN
    v_months := (public.policy_param_internal('leave.first_entitlement_months', NEW.start_date) #>> '{}')::integer;
    IF v_months IS NOT NULL THEN
      v_active := (v_join + make_interval(months => v_months))::date;
      IF NEW.start_date < v_active THEN
        RAISE EXCEPTION 'CUTI_TAHUNAN_BELUM_TIMBUL_%', to_char(v_active, 'YYYY-MM-DD');
      END IF;
    END IF;
  END IF;

  IF NEW.leave_type::text = 'izin' THEN
    v_disabled := (public.policy_param_internal('leave.general_permission_disabled_from', NEW.start_date) #>> '{}')::date;
    IF v_disabled IS NOT NULL AND NEW.start_date >= v_disabled THEN
      RAISE EXCEPTION 'IZIN_UMUM_TIDAK_BERLAKU';
    END IF;
  END IF;

  IF NEW.leave_type::text IN ('cuti_melahirkan', 'istirahat_keguguran', 'istirahat_haid') AND v_gender IS DISTINCT FROM 'P' THEN
    RAISE EXCEPTION 'KHUSUS_KARYAWATI';
  END IF;

  RETURN NEW;
END; $function$;
REVOKE ALL ON FUNCTION public.validate_leave_type_eligibility() FROM PUBLIC, anon, authenticated;

-- Nama "trg_a_…" agar berjalan sebelum validasi saldo/jenis lain (urutan abjad), sehingga pesan error tepat.
DROP TRIGGER IF EXISTS trg_a_validate_leave_type_eligibility ON public.leave_requests;
CREATE TRIGGER trg_a_validate_leave_type_eligibility
BEFORE INSERT OR UPDATE OF leave_type, start_date ON public.leave_requests
FOR EACH ROW EXECUTE FUNCTION public.validate_leave_type_eligibility();
