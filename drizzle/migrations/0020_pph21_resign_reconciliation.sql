-- Rekonsiliasi PPh 21 Resign Susulan (PMK 168/2023 Masa Pajak Terakhir).
-- Hanya untuk kasus LAMA: bulan resign karyawan sudah terlanjur dihitung TER dan
-- periodenya sudah finalized. Payroll baru sudah benar (lihat isResignTaxPeriod di
-- Payroll.tsx, mode REKONSILIASI). Tabel ini TIDAK PERNAH mengubah baris payroll,
-- payroll_periods, atau slip gaji yang sudah final — snapshot angka disimpan di sini
-- agar tidak berubah bila tarif/konfigurasi pajak berubah kemudian. Terpisah dari
-- final_settlements (khusus pesangon & pinjaman, bukan data pajak).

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
