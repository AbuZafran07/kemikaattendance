// Logika murni untuk fitur "Perpanjang Kontrak" (PKWT).
// Semua tanggal berupa string ISO "YYYY-MM-DD" dan dihitung dalam UTC
// supaya tidak bergeser karena zona waktu browser.
//
// Aturan hitung bulan PKWT HARUS sama dengan fungsi SQL
// public.extend_employee_contract (drizzle/migrations/0027_contract_extension.sql):
//   d = tanggal_akhir + 1 hari
//   bulan = (tahun_d - tahun_mulai) * 12 + (bulan_d - bulan_mulai) + (hari_d > hari_mulai ? 1 : 0)
// Sisa hari dihitung sebagai satu bulan penuh (konservatif terhadap batas 60 bulan).

export const PKWT_MAX_MONTHS = 60;
export const PKWT_WARNING_MONTHS = 48;
export const CONTRACT_DURATION_OPTIONS = [3, 6, 12] as const;

export type PkwtLimitLevel = "safe" | "warning" | "exceeded";
export type ContractExtensionMode = "extend" | "permanent";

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

export function getPkwtLimitLevel(totalMonths: number): PkwtLimitLevel {
  if (totalMonths > PKWT_MAX_MONTHS) return "exceeded";
  if (totalMonths > PKWT_WARNING_MONTHS) return "warning";
  return "safe";
}

export interface ExtensionValidationInput {
  mode: ContractExtensionMode;
  joinDate: string | null;
  previousEndDate: string | null;
  contractNumber: string;
  startDate: string | null;
  endDate: string | null;
}

export interface ExtensionValidationResult {
  totalMonths: number | null;
  level: PkwtLimitLevel | null;
  errors: string[];
  canSubmit: boolean;
}

export function validateContractExtension(input: ExtensionValidationInput): ExtensionValidationResult {
  const errors: string[] = [];
  const { mode, joinDate, previousEndDate, contractNumber, startDate, endDate } = input;

  if (!isValidIsoDate(startDate)) errors.push("Tanggal mulai wajib diisi");

  if (mode === "permanent") {
    return { totalMonths: null, level: null, errors, canSubmit: errors.length === 0 };
  }

  if (!contractNumber.trim()) errors.push("Nomor kontrak wajib diisi");
  if (!isValidIsoDate(endDate)) errors.push("Tanggal berakhir wajib diisi");

  if (isValidIsoDate(startDate) && isValidIsoDate(endDate) && endDate <= startDate) {
    errors.push("Tanggal berakhir harus setelah tanggal mulai");
  }
  const expectedStart = getExtensionStartDate(previousEndDate);
  if (expectedStart && isValidIsoDate(startDate) && startDate !== expectedStart) {
    errors.push("Tanggal mulai harus 1 hari setelah kontrak lama berakhir");
  }

  let totalMonths: number | null = null;
  let level: PkwtLimitLevel | null = null;
  const basis = isValidIsoDate(joinDate) ? joinDate : startDate;
  if (isValidIsoDate(basis) && isValidIsoDate(endDate) && endDate >= basis) {
    totalMonths = countPkwtMonths(basis, endDate);
    level = getPkwtLimitLevel(totalMonths);
    if (level === "exceeded") errors.push("Batas PKWT terlampaui – pilih Angkat jadi karyawan tetap");
  }

  return { totalMonths, level, errors, canSubmit: errors.length === 0 };
}

const RPC_ERROR_MESSAGES: Array<[string, string]> = [
  [
    "PKWT_MELEBIHI_5_TAHUN",
    "Total masa PKWT akan melebihi 5 tahun (60 bulan), batas maksimal menurut PP 35/2021. Pilih \"Angkat jadi karyawan tetap\" atau perpendek tanggal berakhir.",
  ],
  ["TANGGAL_MULAI_TIDAK_SAMBUNG", "Tanggal mulai kontrak baru harus tepat 1 hari setelah kontrak lama berakhir."],
  ["TANGGAL_AKHIR_TIDAK_VALID", "Tanggal berakhir harus setelah tanggal mulai."],
  ["DATA_KONTRAK_TIDAK_LENGKAP", "Nomor kontrak, tanggal mulai, dan tanggal berakhir wajib diisi."],
  ["SUDAH_KARYAWAN_TETAP", "Karyawan ini sudah berstatus karyawan tetap."],
  ["AKSES_DITOLAK", "Hanya admin atau HR yang boleh mengubah kontrak karyawan."],
];

export function translateContractRpcError(message: string | null | undefined): string {
  const text = message || "";
  for (const [code, friendly] of RPC_ERROR_MESSAGES) {
    if (text.includes(code)) return friendly;
  }
  return text || "Terjadi kesalahan saat menyimpan kontrak.";
}
