// Logika murni untuk fitur "Perpanjang Kontrak" (PKWT).
// Semua tanggal berupa string ISO "YYYY-MM-DD" dan dihitung dalam UTC
// supaya tidak bergeser karena zona waktu browser.
//
// Aturan hitung bulan PKWT HARUS sama dengan fungsi SQL
// public.extend_employee_contract (drizzle/migrations/0024_contract_extension.sql):
//   d = tanggal_akhir + 1 hari
//   bulan = (tahun_d - tahun_mulai) * 12 + (bulan_d - bulan_mulai) + (hari_d > hari_mulai ? 1 : 0)
// Sisa hari dihitung sebagai satu bulan penuh (konservatif terhadap batas PKWT).
// Fungsi SQL yang sama: public.pkwt_months (drizzle/migrations/0035_pkwt_probation.sql).
//
// Batas PKWT mengikuti UU No. 27 Tahun 2026: total 4 tahun (48 bulan) = kontrak pertama 2 tahun
// + perpanjangan 1 + 1. Angkanya TIDAK ditulis di sini: dibaca dari parameter kebijakan
// contract.pkwt_max_total_months, contract.pkwt_first_max_months, contract.pkwt_max_extensions.

export const CONTRACT_DURATION_OPTIONS = [3, 6, 12] as const;

export type PkwtLimitLevel = "safe" | "warning" | "exceeded";
export type ContractExtensionMode = "extend" | "permanent";

export interface PkwtLimits {
  maxTotalMonths: number;
  firstMaxMonths: number;
  maxExtensions: number;
}

/** Pesan untuk UI: kunci i18n + nilai sisipan. */
export interface ContractMessage {
  key: string;
  values?: Record<string, string | number>;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

interface DateParts {
  year: number;
  month: number; // 1-12
  day: number;
}

function parseIsoDate(value: string): DateParts {
  const match = ISO_DATE.exec(value);
  if (!match) throw new Error(`Tanggal tidak valid: ${value}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new Error(`Tanggal tidak valid: ${value}`);
  }
  return { year, month, day };
}

function toIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function isValidIsoDate(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    parseIsoDate(value);
    return true;
  } catch {
    return false;
  }
}

export function addDays(value: string, days: number): string {
  const { year, month, day } = parseIsoDate(value);
  return toIso(new Date(Date.UTC(year, month - 1, day + days)));
}

export function endOfMonth(value: string): string {
  const { year, month } = parseIsoDate(value);
  return toIso(new Date(Date.UTC(year, month, 0)));
}

/** Tanggal mulai kontrak baru = akhir kontrak lama + 1 hari (null bila kontrak lama kosong). */
export function getExtensionStartDate(previousEndDate: string | null | undefined): string | null {
  return isValidIsoDate(previousEndDate) ? addDays(previousEndDate, 1) : null;
}

/**
 * Tanggal akhir untuk durasi cepat (3/6/12 bulan): akhir bulan dari
 * (tanggal mulai + n bulan - 1 hari). Mulai tgl 1 → tepat n bulan kalender.
 */
export function getContractEndDateForDuration(startDate: string, months: number): string {
  if (!Number.isInteger(months) || months <= 0) throw new Error("Durasi bulan harus bilangan bulat positif");
  const { year, month, day } = parseIsoDate(startDate);
  // Geser ke bulan target dengan hari = 1 dulu agar tidak "meluber" (31 Jan + 1 bulan).
  const targetMonthFirst = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDayOfTarget = new Date(Date.UTC(targetMonthFirst.getUTCFullYear(), targetMonthFirst.getUTCMonth() + 1, 0)).getUTCDate();
  const sameDay = new Date(Date.UTC(targetMonthFirst.getUTCFullYear(), targetMonthFirst.getUTCMonth(), Math.min(day, lastDayOfTarget)));
  const minusOne = toIso(new Date(sameDay.getTime() - 86400000));
  return endOfMonth(minusOne);
}

/** Jumlah bulan PKWT dari tanggal masuk s.d. tanggal akhir (inklusif), sisa hari dibulatkan ke atas. */
export function countPkwtMonths(joinDate: string, endDate: string): number {
  const start = parseIsoDate(joinDate);
  const after = parseIsoDate(addDays(endDate, 1));
  const months = (after.year - start.year) * 12 + (after.month - start.month) + (after.day > start.day ? 1 : 0);
  return Math.max(0, months);
}

/** Bulan penuh (tanpa pembulatan ke atas), untuk syarat kompensasi "masa kontrak ≥ 1 bulan". */
export function countCompletedMonths(startDate: string, endDate: string): number {
  const start = parseIsoDate(startDate);
  const after = parseIsoDate(addDays(endDate, 1));
  const months = (after.year - start.year) * 12 + (after.month - start.month) - (after.day < start.day ? 1 : 0);
  return Math.max(0, months);
}

/**
 * Ambang kuning = masuk ke perpanjangan terakhir: batas total − rata-rata lama satu perpanjangan
 * (48 − (48 − 24) ÷ 2 = 36 bulan).
 */
export function getPkwtWarningMonths(limits: PkwtLimits): number {
  const perExtension = limits.maxExtensions > 0 ? (limits.maxTotalMonths - limits.firstMaxMonths) / limits.maxExtensions : 0;
  return Math.max(0, Math.round(limits.maxTotalMonths - perExtension));
}

export function getPkwtLimitLevel(totalMonths: number, limits: PkwtLimits): PkwtLimitLevel {
  if (totalMonths > limits.maxTotalMonths) return "exceeded";
  if (totalMonths > getPkwtWarningMonths(limits)) return "warning";
  return "safe";
}

/**
 * Jumlah kontrak PKWT = tanggal mulai berbeda sejak tanggal masuk (kontrak pertama dimulai di
 * join_date), termasuk kontrak baru. Sama dengan hitungan di extend_employee_contract.
 */
export function countPkwtContracts(joinDate: string | null, knownStartDates: readonly (string | null | undefined)[], newStartDate: string): number {
  const basis = isValidIsoDate(joinDate) ? joinDate : newStartDate;
  const starts = new Set<string>([basis, newStartDate]);
  for (const d of knownStartDates) if (isValidIsoDate(d) && d >= basis && d <= newStartDate) starts.add(d);
  return starts.size;
}

export interface PkwtCompensation {
  months: number;
  amount: number;
}

/**
 * Uang kompensasi PKWT (PP 35/2021 Ps 16, dipertahankan UU 27/2026):
 *   round((bulan_kontrak ÷ 12) × pengali × upah_tetap_bulan_terakhir), bila masa kontrak ≥ 1 bulan penuh.
 * Satu-satunya tempat rumus ini; ubah di sini bila peraturan pelaksana mengubahnya.
 */
export function computePkwtCompensation(startDate: string, endDate: string, monthlyWage: number, multiplier: number): PkwtCompensation {
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate) || endDate < startDate) return { months: 0, amount: 0 };
  const months = countPkwtMonths(startDate, endDate);
  if (countCompletedMonths(startDate, endDate) < 1 || !(monthlyWage > 0) || !(multiplier > 0)) return { months, amount: 0 };
  return { months, amount: Math.round((months / 12) * multiplier * monthlyWage) };
}

/** Koreksi HR atas rekomendasi wajib beralasan. */
export function compensationNeedsReason(recommended: number, amount: number): boolean {
  return Math.round(recommended) !== Math.round(amount);
}

export interface ExtensionValidationInput {
  mode: ContractExtensionMode;
  joinDate: string | null;
  previousEndDate: string | null;
  contractNumber: string;
  startDate: string | null;
  endDate: string | null;
  limits: PkwtLimits | null;
  /** Tanggal mulai kontrak PKWT yang sudah ada (riwayat + kontrak berjalan). */
  knownContractStarts?: readonly (string | null | undefined)[];
}

export interface ExtensionValidationResult {
  totalMonths: number | null;
  extensionNumber: number | null;
  level: PkwtLimitLevel | null;
  errors: ContractMessage[];
  canSubmit: boolean;
}

export function validateContractExtension(input: ExtensionValidationInput): ExtensionValidationResult {
  const errors: ContractMessage[] = [];
  const { mode, joinDate, previousEndDate, contractNumber, startDate, endDate, limits } = input;

  if (!isValidIsoDate(startDate)) errors.push({ key: "contract.errors.startRequired" });

  if (mode === "permanent") {
    return { totalMonths: null, extensionNumber: null, level: null, errors, canSubmit: errors.length === 0 };
  }

  if (!contractNumber.trim()) errors.push({ key: "contract.errors.numberRequired" });
  if (!isValidIsoDate(endDate)) errors.push({ key: "contract.errors.endRequired" });

  if (isValidIsoDate(startDate) && isValidIsoDate(endDate) && endDate <= startDate) {
    errors.push({ key: "contract.errors.endBeforeStart" });
  }
  const expectedStart = getExtensionStartDate(previousEndDate);
  if (expectedStart && isValidIsoDate(startDate) && startDate !== expectedStart) {
    errors.push({ key: "contract.errors.startNotConnected" });
  }
  if (!limits) errors.push({ key: "contract.errors.limitsMissing" });

  let totalMonths: number | null = null;
  let level: PkwtLimitLevel | null = null;
  let extensionNumber: number | null = null;
  const basis = isValidIsoDate(joinDate) ? joinDate : startDate;
  if (isValidIsoDate(basis) && isValidIsoDate(endDate) && endDate >= basis) {
    totalMonths = countPkwtMonths(basis, endDate);
    if (limits) {
      level = getPkwtLimitLevel(totalMonths, limits);
      if (level === "exceeded") errors.push({ key: "contract.errors.totalExceeded", values: { max: limits.maxTotalMonths } });
    }
  }
  if (isValidIsoDate(startDate)) {
    extensionNumber = countPkwtContracts(joinDate, input.knownContractStarts ?? [], startDate) - 1;
    if (limits && extensionNumber > limits.maxExtensions) {
      errors.push({ key: "contract.errors.extensionsExceeded", values: { max: limits.maxExtensions } });
    }
  }

  return { totalMonths, extensionNumber, level, errors, canSubmit: errors.length === 0 };
}

/** Batas terlampaui: satu-satunya jalan adalah mengangkat jadi karyawan tetap. */
export function mustBecomePermanent(result: ExtensionValidationResult): boolean {
  return result.errors.some((e) => e.key === "contract.errors.totalExceeded" || e.key === "contract.errors.extensionsExceeded");
}

const RPC_ERROR_PATTERNS: Array<[RegExp, string, (m: RegExpMatchArray) => Record<string, string | number>]> = [
  [/PKWT_MELEBIHI_MAKS_(\d+)_BULAN/, "contract.errors.totalExceeded", (m) => ({ max: Number(m[1]) })],
  [/PKWT_PERPANJANGAN_MAKS_(\d+)_KALI/, "contract.errors.extensionsExceeded", (m) => ({ max: Number(m[1]) })],
  [/PKWT_PERTAMA_MAKS_(\d+)_BULAN/, "contract.errors.firstExceeded", (m) => ({ max: Number(m[1]) })],
  [/PERCOBAAN_MAKS_(\d+)_BULAN/, "contract.errors.probationTooLong", (m) => ({ max: Number(m[1]) })],
  [/PERCOBAAN_HANYA_PKWTT/, "contract.errors.probationOnlyPermanent", () => ({})],
  [/PERCOBAAN_TIDAK_VALID/, "contract.errors.probationInvalid", () => ({})],
  [/PARAMETER_BELUM_DIATUR: ([a-z0-9_.]+)/, "contract.errors.parameterMissing", (m) => ({ key: m[1] })],
  [/TANGGAL_DISNAKER_TIDAK_VALID/, "contract.errors.disnakerDateInvalid", () => ({})],
  [/KOMPENSASI_ALASAN_WAJIB/, "contract.errors.compensationReasonRequired", () => ({})],
  [/KOMPENSASI_TIDAK_VALID/, "contract.errors.compensationInvalid", () => ({})],
  [/PERIODE_PAYROLL_SUDAH_FINAL/, "contract.errors.periodFinalized", () => ({})],
  [/AKUN_ADMIN_BUKAN_KARYAWAN/, "contract.errors.adminAccount", () => ({})],
  [/BUKAN_PEKERJA/, "contract.errors.notWorker", () => ({})],
  [/TANGGAL_MULAI_TIDAK_SAMBUNG/, "contract.errors.startNotConnected", () => ({})],
  [/TANGGAL_AKHIR_TIDAK_VALID/, "contract.errors.endBeforeStart", () => ({})],
  [/DATA_KONTRAK_TIDAK_LENGKAP/, "contract.errors.incomplete", () => ({})],
  [/SUDAH_KARYAWAN_TETAP/, "contract.errors.alreadyPermanent", () => ({})],
  [/AKSES_DITOLAK/, "contract.errors.accessDenied", () => ({})],
];

/** Kode error RPC → pesan i18n. Pesan tak dikenal dikembalikan apa adanya (key "contract.errors.raw"). */
export function translateContractRpcError(message: string | null | undefined): ContractMessage {
  const text = message || "";
  for (const [pattern, key, values] of RPC_ERROR_PATTERNS) {
    const m = text.match(pattern);
    if (m) return { key, values: values(m) };
  }
  return text ? { key: "contract.errors.raw", values: { message: text } } : { key: "contract.errors.unknown" };
}

export function addMonthsIso(value: string, months: number): string {
  const { year, month, day } = parseIsoDate(value);
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return toIso(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day, last))));
}

/** Tanggal akhir masa percobaan terpanjang: join_date + n bulan − 1 hari (sama dengan trigger SQL). */
export function getMaxProbationEndDate(joinDate: string, maxMonths: number): string {
  return addDays(addMonthsIso(joinDate, maxMonths), -1);
}

export interface ProbationInput {
  contractType: string | null | undefined;
  joinDate: string | null | undefined;
  probationEndDate: string | null | undefined;
  maxMonths: number | null;
}

/** Validasi masa percobaan (khusus PKWTT). Mengembalikan pesan error atau null. */
export function validateProbation(input: ProbationInput): ContractMessage | null {
  const { contractType, joinDate, probationEndDate, maxMonths } = input;
  if (!probationEndDate) return null;
  if (contractType === "contract") return { key: "contract.errors.probationOnlyPermanent" };
  if (!isValidIsoDate(joinDate) || !isValidIsoDate(probationEndDate) || probationEndDate < joinDate) {
    return { key: "contract.errors.probationInvalid" };
  }
  if (maxMonths != null && probationEndDate > getMaxProbationEndDate(joinDate, maxMonths)) {
    return { key: "contract.errors.probationTooLong", values: { max: maxMonths } };
  }
  return null;
}

export interface ProbationWageInput {
  fixedWage: number;
  /** Batas bawah grade jabatan (null bila grade belum ditetapkan). */
  positionMinWage: number | null;
  minPercent: number | null;
  umkByRegion: Record<string, number> | null;
}

/** Peringatan upah masa percobaan: < persen minimum grade jabatan atau < UMK. */
export function getProbationWageWarnings(input: ProbationWageInput): ContractMessage[] {
  const warnings: ContractMessage[] = [];
  const { fixedWage, positionMinWage, minPercent, umkByRegion } = input;
  if (positionMinWage != null && positionMinWage > 0 && minPercent != null) {
    const floor = Math.ceil((positionMinWage * minPercent) / 100);
    if (fixedWage < floor) warnings.push({ key: "contract.probation.belowGrade", values: { percent: minPercent, amount: floor } });
  }
  for (const [region, umk] of Object.entries(umkByRegion ?? {})) {
    if (umk > 0 && fixedWage < umk) warnings.push({ key: "contract.probation.belowUmk", values: { region, amount: umk } });
  }
  return warnings;
}

export function isOnProbation(probationEndDate: string | null | undefined, today: string): boolean {
  return isValidIsoDate(probationEndDate) && probationEndDate >= today;
}

export type DisnakerStatus = "registered" | "pending" | "overdue";

/** Status checklist pencatatan PKWT ke Disnaker terhadap batas (hari kerja dari parameter). */
export function getDisnakerStatus(registeredDate: string | null | undefined, dueDate: string, today: string): DisnakerStatus {
  if (isValidIsoDate(registeredDate)) return "registered";
  return today > dueDate ? "overdue" : "pending";
}
