import { calculateBiayaJabatan, roundDownPkp, calculatePPh21Annual, getTaxableBruto, getUnpaidWageTotal, type TaxBracketConfig } from "./payrollCalculation";

// Label baris diambil dari ringkasan Lampiran PER-11/PJ/2025 (BPA1, pegawai tetap).
// Sesuaikan di sini saja bila nomenklatur resmi berubah.
export const BPA1_LINE_LABELS: Record<number, string> = {
  1: "Gaji",
  2: "Tunjangan PPh",
  3: "Tunjangan lainnya, uang lembur, honorarium komisaris, dsb.",
  4: "Honorarium dan imbalan lain sejenis",
  5: "Premi asuransi yang dibayar pemberi kerja",
  6: "Natura/kenikmatan lainnya yang dikenakan pemotongan PPh 21",
  7: "Tantiem, bonus, gratifikasi, jasa produksi, THR",
  8: "Jumlah Penghasilan Bruto",
  9: "Biaya Jabatan",
  10: "Iuran JHT + JP yang dibayar sendiri",
  11: "Zakat/sumbangan keagamaan wajib",
  12: "Jumlah Pengurang",
  13: "Jumlah Penghasilan Neto",
  14: "Penghasilan Neto Masa Sebelumnya (pemberi kerja lain, tahun kalender ini)",
  15: "Jumlah Penghasilan Neto untuk Penghitungan PPh 21 (Setahun/Disetahunkan)",
  16: "PTKP",
  17: "Penghasilan Kena Pajak (PKP)",
  18: "PPh 21 atas PKP (Pasal 17 ayat 1 huruf a UU PPh)",
  19: "PPh 21 yang Terutang (Setahun/Disetahunkan)",
  20: "PPh 21 yang Telah Dipotong oleh Pemberi Kerja Sebelumnya (tahun kalender ini)",
  21: "PPh 21 yang Terutang",
  22: "PPh 21 yang Telah Dipotong Masa Sebelumnya (tahun kalender ini)",
  23: "PPh 21 Kurang (Lebih) Dipotong Masa Pajak Terakhir",
};

// Kode objek pajak untuk pegawai tetap (Lampiran PER-11/PJ/2025) — cek ulang bila ada
// pembaruan lampiran, kode ini TIDAK diambil dari sumber dinamis.
export const BPA1_KODE_OBJEK_PAJAK = "21-100-01";

export interface BpaPayrollRow {
  month: number;
  year: number;
  basic_salary: number;
  allowance: number;
  overtime_total: number;
  bruto_income: number;
  bruto_basis?: string | null;
  bpjs_jht_employer?: number;
  bpjs_jp_employer?: number;
  bpjs_kes_employer: number;
  bpjs_jkk_employer: number;
  bpjs_jkm_employer: number;
  bpjs_ketenagakerjaan: number;
  pph21_monthly: number;
  ptkp_status: string;
  ptkp_value: number;
  thr: number;
  bonus_tahunan: number;
  insentif_kinerja: number;
  insentif_penjualan: number;
  bonus_lainnya: number;
  // Uang kompensasi PKWT (0035): penghasilan tidak teratur, dilaporkan bersama baris 7.
  kompensasi_pkwt?: number | null;
  // Upah tidak dibayar PP 2027 (mangkir/izin tanpa upah); 0/kosong untuk payroll sebelumnya.
  potongan_mangkir?: number | null;
  potongan_izin_tanpa_upah?: number | null;
  koreksi_mangkir?: number | null;
  potongan_cuti_melahirkan?: number | null;
  potongan_sakit_berkepanjangan?: number | null;
}

export interface BpaProfile {
  full_name: string;
  nik: string;
  npwp?: string | null;
  jabatan: string;
  departemen?: string | null;
  address?: string | null;
  resign_date?: string | null;
}

export interface BpaTaxConfig {
  rate: number;
  maxYearly: number;
  brackets?: TaxBracketConfig[];
}

export interface BpaResignSnapshot {
  bruto: number;
  biaya_jabatan: number;
  iuran_pegawai: number;
  neto: number;
  ptkp_value: number;
  pkp: number;
  pph_terutang: number;
  pph_dipotong_sebelumnya: number;
  pph_masa_terakhir_seharusnya: number;
  bpa1_number?: string | null;
}

export interface Bpa1Line {
  no: number;
  label: string;
  value: number;
}

export interface Bpa1Summary {
  lines: Bpa1Line[];
  byLine: Record<number, number>;
  brutoMismatch: boolean;
  brutoMismatchAmount: number;
  isResignReconciliation: boolean;
  bpa1Number: string | null;
  masaPerolehan: string;
  jenisPemotongan: "Setahun penuh" | "Kurang dari setahun";
  kodeObjekPajak: string;
  status: string;
  identitas: {
    nama: string;
    nik: string;
    npwp: string;
    alamat: string;
    ptkpStatus: string;
    jumlahTanggungan: number;
    jabatan: string;
    jenisKelamin: string;
  };
}

const line7Components = (r: BpaPayrollRow) =>
  r.thr + r.bonus_tahunan + r.insentif_kinerja + r.insentif_penjualan + r.bonus_lainnya + (Number(r.kompensasi_pkwt) || 0);

const parseTanggungan = (ptkpStatus: string): number => {
  const match = ptkpStatus.match(/(\d+)\s*$/);
  return match ? Number(match[1]) : 0;
};

/**
 * Susun rincian satu karyawan/tahun mengikuti urutan baris BPA1 (Lampiran PER-11/PJ/2025).
 * Rumus pajak TIDAK diduplikasi: dipakai calculateBiayaJabatan/roundDownPkp/calculatePPh21Annual/
 * getTaxableBruto yang sudah ada. Bila `resignRecon` tersedia (kasus lama resign susulan),
 * baris 8-23 memakai snapshot tersimpan, bukan dihitung ulang.
 */
export function buildBpa1Summary(
  rows: BpaPayrollRow[],
  profile: BpaProfile,
  taxConfig: BpaTaxConfig,
  resignRecon?: BpaResignSnapshot,
): Bpa1Summary {
  const sorted = [...rows].sort((a, b) => a.month - b.month);
  const year = sorted[0]?.year ?? new Date().getFullYear();
  const monthsWorked = Math.max(1, Math.min(12, new Set(sorted.map((r) => r.month)).size));
  const lastMonth = Math.max(...sorted.map((r) => r.month));
  const firstMonth = Math.min(...sorted.map((r) => r.month));
  const lastRow = sorted.find((r) => r.month === lastMonth)!;

  // Baris 1-7: komposisi penghasilan (selalu dari data payroll, tidak terpengaruh resignRecon).
  // Upah yang tidak dibayar (mangkir/izin tanpa upah) mengurangi gaji, sama seperti bruto_income.
  const line1 = sorted.reduce((sum, r) => sum + r.basic_salary - getUnpaidWageTotal(r), 0);
  const line2 = 0; // Tidak gross-up
  const line7 = sorted.reduce((sum, r) => sum + line7Components(r), 0);
  const line3 = sorted.reduce((sum, r) => sum + r.allowance - line7Components(r) + r.overtime_total, 0);
  const line4 = 0;
  const line5 = sorted.reduce((sum, r) => sum + r.bpjs_kes_employer + r.bpjs_jkk_employer + r.bpjs_jkm_employer, 0);
  const line6 = 0;
  const brutoFromLines = line1 + line2 + line3 + line4 + line5 + line6 + line7;
  const brutoFromRows = sorted.reduce((sum, r) => sum + getTaxableBruto(r), 0);
  const brutoMismatch = Math.abs(brutoFromLines - brutoFromRows) > 1;

  const line8 = resignRecon ? resignRecon.bruto : brutoFromRows;
  const line9 = resignRecon ? resignRecon.biaya_jabatan : calculateBiayaJabatan(line8, monthsWorked, taxConfig.rate, taxConfig.maxYearly);
  const line10 = resignRecon ? resignRecon.iuran_pegawai : sorted.reduce((sum, r) => sum + r.bpjs_ketenagakerjaan, 0);
  const line11 = 0; // Zakat/sumbangan keagamaan wajib (belum ada data di sistem)
  const line12 = line9 + line10 + line11;
  const line13 = resignRecon ? resignRecon.neto : line8 - line12;
  const line14 = 0; // Penghasilan neto dari pemberi kerja lain (tidak dilacak sistem)
  const line15 = line13 + line14;
  const ptkpValue = resignRecon ? resignRecon.ptkp_value : lastRow.ptkp_value;
  const line17 = resignRecon ? resignRecon.pkp : roundDownPkp(line15 - ptkpValue);
  const line18 = resignRecon ? resignRecon.pph_terutang : calculatePPh21Annual(line17, taxConfig.brackets);
  const line19 = line18;
  const line20 = 0; // PPh dipotong pemberi kerja lain (tidak berlaku, satu pemberi kerja)
  const line21 = line19;
  const priorMonthsPph = sorted.filter((r) => r.month < lastMonth).reduce((sum, r) => sum + r.pph21_monthly, 0);
  const line22 = resignRecon ? resignRecon.pph_dipotong_sebelumnya : priorMonthsPph;
  const line23 = resignRecon ? resignRecon.pph_masa_terakhir_seharusnya : line21 - line22;

  const lineValues: Record<number, number> = {
    1: line1, 2: line2, 3: line3, 4: line4, 5: line5, 6: line6, 7: line7, 8: line8,
    9: line9, 10: line10, 11: line11, 12: line12, 13: line13, 14: line14, 15: line15,
    16: ptkpValue, 17: line17, 18: line18, 19: line19, 20: line20, 21: line21, 22: line22, 23: line23,
  };

  const resignedThisYear = Boolean(profile.resign_date && new Date(profile.resign_date).getFullYear() === year);
  const jenisPemotongan: Bpa1Summary["jenisPemotongan"] =
    !resignRecon && !resignedThisYear && monthsWorked === 12 ? "Setahun penuh" : "Kurang dari setahun";

  const pad = (n: number) => String(n).padStart(2, "0");

  return {
    lines: Object.entries(lineValues).map(([no, value]) => ({ no: Number(no), label: BPA1_LINE_LABELS[Number(no)], value })),
    byLine: lineValues,
    brutoMismatch,
    brutoMismatchAmount: brutoFromLines - brutoFromRows,
    isResignReconciliation: Boolean(resignRecon),
    bpa1Number: resignRecon?.bpa1_number ?? null,
    masaPerolehan: `${pad(firstMonth)}–${pad(lastMonth)}/${year}`,
    jenisPemotongan,
    kodeObjekPajak: BPA1_KODE_OBJEK_PAJAK,
    status: "Normal",
    identitas: {
      nama: profile.full_name,
      nik: profile.nik,
      npwp: profile.npwp || "-",
      alamat: profile.address || "-",
      ptkpStatus: lastRow.ptkp_status,
      jumlahTanggungan: parseTanggungan(lastRow.ptkp_status),
      jabatan: profile.jabatan,
      jenisKelamin: "diisi di Coretax",
    },
  };
}
