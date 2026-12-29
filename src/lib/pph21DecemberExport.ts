/**
 * Penyusunan data "Rincian PPh 21" (rekonsiliasi masa pajak terakhir) dari baris payroll TERSIMPAN.
 * Fungsi murni: tidak memanggil Supabase dan tidak mengubah data payroll.
 */
import {
  type BPJSRatesConfig,
  type TaxBracketConfig,
  calculateBiayaJabatan,
  calculatePPh21Annual,
  getTaxableBruto,
  roundDownPkp,
  splitBpjsKtEmployee,
} from "./payrollCalculation";

export interface StoredPayrollRow {
  month: number;
  basic_salary: number;
  allowance: number;
  overtime_total: number;
  tunjangan_operasional: number;
  tunjangan_jabatan: number;
  tunjangan_komunikasi: number;
  tunjangan_kehadiran_tetap?: number; // kolom 0028; baris lama = 0
  tunjangan_kesehatan: number;
  tunjangan_perjalanan_dinas: number;
  thr: number;
  insentif_kinerja: number;
  insentif_penjualan: number;
  bonus_tahunan: number;
  bonus_lainnya: number;
  pengembalian_employee: number;
  kompensasi_pkwt?: number; // kolom 0035; baris lama = 0
  bpjs_jkk_employer: number;
  bpjs_jkm_employer: number;
  bpjs_jht_employer: number;
  bpjs_jp_employer: number;
  bpjs_kes_employer: number;
  bpjs_ketenagakerjaan: number;
  bpjs_kesehatan: number;
  loan_deduction: number;
  other_deduction: number;
  bruto_income: number;
  bruto_basis: string | null;
  pph21_ter_rate: number | null;
  pph21_monthly: number;
  take_home_pay: number;
  ptkp_status: string;
}

export interface Pph21ExportTaxConfig {
  rate: number;
  maxYearly: number;
  brackets?: TaxBracketConfig[];
  ptkp: Record<string, number>;
}

export const LEGACY_BRUTO_BASIS = "legacy_incl_jht_jp";

export const MONTH_NAMES_ID = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

const MONTH_SHORT_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

const n = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

export const monthShortLabel = (month: number, year: number): string =>
  `${MONTH_SHORT_ID[month - 1]}-${String(year).slice(-2)}`;

/** Tunjangan Kehadiran = allowance dikurangi semua tunjangan/insentif lain yang tersimpan terpisah, minimal 0. */
export function getAttendanceAllowance(row: StoredPayrollRow): number {
  const others =
    n(row.tunjangan_komunikasi) + n(row.tunjangan_jabatan) + n(row.tunjangan_operasional) +
    n(row.tunjangan_kehadiran_tetap) + n(row.tunjangan_kesehatan) + n(row.thr) + n(row.insentif_kinerja) + n(row.bonus_tahunan) +
    n(row.bonus_lainnya) + n(row.pengembalian_employee) + n(row.insentif_penjualan) +
    n(row.tunjangan_perjalanan_dinas) + n(row.kompensasi_pkwt);
  return Math.max(0, n(row.allowance) - others);
}

/** Kategori TER (PP 58/2023) dari status PTKP; K/I/x mengikuti K/x seperti pada generate payroll. */
export function getTerCategory(ptkpStatus: string): string {
  const s = (ptkpStatus || "").replace("/I", "");
  if (["TK/0", "TK/1", "K/0"].includes(s)) return "A";
  if (["TK/2", "TK/3", "K/1", "K/2"].includes(s)) return "B";
  if (s === "K/3") return "C";
  return "-";
}

export function getPph21Keterangan(lastPeriodTax: number, monthName: string): string {
  if (lastPeriodTax < 0) return `Lebih potong – dikembalikan ke karyawan di ${monthName}`;
  if (lastPeriodTax === 0) return "Nihil";
  return `Kurang potong – dipotong di ${monthName}`;
}

/** Nama sheet Excel: maks 31 karakter, tanpa : \ / ? * [ ], tidak diawali/diakhiri apostrof, unik (case-insensitive). */
export function toSheetName(name: string, used: Set<string>): string {
  const base = (name || "Karyawan").replace(/[:\\/?*[\]]/g, " ").replace(/\s+/g, " ").trim().replace(/^'+|'+$/g, "") || "Karyawan";
  let candidate = base.slice(0, 31).trim();
  let i = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${i++})`;
    candidate = base.slice(0, 31 - suffix.length).trim() + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

/** Desember: semua karyawan dengan payroll di tahun tsb. Bulan lain: hanya yang masa pajak terakhirnya (resign) di periode ini. */
export function shouldIncludeEmployee(selectedMonth: number, isResignLastPeriod: boolean): boolean {
  return selectedMonth === 12 || isResignLastPeriod;
}

export interface MonthLine {
  month: number;
  label: string;
  isLastPeriod: boolean;
  isLegacy: boolean;
  gajiPokok: number;
  tunjTetapKehadiran: number;
  tunjKehadiran: number;
  tunjOperasional: number;
  tunjJabatan: number;
  tunjKomunikasi: number;
  tunjKesehatan: number;
  tunjPerjalananDinas: number;
  thr: number;
  lembur: number;
  insentifKinerja: number;
  insentifPenjualan: number;
  bonusTahunan: number;
  bonusLainnya: number;
  pengembalianEmployee: number;
  kompensasiPkwt: number;
  jkk: number;
  jkm: number;
  jhtEmployer: number;
  jpEmployer: number;
  kesEmployer: number;
  jhtEmployee: number;
  jpEmployee: number;
  jhtJpEstimated: boolean;
  kesEmployee: number;
  potonganLain: number;
  brutoTercatat: number;
  brutoKenaPajak: number;
  /** Desimal (0,025 = 2,5%); null bila tidak tersimpan. */
  terRate: number | null;
  pph21Stored: number;
  takeHomePayStored: number;
}

export interface EmployeePph21Sheet {
  userId: string;
  name: string;
  ptkpStatus: string;
  terCategory: string;
  lastMonth: number;
  /** 12 slot Jan–Des; null = tidak ada payroll (belum/tidak bekerja). */
  months: (MonthLine | null)[];
  panel: {
    bruto: number;
    monthsWorked: number;
    biayaJabatan: number;
    jht: number;
    jp: number;
    totalPengurang: number;
    neto: number;
    ptkp: number;
    pkp: number;
    yearlyTax: number;
    withheldBefore: number;
    lastPeriodTax: number;
    keterangan: string;
  };
  storedLastPph: number;
  selisih: number;
  mismatch: boolean;
  legacyCorrection: number;
  hasEstimatedSplit: boolean;
}

export function buildMonthLine(row: StoredPayrollRow, year: number, isLastPeriod: boolean, bpjsConfig?: BPJSRatesConfig): MonthLine {
  const split = splitBpjsKtEmployee(row, bpjsConfig, row.month, year);
  return {
    month: row.month,
    label: monthShortLabel(row.month, year),
    isLastPeriod,
    isLegacy: row.bruto_basis === LEGACY_BRUTO_BASIS,
    gajiPokok: n(row.basic_salary),
    tunjTetapKehadiran: n(row.tunjangan_kehadiran_tetap),
    tunjKehadiran: getAttendanceAllowance(row),
    tunjOperasional: n(row.tunjangan_operasional),
    tunjJabatan: n(row.tunjangan_jabatan),
    tunjKomunikasi: n(row.tunjangan_komunikasi),
    tunjKesehatan: n(row.tunjangan_kesehatan),
    tunjPerjalananDinas: n(row.tunjangan_perjalanan_dinas),
    thr: n(row.thr),
    lembur: n(row.overtime_total),
    insentifKinerja: n(row.insentif_kinerja),
    insentifPenjualan: n(row.insentif_penjualan),
    bonusTahunan: n(row.bonus_tahunan),
    bonusLainnya: n(row.bonus_lainnya),
    pengembalianEmployee: n(row.pengembalian_employee),
    kompensasiPkwt: n(row.kompensasi_pkwt),
    jkk: n(row.bpjs_jkk_employer),
    jkm: n(row.bpjs_jkm_employer),
    jhtEmployer: n(row.bpjs_jht_employer),
    jpEmployer: n(row.bpjs_jp_employer),
    kesEmployer: n(row.bpjs_kes_employer),
    jhtEmployee: split.jht,
    jpEmployee: split.jp,
    jhtJpEstimated: split.estimated,
    kesEmployee: n(row.bpjs_kesehatan),
    potonganLain: n(row.loan_deduction) + n(row.other_deduction),
    brutoTercatat: n(row.bruto_income),
    brutoKenaPajak: getTaxableBruto({ ...row, bruto_income: n(row.bruto_income) }),
    terRate: row.pph21_ter_rate == null ? null : n(row.pph21_ter_rate) / 100,
    pph21Stored: n(row.pph21_monthly),
    takeHomePayStored: n(row.take_home_pay),
  };
}

/**
 * Menyusun satu sheet karyawan. Masa pajak terakhir = bulan payroll terakhir yang dimuat (≤ bulan terpilih);
 * bulan-bulan sebelumnya memakai PPh tersimpan, masa terakhir dihitung ulang dengan tarif Pasal 17.
 */
export function buildEmployeePph21Sheet(
  input: { userId: string; name: string; year: number; rows: StoredPayrollRow[]; bpjsConfig?: BPJSRatesConfig },
  config: Pph21ExportTaxConfig,
): EmployeePph21Sheet | null {
  const rows = [...input.rows].filter(r => r.month >= 1 && r.month <= 12).sort((a, b) => a.month - b.month);
  if (!rows.length) return null;
  const lastRow = rows[rows.length - 1];
  const lastMonth = lastRow.month;

  const months: (MonthLine | null)[] = Array.from({ length: 12 }, () => null);
  for (const row of rows) months[row.month - 1] = buildMonthLine(row, input.year, row.month === lastMonth, input.bpjsConfig);
  const lines = months.filter((m): m is MonthLine => m !== null);

  const bruto = lines.reduce((s, m) => s + m.brutoKenaPajak, 0);
  const monthsWorked = lines.filter(m => m.brutoKenaPajak > 0).length;
  const biayaJabatan = calculateBiayaJabatan(bruto, monthsWorked, config.rate, config.maxYearly);
  const jht = lines.reduce((s, m) => s + m.jhtEmployee, 0);
  const jp = lines.reduce((s, m) => s + m.jpEmployee, 0);
  const totalPengurang = biayaJabatan + jht + jp;
  const neto = bruto - totalPengurang;
  const ptkpStatus = lastRow.ptkp_status;
  const ptkp = n(config.ptkp[ptkpStatus]);
  const pkp = roundDownPkp(neto - ptkp);
  const yearlyTax = calculatePPh21Annual(pkp, config.brackets);
  const withheldBefore = lines.filter(m => m.month < lastMonth).reduce((s, m) => s + m.pph21Stored, 0);
  const lastPeriodTax = yearlyTax - withheldBefore;
  const storedLastPph = n(lastRow.pph21_monthly);
  const selisih = lastPeriodTax - storedLastPph;

  return {
    userId: input.userId,
    name: input.name,
    ptkpStatus,
    terCategory: getTerCategory(ptkpStatus),
    lastMonth,
    months,
    panel: {
      bruto, monthsWorked, biayaJabatan, jht, jp, totalPengurang, neto, ptkp, pkp, yearlyTax,
      withheldBefore, lastPeriodTax, keterangan: getPph21Keterangan(lastPeriodTax, MONTH_NAMES_ID[lastMonth - 1]),
    },
    storedLastPph,
    selisih,
    mismatch: Math.abs(selisih) > 1,
    legacyCorrection: lines.filter(m => m.isLegacy).reduce((s, m) => s + (m.brutoTercatat - m.brutoKenaPajak), 0),
    hasEstimatedSplit: lines.some(m => m.jhtJpEstimated),
  };
}

export function buildPph21Export(
  employees: { userId: string; name: string; rows: StoredPayrollRow[] }[],
  year: number,
  config: Pph21ExportTaxConfig,
  bpjsConfig?: BPJSRatesConfig,
): { sheets: EmployeePph21Sheet[]; mismatches: string[] } {
  const sheets = employees
    .map(e => buildEmployeePph21Sheet({ ...e, year, bpjsConfig }, config))
    .filter((s): s is EmployeePph21Sheet => s !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
  return { sheets, mismatches: sheets.filter(s => s.mismatch).map(s => s.name) };
}
