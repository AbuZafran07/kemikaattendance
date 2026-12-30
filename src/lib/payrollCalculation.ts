/**
 * Indonesian Payroll Calculation Engine
 * Based on PPh 21 regulations (UU HPP 2022 + PP 58/2023 TER)
 */

// PTKP values (Penghasilan Tidak Kena Pajak) - 2024
export const PTKP_VALUES: Record<string, number> = {
  "TK/0": 54000000,
  "TK/1": 58500000,
  "TK/2": 63000000,
  "TK/3": 67500000,
  "K/0": 58500000,
  "K/1": 63000000,
  "K/2": 67500000,
  "K/3": 72000000,
  "K/I/0": 112500000,
  "K/I/1": 117000000,
  "K/I/2": 121500000,
  "K/I/3": 126000000,
};

export const PTKP_OPTIONS = Object.keys(PTKP_VALUES);

// Default BPJS rates (employee portion) — can be overridden via bpjs_config
export const BPJS_KESEHATAN_RATE = 0.01;      // 1% employee
export const BPJS_KETENAGAKERJAAN_RATE = 0.02; // JHT 2% employee
export const BPJS_JP_RATE = 0.01;              // JP 1% employee

// Default BPJS rates (employer portion)
export const BPJS_KES_EMPLOYER_RATE = 0.04;    // 4% employer
export const BPJS_JHT_EMPLOYER_RATE = 0.037;   // 3.7% employer
export const BPJS_JP_EMPLOYER_RATE = 0.02;     // 2% employer
export const BPJS_JKK_EMPLOYER_RATE = 0.0024;  // JKK 0.24% employer (risiko sangat rendah)
export const BPJS_JKM_EMPLOYER_RATE = 0.003;   // JKM 0.3% employer

// PPh 21 progressive tax brackets (UU HPP) — defaults, can be overridden via system_settings
export interface TaxBracketConfig {
  limit: number;  // upper limit in Rp (Infinity for last bracket)
  rate: number;   // decimal rate, e.g. 0.05
}

export const DEFAULT_TAX_BRACKETS: TaxBracketConfig[] = [
  { limit: 60000000, rate: 0.05 },
  { limit: 250000000, rate: 0.15 },
  { limit: 500000000, rate: 0.25 },
  { limit: 5000000000, rate: 0.30 },
  { limit: Infinity, rate: 0.35 },
];

// Default BPJS salary caps
const BPJS_KES_MAX_SALARY = 12000000;
const BPJS_JP_MAX_SALARY = 10547400;

// Dynamic BPJS config interface (rates stored as percentages in DB)
export type BPJSBaseCalculation = "basic" | "basic_plus_fixed";
export interface BPJSRatesConfig {
  kes_employee_rate: number;
  kes_employer_rate: number;
  kes_max_salary: number;
  jht_employee_rate: number;
  jht_employer_rate: number;
  jp_employee_rate: number;
  jp_employer_rate: number;
  jp_max_salary: number;
  jp_max_salary_history?: { effective_from: string; value: number }[];
  jkk_employer_rate: number;
  jkm_employer_rate: number;
  // Dasar perhitungan BPJS: "basic" = hanya gaji pokok, "basic_plus_fixed" = gapok + tunjangan tetap
  base_calculation?: BPJSBaseCalculation;
  base_calculation_effective_date?: string;
  // Komponen tunjangan tetap yang dipakai sebagai dasar BPJS (hanya berlaku bila base_calculation = basic_plus_fixed).
  // Default: semua true demi kompatibilitas. Atur false untuk menjadikan tunjangan tsb "tidak tetap".
  fixed_allowance_components?: {
    jabatan?: boolean;
    komunikasi?: boolean;
    operasional?: boolean;
    kehadiran_tetap?: boolean;
  };
}

// Biaya Jabatan (5% of bruto, max 6,000,000/year or 500,000/month)
const BIAYA_JABATAN_RATE = 0.05;
const BIAYA_JABATAN_MAX_YEARLY = 6000000;

/**
 * PKP dibulatkan ke bawah ke ribuan penuh sebelum dikalikan tarif Pasal 17.
 * Contoh: 7.579.992,25 -> 7.579.000.
 */
export function roundDownPkp(pkp: number): number {
  if (!Number.isFinite(pkp) || pkp <= 0) return 0;
  return Math.floor(pkp / 1000) * 1000;
}

export function calculatePPh21Annual(pkp: number, customBrackets?: TaxBracketConfig[]): number {
  if (pkp <= 0) return 0;
  const brackets = customBrackets || DEFAULT_TAX_BRACKETS;
  let remainingPkp = pkp;
  let totalTax = 0;
  let prevLimit = 0;
  for (const bracket of brackets) {
    const taxableInBracket = Math.min(remainingPkp, bracket.limit - prevLimit);
    if (taxableInBracket <= 0) break;
    totalTax += taxableInBracket * bracket.rate;
    remainingPkp -= taxableInBracket;
    prevLimit = bracket.limit;
  }
  return Math.round(totalTax);
}

export function calculatePPh21Monthly(pkp: number, customBrackets?: TaxBracketConfig[]): number {
  return Math.round(calculatePPh21Annual(pkp, customBrackets) / 12);
}

// ===== TER-based PPh21 Calculation =====

export interface TERRate {
  bruto_min: number;
  bruto_max: number;
  tarif_efektif: number; // in percent
}

/**
 * Find applicable TER rate for a given bruto amount.
 * Order-independent: sorts a copy by bruto_min then bruto_max before searching,
 * so a bruto that exactly equals the shared boundary between two tiers always
 * resolves to the LOWER tier, regardless of the input array's original order.
 * Does not mutate the input array.
 */
export function findTERRate(brutoMonthly: number, terRates: TERRate[]): TERRate | null {
  const sorted = [...terRates].sort((a, b) => a.bruto_min - b.bruto_min || a.bruto_max - b.bruto_max);
  return sorted.find(
    r => brutoMonthly >= r.bruto_min && brutoMonthly <= r.bruto_max
  ) || null;
}

/**
 * Calculate PPh21 using TER method (Jan-Nov)
 * No rounding — keeps decimal precision to match Excel
 */
export function calculatePPh21TER(brutoMonthly: number, terRates: TERRate[]): { tax: number; rate: number; mode: "TER" } {
  const rateRow = findTERRate(brutoMonthly, terRates);
  if (!rateRow) return { tax: 0, rate: 0, mode: "TER" };
  const tax = brutoMonthly * (rateRow.tarif_efektif / 100);
  return { tax, rate: rateRow.tarif_efektif, mode: "TER" };
}

/**
 * Calculate PPh21 December reconciliation using Indonesian tax regulation:
 * 1. Penghasilan Bruto Setahun = sum of 12 months bruto
 * 2. Pengurang = Biaya Jabatan (5%, max 6jt) + Iuran JHT Employee + Iuran JP Employee
 * 3. Penghasilan Netto = Bruto - Pengurang
 * 4. PKP = Netto - PTKP, dibulatkan ke bawah ke ribuan penuh
 * 5. PPh21 Terutang = progressive tax on PKP (rounded)
 * 6. PPh21 Desember = Terutang - PPh21 Jan-Nov
 */
export function calculatePPh21Reconciliation(
  yearlyBruto: number,
  yearlyBpjsKtEmployee: number,
  ptkpValue: number,
  totalPphJanNov: number,
  biayaJabatanRate: number = BIAYA_JABATAN_RATE,
  biayaJabatanMaxYearly: number = BIAYA_JABATAN_MAX_YEARLY,
  customBrackets?: TaxBracketConfig[],
  monthsWorked: number = 12,
): { tax: number; yearlyTax: number; adjustment: number; mode: "REKONSILIASI"; biayaJabatan: number; yearlyNetto: number; pkp: number } {
  const biayaJabatan = calculateBiayaJabatan(yearlyBruto, monthsWorked, biayaJabatanRate, biayaJabatanMaxYearly);
  const totalPengurang = biayaJabatan + yearlyBpjsKtEmployee;
  const yearlyNetto = yearlyBruto - totalPengurang;
  const pkp = roundDownPkp(yearlyNetto - ptkpValue);
  const yearlyTax = calculatePPh21Annual(pkp, customBrackets);

  // December adjustment (can be negative = refund)
  const adjustment = yearlyTax - totalPphJanNov;

  return {
    tax: adjustment,
    yearlyTax,
    adjustment,
    mode: "REKONSILIASI",
    biayaJabatan,
    yearlyNetto,
    pkp,
  };
}

// ===== Existing Payroll Calculation =====

export interface TaxablePayrollRow {
  bruto_income: number;
  bruto_basis?: string | null;
  bpjs_jht_employer?: number;
  bpjs_jp_employer?: number;
}

export function getTaxableBruto(row: TaxablePayrollRow): number {
  return row.bruto_basis === 'pph_taxable' ? row.bruto_income
    : row.bruto_income - (row.bpjs_jht_employer || 0) - (row.bpjs_jp_employer || 0);
}

export function calculateBiayaJabatan(bruto: number, monthsWorked = 12, rate = BIAYA_JABATAN_RATE, maxYearly = BIAYA_JABATAN_MAX_YEARLY): number {
  const months = Math.max(1, Math.min(12, Math.trunc(monthsWorked)));
  return Math.min(bruto * rate, (maxYearly / 12) * months);
}

export function getJpSalaryCap(config?: BPJSRatesConfig, month?: number, year?: number): number {
  const fallback = config?.jp_max_salary ?? BPJS_JP_MAX_SALARY;
  if (!month || !year) return fallback;
  const date = `${year}-${String(month).padStart(2, '0')}-01`;
  const entries = [...(config?.jp_max_salary_history || [])].sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return entries.find(entry => entry.effective_from <= date)?.value ?? (entries.length ? entries[entries.length - 1]?.value ?? fallback : fallback);
}

export function getEmployerBpjs(row: { bpjs_kes_employer?: number; bpjs_jht_employer?: number; bpjs_jp_employer?: number; bpjs_jkk_employer?: number; bpjs_jkm_employer?: number }): number {
  return (row.bpjs_kes_employer || 0) + (row.bpjs_jht_employer || 0) + (row.bpjs_jp_employer || 0) + (row.bpjs_jkk_employer || 0) + (row.bpjs_jkm_employer || 0);
}

/** Display only: allocate the stored total; never recalculate payroll deductions. */
export function splitBpjsKtEmployee(
  row: { bpjs_ketenagakerjaan: number; basic_salary?: number | null; tunjangan_jabatan?: number | null; tunjangan_operasional?: number | null; tunjangan_kehadiran_tetap?: number | null },
  config: BPJSRatesConfig | undefined,
  month: number,
  year: number,
): { jht: number; jp: number; estimated: boolean } {
  const total = row.bpjs_ketenagakerjaan;
  const fallback = () => {
    const jht = Math.round(total * 2 / 3);
    return { jht, jp: total - jht, estimated: true };
  };
  if (!Number.isFinite(total) || total < 0) return fallback();
  if (total === 0) return { jht: 0, jp: 0, estimated: false };
  if (!config || !Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) return fallback();
  // Monthly payroll uses the policy in effect during that month (including June 2026).
  const monthEnd = `${year}-${String(month).padStart(2, '0')}-31`;
  const effectiveDate = config.base_calculation_effective_date;
  if (!effectiveDate || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) return fallback();
  const usesFixed = monthEnd >= effectiveDate && config.base_calculation === 'basic_plus_fixed';
  let base = row.basic_salary;
  if (typeof base !== 'number' || !Number.isFinite(base) || base <= 0) return fallback();
  if (usesFixed) {
    for (const [enabled, amount] of [
      [config.fixed_allowance_components?.jabatan ?? true, row.tunjangan_jabatan],
      [config.fixed_allowance_components?.operasional ?? true, row.tunjangan_operasional],
      // Kolom baru (0028); baris lama tanpa kolom ini dianggap 0.
      [config.fixed_allowance_components?.kehadiran_tetap ?? true, row.tunjangan_kehadiran_tetap ?? 0],
    ] as const) {
      if (!enabled) continue;
      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return fallback();
      base += amount;
    }
  }
  const date = `${year}-${String(month).padStart(2, '0')}-01`;
  const history = config.jp_max_salary_history?.filter(e => e.effective_from <= date && Number.isFinite(e.value) && e.value > 0);
  if (!history?.length || !Number.isFinite(config.jp_employee_rate) || config.jp_employee_rate < 0) return fallback();
  const cap = getJpSalaryCap(config, month, year);
  const jp = Math.round(Math.min(base, cap) * config.jp_employee_rate / 100);
  const jht = total - jp;
  if (!Number.isFinite(jp) || jp > total || jht < 0) return fallback();
  return { jht, jp, estimated: false };
}

/** Upah tidak dibayar yang tersimpan di baris payroll (0 untuk payroll sebelum PP 2027). */
export interface UnpaidWageRow {
  potongan_mangkir?: number | null;
  potongan_izin_tanpa_upah?: number | null;
  koreksi_mangkir?: number | null;
  /** Penyesuaian upah cuti melahirkan (UU 27/2026, 0041). */
  potongan_cuti_melahirkan?: number | null;
  /** Penyesuaian upah sakit berkepanjangan (0042). */
  potongan_sakit_berkepanjangan?: number | null;
}

export function getUnpaidWageTotal(row: UnpaidWageRow): number {
  return (Number(row.potongan_mangkir) || 0) + (Number(row.potongan_izin_tanpa_upah) || 0) + (Number(row.koreksi_mangkir) || 0)
    + (Number(row.potongan_cuti_melahirkan) || 0) + (Number(row.potongan_sakit_berkepanjangan) || 0);
}

export function getPayrollEmployerCost(row: TaxablePayrollRow & Parameters<typeof getEmployerBpjs>[0] & UnpaidWageRow & { basic_salary: number; allowance: number; overtime_total: number }): number {
  return row.basic_salary + row.allowance + row.overtime_total - getUnpaidWageTotal(row) + getEmployerBpjs(row);
}

export function getPphLabel(amount: number): string {
  return amount < 0 ? 'Pengembalian kelebihan PPh 21' : 'PPh 21';
}

export function isResignTaxPeriod(resignDate: Date | null, periodStart: Date, periodEnd: Date): boolean {
  return Boolean(resignDate && resignDate >= periodStart && resignDate <= periodEnd);
}

export function summarizeTaxYear(rows: (TaxablePayrollRow & { month: number; bpjs_ketenagakerjaan: number; pph21_monthly: number })[]) {
  return {
    bruto: rows.reduce((sum, row) => sum + getTaxableBruto(row), 0),
    bpjsEmployee: rows.reduce((sum, row) => sum + row.bpjs_ketenagakerjaan, 0),
    withheld: rows.reduce((sum, row) => sum + row.pph21_monthly, 0),
    monthsWorked: Math.max(1, Math.min(12, new Set(rows.map(row => row.month)).size)),
  };
}

export interface PayrollInput {
  basicSalary: number;
  allowance: number;
  // Tunjangan tetap (jabatan + komunikasi + operasional) — dipakai jika base_calculation = basic_plus_fixed
  fixedAllowance?: number;
  overtimeTotal: number;
  ptkpStatus: string;
  overtimeHours: number;
  loanDeduction?: number;
  otherDeduction?: number;
  deductionNotes?: string;
  // Upah tidak dibayar (PP 2027): potongan mangkir + izin tanpa upah + koreksi mangkir.
  // Mengurangi bruto & netto (dasar PPh 21), TIDAK mengurangi dasar BPJS. Lihat src/lib/absence.ts.
  unpaidWageDeduction?: number;
  // Denda disiplin (PP 2027 Pasal 8) & pengembalian denda dari keberatan yang disetujui:
  // dipotong/ditambahkan pada take home pay SETELAH PPh 21 — bukan bruto, dasar BPJS, THR, atau lembur.
  fineDeduction?: number;
  fineRefund?: number;
  // TER support
  month?: number; // 1-12
  year?: number;
  monthsWorked?: number;
  lastTaxPeriod?: boolean;
  terRates?: TERRate[]; // TER rates for this PTKP category
  totalPphJanNov?: number; // Sum of PPh21 paid Jan-Nov (for Dec reconciliation)
  // BPJS Kesehatan opt-out
  bpjsKesehatanEnabled?: boolean; // default true
  // BPJS Ketenagakerjaan opt-out (JHT, JP, JKK, JKM)
  bpjsKetenagakerjaanEnabled?: boolean; // default true
  // December reconciliation — actual yearly data from previous months
  prevMonthsBruto?: number;   // Prior months taxable bruto, converted using getTaxableBruto
  prevMonthsBpjsKt?: number;  // Sum of Jan-Nov bpjs_ketenagakerjaan (JHT+JP employee)
  // Dynamic BPJS config
  bpjsConfig?: BPJSRatesConfig;
  // Dynamic PTKP values
  ptkpConfig?: Record<string, number>;
  // Dynamic Biaya Jabatan config
  biayaJabatanConfig?: { rate_percent: number; max_yearly: number };
  // Dynamic PPh 21 brackets
  taxBrackets?: TaxBracketConfig[];
}

export interface PayrollResult {
  basic_salary: number;
  allowance: number;
  overtime_total: number;
  overtime_hours: number;
  bruto_income: number;
  bruto_basis: 'pph_taxable';
  bpjs_kesehatan: number;
  bpjs_ketenagakerjaan: number;
  bpjs_kes_employer: number;
  bpjs_jht_employer: number;
  bpjs_jp_employer: number;
  bpjs_jkk_employer: number;
  bpjs_jkm_employer: number;
  netto_income: number;
  ptkp_status: string;
  ptkp_value: number;
  pkp: number;
  pph21_monthly: number;
  take_home_pay: number;
  loan_deduction: number;
  other_deduction: number;
  deduction_notes: string;
  // TER fields
  pph21_mode: string;
  pph21_ter_rate: number;
}

export function calculatePayroll(input: PayrollInput): PayrollResult {
  const {
    basicSalary, allowance, overtimeTotal, ptkpStatus, overtimeHours,
    fixedAllowance = 0,
    loanDeduction = 0, otherDeduction = 0, deductionNotes = "",
    unpaidWageDeduction = 0,
    month, year, monthsWorked = 12, lastTaxPeriod = false, terRates, totalPphJanNov = 0,
    bpjsKesehatanEnabled = true,
    bpjsKetenagakerjaanEnabled = true,
    prevMonthsBruto = 0, prevMonthsBpjsKt = 0,
    ptkpConfig,
    bpjsConfig,
    biayaJabatanConfig,
    taxBrackets,
  } = input;

  // Dynamic Biaya Jabatan config
  const bjRate = biayaJabatanConfig ? biayaJabatanConfig.rate_percent / 100 : BIAYA_JABATAN_RATE;
  const bjMaxYearly = biayaJabatanConfig ? biayaJabatanConfig.max_yearly : BIAYA_JABATAN_MAX_YEARLY;

  // Use dynamic config or fall back to hardcoded defaults
  const kesEmployeeRate = bpjsConfig ? bpjsConfig.kes_employee_rate / 100 : BPJS_KESEHATAN_RATE;
  const kesEmployerRate = bpjsConfig ? bpjsConfig.kes_employer_rate / 100 : BPJS_KES_EMPLOYER_RATE;
  const kesMaxSalary = bpjsConfig ? bpjsConfig.kes_max_salary : BPJS_KES_MAX_SALARY;
  const jhtEmployeeRate = bpjsConfig ? bpjsConfig.jht_employee_rate / 100 : BPJS_KETENAGAKERJAAN_RATE;
  const jhtEmployerRate = bpjsConfig ? bpjsConfig.jht_employer_rate / 100 : BPJS_JHT_EMPLOYER_RATE;
  const jpEmployeeRate = bpjsConfig ? bpjsConfig.jp_employee_rate / 100 : BPJS_JP_RATE;
  const jpEmployerRate = bpjsConfig ? bpjsConfig.jp_employer_rate / 100 : BPJS_JP_EMPLOYER_RATE;
  const jpMaxSalary = getJpSalaryCap(bpjsConfig, month, year);
  const jkkEmployerRate = bpjsConfig ? bpjsConfig.jkk_employer_rate / 100 : BPJS_JKK_EMPLOYER_RATE;
  const jkmEmployerRate = bpjsConfig ? bpjsConfig.jkm_employer_rate / 100 : BPJS_JKM_EMPLOYER_RATE;

  // Tentukan dasar perhitungan BPJS: gapok saja, atau gapok + tunjangan tetap
  const baseCalc: BPJSBaseCalculation = bpjsConfig?.base_calculation ?? "basic";
  const bpjsBase = baseCalc === "basic_plus_fixed" ? basicSalary + fixedAllowance : basicSalary;

  // Employee BPJS - based on configured base
  const bpjsKesSalary = Math.min(bpjsBase, kesMaxSalary);
  const bpjsJpSalary = Math.min(bpjsBase, jpMaxSalary);
  const bpjsKesehatan = bpjsKesehatanEnabled ? Math.round(bpjsKesSalary * kesEmployeeRate) : 0;
  const bpjsJhtEmployee = bpjsKetenagakerjaanEnabled ? Math.round(bpjsBase * jhtEmployeeRate) : 0;
  const bpjsJpEmployee = bpjsKetenagakerjaanEnabled ? Math.round(bpjsJpSalary * jpEmployeeRate) : 0;
  const bpjsKetenagakerjaan = bpjsJhtEmployee + bpjsJpEmployee;

  // Employer BPJS - based on configured base
  const bpjsKesEmployer = bpjsKesehatanEnabled ? Math.round(bpjsKesSalary * kesEmployerRate) : 0;
  const bpjsJhtEmployer = bpjsKetenagakerjaanEnabled ? Math.round(bpjsBase * jhtEmployerRate) : 0;
  const bpjsJpEmployer = bpjsKetenagakerjaanEnabled ? Math.round(bpjsJpSalary * jpEmployerRate) : 0;
  const bpjsJkkEmployer = bpjsKetenagakerjaanEnabled ? Math.round(bpjsBase * jkkEmployerRate) : 0;
  const bpjsJkmEmployer = bpjsKetenagakerjaanEnabled ? Math.round(bpjsBase * jkmEmployerRate) : 0;

  // Taxable bruto includes employer health/JKK/JKM, but not employer JHT/JP.
  // Upah tidak dibayar (mangkir/izin tanpa upah) mengurangi bruto; BPJS di atas tetap dari upah tetap.
  const brutoIncome = basicSalary + allowance + overtimeTotal - unpaidWageDeduction + bpjsKesEmployer + bpjsJkkEmployer + bpjsJkmEmployer;

  const totalBpjsEmployee = bpjsKesehatan + bpjsKetenagakerjaan;
  const nettoIncome = basicSalary + allowance + overtimeTotal - unpaidWageDeduction - totalBpjsEmployee;

  // Use dynamic PTKP config if available, fallback to hardcoded defaults
  const effectivePtkp = ptkpConfig || PTKP_VALUES;
  const ptkpValue = effectivePtkp[ptkpStatus] || effectivePtkp["TK/0"] || PTKP_VALUES["TK/0"];

  let pph21Monthly: number;
  let pph21Mode = "progressive";
  let pph21TerRate = 0;
  let pkp: number;

  // Determine calculation mode
  const hasTER = terRates && terRates.length > 0 && month;

  if (hasTER && month < 12 && !lastTaxPeriod) {
    // Jan-Nov: Use TER — no rounding, keep decimal precision like Excel
    const terResult = calculatePPh21TER(brutoIncome, terRates);
    pph21Monthly = terResult.tax;
    pph21Mode = "TER";
    pph21TerRate = terResult.rate;
    // PKP not used in TER but we still calculate for display
    const annualNetto = nettoIncome * 12;
    pkp = Math.max(0, annualNetto - ptkpValue);
  } else if ((month === 12 || lastTaxPeriod) && month) {
    // December: Reconciliation using actual yearly data
    // Yearly bruto = Jan-Nov actual + December current
    const yearlyBruto = prevMonthsBruto + brutoIncome;
    // Yearly JHT+JP employee = Jan-Nov actual + December current
    const yearlyBpjsKt = prevMonthsBpjsKt + bpjsKetenagakerjaan;

    const reconResult = calculatePPh21Reconciliation(yearlyBruto, yearlyBpjsKt, ptkpValue, totalPphJanNov, bjRate, bjMaxYearly, taxBrackets, monthsWorked);
    pph21Monthly = reconResult.tax; // Can be negative (refund)
    pph21Mode = "REKONSILIASI";
    pph21TerRate = 0;
    pkp = reconResult.pkp;
  } else {
    // Fallback: Progressive (no TER data available)
    // Use Biaya Jabatan formula for consistency
    const annualBruto = brutoIncome * 12;
    const annualBpjsKt = bpjsKetenagakerjaan * 12;
    const biayaJabatan = Math.min(annualBruto * bjRate, bjMaxYearly);
    const annualNetto = annualBruto - biayaJabatan - annualBpjsKt;
    pkp = Math.max(0, annualNetto - ptkpValue);
    pph21Monthly = calculatePPh21Monthly(pkp, taxBrackets);
    pph21Mode = "progressive";
  }

  // THP = Netto - PPh21 - Pinjaman - Potongan Lain - Denda + Pengembalian denda (no rounding, keep decimal like Excel)
  const takeHomePay = nettoIncome - pph21Monthly - loanDeduction - otherDeduction
    - (Number(input.fineDeduction) || 0) + (Number(input.fineRefund) || 0);

  return {
    basic_salary: basicSalary,
    allowance,
    overtime_total: overtimeTotal,
    overtime_hours: overtimeHours,
    bruto_income: brutoIncome,
    bruto_basis: 'pph_taxable',
    bpjs_kesehatan: bpjsKesehatan,
    bpjs_ketenagakerjaan: bpjsKetenagakerjaan,
    bpjs_kes_employer: bpjsKesEmployer,
    bpjs_jht_employer: bpjsJhtEmployer,
    bpjs_jp_employer: bpjsJpEmployer,
    bpjs_jkk_employer: bpjsJkkEmployer,
    bpjs_jkm_employer: bpjsJkmEmployer,
    netto_income: nettoIncome,
    ptkp_status: ptkpStatus,
    ptkp_value: ptkpValue,
    pkp,
    pph21_monthly: pph21Monthly,
    take_home_pay: takeHomePay,
    loan_deduction: loanDeduction,
    other_deduction: otherDeduction,
    deduction_notes: deductionNotes,
    pph21_mode: pph21Mode,
    pph21_ter_rate: pph21TerRate,
  };
}

/**
 * Perhitungan lembur sesuai PP 35 Tahun 2021
 * @param dayType - 'weekday' | 'weekend' | 'holiday'
 * @param workDaysPerWeek - 5 atau 6 hari kerja per minggu (default 5)
 * @param hourlyDivisor - pembagi upah per jam dari parameter kebijakan `divisor.hourly_wage`
 *   (versi yang berlaku pada tanggal akhir periode payroll). Default 173 = nilai lama.
 */
/** Nilai awal overtime.max_hours_holiday (UU 27/2026): 12 jam untuk minggu kerja 5 hari. */
export const DEFAULT_MAX_HOLIDAY_OVERTIME_HOURS = 12;

/** Jam lembur maksimal pada hari istirahat/libur: parameter untuk 5 hari kerja, parameter − 1 untuk 6 hari kerja. */
export function maxHolidayOvertimeHours(workDaysPerWeek: 5 | 6, maxHoursHoliday: number = DEFAULT_MAX_HOLIDAY_OVERTIME_HOURS): number {
  return workDaysPerWeek === 6 ? maxHoursHoliday - 1 : maxHoursHoliday;
}

/** Pesan error bila jam lembur hari istirahat/libur melebihi batas; null bila boleh. maxHoursHoliday null = tanpa batas (sebelum UU 27/2026). */
export function holidayOvertimeLimitError(
  overtimeHours: number,
  dayType: 'weekday' | 'weekend' | 'holiday',
  workDaysPerWeek: 5 | 6,
  maxHoursHoliday: number | null = DEFAULT_MAX_HOLIDAY_OVERTIME_HOURS,
): string | null {
  if (dayType === 'weekday' || maxHoursHoliday === null) return null;
  const cap = maxHolidayOvertimeHours(workDaysPerWeek, maxHoursHoliday);
  if (overtimeHours <= cap) return null;
  return `Lembur pada hari istirahat/libur maksimal ${cap} jam untuk minggu kerja ${workDaysPerWeek} hari (diajukan ${overtimeHours} jam)`;
}

export function calculateOvertimePayPP35(
  monthlySalary: number,
  overtimeHours: number,
  dayType: 'weekday' | 'weekend' | 'holiday' = 'weekday',
  workDaysPerWeek: 5 | 6 = 5,
  hourlyDivisor: number = 173,
  maxHoursHoliday: number | null = DEFAULT_MAX_HOLIDAY_OVERTIME_HOURS
): { total: number; breakdown: { hour: number; multiplier: number; amount: number }[] } {
  if (overtimeHours <= 0) return { total: 0, breakdown: [] };
  if (!(hourlyDivisor > 0)) throw new Error('Pembagi upah per jam harus lebih dari 0');
  const limitError = holidayOvertimeLimitError(overtimeHours, dayType, workDaysPerWeek, maxHoursHoliday);
  if (limitError) throw new Error(limitError);
  const hourlyRate = monthlySalary / hourlyDivisor;
  const breakdown: { hour: number; multiplier: number; amount: number }[] = [];
  let total = 0;

  for (let h = 1; h <= overtimeHours; h++) {
    let multiplier: number;

    if (dayType === 'weekday') {
      // Hari kerja biasa: jam 1 = 1.5x, jam 2+ = 2x
      multiplier = h === 1 ? 1.5 : 2;
    } else {
      // Weekend / Hari libur nasional
      if (workDaysPerWeek === 6) {
        // 6 hari kerja: jam 1-7 = 2x, jam 8 = 3x, jam 9+ = 4x
        if (h <= 7) multiplier = 2;
        else if (h === 8) multiplier = 3;
        else multiplier = 4;
      } else {
        // 5 hari kerja: jam 1-8 = 2x, jam 9 = 3x, jam 10+ = 4x
        if (h <= 8) multiplier = 2;
        else if (h === 9) multiplier = 3;
        else multiplier = 4;
      }
    }

    const amount = Math.round(hourlyRate * multiplier);
    breakdown.push({ hour: h, multiplier, amount });
    total += amount;
  }

  return { total, breakdown };
}

// Backward-compatible wrapper (hari kerja biasa)
export function calculateOvertimePay(monthlySalary: number, overtimeHours: number): number {
  return calculateOvertimePayPP35(monthlySalary, overtimeHours, 'weekday').total;
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

/**
 * Rounds a tax amount to full rupiah per PER-11/PJ/2025 Pasal 129 ayat (3):
 * round half-up (>=0.5 rounds up, <0.5 rounds down) — never Math.floor/truncate.
 * Two-step: round to 2 decimals (half-up, float-safe via toFixed), then round
 * that to a whole rupiah (half-up). Symmetric for negative values. Invalid
 * input (NaN/null/undefined/non-number) returns 0.
 * For display/exported tax output ONLY — never apply to stored payroll data.
 */
export function roundRupiahTax(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  const sign = value < 0 ? -1 : 1;
  const fixed = Math.abs(value).toFixed(2);
  const dotIndex = fixed.indexOf(".");
  const intPart = parseInt(fixed.slice(0, dotIndex), 10);
  const decPart = parseInt(fixed.slice(dotIndex + 1), 10);
  return sign * (decPart >= 50 ? intPart + 1 : intPart);
}

/** Rounds a DPP (bruto)/PPh21 pair to full rupiah for e-Bupot-style export rows. */
export function toBupotRow(dpp: number, pph: number): { dpp: number; pph: number } {
  return { dpp: roundRupiahTax(dpp), pph: roundRupiahTax(pph) };
}
