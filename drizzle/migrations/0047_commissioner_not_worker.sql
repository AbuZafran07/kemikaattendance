-- Migration 0047: Komisaris dikecualikan dari hak normatif pekerja — prompt 09 bagian B.
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0046 (butuh 0030, 0035, 0040, 0045). Idempoten.
--
-- Komisaris adalah organ perseroan (UU 40/2007), bukan pekerja: tidak ada hubungan kerja, sehingga tidak
-- berhak atas hak normatif pekerja UU 27/2026. Direksi tetap mendapat hak yang ada saat ini, kecuali
-- parameter board.directors_get_employee_rights diubah menjadi Tidak (keputusan RUPS).
--
-- Isi:
--   1. profiles.employment_relation: pekerja | direksi | komisaris (default pekerja). Diisi sekali dari
--      jabatan/departemen saat kolom dibuat: Komisaris → komisaris; CEO/Direktur/departemen BOD → direksi.
--      Setelah itu diubah oleh admin/HR di form karyawan; karyawan tidak bisa mengubahnya sendiri.
--   2. Parameter board.directors_get_employee_rights (Ya).
--   3. is_commissioner(uuid), is_non_worker(uuid, date) = akun admin ∪ komisaris ∪ (direksi bila parameter = Tidak),
--      get_non_worker_ids(date) untuk aplikasi.
--   4. Fungsi yang ada memakai is_non_worker (patch idempoten lewat pg_get_functiondef):
--      istirahat panjang (grant_long_leave), cuti tahunan otomatis (ensure_leave_balance, grant_first_annual_leave),
--      mangkir/denda/SP (classify_fine_violation, notify_counted_attendance_violation),
--      kompensasi PKWT (apply_pkwt_compensation, send_contract_reminders).
--      Cadangan pesangon, pesangon otomatis, dan peringatan UMK/grade dikecualikan di aplikasi (get_non_worker_ids).
--   5. Hak istirahat panjang Komisaris yang sudah terbentuk → status expired + catatan "Bukan pekerja (Komisaris)"
--      (tidak dihapus). Saldo cuti tahunan ≥ 2027 Komisaris yang belum dipakai sama sekali → kuota 0.
-- Tidak mengubah payroll final.

-- =========================================================================
-- 1. Hubungan kerja
-- =========================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'employment_relation'
  ) THEN
    ALTER TABLE public.profiles ADD COLUMN employment_relation text NOT NULL DEFAULT 'pekerja';
    UPDATE public.profiles SET employment_relation = 'komisaris'
     WHERE lower(btrim(COALESCE(jabatan, ''))) LIKE 'komisaris%' OR lower(btrim(COALESCE(departemen, ''))) = 'komisaris';
    UPDATE public.profiles SET employment_relation = 'direksi'
     WHERE employment_relation = 'pekerja'
       AND (lower(btrim(COALESCE(jabatan, ''))) IN ('ceo', 'direktur', 'direktur utama')
            OR lower(btrim(COALESCE(departemen, ''))) IN ('bod', 'direksi'));
  END IF;
END $$;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_employment_relation_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_employment_relation_check
  CHECK (employment_relation IN ('pekerja', 'direksi', 'komisaris'));
COMMENT ON COLUMN public.profiles.employment_relation IS
  'pekerja = karyawan (hubungan kerja UU 27/2026); direksi = anggota Direksi; komisaris = anggota Dewan Komisaris (bukan pekerja, tanpa hak normatif pekerja).';

-- Kebijakan 0041 + employment_relation: karyawan tidak bisa mengubah hubungan kerjanya sendiri.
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
    AND NOT (employment_relation IS DISTINCT FROM (SELECT p.employment_relation FROM public.profiles p WHERE p.id = auth.uid()))
  );

-- =========================================================================
-- 2. Parameter
-- =========================================================================
INSERT INTO public.policy_parameter_definitions
  (key, group_key, value_kind, min_value, max_value, allowed_values, required_from, is_public, display_order)
VALUES
  ('board.directors_get_employee_rights', 'board', 'boolean', NULL, NULL, NULL, NULL, false, 10)
ON CONFLICT (key) DO UPDATE SET
  group_key = EXCLUDED.group_key, value_kind = EXCLUDED.value_kind, min_value = EXCLUDED.min_value,
  max_value = EXCLUDED.max_value, allowed_values = EXCLUDED.allowed_values,
  required_from = EXCLUDED.required_from, is_public = EXCLUDED.is_public, display_order = EXCLUDED.display_order;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'board.directors_get_employee_rights') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('board.directors_get_employee_rights', 'true'::jsonb, DATE '2000-01-01',
       'Direksi tetap mendapat hak pekerja yang ada saat ini — versi awal dari migrasi 0047; ubah sesuai keputusan RUPS');
  END IF;
END $$;

-- =========================================================================
-- 3. Helper
-- =========================================================================
CREATE OR REPLACE FUNCTION public.is_commissioner(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id AND employment_relation = 'komisaris');
$$;
REVOKE ALL ON FUNCTION public.is_commissioner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_commissioner(uuid) TO authenticated;

-- true = bukan pekerja untuk fitur hak normatif: akun super admin, Komisaris, dan Direksi bila
-- board.directors_get_employee_rights pada tanggal tsb = Tidak (tidak diisi → Ya).
CREATE OR REPLACE FUNCTION public.is_non_worker(p_user_id uuid, p_date date DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_admin_account(p_user_id) OR EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = p_user_id
       AND (p.employment_relation = 'komisaris'
            OR (p.employment_relation = 'direksi'
                AND NOT COALESCE((public.policy_param_internal('board.directors_get_employee_rights',
                      COALESCE(p_date, (now() AT TIME ZONE 'Asia/Jakarta')::date)) #>> '{}')::boolean, true)))
  );
$$;
REVOKE ALL ON FUNCTION public.is_non_worker(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_non_worker(uuid, date) TO authenticated;

-- Untuk aplikasi (cadangan pesangon, pesangon otomatis, peringatan UMK/grade). Hanya admin/HR.
-- Akun admin tidak termasuk (aplikasi sudah mengecualikannya lewat getAdminUserIds).
CREATE OR REPLACE FUNCTION public.get_non_worker_ids(p_date date DEFAULT NULL)
RETURNS SETOF uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'hr'::public.app_role)) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK';
  END IF;
  RETURN QUERY
    SELECT p.id FROM public.profiles p
     WHERE p.employment_relation <> 'pekerja' AND NOT public.is_admin_account(p.id) AND public.is_non_worker(p.id, p_date);
END;
$$;
REVOKE ALL ON FUNCTION public.get_non_worker_ids(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_non_worker_ids(date) TO authenticated;

-- =========================================================================
-- 4. Fungsi yang ada memakai is_non_worker
-- =========================================================================
DO $patch$
DECLARE
  def text;
  -- (fungsi, teks lama, teks baru)
  patches text[][] := ARRAY[
    ARRAY['public.grant_long_leave(date)',
          'AND NOT public.is_admin_account(p.id)',
          'AND NOT public.is_non_worker(p.id, v_today)'],
    ARRAY['public.grant_first_annual_leave(date)',
          'AND NOT public.is_admin_account(p.id)',
          'AND NOT public.is_non_worker(p.id, v_today)'],
    ARRAY['public.ensure_leave_balance(uuid,integer)',
          'OR public.is_admin_account(p_user_id) THEN',
          'OR public.is_non_worker(p_user_id, v_jan1) THEN'],
    ARRAY['public.classify_fine_violation()',
          'OR public.is_admin_account(NEW.user_id) THEN RETURN NEW;',
          'OR public.is_non_worker(NEW.user_id) THEN RETURN NEW;'],
    ARRAY['public.notify_counted_attendance_violation()',
          ' IF NOT NEW.is_counted THEN RETURN NEW; END IF;',
          ' IF NOT NEW.is_counted OR public.is_non_worker(NEW.user_id) THEN RETURN NEW; END IF;'],
    ARRAY['public.apply_pkwt_compensation(uuid,text,date,date,numeric,numeric,numeric,text,integer,integer,text,uuid)',
          'THEN RAISE EXCEPTION ''AKUN_ADMIN_BUKAN_KARYAWAN''; END IF;',
          'THEN RAISE EXCEPTION ''AKUN_ADMIN_BUKAN_KARYAWAN''; END IF;' || E'\n' ||
          '  IF public.is_non_worker(p_employee_id, p_end) THEN RAISE EXCEPTION ''BUKAN_PEKERJA''; END IF;'],
    ARRAY['public.send_contract_reminders(date)',
          'AND NOT public.is_admin_account(p.id)',
          'AND NOT public.is_non_worker(p.id, v_today)']
  ];
  i integer;
BEGIN
  FOR i IN 1 .. array_length(patches, 1) LOOP
    IF to_regprocedure(patches[i][1]) IS NULL THEN
      RAISE NOTICE '0047: % tidak ada, dilewati', patches[i][1];
      CONTINUE;
    END IF;
    SELECT pg_get_functiondef(patches[i][1]::regprocedure) INTO def;
    CONTINUE WHEN position('is_non_worker' IN def) > 0; -- sudah dipatch
    IF position(patches[i][2] IN def) = 0 THEN
      RAISE EXCEPTION '0047: % berbeda dari versi repo, patch dibatalkan', patches[i][1];
    END IF;
    EXECUTE replace(def, patches[i][2], patches[i][3]);
  END LOOP;
END $patch$;

-- =========================================================================
-- 5. Data yang sudah terbentuk
-- =========================================================================
ALTER TABLE public.long_leave_entitlements ADD COLUMN IF NOT EXISTS status_note text;
UPDATE public.long_leave_entitlements e
   SET status = 'expired', status_note = 'Bukan pekerja (Komisaris)', updated_at = now()
  FROM public.profiles p
 WHERE p.id = e.user_id AND p.employment_relation = 'komisaris' AND e.status IN ('active', 'deferred');

UPDATE public.leave_balances b
   SET quota = 0, updated_at = now()
  FROM public.profiles p
 WHERE p.id = b.user_id AND p.employment_relation = 'komisaris'
   AND b.year >= 2027 AND b.quota > 0 AND b.used = 0 AND b.adjustment = 0 AND NOT b.expired;
