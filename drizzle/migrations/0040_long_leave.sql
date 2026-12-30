-- Migration 0040: istirahat panjang (UU 27/2026 Ps 118 ayat 2 huruf c, ayat 3–4) — prompt 08 bagian A.
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0039. Idempoten.
--
-- Parameter berversi (Pusat Parameter), tidak di-hard-code:
--   leave.long_leave_years         kelipatan masa kerja yang memberi hak (5 tahun)
--   leave.long_leave_days          lama istirahat panjang, hari KALENDER (30)
--   leave.long_leave_claim_months  batas waktu mengambil sejak hak timbul (24 bulan); lewat = hangus,
--                                  kecuali ditunda atas permintaan tertulis Perusahaan (defer_long_leave)
--   leave.long_leave_split_max     boleh diambil maksimal sekian kali (2)
-- Tanggal berlaku UU disimpan di system_settings.policy_parameters_config.uu27_effective_from
-- (2026-10-28). Hak yang timbul sebelum tanggal itu diberikan dengan eligible_date = tanggal UU.
--
-- Isi:
--   1. Parameter + tanggal berlaku UU.
--   2. Tabel long_leave_entitlements & long_leave_forfeitures, kolom leave_requests.long_leave_entitlement_id.
--   3. grant_long_leave(p_today): dipanggil harian dari attendance-end-of-day-check; juga backfill.
--   4. Validasi pengajuan istirahat_panjang (hari kalender, sisa hak, batas pecahan, pemberitahuan).
--   5. Saat disetujui pertama kali dalam satu tahun: sisa cuti tahunan tahun itu gugur
--      (adjustment negatif + approval_audit_logs). Ditolak/dihapus setelah disetujui: dikembalikan.
--   6. defer_long_leave: penundaan batas waktu atas permintaan tertulis Perusahaan (admin/HR).
-- Payroll: istirahat panjang dibayar penuh. Pengajuan yang disetujui menutup hari mangkir
-- (absenceData.ts sudah menganggap semua jenis pengajuan disetujui), jadi tidak ada potongan.

-- =========================================================================
-- 1. Parameter
-- =========================================================================
UPDATE public.system_settings
   SET value = value || jsonb_build_object('uu27_effective_from', '2026-10-28')
 WHERE key = 'policy_parameters_config' AND NOT (value ? 'uu27_effective_from');

INSERT INTO public.policy_parameter_definitions
  (key, group_key, value_kind, min_value, max_value, allowed_values, required_from, is_public, display_order)
VALUES
  ('leave.long_leave_years',        'leave', 'integer', 1, 40,  NULL, NULL, true, 70),
  ('leave.long_leave_days',         'leave', 'integer', 1, 90,  NULL, NULL, true, 80),
  ('leave.long_leave_claim_months', 'leave', 'integer', 1, 120, NULL, NULL, true, 90),
  ('leave.long_leave_split_max',    'leave', 'integer', 1, 10,  NULL, NULL, true, 100)
ON CONFLICT (key) DO UPDATE SET
  group_key = EXCLUDED.group_key, value_kind = EXCLUDED.value_kind, min_value = EXCLUDED.min_value,
  max_value = EXCLUDED.max_value, allowed_values = EXCLUDED.allowed_values,
  required_from = EXCLUDED.required_from, is_public = EXCLUDED.is_public, display_order = EXCLUDED.display_order;

DO $$
DECLARE
  v_from date := COALESCE(
    (SELECT (value->>'pp2027_effective_from')::date FROM public.system_settings WHERE key = 'policy_parameters_config'),
    DATE '2026-12-21');
  v_note text := 'UU 27/2026 Ps 118 ayat 2 huruf c — versi awal dari migrasi 0040, mohon diperiksa HR';
BEGIN
  INSERT INTO public.policy_parameters (key, value, effective_from, note)
  SELECT v.key, v.value, v_from, v_note
    FROM (VALUES
      ('leave.long_leave_years', '5'::jsonb),
      ('leave.long_leave_days', '30'::jsonb),
      ('leave.long_leave_claim_months', '24'::jsonb),
      ('leave.long_leave_split_max', '2'::jsonb)
    ) AS v(key, value)
   WHERE NOT EXISTS (SELECT 1 FROM public.policy_parameters p WHERE p.key = v.key);
END $$;

-- =========================================================================
-- 2. Tabel
-- =========================================================================
CREATE TABLE IF NOT EXISTS public.long_leave_entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  cycle_no integer NOT NULL CHECK (cycle_no >= 1),
  eligible_date date NOT NULL,
  expires_date date NOT NULL,
  days_total integer NOT NULL CHECK (days_total > 0),
  days_used integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active',
  annual_leave_forfeited_year integer,
  deferred_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT long_leave_entitlements_cycle_unique UNIQUE (user_id, cycle_no),
  CONSTRAINT long_leave_entitlements_dates CHECK (expires_date >= eligible_date),
  CONSTRAINT long_leave_entitlements_used CHECK (days_used >= 0 AND days_used <= days_total),
  CONSTRAINT long_leave_entitlements_status CHECK (status IN ('active', 'used', 'expired', 'deferred'))
);
COMMENT ON TABLE public.long_leave_entitlements IS
  'Hak istirahat panjang per siklus 5 tahun (UU 27/2026 Ps 118). Ditulis hanya lewat grant_long_leave, trigger pengajuan, dan defer_long_leave.';
COMMENT ON COLUMN public.long_leave_entitlements.annual_leave_forfeited_year IS
  'Tahun pertama yang cuti tahunannya gugur karena mengambil istirahat panjang (Ps 118 ayat 4).';

-- Satu baris per (karyawan, tahun) yang cuti tahunannya gugur; menyimpan jumlah hari untuk pengembalian.
CREATE TABLE IF NOT EXISTS public.long_leave_forfeitures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  year integer NOT NULL,
  entitlement_id uuid NOT NULL REFERENCES public.long_leave_entitlements(id) ON DELETE CASCADE,
  leave_request_id uuid NOT NULL REFERENCES public.leave_requests(id) ON DELETE CASCADE,
  days integer NOT NULL CHECK (days >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT long_leave_forfeitures_once_per_year UNIQUE (user_id, year)
);

ALTER TABLE public.leave_requests ADD COLUMN IF NOT EXISTS long_leave_entitlement_id uuid
  REFERENCES public.long_leave_entitlements(id) ON DELETE SET NULL;

ALTER TABLE public.long_leave_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.long_leave_forfeitures ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Employees view own long leave" ON public.long_leave_entitlements;
CREATE POLICY "Employees view own long leave" ON public.long_leave_entitlements
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "HR and admin view long leave" ON public.long_leave_entitlements;
CREATE POLICY "HR and admin view long leave" ON public.long_leave_entitlements
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'hr'::public.app_role));
DROP POLICY IF EXISTS "Employees view own long leave forfeitures" ON public.long_leave_forfeitures;
CREATE POLICY "Employees view own long leave forfeitures" ON public.long_leave_forfeitures
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "HR and admin view long leave forfeitures" ON public.long_leave_forfeitures;
CREATE POLICY "HR and admin view long leave forfeitures" ON public.long_leave_forfeitures
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'hr'::public.app_role));
REVOKE INSERT, UPDATE, DELETE ON public.long_leave_entitlements FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.long_leave_forfeitures FROM anon, authenticated;
GRANT SELECT ON public.long_leave_entitlements TO authenticated;
GRANT SELECT ON public.long_leave_forfeitures TO authenticated;
GRANT ALL ON public.long_leave_entitlements TO service_role;
GRANT ALL ON public.long_leave_forfeitures TO service_role;

-- =========================================================================
-- 3. Pemberian hak harian + backfill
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
  'leave_entitlement_granted',
  'contract_ending_reminder', 'contract_ending_notice',
  'long_leave_granted'
));

-- Idempoten. Untuk setiap karyawan aktif (bukan akun admin) yang masa kerjanya sudah mencapai
-- kelipatan leave.long_leave_years, buat hak siklus TERAKHIR bila belum ada:
--   eligible_date = GREATEST(join_date + n × tahun, tanggal berlaku UU)
--   expires_date  = eligible_date + leave.long_leave_claim_months
-- Siklus sebelum tanggal UU tidak diberikan (hanya siklus terakhir). Hak aktif yang lewat batas
-- waktu ditandai expired (hak yang ditunda/deferred tetap berlaku sampai expires_date barunya).
-- p_today untuk pengujian; default = hari ini WIB. Mengembalikan jumlah hak baru.
CREATE OR REPLACE FUNCTION public.grant_long_leave(p_today date DEFAULT NULL)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_today date := COALESCE(p_today, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_law date;
  v_years integer; v_days integer; v_claim integer;
  r record; v_service integer; v_cycle integer; v_anniv date; v_eligible date; v_expires date;
  total integer := 0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.uid() IS NOT NULL
     AND NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK';
  END IF;
  v_years := (public.policy_param_internal('leave.long_leave_years', v_today) #>> '{}')::integer;
  v_days  := (public.policy_param_internal('leave.long_leave_days', v_today) #>> '{}')::integer;
  v_claim := (public.policy_param_internal('leave.long_leave_claim_months', v_today) #>> '{}')::integer;
  IF v_years IS NULL OR v_days IS NULL OR v_claim IS NULL OR v_years <= 0 THEN RETURN 0; END IF;
  SELECT (value->>'uu27_effective_from')::date INTO v_law FROM public.system_settings WHERE key = 'policy_parameters_config';
  IF v_law IS NULL OR v_today < v_law THEN RETURN 0; END IF;

  UPDATE public.long_leave_entitlements
     SET status = 'expired', updated_at = now()
   WHERE status IN ('active', 'deferred') AND expires_date < v_today;

  FOR r IN
    SELECT p.id, p.join_date FROM public.profiles p
     WHERE p.status = 'Active' AND p.join_date IS NOT NULL AND p.join_date <= v_today
       AND NOT public.is_admin_account(p.id)
  LOOP
    v_service := extract(year FROM age(v_today, r.join_date))::integer;
    v_cycle := v_service / v_years;
    CONTINUE WHEN v_cycle < 1;
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM public.long_leave_entitlements e WHERE e.user_id = r.id AND e.cycle_no >= v_cycle);
    v_anniv := (r.join_date + make_interval(years => v_cycle * v_years))::date;
    v_eligible := GREATEST(v_anniv, v_law);
    v_expires := (v_eligible + make_interval(months => v_claim))::date - 1;
    CONTINUE WHEN v_expires < v_today;

    INSERT INTO public.long_leave_entitlements(user_id, cycle_no, eligible_date, expires_date, days_total)
    VALUES (r.id, v_cycle, v_eligible, v_expires, v_days)
    ON CONFLICT (user_id, cycle_no) DO NOTHING;
    CONTINUE WHEN NOT FOUND;

    INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, target_role, event_key)
    VALUES (r.id, 'long_leave_granted', 'Hak Istirahat Panjang Aktif',
      format('Hak istirahat panjang Anda sudah aktif: %s hari kalender dengan upah penuh. Ambil paling lambat %s. Mengambil istirahat panjang menggugurkan cuti tahunan pada tahun pengambilannya.',
             v_days, to_char(v_expires, 'DD-MM-YYYY')),
      'employee', format('long_leave_%s_%s', r.id, v_cycle))
    ON CONFLICT (event_key) WHERE event_key IS NOT NULL DO NOTHING;
    total := total + 1;
  END LOOP;
  RETURN total;
END; $function$;
REVOKE ALL ON FUNCTION public.grant_long_leave(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grant_long_leave(date) TO authenticated, service_role;

-- =========================================================================
-- 4–5. Validasi pengajuan + gugurnya cuti tahunan
-- =========================================================================
-- Error: ISTIRAHAT_PANJANG_BELUM_BERLAKU, ISTIRAHAT_PANJANG_TIDAK_ADA_HAK, ISTIRAHAT_PANJANG_DI_LUAR_MASA_HAK,
--        TANGGAL_TIDAK_VALID, PEMBERITAHUAN_MINIMAL_<n>_HARI, SISA_ISTIRAHAT_PANJANG_<n>_HARI,
--        ISTIRAHAT_PANJANG_MAKS_<n>_KALI
CREATE OR REPLACE FUNCTION public.validate_long_leave_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  is_staff boolean;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_split integer; v_notice integer;
  ent public.long_leave_entitlements;
  v_pending integer; v_count integer; v_year integer; v_avail integer;
  approving boolean;
BEGIN
  IF NEW.leave_type IS DISTINCT FROM 'istirahat_panjang'::public.leave_type OR NEW.status = 'rejected' THEN
    RETURN NEW;
  END IF;
  IF NEW.end_date < NEW.start_date THEN RAISE EXCEPTION 'TANGGAL_TIDAK_VALID'; END IF;
  v_split := (public.policy_param_internal('leave.long_leave_split_max', NEW.start_date) #>> '{}')::integer;
  IF v_split IS NULL THEN RAISE EXCEPTION 'ISTIRAHAT_PANJANG_BELUM_BERLAKU'; END IF;
  is_staff := actor IS NULL OR public.has_role(actor, 'admin'::public.app_role) OR public.has_role(actor, 'hr'::public.app_role);

  -- Hari kalender: libur & akhir pekan tetap terhitung.
  NEW.total_days := NEW.end_date - NEW.start_date + 1;

  IF NEW.long_leave_entitlement_id IS NULL THEN
    SELECT e.id INTO NEW.long_leave_entitlement_id FROM public.long_leave_entitlements e
     WHERE e.user_id = NEW.user_id AND e.status IN ('active', 'deferred')
       AND e.eligible_date <= NEW.start_date AND e.expires_date >= NEW.start_date
     ORDER BY e.cycle_no DESC LIMIT 1;
  END IF;
  SELECT * INTO ent FROM public.long_leave_entitlements WHERE id = NEW.long_leave_entitlement_id FOR UPDATE;
  IF ent.id IS NULL OR ent.user_id IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'ISTIRAHAT_PANJANG_TIDAK_ADA_HAK';
  END IF;
  IF NEW.start_date < ent.eligible_date OR NEW.end_date > ent.expires_date THEN
    RAISE EXCEPTION 'ISTIRAHAT_PANJANG_DI_LUAR_MASA_HAK';
  END IF;

  approving := NEW.status = 'approved' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'approved');

  IF TG_OP = 'INSERT' AND NOT is_staff THEN
    v_notice := (public.policy_param_internal('leave.request_notice_days', NEW.start_date) #>> '{}')::integer;
    IF v_notice IS NOT NULL AND NEW.start_date - v_today < v_notice THEN
      RAISE EXCEPTION 'PEMBERITAHUAN_MINIMAL_%_HARI', v_notice;
    END IF;
  END IF;

  IF TG_OP = 'INSERT' OR approving OR NEW.start_date IS DISTINCT FROM OLD.start_date OR NEW.end_date IS DISTINCT FROM OLD.end_date THEN
    IF ent.status NOT IN ('active', 'deferred') AND NOT (TG_OP = 'UPDATE' AND OLD.status = 'approved') THEN
      RAISE EXCEPTION 'ISTIRAHAT_PANJANG_TIDAK_ADA_HAK';
    END IF;
    SELECT COALESCE(sum(total_days), 0)::integer, count(*)::integer INTO v_pending, v_count
      FROM public.leave_requests l
     WHERE l.long_leave_entitlement_id = ent.id AND l.id <> NEW.id AND l.status = 'pending';
    IF TG_OP = 'UPDATE' AND OLD.status = 'approved' THEN
      v_avail := ent.days_total - ent.days_used + OLD.total_days - v_pending;
    ELSE
      v_avail := ent.days_total - ent.days_used - v_pending;
    END IF;
    IF NEW.total_days > v_avail THEN
      RAISE EXCEPTION 'SISA_ISTIRAHAT_PANJANG_%_HARI', GREATEST(v_avail, 0);
    END IF;
    SELECT count(*)::integer INTO v_count FROM public.leave_requests l
     WHERE l.long_leave_entitlement_id = ent.id AND l.id <> NEW.id AND l.status IN ('pending', 'approved');
    IF v_count >= v_split THEN
      RAISE EXCEPTION 'ISTIRAHAT_PANJANG_MAKS_%_KALI', v_split;
    END IF;
  END IF;

  IF approving THEN
    UPDATE public.long_leave_entitlements
       SET days_used = days_used + NEW.total_days,
           status = CASE WHEN days_used + NEW.total_days >= days_total THEN 'used' ELSE status END,
           updated_at = now()
     WHERE id = ent.id;

    -- Ps 118 ayat 4: tidak berhak cuti tahunan pada tahun pengambilan. Sisa cuti tahun itu gugur.
    v_year := extract(year FROM NEW.start_date)::integer;
    IF NOT EXISTS (SELECT 1 FROM public.long_leave_forfeitures f WHERE f.user_id = NEW.user_id AND f.year = v_year) THEN
      PERFORM public.ensure_leave_balance(NEW.user_id, v_year);
      SELECT GREATEST(quota + adjustment - used, 0) INTO v_avail
        FROM public.leave_balances WHERE user_id = NEW.user_id AND year = v_year FOR UPDATE;
      v_avail := COALESCE(v_avail, 0);
      IF v_avail > 0 THEN
        UPDATE public.leave_balances SET adjustment = adjustment - v_avail, updated_at = now()
         WHERE user_id = NEW.user_id AND year = v_year;
      END IF;
      INSERT INTO public.long_leave_forfeitures(user_id, year, entitlement_id, leave_request_id, days)
      VALUES (NEW.user_id, v_year, ent.id, NEW.id, v_avail);
      UPDATE public.long_leave_entitlements
         SET annual_leave_forfeited_year = COALESCE(annual_leave_forfeited_year, v_year)
       WHERE id = ent.id;
      INSERT INTO public.approval_audit_logs(request_type, request_id, action_type, performed_by, target_user_id, details, notes)
      VALUES ('leave_balance_adjustment', NEW.id, 'long_leave_forfeit', COALESCE(actor, NEW.approved_by, NEW.user_id), NEW.user_id,
              jsonb_build_object('year', v_year, 'delta', -v_avail, 'entitlement_id', ent.id),
              'Gugur karena mengambil istirahat panjang (UU 27/2026 Ps 118 ayat 4)');
      PERFORM public.sync_profile_leave(NEW.user_id);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_long_leave_request() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_long_leave_request ON public.leave_requests;
CREATE TRIGGER trg_validate_long_leave_request
BEFORE INSERT OR UPDATE ON public.leave_requests
FOR EACH ROW EXECUTE FUNCTION public.validate_long_leave_request();

-- Disetujui → ditolak / dihapus: hari dikembalikan; cuti tahunan yang gugur dikembalikan bila tidak ada
-- istirahat panjang lain yang disetujui pada tahun itu (kalau ada, gugurnya dipindah ke pengajuan tsb).
CREATE OR REPLACE FUNCTION public.refund_long_leave_on_cancel()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE f record; v_other uuid; v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  IF OLD.leave_type = 'istirahat_panjang'::public.leave_type AND OLD.status = 'approved'
     AND (TG_OP = 'DELETE' OR NEW.status = 'rejected') AND OLD.long_leave_entitlement_id IS NOT NULL THEN
    UPDATE public.long_leave_entitlements
       SET days_used = GREATEST(0, days_used - OLD.total_days),
           status = CASE WHEN status = 'used' THEN (CASE WHEN expires_date < v_today THEN 'expired' ELSE 'active' END) ELSE status END,
           updated_at = now()
     WHERE id = OLD.long_leave_entitlement_id;
    FOR f IN SELECT * FROM public.long_leave_forfeitures WHERE leave_request_id = OLD.id LOOP
      SELECT l.id INTO v_other FROM public.leave_requests l
       WHERE l.user_id = OLD.user_id AND l.id <> OLD.id AND l.status = 'approved'
         AND l.leave_type = 'istirahat_panjang'::public.leave_type
         AND extract(year FROM l.start_date)::integer = f.year
       ORDER BY l.start_date LIMIT 1;
      IF v_other IS NOT NULL THEN
        UPDATE public.long_leave_forfeitures SET leave_request_id = v_other WHERE id = f.id;
      ELSE
        UPDATE public.leave_balances SET adjustment = adjustment + f.days, updated_at = now()
         WHERE user_id = f.user_id AND year = f.year AND NOT expired;
        DELETE FROM public.long_leave_forfeitures WHERE id = f.id;
        UPDATE public.long_leave_entitlements SET annual_leave_forfeited_year = NULL
         WHERE id = f.entitlement_id AND annual_leave_forfeited_year = f.year;
        PERFORM public.sync_profile_leave(f.user_id);
      END IF;
    END LOOP;
  END IF;
  RETURN COALESCE(NEW, OLD);
END; $$;
REVOKE ALL ON FUNCTION public.refund_long_leave_on_cancel() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_refund_long_leave_on_cancel ON public.leave_requests;
CREATE TRIGGER trg_refund_long_leave_on_cancel
AFTER UPDATE OF status OR DELETE ON public.leave_requests
FOR EACH ROW EXECUTE FUNCTION public.refund_long_leave_on_cancel();

-- =========================================================================
-- 6. Penundaan atas permintaan tertulis Perusahaan
-- =========================================================================
-- Error: AKSES_DITOLAK, HAK_TIDAK_DITEMUKAN, TANGGAL_TIDAK_VALID, CATATAN_WAJIB
CREATE OR REPLACE FUNCTION public.defer_long_leave(p_id uuid, p_new_expires date, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE actor uuid := auth.uid(); ent public.long_leave_entitlements;
BEGIN
  IF actor IS NULL OR NOT (public.has_role(actor, 'admin'::public.app_role) OR public.has_role(actor, 'hr'::public.app_role)) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK';
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN RAISE EXCEPTION 'CATATAN_WAJIB'; END IF;
  SELECT * INTO ent FROM public.long_leave_entitlements WHERE id = p_id FOR UPDATE;
  IF ent.id IS NULL OR ent.status = 'used' THEN RAISE EXCEPTION 'HAK_TIDAK_DITEMUKAN'; END IF;
  IF p_new_expires IS NULL OR p_new_expires <= ent.expires_date THEN RAISE EXCEPTION 'TANGGAL_TIDAK_VALID'; END IF;
  UPDATE public.long_leave_entitlements
     SET status = 'deferred', expires_date = p_new_expires, deferred_reason = btrim(p_reason), updated_at = now()
   WHERE id = p_id;
  INSERT INTO public.approval_audit_logs(request_type, request_id, action_type, performed_by, target_user_id, details, notes)
  VALUES ('long_leave', p_id, 'defer', actor, ent.user_id,
          jsonb_build_object('expires_before', ent.expires_date, 'expires_after', p_new_expires), btrim(p_reason));
END;
$$;
REVOKE ALL ON FUNCTION public.defer_long_leave(uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.defer_long_leave(uuid, date, text) TO authenticated;

-- Backfill: hak siklus terakhir untuk karyawan yang sudah melewati kelipatan 5 tahun.
SELECT public.grant_long_leave();
