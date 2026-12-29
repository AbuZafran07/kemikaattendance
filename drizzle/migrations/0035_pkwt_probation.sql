-- Migration 0035: PKWT & masa percobaan sesuai UU No. 27 Tahun 2026 (prompt 05/07 bagian I).
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0034. Idempoten.
--
-- Semua batas dibaca dari policy_parameters (prompt 01), bukan angka di kode:
--   contract.pkwt_max_total_months (48), contract.pkwt_first_max_months (24),
--   contract.pkwt_max_extensions (2), contract.reminder_days ([30,7]),
--   contract.probation_max_months (3), compensation.pkwt_multiplier (1),
--   contract.disnaker_deadline_working_days (3, baru).
--
-- Isi:
--   1. compensation.pkwt_multiplier versi awal = 1 (rumus PP 35/2021 Ps 16) bila belum ada.
--   2. pkwt_months(): hitung bulan PKWT, sama dengan countPkwtMonths() di contractExtension.ts.
--   3. contract_history.disnaker_registered_date (checklist pencatatan PKWT ke Disnaker).
--   4. extend_employee_contract dibuat ulang: batas total/perpanjangan dari parameter,
--      tanggal pencatatan Disnaker, dan kompensasi PKWT dalam satu transaksi.
--   5. profiles.probation_end_date + trigger validasi masa percobaan & kontrak pertama.
--   6. Kompensasi PKWT: tabel pkwt_compensations, kolom kompensasi_pkwt di payroll_overrides
--      (Tambahan Penghasilan) dan payroll, RPC record_pkwt_compensation.
--   7. Pengingat akhir kontrak: send_contract_reminders() untuk contract-reminder-scheduler.

-- =========================================================================
-- 1. Pengali kompensasi PKWT (HR bisa mengubah dari menu Pengaturan Kebijakan)
-- =========================================================================
INSERT INTO public.policy_parameters (key, value, effective_from, effective_until, note)
SELECT 'compensation.pkwt_multiplier', '1'::jsonb, DATE '2000-01-01', NULL,
       'PP 35/2021 Ps 16: (masa kontrak ÷ 12) × 1 bulan upah — versi awal dari migrasi 0035'
 WHERE EXISTS (SELECT 1 FROM public.policy_parameter_definitions WHERE key = 'compensation.pkwt_multiplier')
   AND NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'compensation.pkwt_multiplier')
ON CONFLICT (key, effective_from) DO NOTHING;

-- Batas pencatatan PKWT ke Disnaker (hari kerja sejak penandatanganan), untuk checklist.
INSERT INTO public.policy_parameter_definitions
  (key, group_key, value_kind, min_value, max_value, allowed_values, required_from, is_public, display_order)
VALUES ('contract.disnaker_deadline_working_days', 'contract', 'integer', 0, 30, NULL, '2026-12-21', false, 70)
ON CONFLICT (key) DO UPDATE SET group_key = EXCLUDED.group_key, value_kind = EXCLUDED.value_kind,
  min_value = EXCLUDED.min_value, max_value = EXCLUDED.max_value, required_from = EXCLUDED.required_from,
  display_order = EXCLUDED.display_order;

INSERT INTO public.policy_parameters (key, value, effective_from, effective_until, note)
SELECT 'contract.disnaker_deadline_working_days', '3'::jsonb,
       COALESCE((SELECT (value->>'pp2027_effective_from')::date FROM public.system_settings WHERE key = 'policy_parameters_config'),
                DATE '2026-12-21'),
       NULL, 'UU 27/2026: PKWT dicatatkan paling lambat 3 hari kerja — versi awal dari migrasi 0035'
 WHERE NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'contract.disnaker_deadline_working_days')
ON CONFLICT (key, effective_from) DO NOTHING;

-- =========================================================================
-- 2. Hitung bulan PKWT (sisa hari dihitung satu bulan)
--    d = akhir + 1; bulan = (thn_d - thn_mulai)*12 + (bln_d - bln_mulai) + (hari_d > hari_mulai ? 1 : 0)
-- =========================================================================
CREATE OR REPLACE FUNCTION public.pkwt_months(p_start date, p_end date)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT GREATEST(0,
      (EXTRACT(YEAR FROM p_end + 1)::int - EXTRACT(YEAR FROM p_start)::int) * 12
    + (EXTRACT(MONTH FROM p_end + 1)::int - EXTRACT(MONTH FROM p_start)::int)
    + CASE WHEN EXTRACT(DAY FROM p_end + 1) > EXTRACT(DAY FROM p_start) THEN 1 ELSE 0 END);
$$;
GRANT EXECUTE ON FUNCTION public.pkwt_months(date, date) TO authenticated;

-- Parameter wajib untuk RPC kontrak; error bila HR belum mengisinya.
CREATE OR REPLACE FUNCTION public.contract_param_int(p_key text, p_date date)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v jsonb := public.policy_param_internal(p_key, p_date);
BEGIN
  IF v IS NULL OR jsonb_typeof(v) <> 'number' THEN
    RAISE EXCEPTION 'PARAMETER_BELUM_DIATUR: %', p_key;
  END IF;
  RETURN (v #>> '{}')::numeric::integer;
END;
$$;
REVOKE ALL ON FUNCTION public.contract_param_int(text, date) FROM PUBLIC, anon, authenticated;

-- =========================================================================
-- 3. Pencatatan PKWT ke Disnaker (paling lambat 3 hari kerja sejak penandatanganan)
-- =========================================================================
ALTER TABLE public.contract_history ADD COLUMN IF NOT EXISTS disnaker_registered_date date;
COMMENT ON COLUMN public.contract_history.disnaker_registered_date IS
  'Tanggal PKWT dicatatkan ke Disnaker (checklist HR). NULL = belum dicatat.';

-- =========================================================================
-- 6a. Kompensasi PKWT: tabel & kolom (dibuat sebelum RPC kontrak memakainya)
-- =========================================================================
ALTER TABLE public.payroll_overrides ADD COLUMN IF NOT EXISTS kompensasi_pkwt numeric NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS kompensasi_pkwt numeric NOT NULL DEFAULT 0;
ALTER TABLE public.payroll_overrides DROP CONSTRAINT IF EXISTS payroll_overrides_kompensasi_pkwt_check;
ALTER TABLE public.payroll_overrides ADD CONSTRAINT payroll_overrides_kompensasi_pkwt_check CHECK (kompensasi_pkwt >= 0);
ALTER TABLE public.payroll DROP CONSTRAINT IF EXISTS payroll_kompensasi_pkwt_check;
ALTER TABLE public.payroll ADD CONSTRAINT payroll_kompensasi_pkwt_check CHECK (kompensasi_pkwt >= 0);
COMMENT ON COLUMN public.payroll.kompensasi_pkwt IS
  'Uang kompensasi PKWT (penghasilan tidak tetap, masuk bruto PPh 21; bukan dasar BPJS/THR/lembur).';

CREATE TABLE IF NOT EXISTS public.pkwt_compensations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  contract_number text,
  contract_start_date date NOT NULL,
  contract_end_date date NOT NULL,
  months integer NOT NULL CHECK (months >= 0),
  monthly_wage numeric NOT NULL CHECK (monthly_wage >= 0),
  multiplier numeric NOT NULL CHECK (multiplier >= 0),
  recommended_amount numeric NOT NULL CHECK (recommended_amount >= 0),
  amount numeric NOT NULL CHECK (amount >= 0),
  reason text NOT NULL DEFAULT '',
  source text NOT NULL CHECK (source IN ('extension', 'permanent', 'final_settlement')),
  period_month integer NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  period_year integer NOT NULL,
  contract_history_id uuid REFERENCES public.contract_history(id) ON DELETE SET NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pkwt_compensations_contract_key UNIQUE (employee_id, contract_start_date),
  CONSTRAINT pkwt_compensations_range_check CHECK (contract_end_date >= contract_start_date)
);
CREATE INDEX IF NOT EXISTS idx_pkwt_compensations_employee ON public.pkwt_compensations (employee_id, contract_start_date DESC);

ALTER TABLE public.pkwt_compensations ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON public.pkwt_compensations FROM authenticated, anon;
GRANT SELECT ON public.pkwt_compensations TO authenticated;
GRANT ALL ON public.pkwt_compensations TO service_role;
DROP POLICY IF EXISTS "Read pkwt compensations" ON public.pkwt_compensations;
CREATE POLICY "Read pkwt compensations" ON public.pkwt_compensations
  FOR SELECT TO authenticated
  USING (employee_id = auth.uid()
         OR public.has_role(auth.uid(), 'admin'::public.app_role)
         OR public.has_role(auth.uid(), 'hr'::public.app_role));

-- Inti pencatatan kompensasi (dipanggil RPC kontrak & RPC final settlement; tidak di-GRANT).
-- Satu kontrak (employee_id + tanggal mulai) = satu kompensasi. Mengubah nilai menyesuaikan
-- Tambahan Penghasilan (payroll_overrides.kompensasi_pkwt) sebesar selisihnya. Periode payroll
-- yang sudah final tidak bisa ditambah atau dikurangi.
-- Error: KOMPENSASI_TIDAK_VALID, KOMPENSASI_ALASAN_WAJIB, PERIODE_PAYROLL_SUDAH_FINAL,
--        AKUN_ADMIN_BUKAN_KARYAWAN
CREATE OR REPLACE FUNCTION public.apply_pkwt_compensation(
  p_employee_id uuid, p_contract_number text, p_start date, p_end date,
  p_monthly_wage numeric, p_recommended numeric, p_amount numeric, p_reason text,
  p_period_month integer, p_period_year integer, p_source text, p_history_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_old public.pkwt_compensations;
  v_months integer;
  v_multiplier numeric;
  v_amount numeric := round(COALESCE(p_amount, 0));
  v_recommended numeric := round(COALESCE(p_recommended, 0));
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_has_old boolean;
  v_id uuid;
BEGIN
  IF public.is_admin_account(p_employee_id) THEN RAISE EXCEPTION 'AKUN_ADMIN_BUKAN_KARYAWAN'; END IF;
  IF p_start IS NULL OR p_end IS NULL OR p_end < p_start OR v_amount < 0 OR v_recommended < 0
     OR COALESCE(p_monthly_wage, -1) < 0 OR p_period_month NOT BETWEEN 1 AND 12 OR p_period_year IS NULL THEN
    RAISE EXCEPTION 'KOMPENSASI_TIDAK_VALID';
  END IF;
  IF v_amount <> v_recommended AND v_reason = '' THEN RAISE EXCEPTION 'KOMPENSASI_ALASAN_WAJIB'; END IF;

  v_months := public.pkwt_months(p_start, p_end);
  v_multiplier := COALESCE((public.policy_param_internal('compensation.pkwt_multiplier', p_end) #>> '{}')::numeric, 0);

  SELECT * INTO v_old FROM public.pkwt_compensations
   WHERE employee_id = p_employee_id AND contract_start_date = p_start FOR UPDATE;
  v_has_old := FOUND;

  IF v_has_old AND v_old.amount > 0 AND EXISTS (SELECT 1 FROM public.payroll_periods
      WHERE month = v_old.period_month AND year = v_old.period_year AND status = 'finalized')
     AND (v_old.amount <> v_amount OR v_old.period_month <> p_period_month OR v_old.period_year <> p_period_year) THEN
    RAISE EXCEPTION 'PERIODE_PAYROLL_SUDAH_FINAL';
  END IF;
  IF v_amount > 0 AND EXISTS (SELECT 1 FROM public.payroll_periods
      WHERE month = p_period_month AND year = p_period_year AND status = 'finalized')
     AND NOT (v_has_old AND v_old.amount = v_amount AND v_old.period_month = p_period_month AND v_old.period_year = p_period_year) THEN
    RAISE EXCEPTION 'PERIODE_PAYROLL_SUDAH_FINAL';
  END IF;

  -- Tarik nilai lama dari Tambahan Penghasilan periode lamanya.
  IF v_has_old AND v_old.amount > 0 THEN
    UPDATE public.payroll_overrides
       SET kompensasi_pkwt = GREATEST(0, kompensasi_pkwt - v_old.amount), updated_at = now()
     WHERE user_id = p_employee_id AND period_month = v_old.period_month AND period_year = v_old.period_year;
  END IF;

  IF v_amount > 0 THEN
    INSERT INTO public.payroll_overrides (user_id, period_month, period_year, kompensasi_pkwt)
    VALUES (p_employee_id, p_period_month, p_period_year, v_amount)
    ON CONFLICT (user_id, period_month, period_year)
    DO UPDATE SET kompensasi_pkwt = public.payroll_overrides.kompensasi_pkwt + EXCLUDED.kompensasi_pkwt, updated_at = now();
  END IF;

  INSERT INTO public.pkwt_compensations AS c (employee_id, contract_number, contract_start_date, contract_end_date, months,
      monthly_wage, multiplier, recommended_amount, amount, reason, source, period_month, period_year,
      contract_history_id, created_by)
  VALUES (p_employee_id, NULLIF(btrim(COALESCE(p_contract_number, '')), ''), p_start, p_end, v_months,
      round(p_monthly_wage), v_multiplier, v_recommended, v_amount, v_reason, p_source, p_period_month, p_period_year,
      p_history_id, auth.uid())
  ON CONFLICT (employee_id, contract_start_date) DO UPDATE SET
      contract_number = EXCLUDED.contract_number, contract_end_date = EXCLUDED.contract_end_date,
      months = EXCLUDED.months, monthly_wage = EXCLUDED.monthly_wage, multiplier = EXCLUDED.multiplier,
      recommended_amount = EXCLUDED.recommended_amount, amount = EXCLUDED.amount, reason = EXCLUDED.reason,
      source = EXCLUDED.source, period_month = EXCLUDED.period_month, period_year = EXCLUDED.period_year,
      contract_history_id = COALESCE(EXCLUDED.contract_history_id, c.contract_history_id),
      created_by = EXCLUDED.created_by, updated_at = now()
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('id', v_id, 'months', v_months, 'amount', v_amount,
                            'period_month', p_period_month, 'period_year', p_period_year);
END;
$$;
REVOKE ALL ON FUNCTION public.apply_pkwt_compensation(uuid, text, date, date, numeric, numeric, numeric, text, integer, integer, text, uuid)
  FROM PUBLIC, anon, authenticated;

-- RPC untuk Final Settlement (kontrak berakhir karena resign/pengakhiran).
CREATE OR REPLACE FUNCTION public.record_pkwt_compensation(
  p_employee_id uuid, p_contract_number text, p_start date, p_end date,
  p_monthly_wage numeric, p_recommended numeric, p_amount numeric, p_reason text,
  p_period_month integer, p_period_year integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT (public.has_role(v_uid, 'admin'::public.app_role) OR public.has_role(v_uid, 'hr'::public.app_role)) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK: hanya admin/HR';
  END IF;
  RETURN public.apply_pkwt_compensation(p_employee_id, p_contract_number, p_start, p_end, p_monthly_wage,
    p_recommended, p_amount, p_reason, p_period_month, p_period_year, 'final_settlement', NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.record_pkwt_compensation(uuid, text, date, date, numeric, numeric, numeric, text, integer, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_pkwt_compensation(uuid, text, date, date, numeric, numeric, numeric, text, integer, integer)
  TO authenticated;

-- =========================================================================
-- 4. Perpanjang kontrak / angkat karyawan tetap (versi UU 27/2026)
--    Versi 0024 (6 argumen, batas 60 bulan) dihapus agar tidak ada jalur lama.
-- Error baru: PKWT_MELEBIHI_MAKS_<n>_BULAN, PKWT_PERPANJANGAN_MAKS_<n>_KALI,
--             PARAMETER_BELUM_DIATUR: <key>, TANGGAL_DISNAKER_TIDAK_VALID
-- =========================================================================
DROP FUNCTION IF EXISTS public.extend_employee_contract(uuid, text, text, date, date, text);

CREATE OR REPLACE FUNCTION public.extend_employee_contract(
  p_employee_id uuid,
  p_mode text,
  p_contract_number text,
  p_start_date date,
  p_end_date date,
  p_notes text,
  p_disnaker_registered_date date DEFAULT NULL,
  p_compensation_wage numeric DEFAULT NULL,
  p_compensation_recommended numeric DEFAULT NULL,
  p_compensation_amount numeric DEFAULT NULL,
  p_compensation_reason text DEFAULT NULL,
  p_compensation_month integer DEFAULT NULL,
  p_compensation_year integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_profile public.profiles;
  v_number text := NULLIF(btrim(COALESCE(p_contract_number, '')), '');
  v_basis date;
  v_total_months integer;
  v_max_total integer;
  v_max_extensions integer;
  v_contracts integer;
  v_mode_label text;
  v_history_id uuid;
  v_compensation jsonb;
BEGIN
  IF v_uid IS NULL
     OR NOT (public.has_role(v_uid, 'admin'::public.app_role) OR public.has_role(v_uid, 'hr'::public.app_role)) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK: hanya admin/HR yang boleh mengubah kontrak';
  END IF;

  IF p_mode IS NULL OR p_mode NOT IN ('extend', 'permanent') THEN
    RAISE EXCEPTION 'MODE_TIDAK_VALID: %', COALESCE(p_mode, 'null');
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = p_employee_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'KARYAWAN_TIDAK_DITEMUKAN';
  END IF;

  IF p_disnaker_registered_date IS NOT NULL AND p_disnaker_registered_date > v_today THEN
    RAISE EXCEPTION 'TANGGAL_DISNAKER_TIDAK_VALID';
  END IF;

  IF p_mode = 'extend' THEN
    IF v_number IS NULL OR p_start_date IS NULL OR p_end_date IS NULL THEN
      RAISE EXCEPTION 'DATA_KONTRAK_TIDAK_LENGKAP';
    END IF;
    IF p_end_date <= p_start_date THEN
      RAISE EXCEPTION 'TANGGAL_AKHIR_TIDAK_VALID';
    END IF;
    IF COALESCE(v_profile.contract_type, '') = 'permanent' THEN
      RAISE EXCEPTION 'SUDAH_KARYAWAN_TETAP';
    END IF;
    IF v_profile.contract_end_date IS NOT NULL
       AND p_start_date <> v_profile.contract_end_date + 1 THEN
      RAISE EXCEPTION 'TANGGAL_MULAI_TIDAK_SAMBUNG: harus %', (v_profile.contract_end_date + 1);
    END IF;

    v_max_total := public.contract_param_int('contract.pkwt_max_total_months', v_today);
    v_max_extensions := public.contract_param_int('contract.pkwt_max_extensions', v_today);

    v_basis := COALESCE(v_profile.join_date, p_start_date);
    v_total_months := public.pkwt_months(v_basis, p_end_date);
    IF v_total_months > v_max_total THEN
      RAISE EXCEPTION 'PKWT_MELEBIHI_MAKS_%_BULAN', v_max_total;
    END IF;

    -- Jumlah kontrak = tanggal mulai berbeda sejak masuk (kontrak pertama dimulai di join_date).
    SELECT count(DISTINCT d) INTO v_contracts FROM (
      SELECT v_basis AS d
      UNION SELECT h.start_date FROM public.contract_history h
       WHERE h.employee_id = p_employee_id AND h.contract_type = 'contract' AND h.start_date IS NOT NULL
      UNION SELECT v_profile.contract_start_date WHERE COALESCE(v_profile.contract_type, '') = 'contract'
      UNION SELECT p_start_date
    ) s WHERE d IS NOT NULL AND d >= v_basis AND d <= p_start_date;
    IF v_contracts - 1 > v_max_extensions THEN
      RAISE EXCEPTION 'PKWT_PERPANJANGAN_MAKS_%_KALI', v_max_extensions;
    END IF;

    UPDATE public.profiles
       SET contract_type = 'contract',
           contract_number = v_number,
           contract_start_date = p_start_date,
           contract_end_date = p_end_date
     WHERE id = p_employee_id;

    v_mode_label := 'Perpanjang PKWT';
  ELSE
    IF p_start_date IS NULL THEN
      RAISE EXCEPTION 'DATA_KONTRAK_TIDAK_LENGKAP';
    END IF;
    IF COALESCE(v_profile.contract_type, '') = 'permanent' THEN
      RAISE EXCEPTION 'SUDAH_KARYAWAN_TETAP';
    END IF;

    UPDATE public.profiles
       SET contract_type = 'permanent',
           contract_number = COALESCE(v_number, contract_number),
           contract_start_date = p_start_date,
           contract_end_date = NULL,
           probation_end_date = NULL
     WHERE id = p_employee_id;

    v_total_months := NULL;
    v_mode_label := 'Angkat karyawan tetap';
  END IF;

  -- Baris riwayat yang baru saja dibuat trigger trg_log_contract_change (transaksi yang sama).
  SELECT id INTO v_history_id
    FROM public.contract_history
   WHERE employee_id = p_employee_id
     AND created_by IS NOT DISTINCT FROM v_uid
     AND created_at = now()
   ORDER BY created_at DESC
   LIMIT 1;

  IF v_history_id IS NOT NULL THEN
    UPDATE public.contract_history
       SET notes = '[' || v_mode_label || ']' || COALESCE(' ' || NULLIF(btrim(p_notes), ''), ''),
           disnaker_registered_date = CASE WHEN p_mode = 'extend' THEN p_disnaker_registered_date ELSE disnaker_registered_date END
     WHERE id = v_history_id;
  END IF;

  -- Kompensasi untuk kontrak PKWT yang berakhir (kontrak lama).
  IF p_compensation_amount IS NOT NULL THEN
    IF v_profile.contract_start_date IS NULL OR v_profile.contract_end_date IS NULL
       OR COALESCE(v_profile.contract_type, '') <> 'contract' THEN
      RAISE EXCEPTION 'KOMPENSASI_TIDAK_VALID';
    END IF;
    v_compensation := public.apply_pkwt_compensation(p_employee_id, v_profile.contract_number,
      v_profile.contract_start_date,
      CASE WHEN p_mode = 'permanent' THEN LEAST(v_profile.contract_end_date, p_start_date - 1) ELSE v_profile.contract_end_date END,
      p_compensation_wage, p_compensation_recommended, p_compensation_amount, p_compensation_reason,
      p_compensation_month, p_compensation_year, CASE WHEN p_mode = 'extend' THEN 'extension' ELSE 'permanent' END,
      v_history_id);
  END IF;

  RETURN jsonb_build_object(
    'employee_id', p_employee_id,
    'mode', p_mode,
    'contract_number', CASE WHEN p_mode = 'extend' THEN v_number ELSE COALESCE(v_number, v_profile.contract_number) END,
    'start_date', p_start_date,
    'end_date', CASE WHEN p_mode = 'extend' THEN p_end_date ELSE NULL END,
    'total_pkwt_months', v_total_months,
    'compensation', v_compensation
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.extend_employee_contract(uuid, text, text, date, date, text, date, numeric, numeric, numeric, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.extend_employee_contract(uuid, text, text, date, date, text, date, numeric, numeric, numeric, text, integer, integer) TO authenticated;

-- =========================================================================
-- 5. Masa percobaan (khusus PKWTT) & batas kontrak pertama
-- Error: PERCOBAAN_HANYA_PKWTT, PERCOBAAN_TIDAK_VALID, PERCOBAAN_MAKS_<n>_BULAN,
--        PKWT_PERTAMA_MAKS_<n>_BULAN
-- =========================================================================
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS probation_end_date date;
COMMENT ON COLUMN public.profiles.probation_end_date IS
  'Akhir masa percobaan (hanya PKWTT, maks contract.probation_max_months sejak join_date). NULL = tidak ada.';

CREATE OR REPLACE FUNCTION public.validate_profile_contract_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_max jsonb;
  v_months integer;
BEGIN
  IF NEW.probation_end_date IS NOT NULL AND (TG_OP = 'INSERT'
     OR NEW.probation_end_date IS DISTINCT FROM OLD.probation_end_date
     OR NEW.contract_type IS DISTINCT FROM OLD.contract_type
     OR NEW.join_date IS DISTINCT FROM OLD.join_date) THEN
    IF COALESCE(NEW.contract_type, '') = 'contract' THEN
      RAISE EXCEPTION 'PERCOBAAN_HANYA_PKWTT';
    END IF;
    IF NEW.join_date IS NULL OR NEW.probation_end_date < NEW.join_date THEN
      RAISE EXCEPTION 'PERCOBAAN_TIDAK_VALID';
    END IF;
    v_max := COALESCE(public.policy_param_internal('contract.probation_max_months', NEW.join_date),
                      public.policy_param_internal('contract.probation_max_months', v_today));
    IF v_max IS NOT NULL
       AND NEW.probation_end_date > (NEW.join_date + make_interval(months => (v_max #>> '{}')::int))::date - 1 THEN
      RAISE EXCEPTION 'PERCOBAAN_MAKS_%_BULAN', v_max #>> '{}';
    END IF;
  END IF;

  -- Kontrak pertama (dimulai di/ sebelum join_date) tidak boleh melebihi batas kontrak pertama.
  IF COALESCE(NEW.contract_type, '') = 'contract' AND NEW.contract_end_date IS NOT NULL AND NEW.join_date IS NOT NULL
     AND COALESCE(NEW.contract_start_date, NEW.join_date) <= NEW.join_date
     AND (TG_OP = 'INSERT'
          OR NEW.contract_end_date IS DISTINCT FROM OLD.contract_end_date
          OR NEW.contract_start_date IS DISTINCT FROM OLD.contract_start_date
          OR NEW.contract_type IS DISTINCT FROM OLD.contract_type) THEN
    v_max := public.policy_param_internal('contract.pkwt_first_max_months', v_today);
    v_months := public.pkwt_months(NEW.join_date, NEW.contract_end_date);
    IF v_max IS NOT NULL AND v_months > (v_max #>> '{}')::int THEN
      RAISE EXCEPTION 'PKWT_PERTAMA_MAKS_%_BULAN', v_max #>> '{}';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_profile_contract_rules() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_profile_contract_rules ON public.profiles;
CREATE TRIGGER trg_validate_profile_contract_rules
BEFORE INSERT OR UPDATE OF probation_end_date, contract_type, join_date, contract_start_date, contract_end_date
ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.validate_profile_contract_rules();

-- =========================================================================
-- 7. Pengingat akhir kontrak (H-30 & H-7 dari contract.reminder_days)
--    Dedup: contract_reminders_log (employee_id, contract_end_date, reminder_type) + event_key unik.
--    Bila jadwal terlewat, pengingat dengan H terkecil yang sudah lewat tetap dikirim (sekali).
--    HR/admin: semua pengingat. Atasan (profiles.reports_to): semua pengingat.
--    Karyawan: hanya H terkecil (kewajiban pemberitahuan 7 hari).
-- =========================================================================
ALTER TABLE public.contract_reminders_log DROP CONSTRAINT IF EXISTS contract_reminders_log_reminder_type_check;
ALTER TABLE public.contract_reminders_log ADD CONSTRAINT contract_reminders_log_reminder_type_check
  CHECK (reminder_type ~ '^H[0-9]+$' OR reminder_type = 'EXPIRED');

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
  'policy_parameter_reminder',
  'leave_entitlement_granted',
  'contract_ending_reminder', 'contract_ending_notice'
));

-- Mengembalikan pengingat yang baru dibuat (untuk email dari edge function).
-- p_today untuk pengujian; default = hari ini WIB.
CREATE OR REPLACE FUNCTION public.send_contract_reminders(p_today date DEFAULT NULL)
RETURNS TABLE (employee_id uuid, contract_end_date date, reminder_type text, days_left integer, notify_employee boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_today date := COALESCE(p_today, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_days integer[];
  v_min integer;
  r record;
  v_bucket integer;
  v_type text;
  v_left integer;
  v_title text;
  v_message text;
BEGIN
  SELECT array_agg(x::int ORDER BY x::int) INTO v_days
    FROM jsonb_array_elements_text(COALESCE(public.policy_param_internal('contract.reminder_days', v_today), '[]'::jsonb)) x;
  IF v_days IS NULL THEN RETURN; END IF;
  v_min := v_days[1];

  FOR r IN
    SELECT p.id, p.full_name, p.jabatan, p.contract_number, p.contract_end_date AS end_date, p.reports_to
      FROM public.profiles p
     WHERE COALESCE(p.contract_type, '') = 'contract'
       AND p.status = 'Active'
       AND p.contract_end_date IS NOT NULL
       AND p.contract_end_date >= v_today
       AND p.contract_end_date <= v_today + v_days[array_length(v_days, 1)]
       AND NOT public.is_admin_account(p.id)
  LOOP
    v_left := r.end_date - v_today;
    IF v_left = 0 THEN
      v_type := 'EXPIRED';
    ELSE
      SELECT min(d) INTO v_bucket FROM unnest(v_days) d WHERE d >= v_left;
      v_type := 'H' || v_bucket;
    END IF;

    INSERT INTO public.contract_reminders_log (employee_id, contract_end_date, reminder_type, channels, status)
    VALUES (r.id, r.end_date, v_type, jsonb_build_object('in_app', true), 'sent')
    ON CONFLICT (employee_id, contract_end_date, reminder_type) DO NOTHING;
    CONTINUE WHEN NOT FOUND;

    v_title := CASE WHEN v_type = 'EXPIRED' THEN 'Kontrak berakhir hari ini: ' || r.full_name
                    ELSE format('Kontrak berakhir %s hari lagi: %s', v_left, r.full_name) END;
    v_message := format('%s · No. %s · berakhir %s. Putuskan perpanjangan, pengangkatan, atau pengakhiran kontrak.',
                        COALESCE(r.jabatan, '-'), COALESCE(r.contract_number, '-'), to_char(r.end_date, 'DD-MM-YYYY'));

    -- HR & admin
    INSERT INTO public.attendance_notifications (user_id, notif_type, title, message, target_role, event_key)
    SELECT DISTINCT ur.user_id, 'contract_ending_reminder', v_title, v_message, 'hr',
           format('contract_end:%s:%s:%s:%s', r.id, r.end_date, v_type, ur.user_id)
      FROM public.user_roles ur
     WHERE ur.role IN ('admin'::public.app_role, 'hr'::public.app_role)
    ON CONFLICT (event_key) WHERE event_key IS NOT NULL DO NOTHING;

    -- Atasan langsung (bila bukan HR/admin, yang sudah menerima di atas)
    IF r.reports_to IS NOT NULL AND r.reports_to <> r.id AND NOT EXISTS (
         SELECT 1 FROM public.user_roles ur WHERE ur.user_id = r.reports_to
            AND ur.role IN ('admin'::public.app_role, 'hr'::public.app_role)) THEN
      INSERT INTO public.attendance_notifications (user_id, notif_type, title, message, target_role, event_key)
      VALUES (r.reports_to, 'contract_ending_reminder', v_title, v_message, 'employee',
              format('contract_end:%s:%s:%s:%s', r.id, r.end_date, v_type, r.reports_to))
      ON CONFLICT (event_key) WHERE event_key IS NOT NULL DO NOTHING;
    END IF;

    -- Pemberitahuan ke karyawan (H terkecil, mis. H-7)
    IF v_type = 'H' || v_min THEN
      INSERT INTO public.attendance_notifications (user_id, notif_type, title, message, target_role, event_key)
      VALUES (r.id, 'contract_ending_notice', 'Pemberitahuan berakhirnya kontrak kerja',
              format('Kontrak kerja Anda (No. %s) berakhir %s. HR akan menghubungi Anda mengenai kelanjutan kontrak.',
                     COALESCE(r.contract_number, '-'), to_char(r.end_date, 'DD-MM-YYYY')),
              'employee', format('contract_notice:%s:%s:%s', r.id, r.end_date, v_type))
      ON CONFLICT (event_key) WHERE event_key IS NOT NULL DO NOTHING;
    END IF;

    employee_id := r.id;
    contract_end_date := r.end_date;
    reminder_type := v_type;
    days_left := v_left;
    notify_employee := (v_type = 'H' || v_min);
    RETURN NEXT;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.send_contract_reminders(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_contract_reminders(date) TO service_role;
