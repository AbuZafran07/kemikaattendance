// Penundaan sisa cuti ke tahun berikutnya atas permintaan tertulis Perusahaan (PP Pasal 11 ayat 5).
// Validasi sisi klien + pemetaan kode error RPC defer_leave_balance (migrasi 0030).

export type LeaveDeferralProblem = "days_invalid" | "days_exceed" | "reason_required" | "memo_required";

export function validateLeaveDeferral(input: { days: string | number; reason: string; hasMemo: boolean; remaining: number }): LeaveDeferralProblem | null {
  const n = Number(input.days);
  if (!Number.isInteger(n) || n <= 0) return "days_invalid";
  if (n > input.remaining) return "days_exceed";
  if (!input.reason.trim()) return "reason_required";
  if (!input.hasMemo) return "memo_required";
  return null;
}

export type LeaveDeferralErrorCode =
  | "AKSES_DITOLAK" | "AKUN_ADMIN" | "ALASAN_WAJIB" | "ALASAN_TERLALU_PANJANG" | "MEMO_WAJIB"
  | "MEMO_TIDAK_DITEMUKAN" | "JUMLAH_TIDAK_VALID" | "SUDAH_DITUNDA" | "SISA_TIDAK_CUKUP"
  | "TAHUN_TUJUAN_SUDAH_TUTUP" | "unknown";

const CODES: LeaveDeferralErrorCode[] = [
  "AKSES_DITOLAK", "AKUN_ADMIN", "ALASAN_TERLALU_PANJANG", "ALASAN_WAJIB", "MEMO_WAJIB", "MEMO_TIDAK_DITEMUKAN",
  "JUMLAH_TIDAK_VALID", "SUDAH_DITUNDA", "TAHUN_TUJUAN_SUDAH_TUTUP",
];

export function parseLeaveDeferralError(message: string | null | undefined): { code: LeaveDeferralErrorCode; remaining?: number } {
  const msg = message ?? "";
  const sisa = msg.match(/SISA_TIDAK_CUKUP_(\d+)/);
  if (sisa) return { code: "SISA_TIDAK_CUKUP", remaining: Number(sisa[1]) };
  return { code: CODES.find((c) => msg.includes(c)) ?? "unknown" };
}
