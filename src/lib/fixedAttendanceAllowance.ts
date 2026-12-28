import { isHybridWorkType, normalizeWorkType } from "@/lib/workType";

// Tunjangan Tetap Kehadiran (PP 2027). Logika murni; akses data ada di policyParameterData.ts.
// Nominal default & pola kerja yang dikecualikan diambil dari parameter kebijakan:
//   allowance.fixed_attendance_default, allowance.fixed_attendance_excluded_work_types.
// Tanggal mulai berlaku = system_settings.policy_parameters_config.pp2027_effective_from.

export interface PolicyEffectiveConfig {
  pp2027_effective_from: string;
  pp2027_first_period?: string;
}

/** Komponen aktif bila tanggal akhir periode payroll / tanggal kejadian ≥ tanggal berlaku PP 2027. */
export function isFixedAttendanceAllowanceActive(date: string, effectiveFrom: string | null | undefined): boolean {
  if (!effectiveFrom) return false;
  return date >= effectiveFrom;
}

/**
 * Tunjangan kehadiran lama (tidak tetap) berlaku selama akhir periode ≤ effective_until.
 * Tanpa effective_until = masih berlaku (perilaku lama).
 */
export function isLegacyAttendanceAllowanceActive(periodEndDate: string, effectiveUntil: string | null | undefined): boolean {
  if (!effectiveUntil) return true;
  return periodEndDate <= effectiveUntil;
}

/** Salinan profil dengan tunjangan tetap kehadiran = 0 bila komponen belum berlaku pada tanggal tsb. */
export function withFixedAttendanceForDate<T extends { tunjangan_kehadiran_tetap?: number | null }>(profile: T, active: boolean): T {
  return active ? profile : { ...profile, tunjangan_kehadiran_tetap: 0 };
}

export function proratedFixedAttendance(amount: number | null | undefined, prorateFactor: number): number {
  const n = Number(amount) || 0;
  return n > 0 ? Math.round(n * prorateFactor) : 0;
}

export function isExcludedWorkType(workType: string | null | undefined, excluded: string[] | null | undefined): boolean {
  const wt = normalizeWorkType(workType);
  return (excluded ?? []).some((e) => normalizeWorkType(e) === wt);
}

/** Nilai awal untuk karyawan baru: default parameter, kecuali pola kerja yang dikecualikan (0). */
export function defaultFixedAttendanceFor(
  workType: string | null | undefined,
  defaultAmount: number | null | undefined,
  excluded: string[] | null | undefined,
): number {
  if (isExcludedWorkType(workType, excluded)) return 0;
  const n = Number(defaultAmount);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// Departemen yang berisi Direksi/Komisaris; tidak wajib menerima tunjangan tetap kehadiran.
const BOARD_DEPARTMENTS = ["bod", "komisaris", "direksi"];

export function isBoardMember(departemen: string | null | undefined): boolean {
  return BOARD_DEPARTMENTS.includes((departemen ?? "").trim().toLowerCase());
}

export type FixedAttendanceWarning = "hybrid_has_amount" | "wfo_missing";

/** Peringatan non-blokir untuk form karyawan & generate payroll. */
export function getFixedAttendanceWarning(input: {
  work_type?: string | null;
  amount?: number | string | null;
  departemen?: string | null;
  isAdmin?: boolean;
}): FixedAttendanceWarning | null {
  if (input.isAdmin) return null;
  const amount = Number(input.amount) || 0;
  if (isHybridWorkType(input.work_type)) return amount > 0 ? "hybrid_has_amount" : null;
  if (amount <= 0 && !isBoardMember(input.departemen)) return "wfo_missing";
  return null;
}
