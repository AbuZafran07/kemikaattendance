-- Migration 0030: cuti tahunan PP 2027 (prompt 03/07 bagian D).
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0027, 0028, 0029. Idempoten.
--
-- Angka kebijakan TIDAK di-hard-code. Semuanya parameter berversi dari 0027 yang dibaca
-- pada tanggal yang relevan:
--   leave.annual_quota              kuota cuti tahunan (12)
--   leave.first_entitlement_months  masa kerja hak pertama (12 bulan)
--   leave.request_notice_days       batas pengajuan, hari kalender (7)
-- Untuk tahun/tanggal sebelum parameter berlaku (≤ 2026), logika lama 0019 dipakai apa adanya.
--
-- Isi:
--   1. leave_policy: reset 1 Januari, tanpa carry-over, batas pengajuan dari parameter.
--   2. ensure_leave_balance: kuota & masa kerja dari parameter (tahun ≥ 2027); akun admin = 0.
--   3. grant_first_annual_leave(): hak pertama di tengah tahun pada tanggal genap masa kerja.
--   4. Penundaan sisa cuti atas permintaan tertulis Perusahaan (PP Pasal 11 ayat 5).

-- =========================================================================
-- 1. leave_policy
-- =========================================================================
DO $$
DECLARE
  v_from date;
  v_notice jsonb;
BEGIN
  SELECT (value ->> 'pp2027_effective_from')::date INTO v_from
    FROM public.system_settings WHERE key = 'policy_parameters_config';
  IF v_from IS NULL THEN
    RAISE EXCEPTION 'policy_parameters_config.pp2027_effective_from belum ada. Jalankan 0027_policy_parameters.sql terlebih dahulu.';
  END IF;
  v_notice := public.policy_param('leave.request_notice_days', v_from);
  IF v_notice IS NULL THEN
    RAISE EXCEPTION 'Parameter leave.request_notice_days belum ada. Jalankan 0027_policy_parameters.sql terlebih dahulu.';
  END IF;

  UPDATE public.system_settings
     SET value = value || jsonb_build_object(
           'auto_reset_on_anniversary', false,
           'reset_month', 1,
           'carry_over_enabled', false,
           'max_carry_over_days', 0,
           -- Cerminan parameter untuk layar lama; sumber kebenaran tetap leave.request_notice_days.
           'min_notice_days', v_notice,
           'min_days_advance_request', v_notice)
   WHERE key = 'leave_policy';
END $$;

-- =========================================================================
-- 2. ensure_leave_balance: parameter berversi untuk tahun ≥ 2027
-- =========================================================================
CREATE OR REPLACE FUNCTION public.ensure_leave_balance(p_user_id uuid, p_year integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE prof record; policy jsonb; default_quota integer; tenure_months numeric; quota_val integer;
  v_jan1 date := make_date(p_year, 1, 1);
  v_quota jsonb; v_months jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM public.leave_balances WHERE user_id = p_user_id AND year = p_year) THEN
    RETURN;
  END IF;
  SELECT join_date, annual_leave_quota INTO prof FROM public.profiles WHERE id = p_user_id;
  v_quota := public.policy_param('leave.annual_quota', v_jan1);
  v_months := public.policy_param('leave.first_entitlement_months', v_jan1);

  IF v_quota IS NULL OR v_months IS NULL THEN
    -- Tahun sebelum PP 2027: persis logika 0019.
    SELECT value INTO policy FROM public.system_settings WHERE key = 'leave_policy';
    default_quota := COALESCE((policy->>'annual_leave_quota')::integer, 12);
    IF prof.join_date IS NULL THEN
      quota_val := 0;
    ELSE
      tenure_months := ((p_year || '-01-01')::date - prof.join_date) / 30.44;
      IF tenure_months >= 12 THEN
        quota_val := COALESCE(NULLIF(prof.annual_leave_quota, 0), default_quota);
      ELSE
        quota_val := 0;
      END IF;
    END IF;
  ELSIF prof.join_date IS NULL OR public.is_admin_account(p_user_id) THEN
    -- Akun super admin bukan karyawan: tidak punya saldo cuti.
    quota_val := 0;
  ELSIF (prof.join_date + make_interval(months => (v_months #>> '{}')::integer))::date <= v_jan1 THEN
    -- Sudah genap masa kerja hak pertama per 1 Januari: kuota penuh.
    quota_val := (v_quota #>> '{}')::integer;
  ELSE
    -- Belum genap: 0 dulu, dinaikkan grant_first_annual_leave pada tanggal genapnya.
    quota_val := 0;
  END IF;

  INSERT INTO public.leave_balances(user_id, year, quota, used, adjustment)
  VALUES (p_user_id, p_year, quota_val, 0, 0)
  ON CONFLICT (user_id, year) DO NOTHING;
END; $function$;

-- =========================================================================
-- 3. Hak pertama cuti tahunan di tengah tahun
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
  'policy_parameter_reminder',
  'leave_entitlement_granted'
));

-- Dipanggil harian dari attendance-end-of-day-check (service_role). Idempoten: hanya menaikkan
-- saldo tahun berjalan yang kuotanya masih 0 dan belum ditutup. Parameter dibaca pada tanggal
-- genap masa kerja, jadi ulang tahun kerja sebelum PP 2027 berlaku tidak diberi hak retroaktif.
-- p_today untuk pengujian; default = hari ini WIB. Mengembalikan jumlah karyawan yang diberi hak.
CREATE OR REPLACE FUNCTION public.grant_first_annual_leave(p_today date DEFAULT NULL)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_today date := COALESCE(p_today, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_year integer := extract(year FROM v_today)::integer;
  v_months_today jsonb; v_months jsonb; v_quota jsonb;
  v_anniv date; r record; v_updated integer; total integer := 0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.uid() IS NOT NULL
     AND NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK';
  END IF;
  v_months_today := public.policy_param('leave.first_entitlement_months', v_today);
  IF v_months_today IS NULL THEN RETURN 0; END IF;

  FOR r IN
    SELECT p.id, p.join_date FROM public.profiles p
     WHERE p.status = 'Active' AND p.join_date IS NOT NULL AND NOT public.is_admin_account(p.id)
  LOOP
    v_anniv := (r.join_date + make_interval(months => (v_months_today #>> '{}')::integer))::date;
    CONTINUE WHEN v_anniv > v_today OR extract(year FROM v_anniv)::integer <> v_year;
    -- Aturan yang berlaku pada tanggal genap masa kerja.
    v_months := public.policy_param('leave.first_entitlement_months', v_anniv);
    v_quota := public.policy_param('leave.annual_quota', v_anniv);
    CONTINUE WHEN v_months IS NULL OR v_quota IS NULL OR (v_quota #>> '{}')::integer <= 0;
    CONTINUE WHEN (r.join_date + make_interval(months => (v_months #>> '{}')::integer))::date > v_today;

    PERFORM public.ensure_leave_balance(r.id, v_year);
    UPDATE public.leave_balances
       SET quota = (v_quota #>> '{}')::integer, updated_at = now()
     WHERE user_id = r.id AND year = v_year AND quota = 0 AND NOT expired;
    GET DIAGNOSTICS v_updated = ROW_COUNT;
    CONTINUE WHEN v_updated = 0;

    INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, target_role, event_key)
    VALUES (r.id, 'leave_entitlement_granted', 'Hak Cuti Tahunan Aktif',
      format('Hak cuti tahunan Anda sudah aktif: %s hari untuk tahun %s, hangus 31 Desember %s.', v_quota #>> '{}', v_year, v_year),
      'employee', format('leave_entitlement_%s_%s', r.id, v_year))
    ON CONFLICT (event_key) WHERE event_key IS NOT NULL DO NOTHING;
    PERFORM public.sync_profile_leave(r.id);
    total := total + 1;
  END LOOP;
  RETURN total;
END; $function$;

REVOKE ALL ON FUNCTION public.grant_first_annual_leave(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grant_first_annual_leave(date) TO authenticated, service_role;

-- =========================================================================
-- 4. Penundaan sisa cuti atas permintaan tertulis Perusahaan (PP Pasal 11 ayat 5)
-- =========================================================================
CREATE TABLE IF NOT EXISTS public.leave_deferrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  from_year integer NOT NULL,
  to_year integer NOT NULL,
  days integer NOT NULL CHECK (days > 0),
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  memo_path text NOT NULL CHECK (length(trim(memo_path)) > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT leave_deferrals_next_year CHECK (to_year = from_year + 1),
  CONSTRAINT leave_deferrals_once_per_year UNIQUE (user_id, from_year)
);
COMMENT ON TABLE public.leave_deferrals IS
  'Penundaan sisa cuti tahunan ke tahun berikutnya atas permintaan tertulis Perusahaan (PP Pasal 11 ayat 5). Tulis hanya lewat defer_leave_balance.';

ALTER TABLE public.leave_deferrals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "HR and admin view leave deferrals" ON public.leave_deferrals;
CREATE POLICY "HR and admin view leave deferrals" ON public.leave_deferrals
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'hr'::public.app_role));
DROP POLICY IF EXISTS "Employees view own leave deferrals" ON public.leave_deferrals;
CREATE POLICY "Employees view own leave deferrals" ON public.leave_deferrals
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
REVOKE INSERT, UPDATE, DELETE ON public.leave_deferrals FROM anon, authenticated;
GRANT SELECT ON public.leave_deferrals TO authenticated;

-- Memindahkan p_days sisa cuti p_from_year ke p_from_year + 1 (adjustment). Bila tahun asal
-- belum ditutup, adjustment tahun asal dikurangi agar tidak terpakai dua kali; bila sudah
-- ditutup, sisa diambil dari expired_remaining. Memo wajib sudah diunggah ke
-- storage employee-documents/<user_id>/... . Error: AKSES_DITOLAK, AKUN_ADMIN, ALASAN_WAJIB,
-- MEMO_WAJIB, MEMO_TIDAK_DITEMUKAN, JUMLAH_TIDAK_VALID, SUDAH_DITUNDA, SISA_TIDAK_CUKUP_<n>,
-- TAHUN_TUJUAN_SUDAH_TUTUP.
CREATE OR REPLACE FUNCTION public.defer_leave_balance(
  p_user_id uuid, p_from_year integer, p_days integer, p_reason text, p_memo_path text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  src record; dst record; v_remaining integer; v_id uuid;
  v_reason text := regexp_replace(COALESCE(p_reason, ''), E'[\\x00-\\x1F\\x7F]', '', 'g');
BEGIN
  IF actor IS NULL OR NOT (public.has_role(actor, 'admin'::public.app_role) OR public.has_role(actor, 'hr'::public.app_role)) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK';
  END IF;
  IF public.is_admin_account(p_user_id) THEN RAISE EXCEPTION 'AKUN_ADMIN'; END IF;
  IF length(trim(v_reason)) = 0 THEN RAISE EXCEPTION 'ALASAN_WAJIB'; END IF;
  IF length(v_reason) > 1000 THEN RAISE EXCEPTION 'ALASAN_TERLALU_PANJANG'; END IF;
  IF p_memo_path IS NULL OR length(trim(p_memo_path)) = 0 THEN RAISE EXCEPTION 'MEMO_WAJIB'; END IF;
  IF left(p_memo_path, length(p_user_id::text) + 1) <> p_user_id::text || '/'
     OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'employee-documents' AND o.name = p_memo_path) THEN
    RAISE EXCEPTION 'MEMO_TIDAK_DITEMUKAN';
  END IF;
  IF p_days IS NULL OR p_days <= 0 THEN RAISE EXCEPTION 'JUMLAH_TIDAK_VALID'; END IF;
  IF EXISTS (SELECT 1 FROM public.leave_deferrals WHERE user_id = p_user_id AND from_year = p_from_year) THEN
    RAISE EXCEPTION 'SUDAH_DITUNDA';
  END IF;

  PERFORM public.ensure_leave_balance(p_user_id, p_from_year);
  SELECT quota, adjustment, used, expired, expired_remaining INTO src
    FROM public.leave_balances WHERE user_id = p_user_id AND year = p_from_year FOR UPDATE;
  v_remaining := CASE WHEN src.expired THEN COALESCE(src.expired_remaining, 0)
                      ELSE GREATEST(src.quota + src.adjustment - src.used, 0) END;
  IF p_days > v_remaining THEN RAISE EXCEPTION 'SISA_TIDAK_CUKUP_%', v_remaining; END IF;

  PERFORM public.ensure_leave_balance(p_user_id, p_from_year + 1);
  SELECT expired INTO dst FROM public.leave_balances WHERE user_id = p_user_id AND year = p_from_year + 1 FOR UPDATE;
  IF dst.expired THEN RAISE EXCEPTION 'TAHUN_TUJUAN_SUDAH_TUTUP'; END IF;

  IF NOT src.expired THEN
    UPDATE public.leave_balances SET adjustment = adjustment - p_days, updated_at = now()
     WHERE user_id = p_user_id AND year = p_from_year;
  END IF;
  UPDATE public.leave_balances SET adjustment = adjustment + p_days, updated_at = now()
   WHERE user_id = p_user_id AND year = p_from_year + 1;

  INSERT INTO public.leave_deferrals(user_id, from_year, to_year, days, reason, memo_path, created_by)
  VALUES (p_user_id, p_from_year, p_from_year + 1, p_days, v_reason, p_memo_path, actor)
  RETURNING id INTO v_id;

  INSERT INTO public.approval_audit_logs(request_type, request_id, action_type, performed_by, target_user_id, details, notes)
  VALUES ('leave_deferral', v_id, 'defer', actor, p_user_id,
    jsonb_build_object('from_year', p_from_year, 'to_year', p_from_year + 1, 'days', p_days,
      'from_year_expired', src.expired, 'remaining_before', v_remaining, 'memo_path', p_memo_path),
    v_reason);

  PERFORM public.sync_profile_leave(p_user_id);
  RETURN v_id;
END; $function$;

REVOKE ALL ON FUNCTION public.defer_leave_balance(uuid, integer, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.defer_leave_balance(uuid, integer, integer, text, text) TO authenticated;
