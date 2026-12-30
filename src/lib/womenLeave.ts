// Cuti melahirkan, istirahat keguguran, istirahat haid (UU 27/2026 Ps 120–124, UU 4/2024) —
// prompt 08 bagian B. Logika murni; pasangan SQL: drizzle/migrations/0041_maternity_menstrual_leave.sql.
// Semua lama cuti dari parameter leave.maternity_months, leave.maternity_extension_months,
// leave.miscarriage_days, leave.menstrual_days. Hitungan hari = hari kalender.

import { addMonthsIso } from "./leavePaySchedule";

export const WOMEN_LEAVE_TYPES = ["cuti_melahirkan", "istirahat_keguguran", "istirahat_haid"] as const;
export type WomenLeaveType = (typeof WOMEN_LEAVE_TYPES)[number];

export const isWomenLeaveType = (t: string | null | undefined): t is WomenLeaveType =>
  (WOMEN_LEAVE_TYPES as readonly string[]).includes(t ?? "");

/** Jenis cuti bagian ini hanya untuk karyawati (profiles.gender = 'P'). */
export const canRequestWomenLeave = (gender: string | null | undefined) => gender === "P";

const addDays = (date: string, days: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

/** Tanggal selesai cuti melahirkan dasar: mulai + n bulan − 1 hari. */
export function maternityEndDate(start: string, months: number): string {
  return addDays(addMonthsIso(start, months), -1);
}

export interface MaternityBase {
  id: string;
  start_date: string;
  end_date: string;
}

/** Rentang perpanjangan: bersambung dari akhir cuti dasar s.d. mulai + (dasar + perpanjangan) bulan − 1. */
export function maternityExtensionRange(base: MaternityBase, months: number, extensionMonths: number): { start: string; end: string } | null {
  if (!(extensionMonths > 0)) return null;
  return { start: addDays(base.end_date, 1), end: maternityEndDate(base.start_date, months + extensionMonths) };
}

/** Tanggal selesai default (hari kalender inklusif). */
export function endAfterDays(start: string, days: number): string {
  return addDays(start, Math.max(1, days) - 1);
}

const ERROR_KEYS = [
  "KHUSUS_KARYAWATI",
  "CUTI_UU27_BELUM_BERLAKU",
  "CUTI_MELAHIRKAN_INDUK_TIDAK_VALID",
  "PERPANJANGAN_HARUS_BERSAMBUNG",
  "PERPANJANGAN_SUDAH_DIAJUKAN",
  "PERPANJANGAN_TIDAK_BERLAKU",
  "ISTIRAHAT_HAID_BERURUTAN",
] as const;

/** Terjemahkan error SQL ke kunci i18n `womenLeave.errors.*`. */
export function translateWomenLeaveError(message: string): { key: string; values?: Record<string, string> } | null {
  const maxMonths = message.match(/CUTI_MELAHIRKAN_MAKS_(\d+)_BULAN/);
  if (maxMonths) return { key: "womenLeave.errors.maternityMax", values: { n: maxMonths[1] } };
  const extMax = message.match(/PERPANJANGAN_MAKS_(\d+)_BULAN/);
  if (extMax) return { key: "womenLeave.errors.extensionMax", values: { n: extMax[1] } };
  const haid = message.match(/ISTIRAHAT_HAID_MAKS_(\d+)_HARI/);
  if (haid) return { key: "womenLeave.errors.menstrualMax", values: { n: haid[1] } };
  const known = ERROR_KEYS.find((k) => message.includes(k));
  return known ? { key: `womenLeave.errors.${known}` } : null;
}
