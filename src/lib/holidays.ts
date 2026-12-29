// Hari libur perusahaan (system_settings.overtime_policy.holidays).
//   libur_nasional = hari libur resmi; kerja pada hari ini dibayar lembur hari libur (PP 35/2021).
//   cuti_bersama   = cuti bersama pemerintah; bukan hari kerja dan TIDAK memotong cuti tahunan
//                    (UU 27/2026 Ps 118 ayat 6). Karyawan yang diminta tetap bekerja dibayar
//                    seperti hari kerja biasa, bukan lembur hari libur.
// Kedua jenis sama-sama dikecualikan dari hari kerja (hitungan cuti, mangkir, notifikasi absen).
// Data lama tanpa `type` dibaca sebagai libur_nasional.

export const HOLIDAY_TYPES = ["libur_nasional", "cuti_bersama"] as const;
export type HolidayType = (typeof HOLIDAY_TYPES)[number];

export interface Holiday {
  id: string;
  name: string;
  date: string;
  type?: HolidayType;
}

export function holidayType(h: Pick<Holiday, "type"> | null | undefined): HolidayType {
  return h?.type === "cuti_bersama" ? "cuti_bersama" : "libur_nasional";
}

export function normalizeHoliday<T extends Holiday>(h: T): T & { type: HolidayType } {
  return { ...h, type: holidayType(h) };
}

/** Bukan hari kerja: libur nasional maupun cuti bersama. */
export function isNonWorkingHoliday(date: string, holidays: readonly Pick<Holiday, "date">[]): boolean {
  return holidays.some((h) => h.date === date);
}

/** Hanya libur nasional yang memakai tarif lembur hari libur. */
export function isOvertimeHoliday(date: string, holidays: readonly Pick<Holiday, "date" | "type">[]): boolean {
  return holidays.some((h) => h.date === date && holidayType(h) === "libur_nasional");
}

const isoDow = (date: string): number => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

const nextIso = (date: string): string => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Hari kerja dalam rentang cuti (inklusif): Senin–Jumat yang bukan libur nasional / cuti bersama.
 * Sama dengan SQL split_leave_days_by_year. Berbasis string tanggal, tidak terpengaruh zona waktu.
 */
export function countLeaveWorkingDays(start: string, end: string, holidays: readonly Pick<Holiday, "date">[]): number {
  return listWorkingDates(start, end, holidays).length;
}

/** Daftar tanggal hari kerja (aturan sama dengan countLeaveWorkingDays), urut naik. */
export function listWorkingDates(start: string, end: string, holidays: readonly Pick<Holiday, "date">[]): string[] {
  if (!ISO_DATE.test(start) || !ISO_DATE.test(end) || end < start) return [];
  const off = new Set(holidays.map((h) => h.date));
  const dates: string[] = [];
  for (let d = start; d <= end; d = nextIso(d)) {
    const dow = isoDow(d);
    if (dow !== 0 && dow !== 6 && !off.has(d)) dates.push(d);
  }
  return dates;
}

/** Hari kerja ke-n setelah `date` (n ≥ 1). Dipakai batas unggah surat dokter. */
export function addWorkingDays(date: string, n: number, holidays: readonly Pick<Holiday, "date">[]): string {
  const off = new Set(holidays.map((h) => h.date));
  let d = date;
  let left = n;
  while (left > 0) {
    d = nextIso(d);
    const dow = isoDow(d);
    if (dow !== 0 && dow !== 6 && !off.has(d)) left--;
  }
  return d;
}

/** Jenis hari untuk tarif lembur PP 35. Cuti bersama di hari kerja = weekday. */
export function overtimeDayType(
  date: string,
  holidays: readonly Pick<Holiday, "date" | "type">[],
  isWeekend: (date: string) => boolean,
): "weekday" | "weekend" | "holiday" {
  if (isOvertimeHoliday(date, holidays)) return "holiday";
  return isWeekend(date) ? "weekend" : "weekday";
}
