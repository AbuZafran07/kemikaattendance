// Denda vs surat peringatan (PP Kemika 2027–2029 Pasal 8–9) — prompt 08 bagian F.
// Cermin logika SQL classify_fine_violation (0045). Berlaku hanya bila fine.enabled = true pada
// tanggal akhir periode payroll; bila nonaktif, alur SP bulanan lama tidak berubah.
//   - Setiap pelanggaran yang dihitung diberi urutan kejadian dalam periode payroll.
//   - Keterlambatan didenda menurut fine.tiers selama total < fine.max_per_period → fined, tidak dihitung SP.
//   - Kejadian yang tidak didenda: urutan ≥ written_warning_at → teguran, ≥ sp1_at → SP1, ≥ sp2_at → SP2,
//     ≥ sp3_at → SP3; SP naik satu tingkat dari SP yang masih aktif.

import type { FineTier } from "@/lib/policyParameters";
import { tierAmount } from "@/lib/disciplineFine";

export type DisciplineLevel = "teguran" | "sp1" | "sp2" | "sp3";

export const LATE_VIOLATION_TYPES = ["late_reason_rejected", "late_no_reason_submitted"] as const;

export interface DisciplineThresholds {
  written_warning_at: number;
  sp1_at: number;
  sp2_at: number;
  sp3_at: number;
}

export const DEFAULT_DISCIPLINE_THRESHOLDS: DisciplineThresholds = { written_warning_at: 7, sp1_at: 8, sp2_at: 9, sp3_at: 10 };

export interface FineDisciplineInput {
  /** Jenis pelanggaran (attendance_violations.violation_type), urut kejadian dalam satu periode. */
  violationTypes: readonly string[];
  tiers: readonly FineTier[];
  maxPerPeriod: number | null;
  thresholds: DisciplineThresholds;
  /** Tingkat SP aktif tertinggi sebelum periode ini: 0 = tidak ada, 1–3 = SP1–SP3. */
  activeSpLevel?: number;
}

export interface FineDisciplineEntry {
  occurrence: number;
  fined: boolean;
  fineAmount: number;
  level: DisciplineLevel | null;
}

const rank = (l: DisciplineLevel | null) => (l === "sp1" ? 1 : l === "sp2" ? 2 : l === "sp3" ? 3 : 0);

export function targetLevel(occurrence: number, t: DisciplineThresholds): DisciplineLevel | null {
  if (occurrence >= t.sp3_at) return "sp3";
  if (occurrence >= t.sp2_at) return "sp2";
  if (occurrence >= t.sp1_at) return "sp1";
  if (occurrence >= t.written_warning_at) return "teguran";
  return null;
}

export function classifyFineDiscipline(i: FineDisciplineInput): FineDisciplineEntry[] {
  let lateOcc = 0;
  let total = 0;
  let active = i.activeSpLevel ?? 0;
  return i.violationTypes.map((type, idx): FineDisciplineEntry => {
    const occurrence = idx + 1;
    if ((LATE_VIOLATION_TYPES as readonly string[]).includes(type)) {
      lateOcc += 1;
      const tier = tierAmount(i.tiers, lateOcc);
      const amount = i.maxPerPeriod == null ? tier : Math.min(tier, Math.max(0, i.maxPerPeriod - total));
      if (amount > 0) {
        total += amount;
        return { occurrence, fined: true, fineAmount: amount, level: null };
      }
    }
    let level = targetLevel(occurrence, i.thresholds);
    if (level && level !== "teguran") {
      const n = Math.min(3, Math.max(rank(level), active + 1));
      level = `sp${n}` as DisciplineLevel;
      active = Math.max(active, n);
    }
    return { occurrence, fined: false, fineAmount: 0, level };
  });
}

export const FINED_NOTICE = "Kejadian ini sudah dikenai denda dan tidak dihitung untuk SP.";
export const FINE_CAP_NOTICE = "Batas denda periode ini tercapai; kejadian ini dihitung untuk sanksi disiplin.";

/** Label singkat untuk badge (Teguran, SP1, SP2, SP3). */
export function disciplineLevelBadge(warningType: string): string {
  return warningType === "teguran" ? "Teguran" : warningType.toUpperCase();
}

/** SP2 & SP3 ditampilkan sebagai peringatan berat. */
export function isSevereWarning(warningType: string): boolean {
  return warningType === "sp2" || warningType === "sp3";
}
