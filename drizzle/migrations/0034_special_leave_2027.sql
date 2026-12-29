-- Migration 0034: lama izin khusus PP 2027 (prompt 04/07 bagian G).
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0033. Idempoten.
--
-- Semua izin khusus dibayar penuh, tidak memotong cuti, dan tidak dihitung mangkir (pengajuan
-- yang disetujui menutup hari tersebut). Durasi tetap bisa diubah HR di menu Jenis Izin Khusus.

ALTER TABLE public.special_leave_types ADD COLUMN IF NOT EXISTS max_extension_days integer NOT NULL DEFAULT 0;
ALTER TABLE public.special_leave_types ADD COLUMN IF NOT EXISTS manual_duration boolean NOT NULL DEFAULT false;
ALTER TABLE public.special_leave_types DROP CONSTRAINT IF EXISTS special_leave_types_max_extension_days_check;
ALTER TABLE public.special_leave_types ADD CONSTRAINT special_leave_types_max_extension_days_check CHECK (max_extension_days >= 0);
COMMENT ON COLUMN public.special_leave_types.max_extension_days IS
  'Perpanjangan maksimal (hari kerja) di atas default_duration_days, dengan persetujuan atasan.';
COMMENT ON COLUMN public.special_leave_types.manual_duration IS
  'Durasi diisi sesuai surat (mis. panggilan instansi pemerintah); lampiran wajib.';

ALTER TABLE public.leave_requests ADD COLUMN IF NOT EXISTS special_leave_extension_days integer NOT NULL DEFAULT 0;
ALTER TABLE public.leave_requests DROP CONSTRAINT IF EXISTS leave_requests_special_leave_extension_days_check;
ALTER TABLE public.leave_requests ADD CONSTRAINT leave_requests_special_leave_extension_days_check
  CHECK (special_leave_extension_days >= 0);

-- Update/insert berdasarkan code.
INSERT INTO public.special_leave_types
  (code, name, default_duration_days, requires_document, is_active, display_order, max_extension_days, manual_duration)
VALUES
  ('family_death_core',   'Suami/Istri, Orang Tua, atau Anak Meninggal', 3, true, true, 5, 0, false),
  ('family_death_inlaw',  'Mertua atau Menantu Meninggal',               2, true, true, 6, 0, false),
  ('wife_childbirth',     'Istri Melahirkan (pendampingan)',             2, true, true, 4, 3, false),
  ('wife_miscarriage',    'Istri Keguguran',                              2, true, true, 7, 0, false),
  ('family_hospitalized', 'Mendampingi Suami/Istri/Anak Rawat Inap',     2, true, true, 8, 0, false),
  ('government_summons',  'Panggilan Instansi Pemerintah',               1, true, true, 9, 0, true)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  default_duration_days = EXCLUDED.default_duration_days,
  requires_document = EXCLUDED.requires_document,
  is_active = true,
  max_extension_days = EXCLUDED.max_extension_days,
  manual_duration = EXCLUDED.manual_duration,
  updated_at = now();

-- Kode lama digantikan family_death_core & family_death_inlaw. Tidak dihapus (dipakai pengajuan lama).
UPDATE public.special_leave_types SET is_active = false, updated_at = now()
 WHERE code = 'family_death' AND is_active;

-- Validasi server untuk izin khusus: hari kerja = default (+ perpanjangan ≤ maks), atau sesuai surat
-- (wajib lampiran). total_days diisi ulang dengan hari kerja sebenarnya.
-- Error: JENIS_IZIN_KHUSUS_TIDAK_AKTIF, PERPANJANGAN_MAKS_<n>_HARI, IZIN_KHUSUS_MAKS_<n>_HARI,
--        LAMPIRAN_WAJIB, BUKAN_HARI_KERJA
CREATE OR REPLACE FUNCTION public.validate_special_leave_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE t record; v_days integer;
BEGIN
  IF NEW.leave_type IS DISTINCT FROM 'izin_khusus'::public.leave_type OR NEW.status = 'rejected'
     OR NEW.special_leave_type_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.start_date = OLD.start_date AND NEW.end_date = OLD.end_date
     AND NEW.special_leave_type_id IS NOT DISTINCT FROM OLD.special_leave_type_id
     AND NEW.special_leave_extension_days = OLD.special_leave_extension_days THEN
    RETURN NEW; -- persetujuan saja: tidak menilai ulang pengajuan lama
  END IF;
  SELECT default_duration_days, max_extension_days, manual_duration, requires_document, is_active INTO t
    FROM public.special_leave_types WHERE id = NEW.special_leave_type_id;
  IF NOT FOUND OR NOT t.is_active THEN RAISE EXCEPTION 'JENIS_IZIN_KHUSUS_TIDAK_AKTIF'; END IF;
  IF NEW.special_leave_extension_days > t.max_extension_days THEN
    RAISE EXCEPTION 'PERPANJANGAN_MAKS_%_HARI', t.max_extension_days;
  END IF;
  SELECT COALESCE(sum(days), 0)::integer INTO v_days FROM public.split_leave_days_by_year(NEW.start_date, NEW.end_date);
  IF v_days = 0 THEN RAISE EXCEPTION 'BUKAN_HARI_KERJA'; END IF;
  IF NOT t.manual_duration AND v_days > t.default_duration_days + NEW.special_leave_extension_days THEN
    RAISE EXCEPTION 'IZIN_KHUSUS_MAKS_%_HARI', t.default_duration_days + NEW.special_leave_extension_days;
  END IF;
  IF (t.manual_duration OR t.requires_document) AND NEW.attachment_url IS NULL
     AND NOT (auth.uid() IS NULL OR public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'hr'::public.app_role)) THEN
    RAISE EXCEPTION 'LAMPIRAN_WAJIB';
  END IF;
  NEW.total_days := v_days;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_special_leave_request() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_special_leave_request ON public.leave_requests;
CREATE TRIGGER trg_validate_special_leave_request
BEFORE INSERT OR UPDATE ON public.leave_requests
FOR EACH ROW EXECUTE FUNCTION public.validate_special_leave_request();
