-- Migration 0042: upah sakit berkepanjangan (UU 27/2026; PP Kemika Pasal 12 ayat 6) — prompt 08 bagian C.
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0041 (butuh jenis nilai pay_schedule). Idempoten.
--
-- Parameter berversi (Pusat Parameter), tidak di-hard-code:
--   leave.long_sick_pay_schedule  persentase upah per bulan ke-n sejak mulai episode sakit
--                                 ([1–4: 100%, 5–8: 75%, 9–12: 50%, 13+: 25%]); dipakai payroll.
--
-- Isi:
--   1. Parameter + nilai awal.
--   2. leave_requests.long_sick (+ siapa/kapan menandai). Hanya admin/HR yang boleh menandai,
--      hanya untuk pengajuan sakit dengan surat dokter terlampir. Rangkaian sakit bertanda yang
--      bersambung (pengajuan berikutnya mulai paling lambat hari kerja berikutnya) = satu episode
--      sejak tanggal mulai pertama (dihitung di src/lib/leavePaySchedule.ts).
--   3. set_long_sick_flag(p_request_id, p_flag): RPC admin/HR + approval_audit_logs.
--   4. Kolom payroll potongan_sakit_berkepanjangan, hari_sakit_berkepanjangan, sakit_berkepanjangan_detail
--      (mengurangi bruto seperti mangkir; BPJS tetap dari upah tetap penuh).

-- =========================================================================
-- 1. Parameter
-- =========================================================================
INSERT INTO public.policy_parameter_definitions
  (key, group_key, value_kind, min_value, max_value, allowed_values, required_from, is_public, display_order)
VALUES
  ('leave.long_sick_pay_schedule', 'leave', 'pay_schedule', NULL, NULL, NULL, NULL, true, 160)
ON CONFLICT (key) DO UPDATE SET
  group_key = EXCLUDED.group_key, value_kind = EXCLUDED.value_kind, min_value = EXCLUDED.min_value,
  max_value = EXCLUDED.max_value, allowed_values = EXCLUDED.allowed_values,
  required_from = EXCLUDED.required_from, is_public = EXCLUDED.is_public, display_order = EXCLUDED.display_order;

DO $$
DECLARE
  v_from date := COALESCE(
    (SELECT (value->>'pp2027_effective_from')::date FROM public.system_settings WHERE key = 'policy_parameters_config'),
    DATE '2026-12-21');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'leave.long_sick_pay_schedule') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('leave.long_sick_pay_schedule', '[
        {"from_month": 1, "to_month": 4, "percent": 100},
        {"from_month": 5, "to_month": 8, "percent": 75},
        {"from_month": 9, "to_month": 12, "percent": 50},
        {"from_month": 13, "to_month": null, "percent": 25}
      ]'::jsonb, v_from,
      'UU 27/2026 & PP Kemika Pasal 12 ayat 6 — versi awal dari migrasi 0042, mohon diperiksa HR');
  END IF;
END $$;

-- =========================================================================
-- 2. Penanda sakit berkepanjangan
-- =========================================================================
ALTER TABLE public.leave_requests ADD COLUMN IF NOT EXISTS long_sick boolean NOT NULL DEFAULT false;
ALTER TABLE public.leave_requests ADD COLUMN IF NOT EXISTS long_sick_marked_by uuid;
ALTER TABLE public.leave_requests ADD COLUMN IF NOT EXISTS long_sick_marked_at timestamptz;
COMMENT ON COLUMN public.leave_requests.long_sick IS
  'Sakit berkepanjangan (ditandai admin/HR, wajib surat dokter). Rangkaian yang bersambung = satu episode untuk upah bertahap.';

-- Error: AKSES_DITOLAK, SAKIT_BERKEPANJANGAN_HANYA_SAKIT, SURAT_DOKTER_WAJIB_DILAMPIRKAN
CREATE OR REPLACE FUNCTION public.guard_long_sick_flag()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.long_sick) OR (TG_OP = 'UPDATE' AND NEW.long_sick IS DISTINCT FROM OLD.long_sick) THEN
    IF actor IS NOT NULL AND NOT (public.has_role(actor, 'admin'::public.app_role) OR public.has_role(actor, 'hr'::public.app_role)) THEN
      RAISE EXCEPTION 'AKSES_DITOLAK';
    END IF;
    NEW.long_sick_marked_by := actor;
    NEW.long_sick_marked_at := now();
  END IF;
  IF NEW.long_sick THEN
    IF NEW.leave_type IS DISTINCT FROM 'sakit'::public.leave_type THEN RAISE EXCEPTION 'SAKIT_BERKEPANJANGAN_HANYA_SAKIT'; END IF;
    IF NEW.attachment_url IS NULL THEN RAISE EXCEPTION 'SURAT_DOKTER_WAJIB_DILAMPIRKAN'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_long_sick_flag() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_long_sick_flag ON public.leave_requests;
CREATE TRIGGER trg_guard_long_sick_flag
BEFORE INSERT OR UPDATE ON public.leave_requests
FOR EACH ROW EXECUTE FUNCTION public.guard_long_sick_flag();

-- =========================================================================
-- 3. RPC
-- =========================================================================
CREATE OR REPLACE FUNCTION public.set_long_sick_flag(p_request_id uuid, p_flag boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE actor uuid := auth.uid(); req record;
BEGIN
  IF actor IS NULL OR NOT (public.has_role(actor, 'admin'::public.app_role) OR public.has_role(actor, 'hr'::public.app_role)) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK';
  END IF;
  SELECT id, user_id, long_sick INTO req FROM public.leave_requests WHERE id = p_request_id FOR UPDATE;
  IF req.id IS NULL THEN RAISE EXCEPTION 'PENGAJUAN_TIDAK_DITEMUKAN'; END IF;
  IF req.long_sick IS NOT DISTINCT FROM p_flag THEN RETURN; END IF;
  UPDATE public.leave_requests SET long_sick = p_flag, updated_at = now() WHERE id = p_request_id;
  INSERT INTO public.approval_audit_logs(request_type, request_id, action_type, performed_by, target_user_id, details, notes)
  VALUES ('leave', p_request_id, CASE WHEN p_flag THEN 'long_sick_marked' ELSE 'long_sick_unmarked' END, actor, req.user_id,
          jsonb_build_object('long_sick', p_flag), 'Sakit berkepanjangan (PP Kemika Pasal 12 ayat 6)');
END;
$$;
REVOKE ALL ON FUNCTION public.set_long_sick_flag(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_long_sick_flag(uuid, boolean) TO authenticated;

-- =========================================================================
-- 4. Payroll
-- =========================================================================
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS potongan_sakit_berkepanjangan numeric NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS hari_sakit_berkepanjangan integer NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS sakit_berkepanjangan_detail jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.payroll DROP CONSTRAINT IF EXISTS payroll_sakit_berkepanjangan_check;
ALTER TABLE public.payroll ADD CONSTRAINT payroll_sakit_berkepanjangan_check
  CHECK (potongan_sakit_berkepanjangan >= 0 AND hari_sakit_berkepanjangan >= 0);
COMMENT ON COLUMN public.payroll.potongan_sakit_berkepanjangan IS
  'Σ (100% − persen) × upah tetap × hari kerja ÷ divisor.daily_wage untuk hari sakit berkepanjangan bulan ke-n (leave.long_sick_pay_schedule). Mengurangi bruto.';
COMMENT ON COLUMN public.payroll.sakit_berkepanjangan_detail IS '[{month, percent, days, amount}] per bulan ke-n, untuk baris slip.';
