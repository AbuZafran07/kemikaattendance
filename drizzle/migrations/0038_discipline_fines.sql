-- 0038 — Denda disiplin bertingkat (prompt 07/07 bagian L, Peraturan Perusahaan Pasal 8).
-- Idempoten: aman dijalankan ulang. Jalankan SETELAH 0037.
--
-- DEFAULT NONAKTIF: fine.enabled = false (dari 0027). Aktifkan hanya setelah Peraturan Perusahaan
-- 2027–2029 disahkan Disnaker, dengan membuat versi baru fine.enabled = true di Pusat Pengaturan
-- Parameter (tanggal berlaku = tanggal mulai denda).
--
--   1. Nilai awal fine.tiers & fine.max_per_period (bila belum pernah diisi).
--   2. late_reasons.category ('biasa' | 'darurat') + RPC set_late_reason_category (admin/HR).
--   3. Kolom payroll: denda_disiplin, denda_disiplin_detail, pengembalian_denda.
--   4. payroll_periods.finalized_at (tanggal slip terbit, untuk batas keberatan).
--   5. fine_objections (keberatan denda) + RPC submit_fine_objection (karyawan)
--      & decide_fine_objection (admin).
-- Perhitungan denda dilakukan saat generate payroll (src/lib/disciplineFine.ts), seperti mangkir.
-- Payroll yang sudah final tidak diubah.

-- =========================================================================
-- 1. Nilai awal parameter denda
-- =========================================================================
DO $$
DECLARE
  v_from date := COALESCE(
    (SELECT (value->>'pp2027_effective_from')::date FROM public.system_settings WHERE key = 'policy_parameters_config'),
    DATE '2026-12-21');
  v_note text := 'PP 2027–2029 Pasal 8 (draf) — versi awal dari migrasi 0038; berlaku hanya bila fine.enabled = true';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'fine.tiers') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('fine.tiers', '[
        {"from_occurrence": 1, "amount": 25000},
        {"from_occurrence": 3, "amount": 50000},
        {"from_occurrence": 5, "amount": 75000}
      ]'::jsonb, v_from, v_note);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'fine.max_per_period') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('fine.max_per_period', '300000'::jsonb, v_from, v_note);
  END IF;
END $$;

-- =========================================================================
-- 2. Kategori alasan telat (darurat / keadaan memaksa)
-- =========================================================================
ALTER TABLE public.late_reasons ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'biasa';
ALTER TABLE public.late_reasons DROP CONSTRAINT IF EXISTS late_reasons_category_check;
ALTER TABLE public.late_reasons ADD CONSTRAINT late_reasons_category_check CHECK (category IN ('biasa', 'darurat'));
COMMENT ON COLUMN public.late_reasons.category IS
  'darurat = keadaan memaksa (banjir, kecelakaan, bencana, gangguan transportasi umum). Bila disetujui dan ada lampiran bukti, tidak dihitung denda (tetap tercatat).';

CREATE OR REPLACE FUNCTION public.set_late_reason_category(p_late_reason_id uuid, p_category text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT public.is_discipline_admin() THEN RAISE EXCEPTION 'Only admin/HR can classify late reasons'; END IF;
  IF p_category NOT IN ('biasa', 'darurat') THEN RAISE EXCEPTION 'KATEGORI_TIDAK_DIKENAL'; END IF;
  UPDATE public.late_reasons SET category = p_category WHERE id = p_late_reason_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Late reason not found'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.set_late_reason_category(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_late_reason_category(uuid, text) TO authenticated;

-- =========================================================================
-- 3. Kolom payroll
-- =========================================================================
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS denda_disiplin numeric NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS denda_disiplin_detail jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS pengembalian_denda numeric NOT NULL DEFAULT 0;
ALTER TABLE public.payroll DROP CONSTRAINT IF EXISTS payroll_denda_disiplin_check;
ALTER TABLE public.payroll ADD CONSTRAINT payroll_denda_disiplin_check
  CHECK (denda_disiplin >= 0 AND pengembalian_denda >= 0 AND jsonb_typeof(denda_disiplin_detail) = 'array');
COMMENT ON COLUMN public.payroll.denda_disiplin IS
  'Denda disiplin bertingkat (PP Pasal 8). Dipotong dari take home pay SETELAH PPh 21; bukan pengurang bruto, dasar BPJS, THR, atau lembur.';
COMMENT ON COLUMN public.payroll.denda_disiplin_detail IS
  'Kejadian disiplin periode ini: [{date, type, counted, excluded, occurrence, tier_amount, amount}].';
COMMENT ON COLUMN public.payroll.pengembalian_denda IS
  'Pengembalian denda dari keberatan yang disetujui (periode sebelumnya). Ditambahkan ke take home pay setelah PPh 21, tidak kena pajak.';

-- =========================================================================
-- 4. Tanggal slip terbit
-- =========================================================================
ALTER TABLE public.payroll_periods ADD COLUMN IF NOT EXISTS finalized_at timestamptz;

CREATE OR REPLACE FUNCTION public.set_payroll_period_finalized_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'finalized' AND OLD.status IS DISTINCT FROM 'finalized' THEN
    NEW.finalized_at := now();
  ELSIF NEW.status IS DISTINCT FROM 'finalized' THEN
    NEW.finalized_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_payroll_period_finalized_at ON public.payroll_periods;
CREATE TRIGGER trg_payroll_period_finalized_at
BEFORE UPDATE OF status ON public.payroll_periods
FOR EACH ROW EXECUTE FUNCTION public.set_payroll_period_finalized_at();

-- =========================================================================
-- 5. Keberatan denda
-- =========================================================================
CREATE TABLE IF NOT EXISTS public.fine_objections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  payroll_id uuid NOT NULL REFERENCES public.payroll(id) ON DELETE CASCADE,
  event_date date NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('telat', 'tidak_absen_pulang', 'pulang_cepat')),
  amount numeric NOT NULL CHECK (amount > 0),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 10 AND 1000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by uuid,
  decided_at timestamptz,
  decision_notes text,
  -- Periode payroll tempat pengembalian dibayarkan (diisi saat generate payroll berikutnya).
  refund_period_id uuid REFERENCES public.payroll_periods(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payroll_id, event_date, event_type)
);
CREATE INDEX IF NOT EXISTS idx_fine_objections_user ON public.fine_objections (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fine_objections_refund ON public.fine_objections (status, refund_period_id);
ALTER TABLE public.fine_objections ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, DELETE ON public.fine_objections FROM authenticated, anon;
GRANT SELECT, UPDATE ON public.fine_objections TO authenticated;
GRANT ALL ON public.fine_objections TO service_role;

DROP POLICY IF EXISTS "Employees view own fine objections" ON public.fine_objections;
CREATE POLICY "Employees view own fine objections" ON public.fine_objections
  FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Admin/HR view fine objections" ON public.fine_objections;
CREATE POLICY "Admin/HR view fine objections" ON public.fine_objections
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'hr'::public.app_role));
-- Admin/HR yang menjalankan generate payroll menautkan pengembalian ke periode (refund_period_id).
DROP POLICY IF EXISTS "Admin/HR link fine refunds" ON public.fine_objections;
CREATE POLICY "Admin/HR link fine refunds" ON public.fine_objections
  FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'hr'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'hr'::public.app_role));

-- Kolom keputusan hanya boleh berubah lewat decide_fine_objection.
CREATE OR REPLACE FUNCTION public.guard_fine_objection_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_setting('app.fine_objection_decision', true) = 'on' THEN RETURN NEW; END IF;
  IF ROW(NEW.user_id, NEW.payroll_id, NEW.event_date, NEW.event_type, NEW.amount, NEW.reason, NEW.status,
         NEW.decided_by, NEW.decided_at, NEW.decision_notes, NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.user_id, OLD.payroll_id, OLD.event_date, OLD.event_type, OLD.amount, OLD.reason, OLD.status,
         OLD.decided_by, OLD.decided_at, OLD.decision_notes, OLD.created_at) THEN
    RAISE EXCEPTION 'KEBERATAN_HANYA_LEWAT_RPC';
  END IF;
  IF NEW.refund_period_id IS NOT NULL AND NEW.status <> 'approved' THEN
    RAISE EXCEPTION 'PENGEMBALIAN_HANYA_UNTUK_KEBERATAN_DISETUJUI';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_guard_fine_objection_update ON public.fine_objections;
CREATE TRIGGER trg_guard_fine_objection_update
BEFORE UPDATE ON public.fine_objections
FOR EACH ROW EXECUTE FUNCTION public.guard_fine_objection_update();

-- Karyawan mengajukan keberatan atas satu kejadian di slip yang sudah terbit,
-- maksimal fine.objection_days hari kerja setelah slip terbit.
CREATE OR REPLACE FUNCTION public.submit_fine_objection(
  p_payroll_id uuid, p_event_date date, p_event_type text, p_reason text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_user uuid;
  v_detail jsonb;
  v_finalized timestamptz;
  v_finalized_date date;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_limit integer;
  v_elapsed integer;
  v_amount numeric;
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  SELECT p.user_id, p.denda_disiplin_detail, pp.finalized_at
    INTO v_user, v_detail, v_finalized
    FROM public.payroll p JOIN public.payroll_periods pp ON pp.id = p.period_id
   WHERE p.id = p_payroll_id;
  IF v_user IS NULL OR v_user <> v_uid THEN RAISE EXCEPTION 'SLIP_TIDAK_DITEMUKAN'; END IF;
  IF v_finalized IS NULL THEN RAISE EXCEPTION 'SLIP_BELUM_TERBIT'; END IF;

  v_finalized_date := (v_finalized AT TIME ZONE 'Asia/Jakarta')::date;
  v_limit := COALESCE((public.policy_param_internal('fine.objection_days', v_finalized_date))::text::integer, 0);
  SELECT COALESCE(sum(days), 0)::integer INTO v_elapsed
    FROM public.split_leave_days_by_year(v_finalized_date + 1, v_today);
  IF v_elapsed > v_limit THEN RAISE EXCEPTION 'BATAS_KEBERATAN_LEWAT_%', v_limit; END IF;

  SELECT (e->>'amount')::numeric INTO v_amount
    FROM jsonb_array_elements(v_detail) e
   WHERE e->>'date' = p_event_date::text AND e->>'type' = p_event_type
   LIMIT 1;
  IF COALESCE(v_amount, 0) <= 0 THEN RAISE EXCEPTION 'KEJADIAN_TANPA_DENDA'; END IF;

  INSERT INTO public.fine_objections (user_id, payroll_id, event_date, event_type, amount, reason)
  VALUES (v_uid, p_payroll_id, p_event_date, p_event_type, v_amount, btrim(p_reason))
  ON CONFLICT (payroll_id, event_date, event_type) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RAISE EXCEPTION 'KEBERATAN_SUDAH_DIAJUKAN'; END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_fine_objection(uuid, date, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_fine_objection(uuid, date, text, text) TO authenticated;

-- Keputusan keberatan: hanya akun admin. Disetujui → dikembalikan di payroll periode berikutnya.
CREATE OR REPLACE FUNCTION public.decide_fine_objection(p_id uuid, p_approve boolean, p_notes text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_rows integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN RAISE EXCEPTION 'HANYA_ADMIN'; END IF;
  IF NOT p_approve AND char_length(btrim(COALESCE(p_notes, ''))) = 0 THEN RAISE EXCEPTION 'CATATAN_WAJIB'; END IF;
  PERFORM set_config('app.fine_objection_decision', 'on', true);
  UPDATE public.fine_objections
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_by = auth.uid(), decided_at = now(), decision_notes = NULLIF(btrim(COALESCE(p_notes, '')), '')
   WHERE id = p_id AND status = 'pending';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  PERFORM set_config('app.fine_objection_decision', 'off', true);
  IF v_rows = 0 THEN RAISE EXCEPTION 'KEBERATAN_TIDAK_MENUNGGU'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.decide_fine_objection(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_fine_objection(uuid, boolean, text) TO authenticated;
