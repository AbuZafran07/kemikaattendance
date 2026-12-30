-- Migration 0045: denda vs surat peringatan (PP Kemika 2027–2029 Pasal 8–9) — prompt 08 bagian F.
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0044 (butuh 0027, 0032, 0038). Idempoten.
--
-- Bila fine.enabled = true pada tanggal akhir periode payroll sebuah pelanggaran:
--   * Setiap pelanggaran yang dihitung diberi urutan kejadian dalam periode payroll (cut-off),
--     period_occurrence = 1, 2, 3, …
--   * Pelanggaran jenis terlambat (late_reason_rejected, late_no_reason_submitted) didenda menurut
--     fine.tiers selama total denda periode < fine.max_per_period → fined = true. Kejadian yang
--     sudah didenda TIDAK dihitung untuk SP.
--   * Kejadian yang tidak didenda (batas denda tercapai, atau jenis tanpa denda) dihitung untuk
--     sanksi menurut urutan kejadiannya:
--       discipline.written_warning_at (7) → teguran tertulis
--       discipline.sp1_at (8) → SP1, discipline.sp2_at (9) → SP2, discipline.sp3_at (10) → SP3
--     SP naik satu tingkat dari SP yang masih aktif (diterbitkan ≤ discipline.sp_valid_months bulan).
--   * Notifikasi karyawan:
--       "Kejadian ini sudah dikenai denda dan tidak dihitung untuk SP."
--       "Batas denda periode ini tercapai; kejadian ini dihitung untuk sanksi disiplin."
-- Bila fine.enabled = false: period_occurrence tetap NULL dan alur SP bulanan lama berjalan
-- persis seperti sebelumnya (sp1_threshold / sp2_threshold / lock_threshold).
--
-- Catatan: denda di payroll (src/lib/disciplineFine.ts) juga menghitung tidak absen pulang & pulang
-- cepat, yang tidak tercatat sebagai pelanggaran di sini. Karena itu batas denda di SQL tercapai
-- paling cepat sama dengan di payroll; setiap keterlambatan yang didenda di payroll juga ditandai
-- fined di sini. Logika yang sama ada di src/lib/fineDiscipline.ts (dengan test).
-- Tidak mengubah payroll.

-- =========================================================================
-- 1. Parameter
-- =========================================================================
INSERT INTO public.policy_parameter_definitions
  (key, group_key, value_kind, min_value, max_value, allowed_values, required_from, is_public, display_order)
VALUES
  ('discipline.written_warning_at', 'fine', 'integer', 1, 100, NULL, NULL, true, 60),
  ('discipline.sp1_at',             'fine', 'integer', 1, 100, NULL, NULL, true, 70),
  ('discipline.sp2_at',             'fine', 'integer', 1, 100, NULL, NULL, true, 80),
  ('discipline.sp3_at',             'fine', 'integer', 1, 100, NULL, NULL, true, 90),
  ('discipline.sp_valid_months',    'fine', 'integer', 1, 24,  NULL, NULL, true, 100)
ON CONFLICT (key) DO UPDATE SET
  group_key = EXCLUDED.group_key, value_kind = EXCLUDED.value_kind, min_value = EXCLUDED.min_value,
  max_value = EXCLUDED.max_value, allowed_values = EXCLUDED.allowed_values,
  required_from = EXCLUDED.required_from, is_public = EXCLUDED.is_public, display_order = EXCLUDED.display_order;

DO $$
DECLARE
  v_from date := COALESCE(
    (SELECT (value->>'pp2027_effective_from')::date FROM public.system_settings WHERE key = 'policy_parameters_config'),
    DATE '2026-12-21');
  v_note text := 'PP Kemika 2027–2029 Pasal 8–9 — versi awal dari migrasi 0045; berlaku hanya bila fine.enabled = true';
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('discipline.written_warning_at', '7'), ('discipline.sp1_at', '8'), ('discipline.sp2_at', '9'),
    ('discipline.sp3_at', '10'), ('discipline.sp_valid_months', '6')) AS t(k, v)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = r.k) THEN
      INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES (r.k, r.v::jsonb, v_from, v_note);
    END IF;
  END LOOP;
END $$;

-- =========================================================================
-- 2. Kolom
-- =========================================================================
ALTER TABLE public.attendance_violations ADD COLUMN IF NOT EXISTS fined boolean NOT NULL DEFAULT false;
ALTER TABLE public.attendance_violations ADD COLUMN IF NOT EXISTS fine_amount numeric NOT NULL DEFAULT 0;
ALTER TABLE public.attendance_violations ADD COLUMN IF NOT EXISTS period_occurrence integer;
ALTER TABLE public.attendance_violations ADD COLUMN IF NOT EXISTS period_end date;
ALTER TABLE public.attendance_violations ADD COLUMN IF NOT EXISTS discipline_level text;
ALTER TABLE public.attendance_violations DROP CONSTRAINT IF EXISTS attendance_violations_discipline_level_check;
ALTER TABLE public.attendance_violations ADD CONSTRAINT attendance_violations_discipline_level_check
  CHECK (discipline_level IS NULL OR discipline_level IN ('teguran', 'sp1', 'sp2', 'sp3'));
COMMENT ON COLUMN public.attendance_violations.fined IS
  'true = kejadian sudah dikenai denda (fine.enabled) dan tidak dihitung untuk SP (0045).';

ALTER TABLE public.disciplinary_actions DROP CONSTRAINT IF EXISTS disciplinary_actions_warning_type_check;
ALTER TABLE public.disciplinary_actions ADD CONSTRAINT disciplinary_actions_warning_type_check
  CHECK (warning_type IN ('teguran', 'sp1', 'sp2', 'sp3'));
ALTER TABLE public.disciplinary_actions ADD COLUMN IF NOT EXISTS basis text NOT NULL DEFAULT 'monthly';
ALTER TABLE public.disciplinary_actions DROP CONSTRAINT IF EXISTS disciplinary_actions_basis_check;
ALTER TABLE public.disciplinary_actions ADD CONSTRAINT disciplinary_actions_basis_check
  CHECK (basis IN ('monthly', 'fine_period'));
ALTER TABLE public.disciplinary_actions ADD COLUMN IF NOT EXISTS violation_id uuid;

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
  'long_leave_granted',
  'violation_fined', 'teguran_issued', 'sp3_issued'
));

-- =========================================================================
-- 3. Helper
-- =========================================================================
-- Tanggal akhir periode payroll (cut-off) yang memuat p_date; sama dengan getCutoffPeriodBounds().
CREATE OR REPLACE FUNCTION public.payroll_period_end_for(p_date date)
RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH e AS (
    SELECT public.payroll_period_end_date(extract(year FROM p_date)::int, extract(month FROM p_date)::int) AS this_end,
           public.payroll_period_end_date(extract(year FROM (p_date + interval '1 month'))::int,
                                          extract(month FROM (p_date + interval '1 month'))::int) AS next_end)
  SELECT CASE WHEN p_date <= this_end THEN this_end ELSE next_end END FROM e;
$$;
REVOKE ALL ON FUNCTION public.payroll_period_end_for(date) FROM PUBLIC, anon, authenticated;

-- Nominal denda untuk keterlambatan ke-n (tingkat dengan from_occurrence terbesar ≤ n).
CREATE OR REPLACE FUNCTION public.fine_tier_amount(p_tiers jsonb, p_occurrence integer)
RETURNS numeric LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT (t->>'amount')::numeric FROM jsonb_array_elements(COALESCE(p_tiers, '[]'::jsonb)) t
    WHERE (t->>'from_occurrence')::int <= p_occurrence
    ORDER BY (t->>'from_occurrence')::int DESC LIMIT 1), 0);
$$;
REVOKE ALL ON FUNCTION public.fine_tier_amount(jsonb, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.discipline_level_rank(p_level text)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_level WHEN 'sp1' THEN 1 WHEN 'sp2' THEN 2 WHEN 'sp3' THEN 3 ELSE 0 END;
$$;

-- =========================================================================
-- 4. Klasifikasi saat pelanggaran dicatat (BEFORE INSERT, setelah trigger lain)
-- =========================================================================
CREATE OR REPLACE FUNCTION public.classify_fine_violation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_end date;
  v_start date;
  v_occ integer;
  v_late_occ integer;
  v_total numeric;
  v_max numeric;
  v_tier numeric;
  v_amount numeric := 0;
  v_target text;
  v_active integer;
  v_valid integer;
BEGIN
  IF NOT NEW.is_counted OR public.is_admin_account(NEW.user_id) THEN RETURN NEW; END IF;
  v_end := public.payroll_period_end_for(NEW.violation_date);
  IF COALESCE(public.policy_param_internal('fine.enabled', v_end), 'false'::jsonb) <> 'true'::jsonb THEN
    RETURN NEW;
  END IF;
  v_start := public.payroll_period_end_for((v_end - interval '1 month')::date) + 1;
  PERFORM pg_advisory_xact_lock(hashtextextended('fine:' || NEW.user_id::text || v_end::text, 0));

  SELECT count(*) + 1,
         count(*) FILTER (WHERE violation_type IN ('late_reason_rejected', 'late_no_reason_submitted')) + 1,
         COALESCE(sum(fine_amount), 0)
    INTO v_occ, v_late_occ, v_total
  FROM public.attendance_violations
  WHERE user_id = NEW.user_id AND is_counted AND violation_date BETWEEN v_start AND v_end;

  NEW.period_end := v_end;
  NEW.period_occurrence := v_occ;
  NEW.fined := false;
  NEW.fine_amount := 0;
  NEW.discipline_level := NULL;

  IF NEW.violation_type IN ('late_reason_rejected', 'late_no_reason_submitted') THEN
    v_tier := public.fine_tier_amount(public.policy_param_internal('fine.tiers', v_end), v_late_occ);
    v_max := (public.policy_param_internal('fine.max_per_period', v_end))::text::numeric;
    v_amount := CASE WHEN v_max IS NULL THEN v_tier ELSE LEAST(v_tier, GREATEST(0, v_max - v_total)) END;
    IF v_amount > 0 THEN
      NEW.fined := true;
      NEW.fine_amount := v_amount;
      RETURN NEW;
    END IF;
  END IF;

  v_target := CASE
    WHEN v_occ >= COALESCE((public.policy_param_internal('discipline.sp3_at', v_end))::text::int, 10) THEN 'sp3'
    WHEN v_occ >= COALESCE((public.policy_param_internal('discipline.sp2_at', v_end))::text::int, 9) THEN 'sp2'
    WHEN v_occ >= COALESCE((public.policy_param_internal('discipline.sp1_at', v_end))::text::int, 8) THEN 'sp1'
    WHEN v_occ >= COALESCE((public.policy_param_internal('discipline.written_warning_at', v_end))::text::int, 7) THEN 'teguran'
  END;
  IF v_target IN ('sp1', 'sp2', 'sp3') THEN
    v_valid := COALESCE((public.policy_param_internal('discipline.sp_valid_months', v_end))::text::int, 6);
    SELECT COALESCE(max(public.discipline_level_rank(warning_type)), 0) INTO v_active
    FROM public.disciplinary_actions
    WHERE user_id = NEW.user_id AND status = 'active' AND warning_type IN ('sp1', 'sp2', 'sp3')
      AND issue_date >= (NEW.violation_date - make_interval(months => v_valid));
    v_target := 'sp' || LEAST(3, GREATEST(public.discipline_level_rank(v_target), v_active + 1));
  END IF;
  NEW.discipline_level := v_target;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.classify_fine_violation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_classify_fine_violation ON public.attendance_violations;
CREATE TRIGGER zz_classify_fine_violation BEFORE INSERT ON public.attendance_violations
  FOR EACH ROW EXECUTE FUNCTION public.classify_fine_violation();

-- =========================================================================
-- 5. Terbitkan sanksi & notifikasi (dipanggil dari trigger notifikasi pelanggaran)
-- =========================================================================
CREATE OR REPLACE FUNCTION public.apply_fine_discipline(p_violation_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v public.attendance_violations;
  v_label text;
  v_detail text;
  v_sp_id uuid;
  v_title text;
  v_level_label text;
BEGIN
  SELECT * INTO v FROM public.attendance_violations WHERE id = p_violation_id;
  IF v.id IS NULL OR v.period_occurrence IS NULL THEN RETURN; END IF;
  v_label := CASE v.violation_type
    WHEN 'late_reason_rejected' THEN 'Alasan keterlambatan ditolak'
    WHEN 'late_no_reason_submitted' THEN 'Terlambat tanpa alasan'
    WHEN 'absent_without_permission' THEN 'Tidak hadir tanpa izin'
    WHEN 'no_attendance_record' THEN 'Tidak ada catatan absensi'
    WHEN 'permission_rejected' THEN 'Izin ditolak'
    WHEN 'leave_rejected' THEN 'Cuti ditolak'
    ELSE v.violation_type END;

  IF v.fined THEN
    INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, attendance_date, attendance_id, event_key)
    VALUES (v.user_id, 'violation_fined', 'Denda Disiplin Dicatat',
      format('%s pada tanggal %s adalah kejadian ke-%s periode ini, denda Rp%s. Kejadian ini sudah dikenai denda dan tidak dihitung untuk SP.',
        v_label, v.violation_date, v.period_occurrence, to_char(v.fine_amount, 'FM999G999G999')),
      v.id, 'employee', v.violation_date, v.attendance_id, 'violation:' || v.id::text)
    ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;
    RETURN;
  END IF;

  v_detail := format('%s pada tanggal %s adalah kejadian ke-%s periode ini. %s', v_label, v.violation_date, v.period_occurrence,
    CASE WHEN v.violation_type IN ('late_reason_rejected', 'late_no_reason_submitted')
      THEN 'Batas denda periode ini tercapai; kejadian ini dihitung untuk sanksi disiplin.'
      ELSE 'Kejadian ini dihitung untuk sanksi disiplin.' END);
  IF v.violation_type = 'late_reason_rejected' THEN v_detail := v_detail || ' Catatan HR: ' || COALESCE(v.description, ''); END IF;

  IF v.discipline_level IS NOT NULL THEN
    INSERT INTO public.disciplinary_actions (user_id, warning_type, period_month, violation_count_at_issuance, basis, violation_id)
    VALUES (v.user_id, v.discipline_level, date_trunc('month', v.period_end)::date, v.period_occurrence, 'fine_period', v.id)
    ON CONFLICT (user_id, warning_type, period_month) DO NOTHING
    RETURNING id INTO v_sp_id;
    IF v_sp_id IS NOT NULL THEN
      v_level_label := CASE v.discipline_level WHEN 'teguran' THEN 'Teguran tertulis' ELSE 'Surat Peringatan ' || upper(v.discipline_level) END;
      v_detail := v_detail || ' Sanksi: ' || v_level_label || '.';
      v_title := v_level_label || ' Diterbitkan';
      INSERT INTO public.attendance_notifications (user_id, notif_type, title, message, related_id, target_role)
      SELECT ur.user_id, v.discipline_level || '_issued', v_level_label || ' Diterbitkan ke Karyawan',
             format('%s diterbitkan otomatis pada kejadian ke-%s periode ini.', v_level_label, v.period_occurrence),
             v_sp_id, 'hr'
      FROM public.user_roles ur WHERE ur.role IN ('admin', 'hr');
    END IF;
  END IF;

  INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, related_id, target_role, attendance_date, attendance_id, event_key)
  VALUES (v.user_id,
    CASE WHEN v_sp_id IS NOT NULL THEN v.discipline_level || '_issued' WHEN v.violation_type = 'late_reason_rejected' THEN 'late_reason_rejected' ELSE 'violation_recorded' END,
    COALESCE(v_title, 'Pelanggaran Absensi Dicatat'), v_detail, COALESCE(v_sp_id, v.id), 'employee', v.violation_date, v.attendance_id,
    CASE WHEN v.violation_type = 'late_reason_rejected' AND v.late_reason_id IS NOT NULL THEN 'reason:' || v.late_reason_id::text || ':rejected' ELSE 'violation:' || v.id::text END)
  ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.apply_fine_discipline(uuid) FROM PUBLIC, anon, authenticated;

-- =========================================================================
-- 6. Sambungkan ke alur lama (patch idempoten pada fungsi yang sudah ada)
-- =========================================================================
DO $patch$
DECLARE def text;
BEGIN
  -- a. Trigger notifikasi pelanggaran (0010): mode denda memakai apply_fine_discipline.
  SELECT pg_get_functiondef('public.notify_counted_attendance_violation()'::regprocedure) INTO def;
  IF position('apply_fine_discipline' IN def) = 0 THEN
    IF position(' IF NOT NEW.is_counted THEN RETURN NEW; END IF;' IN def) = 0 THEN
      RAISE EXCEPTION '0045: notify_counted_attendance_violation tidak sesuai 0010, patch dibatalkan';
    END IF;
    def := replace(def, ' IF NOT NEW.is_counted THEN RETURN NEW; END IF;',
      ' IF NOT NEW.is_counted THEN RETURN NEW; END IF;' || E'\n' ||
      ' IF NEW.period_occurrence IS NOT NULL THEN PERFORM public.apply_fine_discipline(NEW.id); RETURN NEW; END IF;');
    EXECUTE def;
  END IF;

  -- b. Jumlah pelanggaran bulanan & 3 bulan: kejadian yang sudah didenda tidak dihitung.
  SELECT pg_get_functiondef('public.get_monthly_violation_count(uuid,date)'::regprocedure) INTO def;
  IF position('fined' IN def) = 0 THEN
    EXECUTE replace(def, 'AND is_counted = true', 'AND is_counted = true AND fined IS NOT TRUE');
  END IF;
  SELECT pg_get_functiondef('public.get_rolling_3month_violation_count(uuid,date)'::regprocedure) INTO def;
  IF position('fined' IN def) = 0 THEN
    EXECUTE replace(def, 'AND is_counted = true', 'AND is_counted = true AND fined IS NOT TRUE');
  END IF;

  -- c. Rekonsiliasi SP bulanan (0006) tidak menyentuh sanksi mode denda.
  IF to_regprocedure('public.reconcile_attendance_discipline(uuid,date,uuid)') IS NOT NULL THEN
    SELECT pg_get_functiondef('public.reconcile_attendance_discipline(uuid,date,uuid)'::regprocedure) INTO def;
    IF position('basis' IN def) = 0 THEN
      IF position('AND status=''active'' AND n<CASE' IN def) = 0 THEN
        RAISE EXCEPTION '0045: reconcile_attendance_discipline tidak sesuai 0006, patch dibatalkan';
      END IF;
      EXECUTE replace(def, 'AND status=''active'' AND n<CASE', 'AND status=''active'' AND basis=''monthly'' AND n<CASE');
    END IF;
  END IF;

  -- d. Dashboard disiplin: level tertinggi juga mengenal teguran & SP3.
  IF to_regprocedure('public.get_attendance_discipline_employee_rows(date)') IS NOT NULL THEN
    SELECT pg_get_functiondef('public.get_attendance_discipline_employee_rows(date)'::regprocedure) INTO def;
    IF position('discipline_level_rank' IN def) = 0 THEN
      IF position('ORDER BY CASE da.warning_type WHEN ''sp2'' THEN 2 ELSE 1 END DESC' IN def) = 0 THEN
        RAISE NOTICE '0045: get_attendance_discipline_employee_rows berbeda dari versi repo, urutan level tidak diubah';
      ELSE
        EXECUTE replace(def, 'ORDER BY CASE da.warning_type WHEN ''sp2'' THEN 2 ELSE 1 END DESC',
          'ORDER BY public.discipline_level_rank(da.warning_type) DESC, (da.warning_type = ''teguran'') DESC');
      END IF;
    END IF;
  END IF;
END $patch$;
