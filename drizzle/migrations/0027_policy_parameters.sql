-- Migration 0027: Pusat Pengaturan Parameter (prompt 01/07, Bagian N).
-- Dijalankan MANUAL di SQL Editor Lovable Cloud. Idempoten: aman dijalankan ulang.
--
-- Isi:
--   1. system_settings.policy_parameters_config  : tanggal mulai berlaku kebijakan 2027.
--   2. policy_parameter_definitions               : daftar parameter (jenis nilai, wajib, publik).
--   3. policy_parameters                          : nilai berversi per tanggal berlaku.
--   4. Helper: is_admin_account, payroll_period_end_date, policy_param, policy_param_validate.
--   5. Penjaga: versi tidak tumpang tindih; versi yang dipakai payroll final tidak bisa
--      diubah/dihapus (hanya ditutup); setiap perubahan tercatat di approval_audit_logs.
--   6. RPC tulis (admin/HR): create / update / delete / copy_forward.
--   7. Pengingat tahunan 1 Nov & 15 Des (pg_cron, SQL murni) ke HR/admin.
--   8. Data awal: versi lama (nilai yang selama ini ada di kode) + versi 2027.
--
-- "Dipakai payroll final" = tanggal akhir periode (cut-off) sebuah payroll_periods berstatus
-- 'finalized' berada di dalam rentang versi. Rumus tanggal akhir periode sama dengan
-- getCutoffPeriodBounds() di src/lib/tenureCalculation.ts.

-- =========================================================================
-- 1. Tanggal berlaku kebijakan 2027 (satu tempat, tidak di-hard-code di banyak file)
--    Periode Januari 2027 = cut-off 21 Des 2026 – 20 Jan 2027.
-- =========================================================================
INSERT INTO public.system_settings (key, value, description)
VALUES (
  'policy_parameters_config',
  jsonb_build_object('pp2027_effective_from', '2026-12-21', 'pp2027_first_period', '2027-01'),
  'Tanggal mulai berlaku Peraturan Perusahaan 2027 untuk parameter kebijakan berversi'
)
ON CONFLICT (key) DO NOTHING;

-- =========================================================================
-- 2. Definisi parameter
-- =========================================================================
CREATE TABLE IF NOT EXISTS public.policy_parameter_definitions (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  group_key text NOT NULL,
  value_kind text NOT NULL CHECK (value_kind IN (
    'rupiah', 'integer', 'decimal', 'percent', 'boolean', 'integer_list', 'string_list',
    'region_amounts', 'grade_ranges', 'fine_tiers', 'severance_table'
  )),
  min_value numeric,
  max_value numeric,
  allowed_values jsonb,
  required_from date,
  is_public boolean NOT NULL DEFAULT false,
  display_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.policy_parameter_definitions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.policy_parameter_definitions TO authenticated;
GRANT ALL ON public.policy_parameter_definitions TO service_role;

DROP POLICY IF EXISTS "Authenticated read policy definitions" ON public.policy_parameter_definitions;
CREATE POLICY "Authenticated read policy definitions" ON public.policy_parameter_definitions
  FOR SELECT TO authenticated USING (true);

-- =========================================================================
-- 3. Nilai berversi
-- =========================================================================
CREATE TABLE IF NOT EXISTS public.policy_parameters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL REFERENCES public.policy_parameter_definitions(key) ON UPDATE CASCADE,
  value jsonb NOT NULL,
  effective_from date NOT NULL,
  effective_until date,
  note text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT policy_parameters_key_effective_from_key UNIQUE (key, effective_from),
  CONSTRAINT policy_parameters_range_check CHECK (effective_until IS NULL OR effective_until >= effective_from)
);

CREATE INDEX IF NOT EXISTS idx_policy_parameters_key_range
  ON public.policy_parameters (key, effective_from DESC);

ALTER TABLE public.policy_parameters ENABLE ROW LEVEL SECURITY;
-- Tidak ada kebijakan INSERT/UPDATE/DELETE: semua penulisan lewat RPC SECURITY DEFINER.
REVOKE INSERT, UPDATE, DELETE ON public.policy_parameters FROM authenticated, anon;
GRANT SELECT ON public.policy_parameters TO authenticated;
GRANT ALL ON public.policy_parameters TO service_role;

-- =========================================================================
-- 4. Helper
-- =========================================================================

-- Akun ber-role admin = super admin, bukan karyawan. Dipakai semua fitur baru.
CREATE OR REPLACE FUNCTION public.is_admin_account(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = 'admin'::public.app_role
  );
$$;
REVOKE ALL ON FUNCTION public.is_admin_account(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_account(uuid) TO authenticated;

-- Admin/HR boleh membaca semua parameter (dipakai di RLS dan RPC).
CREATE OR REPLACE FUNCTION public.can_manage_policy_parameters(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_user_id IS NOT NULL AND (
    public.has_role(p_user_id, 'admin'::public.app_role) OR public.has_role(p_user_id, 'hr'::public.app_role)
  );
$$;
REVOKE ALL ON FUNCTION public.can_manage_policy_parameters(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_policy_parameters(uuid) TO authenticated;

DROP POLICY IF EXISTS "Read policy parameters" ON public.policy_parameters;
CREATE POLICY "Read policy parameters" ON public.policy_parameters
  FOR SELECT TO authenticated
  USING (
    public.can_manage_policy_parameters(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.policy_parameter_definitions d
      WHERE d.key = policy_parameters.key AND d.is_public
    )
  );

-- Tanggal akhir periode payroll (cut-off). Cut-off 21 → tanggal 20 bulan payroll.
CREATE OR REPLACE FUNCTION public.payroll_period_end_date(p_year integer, p_month integer)
RETURNS date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT make_date(p_year, p_month, 1) + (
    COALESCE(
      (SELECT NULLIF(value->>'cutoff_day', '')::int FROM public.system_settings WHERE key = 'attendance_allowance'),
      21
    ) - 2
  );
$$;
REVOKE ALL ON FUNCTION public.payroll_period_end_date(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_period_end_date(integer, integer) TO authenticated;

-- Nilai parameter yang berlaku pada tanggal tertentu (NULL bila tidak ada versi).
-- Karyawan biasa hanya boleh membaca parameter publik.
CREATE OR REPLACE FUNCTION public.policy_param(p_key text, p_date date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_value jsonb;
BEGIN
  IF v_uid IS NOT NULL
     AND NOT public.can_manage_policy_parameters(v_uid)
     AND NOT EXISTS (SELECT 1 FROM public.policy_parameter_definitions WHERE key = p_key AND is_public) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK';
  END IF;

  SELECT value INTO v_value
    FROM public.policy_parameters
   WHERE key = p_key
     AND effective_from <= p_date
     AND (effective_until IS NULL OR effective_until >= p_date)
   ORDER BY effective_from DESC
   LIMIT 1;

  RETURN v_value;
END;
$$;
REVOKE ALL ON FUNCTION public.policy_param(text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.policy_param(text, date) TO authenticated;

-- Validasi nilai per jenis. Mengembalikan kode error atau NULL bila valid.
-- Harus sama dengan validatePolicyValue() di src/lib/policyParameters.ts.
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
      IF v_num <> trunc(v_num) THEN RETURN 'HARUS_BILANGAN_BULAT'; END IF;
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
REVOKE ALL ON FUNCTION public.policy_param_validate(text, jsonb, numeric, numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.policy_param_validate(text, jsonb, numeric, numeric, jsonb) TO authenticated;

-- Apakah rentang [from, until] berisi tanggal akhir periode payroll yang sudah final.
CREATE OR REPLACE FUNCTION public.policy_range_has_final_payroll(p_from date, p_until date)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.payroll_periods pp
     WHERE pp.status = 'finalized'
       AND public.payroll_period_end_date(pp.year, pp.month) >= p_from
       AND (p_until IS NULL OR public.payroll_period_end_date(pp.year, pp.month) <= p_until)
  );
$$;
REVOKE ALL ON FUNCTION public.policy_range_has_final_payroll(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.policy_range_has_final_payroll(date, date) TO authenticated;

-- =========================================================================
-- 5. Penjaga (trigger)
-- =========================================================================
CREATE OR REPLACE FUNCTION public.policy_parameters_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE')
     AND public.policy_range_has_final_payroll(OLD.effective_from, OLD.effective_until) THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'VERSI_TERKUNCI_PAYROLL_FINAL';
    END IF;
    -- Versi terkunci hanya boleh ditutup/diperpanjang tanpa melepas periode final yang dipakainya.
    IF NEW.key IS DISTINCT FROM OLD.key
       OR NEW.value IS DISTINCT FROM OLD.value
       OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
       OR (NEW.effective_until IS NOT NULL AND EXISTS (
             SELECT 1 FROM public.payroll_periods pp
              WHERE pp.status = 'finalized'
                AND public.payroll_period_end_date(pp.year, pp.month) > NEW.effective_until
                AND public.payroll_period_end_date(pp.year, pp.month) >= OLD.effective_from
                AND (OLD.effective_until IS NULL OR public.payroll_period_end_date(pp.year, pp.month) <= OLD.effective_until)
           )) THEN
      RAISE EXCEPTION 'VERSI_TERKUNCI_PAYROLL_FINAL';
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM pg_advisory_xact_lock(hashtext('policy_parameters:' || NEW.key));
    IF EXISTS (
      SELECT 1 FROM public.policy_parameters p
       WHERE p.key = NEW.key
         AND p.id <> NEW.id
         AND p.effective_from <= COALESCE(NEW.effective_until, 'infinity'::date)
         AND COALESCE(p.effective_until, 'infinity'::date) >= NEW.effective_from
    ) THEN
      RAISE EXCEPTION 'TANGGAL_TUMPANG_TINDIH';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_policy_parameters_guard ON public.policy_parameters;
CREATE TRIGGER trg_policy_parameters_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.policy_parameters
FOR EACH ROW EXECUTE FUNCTION public.policy_parameters_guard();

-- Audit ke approval_audit_logs (siapa, kapan, nilai lama → baru). Perubahan tanpa
-- pengguna login (mis. data awal migrasi ini) tidak dicatat.
CREATE OR REPLACE FUNCTION public.policy_parameters_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_action text;
  v_row_id uuid;
  v_note text := NULLIF(current_setting('policy.audit_note', true), '');
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_action := 'create';
    v_row_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    v_action := 'delete';
    v_row_id := OLD.id;
  ELSIF NEW.value IS NOT DISTINCT FROM OLD.value AND NEW.effective_from = OLD.effective_from THEN
    v_action := 'close';
    v_row_id := NEW.id;
  ELSE
    v_action := 'update';
    v_row_id := NEW.id;
  END IF;

  INSERT INTO public.approval_audit_logs (request_type, request_id, action_type, performed_by, target_user_id, details, notes)
  VALUES (
    'policy_parameter',
    v_row_id,
    v_action,
    v_uid,
    v_uid,
    jsonb_build_object(
      'key', COALESCE(NEW.key, OLD.key),
      'old', CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE jsonb_build_object(
        'value', OLD.value, 'effective_from', OLD.effective_from, 'effective_until', OLD.effective_until, 'note', OLD.note) END,
      'new', CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE jsonb_build_object(
        'value', NEW.value, 'effective_from', NEW.effective_from, 'effective_until', NEW.effective_until, 'note', NEW.note) END
    ),
    COALESCE(v_note, CASE WHEN TG_OP = 'DELETE' THEN OLD.note ELSE NEW.note END)
  );
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_policy_parameters_audit ON public.policy_parameters;
CREATE TRIGGER trg_policy_parameters_audit
AFTER INSERT OR UPDATE OR DELETE ON public.policy_parameters
FOR EACH ROW EXECUTE FUNCTION public.policy_parameters_audit();

-- =========================================================================
-- 6. RPC tulis (admin/HR)
-- =========================================================================
CREATE OR REPLACE FUNCTION public.policy_parameter_create_version(
  p_key text, p_value jsonb, p_effective_from date, p_note text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_def public.policy_parameter_definitions;
  v_error text;
  v_next_from date;
  v_until date;
  v_id uuid;
  v_note text := btrim(COALESCE(p_note, ''));
BEGIN
  IF NOT public.can_manage_policy_parameters(v_uid) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK';
  END IF;
  SELECT * INTO v_def FROM public.policy_parameter_definitions WHERE key = p_key;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARAMETER_TIDAK_DIKENAL: %', p_key;
  END IF;
  IF p_effective_from IS NULL THEN
    RAISE EXCEPTION 'TANGGAL_BERLAKU_WAJIB';
  END IF;
  IF v_note = '' THEN
    RAISE EXCEPTION 'CATATAN_WAJIB';
  END IF;
  v_error := public.policy_param_validate(v_def.value_kind, p_value, v_def.min_value, v_def.max_value, v_def.allowed_values);
  IF v_error IS NOT NULL THEN
    RAISE EXCEPTION 'NILAI_TIDAK_VALID: %', v_error;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('policy_parameters:' || p_key));

  IF EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = p_key AND effective_from = p_effective_from) THEN
    RAISE EXCEPTION 'VERSI_SUDAH_ADA';
  END IF;

  SELECT min(effective_from) INTO v_next_from
    FROM public.policy_parameters WHERE key = p_key AND effective_from > p_effective_from;
  v_until := v_next_from - 1;

  IF public.policy_range_has_final_payroll(p_effective_from, v_until) THEN
    RAISE EXCEPTION 'MENGUBAH_PAYROLL_FINAL';
  END IF;

  PERFORM set_config('policy.audit_note', v_note, true);

  UPDATE public.policy_parameters
     SET effective_until = p_effective_from - 1
   WHERE key = p_key
     AND effective_from < p_effective_from
     AND (effective_until IS NULL OR effective_until >= p_effective_from);

  INSERT INTO public.policy_parameters (key, value, effective_from, effective_until, note, updated_by)
  VALUES (p_key, p_value, p_effective_from, v_until, v_note, v_uid)
  RETURNING id INTO v_id;

  PERFORM set_config('policy.audit_note', '', true);
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.policy_parameter_update_version(
  p_id uuid, p_value jsonb, p_note text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.policy_parameters;
  v_def public.policy_parameter_definitions;
  v_error text;
  v_note text := btrim(COALESCE(p_note, ''));
BEGIN
  IF NOT public.can_manage_policy_parameters(v_uid) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK';
  END IF;
  SELECT * INTO v_row FROM public.policy_parameters WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'VERSI_TIDAK_DITEMUKAN';
  END IF;
  IF v_note = '' THEN
    RAISE EXCEPTION 'CATATAN_WAJIB';
  END IF;
  IF public.policy_range_has_final_payroll(v_row.effective_from, v_row.effective_until) THEN
    RAISE EXCEPTION 'VERSI_TERKUNCI_PAYROLL_FINAL';
  END IF;
  SELECT * INTO v_def FROM public.policy_parameter_definitions WHERE key = v_row.key;
  v_error := public.policy_param_validate(v_def.value_kind, p_value, v_def.min_value, v_def.max_value, v_def.allowed_values);
  IF v_error IS NOT NULL THEN
    RAISE EXCEPTION 'NILAI_TIDAK_VALID: %', v_error;
  END IF;

  PERFORM set_config('policy.audit_note', v_note, true);
  UPDATE public.policy_parameters
     SET value = p_value, note = v_note, updated_by = v_uid
   WHERE id = p_id;
  PERFORM set_config('policy.audit_note', '', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.policy_parameter_delete_version(p_id uuid, p_note text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.policy_parameters;
  v_note text := btrim(COALESCE(p_note, ''));
BEGIN
  IF NOT public.can_manage_policy_parameters(v_uid) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK';
  END IF;
  SELECT * INTO v_row FROM public.policy_parameters WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'VERSI_TIDAK_DITEMUKAN';
  END IF;
  IF v_note = '' THEN
    RAISE EXCEPTION 'CATATAN_WAJIB';
  END IF;
  IF public.policy_range_has_final_payroll(v_row.effective_from, v_row.effective_until) THEN
    RAISE EXCEPTION 'VERSI_TERKUNCI_PAYROLL_FINAL';
  END IF;

  PERFORM set_config('policy.audit_note', v_note, true);
  DELETE FROM public.policy_parameters WHERE id = p_id;
  -- Sambungkan versi sebelumnya agar tidak ada celah tanggal.
  UPDATE public.policy_parameters
     SET effective_until = v_row.effective_until
   WHERE key = v_row.key
     AND effective_until = v_row.effective_from - 1;
  PERFORM set_config('policy.audit_note', '', true);
END;
$$;

-- "Salin semua dari tahun lalu": untuk setiap parameter, salin nilai yang berlaku sehari
-- sebelum p_effective_from menjadi versi baru mulai p_effective_from. Parameter yang sudah
-- punya versi pada/sesudah tanggal itu, atau belum punya nilai, dilewati.
CREATE OR REPLACE FUNCTION public.policy_parameter_copy_forward(p_effective_from date, p_note text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_def record;
  v_value jsonb;
  v_created text[] := ARRAY[]::text[];
  v_skipped text[] := ARRAY[]::text[];
BEGIN
  IF NOT public.can_manage_policy_parameters(v_uid) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK';
  END IF;
  IF p_effective_from IS NULL THEN
    RAISE EXCEPTION 'TANGGAL_BERLAKU_WAJIB';
  END IF;
  IF btrim(COALESCE(p_note, '')) = '' THEN
    RAISE EXCEPTION 'CATATAN_WAJIB';
  END IF;

  FOR v_def IN SELECT key FROM public.policy_parameter_definitions ORDER BY display_order, key LOOP
    IF EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = v_def.key AND effective_from >= p_effective_from) THEN
      v_skipped := v_skipped || v_def.key;
      CONTINUE;
    END IF;
    v_value := public.policy_param(v_def.key, p_effective_from - 1);
    IF v_value IS NULL THEN
      v_skipped := v_skipped || v_def.key;
      CONTINUE;
    END IF;
    PERFORM public.policy_parameter_create_version(v_def.key, v_value, p_effective_from, p_note);
    v_created := v_created || v_def.key;
  END LOOP;

  RETURN jsonb_build_object('created', to_jsonb(v_created), 'skipped', to_jsonb(v_skipped));
END;
$$;

REVOKE ALL ON FUNCTION public.policy_parameter_create_version(text, jsonb, date, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.policy_parameter_update_version(uuid, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.policy_parameter_delete_version(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.policy_parameter_copy_forward(date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.policy_parameter_create_version(text, jsonb, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.policy_parameter_update_version(uuid, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.policy_parameter_delete_version(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.policy_parameter_copy_forward(date, text) TO authenticated;

-- =========================================================================
-- 7. Pengingat tahunan (1 Nov & 15 Des, WIB) ke HR/admin
-- =========================================================================
ALTER TABLE public.attendance_notifications DROP CONSTRAINT IF EXISTS attendance_notifications_notif_type_check;
ALTER TABLE public.attendance_notifications ADD CONSTRAINT attendance_notifications_notif_type_check CHECK (notif_type IN (
  'late_reason_pending', 'monthly_violation_progress', 'sp1_issued', 'sp2_issued', 'lock_warning',
  'account_locked', 'account_unlocked', 'rolling_3month_warning', 'unlock_letter_submitted',
  'unlock_letter_approved', 'unlock_letter_rejected', 'warning_corrected', 'late_reason_approved',
  'late_reason_rejected', 'late_reason_reminder', 'violation_recorded', 'leave_expiry_reminder',
  'vehicle_booking_requested', 'vehicle_booking_approved', 'vehicle_booking_rejected', 'vehicle_booking_cancelled',
  'vehicle_pickup_done', 'vehicle_return_pending_confirmation', 'vehicle_return_warning', 'vehicle_return_confirmed',
  'vehicle_next_booking_delayed', 'vehicle_pickup_reminder_h1', 'vehicle_pickup_reminder_1h', 'vehicle_pickup_overdue',
  'vehicle_return_reminder_1h', 'vehicle_return_overdue', 'vehicle_return_overdue_critical',
  'vehicle_document_expiring', 'vehicle_service_due',
  'vehicle_return_overdue_warning', 'vehicle_return_overdue_blocked', 'vehicle_return_overdue_blocked_hr',
  'policy_parameter_reminder'
));

-- Mengembalikan jumlah notifikasi yang dibuat. p_today untuk pengujian; default = hari ini WIB.
CREATE OR REPLACE FUNCTION public.send_policy_parameter_reminders(p_today date DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_today date := COALESCE(p_today, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_next_year integer := EXTRACT(YEAR FROM v_today)::int + 1;
  v_next_start date := make_date(v_next_year, 1, 1);
  v_missing text[] := ARRAY[]::text[];
  v_count integer := 0;
BEGIN
  IF to_char(v_today, 'MM-DD') NOT IN ('11-01', '12-15') THEN
    RETURN 0;
  END IF;

  -- Versi tahun depan dianggap ada bila sudah ada versi yang mulai berlaku sejak
  -- 1 November tahun ini (memberi ruang untuk tanggal mulai cut-off Desember).
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'wage.umk_by_region'
                  AND effective_from >= make_date(v_next_year - 1, 11, 1)) THEN
    v_missing := v_missing || 'UMK'::text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'wage.grade_ranges'
                  AND effective_from >= make_date(v_next_year - 1, 11, 1)) THEN
    v_missing := v_missing || 'rentang grade'::text;
  END IF;
  -- Libur nasional & cuti bersama masih disimpan di overtime_policy.holidays.
  IF NOT EXISTS (
    SELECT 1 FROM public.system_settings s, jsonb_array_elements(COALESCE(s.value->'holidays', '[]'::jsonb)) h
     WHERE s.key = 'overtime_policy'
       AND (h->>'date') >= v_next_start::text
       AND (h->>'date') < make_date(v_next_year + 1, 1, 1)::text
  ) THEN
    v_missing := v_missing || 'libur nasional/cuti bersama'::text;
  END IF;

  IF array_length(v_missing, 1) IS NULL THEN
    RETURN 0;
  END IF;

  INSERT INTO public.attendance_notifications (user_id, notif_type, title, message, target_role, event_key)
  SELECT DISTINCT ur.user_id,
         'policy_parameter_reminder',
         'Perbarui parameter kebijakan ' || v_next_year,
         'Perbarui UMK, rentang grade, dan libur nasional/cuti bersama tahun ' || v_next_year
           || '. Belum ada: ' || array_to_string(v_missing, ', ')
           || '. Buka Pengaturan > Pengaturan Kebijakan.',
         'hr',
         'policy_param_reminder:' || v_today::text || ':' || ur.user_id::text
    FROM public.user_roles ur
   WHERE ur.role IN ('admin'::public.app_role, 'hr'::public.app_role)
  ON CONFLICT DO NOTHING;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.send_policy_parameter_reminders(date) FROM PUBLIC, anon, authenticated;

-- Jadwal harian 01:00 UTC (08:00 WIB). Fungsi sendiri yang memeriksa tanggal 1 Nov / 15 Des.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'policy-parameter-reminders-daily';
    PERFORM cron.schedule('policy-parameter-reminders-daily', '0 1 * * *',
                          'SELECT public.send_policy_parameter_reminders();');
  END IF;
END $$;

-- =========================================================================
-- 8. Data awal
-- =========================================================================
-- Definisi (diperbarui bila migrasi dijalankan ulang). required_from = mulai kapan
-- parameter wajib ada untuk periode payroll; NULL = tidak wajib.
INSERT INTO public.policy_parameter_definitions
  (key, group_key, value_kind, min_value, max_value, allowed_values, required_from, is_public, display_order)
VALUES
  ('wage.umk_by_region',                         'wage',         'region_amounts',  NULL, NULL, NULL, '2026-12-21', false, 10),
  ('wage.grade_ranges',                          'wage',         'grade_ranges',    NULL, NULL, NULL, NULL,         false, 20),
  ('wage.basic_salary_min_percent',              'wage',         'percent',         1,    100,  NULL, '2026-12-21', false, 30),
  ('allowance.fixed_attendance_default',         'allowance',    'rupiah',          0,    NULL, NULL, '2026-12-21', false, 10),
  ('allowance.fixed_attendance_excluded_work_types', 'allowance','string_list',     NULL, NULL, '["wfo","wfa","hybrid"]'::jsonb, '2026-12-21', false, 20),
  ('divisor.daily_wage',                         'divisor',      'integer',         1,    31,   NULL, '2026-12-21', false, 10),
  ('divisor.hourly_wage',                        'divisor',      'integer',         1,    400,  NULL, '2000-01-01', false, 20),
  ('divisor.leave_payout',                       'divisor',      'integer',         1,    31,   NULL, '2000-01-01', false, 30),
  ('leave.annual_quota',                         'leave',        'integer',         0,    60,   NULL, '2026-12-21', true,  10),
  ('leave.first_entitlement_months',             'leave',        'integer',         0,    24,   NULL, '2026-12-21', true,  20),
  ('leave.request_notice_days',                  'leave',        'integer',         0,    60,   NULL, '2026-12-21', true,  30),
  ('leave.sick_without_letter_times',            'leave',        'integer',         0,    52,   NULL, '2026-12-21', true,  40),
  ('leave.sick_without_letter_max_days',         'leave',        'integer',         0,    14,   NULL, '2026-12-21', true,  50),
  ('leave.unpaid_leave_quota_days',              'leave',        'integer',         0,    60,   NULL, '2026-12-21', true,  60),
  ('fine.enabled',                               'fine',         'boolean',         NULL, NULL, NULL, '2026-12-21', false, 10),
  ('fine.tiers',                                 'fine',         'fine_tiers',      NULL, NULL, NULL, NULL,         false, 20),
  ('fine.max_per_period',                        'fine',         'rupiah',          0,    NULL, NULL, NULL,         false, 30),
  ('fine.max_total_deduction_percent',           'fine',         'percent',         0,    100,  NULL, '2026-12-21', false, 40),
  ('fine.objection_days',                        'fine',         'integer',         0,    30,   NULL, '2026-12-21', false, 50),
  ('contract.pkwt_max_total_months',             'contract',     'integer',         1,    120,  NULL, '2026-12-21', false, 10),
  ('contract.pkwt_first_max_months',             'contract',     'integer',         1,    120,  NULL, '2026-12-21', false, 20),
  ('contract.pkwt_max_extensions',               'contract',     'integer',         0,    10,   NULL, '2026-12-21', false, 30),
  ('contract.reminder_days',                     'contract',     'integer_list',    1,    365,  NULL, '2026-12-21', false, 40),
  ('contract.probation_max_months',              'contract',     'integer',         0,    12,   NULL, '2026-12-21', false, 50),
  ('contract.probation_min_wage_percent',        'contract',     'percent',         0,    100,  NULL, '2026-12-21', false, 60),
  ('compensation.pkwt_multiplier',               'compensation', 'decimal',         0,    10,   NULL, NULL,         false, 10),
  ('compensation.severance_table',               'compensation', 'severance_table', NULL, NULL, NULL, NULL,         false, 20)
ON CONFLICT (key) DO UPDATE SET
  group_key = EXCLUDED.group_key,
  value_kind = EXCLUDED.value_kind,
  min_value = EXCLUDED.min_value,
  max_value = EXCLUDED.max_value,
  allowed_values = EXCLUDED.allowed_values,
  required_from = EXCLUDED.required_from,
  is_public = EXCLUDED.is_public,
  display_order = EXCLUDED.display_order;

-- Versi awal. Hanya diisi untuk parameter yang belum punya versi sama sekali, sehingga
-- menjalankan ulang migrasi tidak menimpa perubahan HR. Tanggal 2027 dibaca dari
-- system_settings.policy_parameters_config. Nilai yang belum diketahui (UMK 2027,
-- rentang grade, tingkatan denda, tabel pesangon, pengali kompensasi) sengaja tidak
-- diisi: HR mengisinya dari menu.
DO $$
DECLARE
  v_from date := COALESCE(
    (SELECT (value->>'pp2027_effective_from')::date FROM public.system_settings WHERE key = 'policy_parameters_config'),
    DATE '2026-12-21'
  );
  v_note text := 'Peraturan Perusahaan 2027–2029 (draf) & UU 27/2026 — versi awal dari migrasi 0027';
  v_legacy text := 'Nilai sebelum 2027 (sebelumnya ditulis langsung di kode)';
BEGIN
  INSERT INTO public.policy_parameters (key, value, effective_from, effective_until, note)
  SELECT v.key, v.value, v.effective_from, v.effective_until, v.note
    FROM (VALUES
      -- Versi lama: persis angka yang dipakai payroll 2026 (lembur ÷173, sisa cuti ÷25).
      ('divisor.hourly_wage',  '173'::jsonb, DATE '2000-01-01', v_from - 1, v_legacy),
      ('divisor.leave_payout', '25'::jsonb,  DATE '2000-01-01', v_from - 1, v_legacy),
      -- Versi 2027.
      ('divisor.hourly_wage',  '173'::jsonb, v_from, NULL::date, v_note),
      ('divisor.leave_payout', '21'::jsonb,  v_from, NULL::date, v_note),
      ('divisor.daily_wage',   '21'::jsonb,  v_from, NULL::date, v_note),
      ('wage.basic_salary_min_percent', '75'::jsonb, v_from, NULL::date, v_note),
      ('allowance.fixed_attendance_default', '700000'::jsonb, v_from, NULL::date, v_note),
      ('allowance.fixed_attendance_excluded_work_types', '["wfa","hybrid"]'::jsonb, v_from, NULL::date, v_note),
      ('leave.annual_quota', '12'::jsonb, v_from, NULL::date, v_note),
      ('leave.first_entitlement_months', '12'::jsonb, v_from, NULL::date, v_note),
      ('leave.request_notice_days', '7'::jsonb, v_from, NULL::date, v_note),
      ('leave.sick_without_letter_times', '3'::jsonb, v_from, NULL::date, v_note),
      ('leave.sick_without_letter_max_days', '2'::jsonb, v_from, NULL::date, v_note),
      ('leave.unpaid_leave_quota_days', '6'::jsonb, v_from, NULL::date, v_note),
      ('fine.enabled', 'false'::jsonb, v_from, NULL::date, v_note),
      ('fine.max_total_deduction_percent', '50'::jsonb, v_from, NULL::date, v_note),
      ('fine.objection_days', '3'::jsonb, v_from, NULL::date, v_note),
      ('contract.pkwt_max_total_months', '48'::jsonb, v_from, NULL::date, v_note),
      ('contract.pkwt_first_max_months', '24'::jsonb, v_from, NULL::date, v_note),
      ('contract.pkwt_max_extensions', '2'::jsonb, v_from, NULL::date, v_note),
      ('contract.reminder_days', '[30,7]'::jsonb, v_from, NULL::date, v_note),
      ('contract.probation_max_months', '3'::jsonb, v_from, NULL::date, v_note),
      ('contract.probation_min_wage_percent', '75'::jsonb, v_from, NULL::date, v_note)
    ) AS v(key, value, effective_from, effective_until, note)
   WHERE NOT EXISTS (SELECT 1 FROM public.policy_parameters p WHERE p.key = v.key)
  ON CONFLICT (key, effective_from) DO NOTHING;
END $$;
