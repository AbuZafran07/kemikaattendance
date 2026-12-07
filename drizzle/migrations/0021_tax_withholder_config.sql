-- Identitas pemotong PPh 21 (NPWP/NITKU perusahaan, alamat, penandatangan, kota penerbitan),
-- dipakai oleh rekap tahunan berformat BPA1 (pengganti "Jakarta" yang hardcode). Disimpan di
-- system_settings seperti pola get/save_payroll_wage_bases di 0016.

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
