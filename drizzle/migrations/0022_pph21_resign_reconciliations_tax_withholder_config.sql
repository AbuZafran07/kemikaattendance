-- ===== Migration 0020: pph21_resign_reconciliations =====
CREATE TABLE public.pph21_resign_reconciliations (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  tax_year INT NOT NULL,
  resign_date DATE NOT NULL,
  last_tax_month INT NOT NULL CHECK (last_tax_month BETWEEN 1 AND 12),
  months_worked INT NOT NULL CHECK (months_worked BETWEEN 1 AND 12),
  ptkp_status TEXT NOT NULL,
  ptkp_value NUMERIC NOT NULL,
  bruto NUMERIC NOT NULL,
  biaya_jabatan NUMERIC NOT NULL,
  iuran_pegawai NUMERIC NOT NULL,
  neto NUMERIC NOT NULL,
  pkp NUMERIC NOT NULL,
  pph_terutang NUMERIC NOT NULL,
  pph_dipotong_sebelumnya NUMERIC NOT NULL,
  pph_bulan_terakhir_tersimpan NUMERIC NOT NULL,
  pph_masa_terakhir_seharusnya NUMERIC NOT NULL,
  total_pengembalian NUMERIC NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'paid', 'reported')),
  bpa1_number TEXT,
  spt_pembetulan_note TEXT,
  refund_paid_at DATE,
  refund_reference TEXT,
  notes TEXT,
  created_by UUID,
  approved_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, tax_year)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pph21_resign_reconciliations TO authenticated;
GRANT ALL ON public.pph21_resign_reconciliations TO service_role;

ALTER TABLE public.pph21_resign_reconciliations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins manage resign tax reconciliations"
ON public.pph21_resign_reconciliations FOR ALL
TO authenticated
USING (public.has_role(auth.uid(), 'admin'::public.app_role))
WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

CREATE POLICY "Employees view own resign tax reconciliation"
ON public.pph21_resign_reconciliations FOR SELECT
TO authenticated
USING (user_id = auth.uid());

CREATE TRIGGER update_pph21_resign_reconciliations_updated_at
BEFORE UPDATE ON public.pph21_resign_reconciliations
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ===== Migration 0021: tax_withholder_config =====
CREATE OR REPLACE FUNCTION public.get_tax_withholder_config()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT value FROM public.system_settings WHERE key = 'tax_withholder_config'),
    jsonb_build_object(
      'npwp', '', 'nitku', '', 'nama', 'PT Kemika Karya Pratama', 'alamat', '',
      'penandatangan_nama', '', 'penandatangan_nik_npwp', '', 'kota_penerbitan', ''
    ));
$$;
REVOKE ALL ON FUNCTION public.get_tax_withholder_config() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_tax_withholder_config() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.save_tax_withholder_config(
  p_npwp text, p_nitku text, p_nama text, p_alamat text,
  p_penandatangan_nama text, p_penandatangan_nik_npwp text, p_kota_penerbitan text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Administrator required';
  END IF;
  IF p_npwp IS NOT NULL AND p_npwp <> '' AND p_npwp !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'NPWP hanya boleh berisi angka';
  END IF;
  IF p_nitku IS NOT NULL AND p_nitku <> '' AND p_nitku !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'NITKU hanya boleh berisi angka';
  END IF;
  INSERT INTO public.system_settings(key, value, description)
  VALUES ('tax_withholder_config', jsonb_build_object(
    'npwp', COALESCE(p_npwp, ''), 'nitku', COALESCE(p_nitku, ''), 'nama', COALESCE(p_nama, ''),
    'alamat', COALESCE(p_alamat, ''), 'penandatangan_nama', COALESCE(p_penandatangan_nama, ''),
    'penandatangan_nik_npwp', COALESCE(p_penandatangan_nik_npwp, ''), 'kota_penerbitan', COALESCE(p_kota_penerbitan, '')
  ), 'Identitas pemotong PPh 21 untuk rekap tahunan BPA1')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
END; $$;
REVOKE ALL ON FUNCTION public.save_tax_withholder_config(text,text,text,text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_tax_withholder_config(text,text,text,text,text,text,text) TO authenticated;