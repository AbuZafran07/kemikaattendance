-- Migration 0049: jabatan yang tidak berhak atas upah lembur — prompt 11.
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0048 (butuh 0032 policy_param_internal,
-- 0047 employment_relation). Idempoten.
--
-- PP Kemika 2027–2029 Pasal 10 ayat 6 (dasar PP 35/2021 Pasal 27): jabatan Manager, Supervisor Sales,
-- Technical & Sales Specialist, atau jabatan lain yang ditetapkan SK Direksi tidak berhak atas upah lembur.
-- Pengecualian berdasarkan JABATAN (bukan grade). Direksi/Komisaris (employment_relation <> 'pekerja')
-- dan akun admin juga tidak berhak.
--
-- Isi:
--   1. Parameter overtime.exempt_positions (string_list nama jabatan persis profiles.jabatan), berlaku 2026-12-21.
--   2. position_history: riwayat jabatan per tanggal berlaku. Diisi dari jabatan sekarang (berlaku sejak
--      tanggal masuk) dan dicatat otomatis saat jabatan berubah; tanggal berlaku dari
--      profiles.jabatan_effective_from (diisi form karyawan) atau hari ini.
--   3. jabatan_on(user, date), is_overtime_exempt(user, date).
--   4. overtime_requests.special_compensation (+ catatan): lembur jabatan dikecualikan yang tetap dibayar
--      atas persetujuan Direksi — hanya admin/HR.
--   5. Trigger: karyawan dengan jabatan dikecualikan tidak bisa mengajukan lembur (JABATAN_TANPA_LEMBUR).
--   6. get_overtime_exemptions(from, to): status per pengajuan untuk payroll & dashboard HR.
-- Pengajuan lama tidak diubah. Payroll final tidak dihitung ulang (payroll memakai aturan ini hanya saat generate).

-- =========================================================================
-- 1. Parameter
-- =========================================================================
INSERT INTO public.policy_parameter_definitions
  (key, group_key, value_kind, min_value, max_value, allowed_values, required_from, is_public, display_order)
VALUES
  ('overtime.exempt_positions', 'overtime', 'string_list', NULL, NULL, NULL, NULL, false, 20)
ON CONFLICT (key) DO UPDATE SET
  group_key = EXCLUDED.group_key, value_kind = EXCLUDED.value_kind, min_value = EXCLUDED.min_value,
  max_value = EXCLUDED.max_value, allowed_values = EXCLUDED.allowed_values,
  required_from = EXCLUDED.required_from, is_public = EXCLUDED.is_public, display_order = EXCLUDED.display_order;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.policy_parameters WHERE key = 'overtime.exempt_positions') THEN
    INSERT INTO public.policy_parameters (key, value, effective_from, note) VALUES
      ('overtime.exempt_positions',
       '["FAT Manager", "HR & GA Manager", "Supervisor Sales", "Technical & Sales Specialist"]'::jsonb,
       DATE '2026-12-21',
       'PP Kemika 2027–2029 Pasal 10 ayat 6 (PP 35/2021 Pasal 27) — versi awal dari migrasi 0049. Tambahan jabatan wajib mencantumkan nomor SK Direksi.');
  END IF;
END $$;

-- =========================================================================
-- 2. Riwayat jabatan
-- =========================================================================
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS jabatan_effective_from date;
COMMENT ON COLUMN public.profiles.jabatan_effective_from IS
  'Tanggal berlaku jabatan saat ini (diisi saat jabatan diubah). Riwayat lengkap di position_history.';

CREATE TABLE IF NOT EXISTS public.position_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  jabatan text,
  effective_from date NOT NULL,
  changed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT position_history_user_date UNIQUE (user_id, effective_from)
);
COMMENT ON TABLE public.position_history IS
  'Riwayat jabatan per tanggal berlaku (dipakai aturan lembur per tanggal). Ditulis trigger profiles; awal = jabatan saat migrasi 0049 sejak tanggal masuk.';
ALTER TABLE public.position_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admin HR view position history" ON public.position_history;
CREATE POLICY "Admin HR view position history" ON public.position_history FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'hr'::public.app_role));
DROP POLICY IF EXISTS "Employees view own position history" ON public.position_history;
CREATE POLICY "Employees view own position history" ON public.position_history FOR SELECT TO authenticated
  USING (auth.uid() = user_id);
REVOKE INSERT, UPDATE, DELETE ON public.position_history FROM anon, authenticated;
GRANT SELECT ON public.position_history TO authenticated;

INSERT INTO public.position_history (user_id, jabatan, effective_from)
SELECT p.id, p.jabatan, COALESCE(p.join_date, DATE '1900-01-01')
  FROM public.profiles p
 WHERE NOT EXISTS (SELECT 1 FROM public.position_history h WHERE h.user_id = p.id)
ON CONFLICT (user_id, effective_from) DO NOTHING;

CREATE OR REPLACE FUNCTION public.record_position_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_from date := CASE
    WHEN NEW.jabatan_effective_from IS DISTINCT FROM OLD.jabatan_effective_from AND NEW.jabatan_effective_from IS NOT NULL
      THEN NEW.jabatan_effective_from
    ELSE (now() AT TIME ZONE 'Asia/Jakarta')::date END;
BEGIN
  IF NEW.jabatan IS NOT DISTINCT FROM OLD.jabatan THEN
    NEW.jabatan_effective_from := OLD.jabatan_effective_from;  -- tanggal saja tanpa ganti jabatan: abaikan
    RETURN NEW;
  END IF;
  NEW.jabatan_effective_from := v_from;
  INSERT INTO public.position_history (user_id, jabatan, effective_from, changed_by)
  VALUES (NEW.id, NEW.jabatan, v_from, auth.uid())
  ON CONFLICT (user_id, effective_from) DO UPDATE SET jabatan = EXCLUDED.jabatan, changed_by = EXCLUDED.changed_by;
  RETURN NEW;
END; $function$;
REVOKE ALL ON FUNCTION public.record_position_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_record_position_change ON public.profiles;
CREATE TRIGGER trg_record_position_change
BEFORE UPDATE OF jabatan, jabatan_effective_from ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.record_position_change();

-- =========================================================================
-- 3. Helper
-- =========================================================================
CREATE OR REPLACE FUNCTION public.jabatan_on(p_user uuid, p_date date)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT h.jabatan FROM public.position_history h
      WHERE h.user_id = p_user AND h.effective_from <= p_date ORDER BY h.effective_from DESC LIMIT 1),
    (SELECT p.jabatan FROM public.profiles p WHERE p.id = p_user));
$$;
REVOKE ALL ON FUNCTION public.jabatan_on(uuid, date) FROM PUBLIC, anon, authenticated;

-- true = tidak berhak upah lembur pada tanggal tsb: akun admin, bukan pekerja (Direksi/Komisaris),
-- atau jabatan pada tanggal itu ada di overtime.exempt_positions versi tanggal itu.
CREATE OR REPLACE FUNCTION public.is_overtime_exempt_internal(p_user uuid, p_date date)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_admin_account(p_user)
      OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_user AND p.employment_relation <> 'pekerja')
      OR COALESCE(public.policy_param_internal('overtime.exempt_positions', p_date)
                  @> jsonb_build_array(public.jabatan_on(p_user, p_date)), false);
$$;
REVOKE ALL ON FUNCTION public.is_overtime_exempt_internal(uuid, date) FROM PUBLIC, anon, authenticated;

-- Untuk aplikasi: karyawan hanya boleh menanyakan dirinya sendiri; admin/HR siapa saja.
CREATE OR REPLACE FUNCTION public.is_overtime_exempt(p_user uuid, p_date date)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS DISTINCT FROM p_user
     AND NOT (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'hr'::public.app_role)) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK';
  END IF;
  RETURN public.is_overtime_exempt_internal(p_user, p_date);
END;
$$;
REVOKE ALL ON FUNCTION public.is_overtime_exempt(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_overtime_exempt(uuid, date) TO authenticated;

-- =========================================================================
-- 4–5. Kompensasi khusus & validasi pengajuan
-- =========================================================================
ALTER TABLE public.overtime_requests ADD COLUMN IF NOT EXISTS special_compensation boolean NOT NULL DEFAULT false;
ALTER TABLE public.overtime_requests ADD COLUMN IF NOT EXISTS special_compensation_note text;
COMMENT ON COLUMN public.overtime_requests.special_compensation IS
  'Lembur jabatan tanpa upah lembur yang tetap dibayar (kompensasi khusus disetujui Direksi). Hanya admin/HR; catatan wajib.';

CREATE OR REPLACE FUNCTION public.validate_overtime_eligibility()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_staff boolean := v_uid IS NOT NULL
    AND (public.has_role(v_uid, 'admin'::public.app_role) OR public.has_role(v_uid, 'hr'::public.app_role));
BEGIN
  IF NEW.special_compensation AND (TG_OP = 'INSERT' OR NOT OLD.special_compensation) THEN
    IF v_uid IS NOT NULL AND NOT v_staff THEN RAISE EXCEPTION 'KOMPENSASI_KHUSUS_HANYA_ADMIN'; END IF;
    IF length(btrim(COALESCE(NEW.special_compensation_note, ''))) < 10 THEN RAISE EXCEPTION 'CATATAN_KOMPENSASI_WAJIB'; END IF;
  END IF;
  IF v_uid IS NULL OR v_staff OR v_uid IS DISTINCT FROM NEW.user_id THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.overtime_date IS NOT DISTINCT FROM OLD.overtime_date THEN RETURN NEW; END IF;
  IF public.is_overtime_exempt_internal(NEW.user_id, NEW.overtime_date) THEN
    RAISE EXCEPTION 'JABATAN_TANPA_LEMBUR';
  END IF;
  RETURN NEW;
END; $function$;
REVOKE ALL ON FUNCTION public.validate_overtime_eligibility() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_overtime_eligibility ON public.overtime_requests;
CREATE TRIGGER trg_validate_overtime_eligibility
BEFORE INSERT OR UPDATE OF overtime_date, special_compensation ON public.overtime_requests
FOR EACH ROW EXECUTE FUNCTION public.validate_overtime_eligibility();

-- =========================================================================
-- 6. Status per pengajuan (payroll & dashboard HR)
-- =========================================================================
CREATE OR REPLACE FUNCTION public.get_overtime_exemptions(p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS TABLE (request_id uuid, user_id uuid, overtime_date date, hours numeric, status text,
               jabatan text, exempt boolean, special_compensation boolean)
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
    SELECT o.id, o.user_id, o.overtime_date, o.hours::numeric, o.status::text,
           public.jabatan_on(o.user_id, o.overtime_date),
           public.is_overtime_exempt_internal(o.user_id, o.overtime_date),
           o.special_compensation
      FROM public.overtime_requests o
     WHERE o.overtime_date >= COALESCE(p_from, DATE '1900-01-01')
       AND o.overtime_date <= COALESCE(p_to, DATE '2999-12-31');
END;
$$;
REVOKE ALL ON FUNCTION public.get_overtime_exemptions(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_overtime_exemptions(date, date) TO authenticated;
