// Istirahat panjang (UU 27/2026 Ps 118 ayat 2 huruf c, ayat 3–4) — prompt 08 bagian A.
// Logika murni (tanpa Supabase). Pasangan SQL: drizzle/migrations/0040_long_leave.sql.
// Semua angka (kelipatan tahun, lama hari, batas waktu, batas pecahan) dari parameter leave.long_leave_*.

export type LongLeaveStatus = "active" | "used" | "expired" | "deferred";

export interface LongLeaveEntitlement {
  id: string;
  user_id?: string;
  cycle_no: number;
  eligible_date: string;
  expires_date: string;
  days_total: number;
  days_used: number;
  status: LongLeaveStatus | string;
  annual_leave_forfeited_year?: number | null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const toUtc = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return Date.UTC(y, m - 1, day);
};

/** Hari kalender inklusif (akhir pekan & libur tetap terhitung); 0 bila tidak valid. */
export function countCalendarDays(start: string, end: string): number {
  if (!ISO_DATE.test(start ?? "") || !ISO_DATE.test(end ?? "") || end < start) return 0;
  return Math.round((toUtc(end) - toUtc(start)) / 86_400_000) + 1;
}

/** Tanggal timbulnya hak siklus ke-n: join_date + n × years tahun (sama dengan SQL make_interval). */
export function longLeaveCycleDate(joinDate: string, years: number, cycle: number): string {
  const [y, m, d] = joinDate.split("-").map(Number);
  const target = new Date(Date.UTC(y + years * cycle, m - 1, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Hak yang masih bisa dipakai (aktif/ditunda) pada tanggal tersebut. */
export function isLongLeaveUsable(e: Pick<LongLeaveEntitlement, "status" | "eligible_date" | "expires_date">, date: string): boolean {
  return (e.status === "active" || e.status === "deferred") && e.eligible_date <= date && date <= e.expires_date;
}

/** Sisa hari: total − terpakai (disetujui) − pengajuan yang masih menunggu. */
export function longLeaveRemaining(e: Pick<LongLeaveEntitlement, "days_total" | "days_used">, pendingDays = 0): number {
  return Math.max(0, e.days_total - e.days_used - Math.max(0, pendingDays));
}

/** Hak yang ditampilkan di kartu: yang bisa dipakai hari ini, atau yang paling baru. */
export function currentLongLeave<T extends LongLeaveEntitlement>(rows: readonly T[], today: string): T | null {
  const sorted = [...rows].sort((a, b) => b.cycle_no - a.cycle_no);
  return sorted.find((e) => isLongLeaveUsable(e, today) || (e.status !== "expired" && e.eligible_date > today)) ?? sorted[0] ?? null;
}

/**
 * Konfirmasi gugurnya cuti tahunan: true bila ini pengambilan pertama di tahun tersebut
 * (belum ada pengambilan lain yang disetujui/menunggu pada tahun yang sama).
 */
export function forfeitsAnnualLeave(startDate: string, otherLongLeaveStartDates: readonly string[]): boolean {
  const year = startDate.slice(0, 4);
  return !otherLongLeaveStartDates.some((d) => d.slice(0, 4) === year);
}

const LONG_LEAVE_ERROR_KEYS = [
  "ISTIRAHAT_PANJANG_BELUM_BERLAKU",
  "ISTIRAHAT_PANJANG_TIDAK_ADA_HAK",
  "ISTIRAHAT_PANJANG_DI_LUAR_MASA_HAK",
  "TANGGAL_TIDAK_VALID",
] as const;

/** Terjemahkan error SQL pengajuan istirahat panjang ke kunci i18n `longLeave.errors.*`. */
export function translateLongLeaveError(message: string): { key: string; values?: Record<string, string> } | null {
  const notice = message.match(/PEMBERITAHUAN_MINIMAL_(\d+)_HARI/);
  if (notice) return { key: "longLeave.errors.notice", values: { n: notice[1] } };
  const left = message.match(/SISA_ISTIRAHAT_PANJANG_(\d+)_HARI/);
  if (left) return { key: "longLeave.errors.remaining", values: { n: left[1] } };
  const split = message.match(/ISTIRAHAT_PANJANG_MAKS_(\d+)_KALI/);
  if (split) return { key: "longLeave.errors.split", values: { n: split[1] } };
  const known = LONG_LEAVE_ERROR_KEYS.find((k) => message.includes(k));
  return known ? { key: `longLeave.errors.${known}` } : null;
}
