// Logika murni skala upah (grade) & UMK — prompt 06/07 bagian K.
// Semua angka (rentang grade, UMK, persen gaji pokok) datang dari parameter kebijakan
// wage.grade_ranges, wage.umk_by_region, wage.basic_salary_min_percent.

import type { GradeRange } from "@/lib/policyParameters";

export type WageWarningSeverity = "red" | "amber";

export interface WageWarning {
  key: string;
  severity: WageWarningSeverity;
  values?: Record<string, string | number>;
}

export interface WageComponents {
  basic_salary?: number | null;
  tunjangan_jabatan?: number | null;
  tunjangan_operasional?: number | null;
  tunjangan_kehadiran_tetap?: number | null;
}

/** Nilai wage.grade_ranges → daftar grade yang valid (baris rusak diabaikan). */
export function parseGradeRanges(value: unknown): GradeRange[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (r): r is GradeRange =>
      !!r && typeof r === "object" && typeof (r as GradeRange).grade === "string"
      && [(r as GradeRange).min, (r as GradeRange).mid, (r as GradeRange).max].every((n) => typeof n === "number"),
  );
}

export function findGrade(ranges: readonly GradeRange[], code: string | null | undefined): GradeRange | null {
  if (!code) return null;
  return ranges.find((r) => r.grade === code) ?? null;
}

/** Nilai wage.umk_by_region → {wilayah: nominal} (boleh desimal, mis. 5.750.389,31). */
export function parseUmkByRegion(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === "number" && e[1] > 0),
  );
}

export interface WageScaleInput {
  /** Upah tetap PENUH (tarif sebulan), bukan upah yang dibayar setelah prorata/mangkir. */
  fixedWage: number;
  basicSalary: number;
  gradeCode: string | null | undefined;
  gradeRanges: readonly GradeRange[];
  umkByRegion: Record<string, number>;
  basicMinPercent: number | null;
  /** Nilai sebelumnya (profil lama / periode sebelumnya); null = tidak dibandingkan. */
  previous?: { basicSalary: number; fixedAllowances: number } | null;
}

/**
 * Peringatan skala upah (tidak memblokir):
 *   merah  : upah tetap < UMK
 *   kuning : di luar rentang grade, grade tidak dikenal, gaji pokok < persen minimum upah tetap,
 *            gaji pokok / tunjangan tetap turun dibanding sebelumnya.
 * Karyawan dengan upah tetap 0 (belum diisi) tidak dinilai.
 */
export function getWageScaleWarnings(input: WageScaleInput): WageWarning[] {
  const { fixedWage, basicSalary, gradeCode, gradeRanges, umkByRegion, basicMinPercent, previous } = input;
  const warnings: WageWarning[] = [];
  if (!(fixedWage > 0)) return warnings;

  for (const [region, umk] of Object.entries(umkByRegion)) {
    if (fixedWage < umk) warnings.push({ key: "wageScale.warn.belowUmk", severity: "red", values: { region, amount: umk } });
  }

  if (gradeCode) {
    const grade = findGrade(gradeRanges, gradeCode);
    if (!grade && gradeRanges.length > 0) {
      warnings.push({ key: "wageScale.warn.gradeUnknown", severity: "amber", values: { grade: gradeCode } });
    } else if (grade && fixedWage < grade.min) {
      warnings.push({ key: "wageScale.warn.belowGrade", severity: "amber", values: { grade: grade.grade, amount: grade.min } });
    } else if (grade && fixedWage > grade.max) {
      warnings.push({ key: "wageScale.warn.aboveGrade", severity: "amber", values: { grade: grade.grade, amount: grade.max } });
    }
  }

  if (basicMinPercent != null && basicSalary < (fixedWage * basicMinPercent) / 100) {
    warnings.push({ key: "wageScale.warn.basicBelowPercent", severity: "amber", values: { percent: basicMinPercent } });
  }

  if (previous) {
    const fixedAllowances = fixedWage - basicSalary;
    if (basicSalary < previous.basicSalary) {
      warnings.push({ key: "wageScale.warn.basicDecreased", severity: "amber", values: { from: previous.basicSalary, to: basicSalary } });
    }
    if (fixedAllowances < previous.fixedAllowances) {
      warnings.push({
        key: "wageScale.warn.allowanceDecreased",
        severity: "amber",
        values: { from: previous.fixedAllowances, to: fixedAllowances },
      });
    }
  }
  return warnings;
}

export interface WageChange {
  employee_id: string;
  field: string;
  old_value: number | null;
  new_value: number | null;
  changed_at: string;
}

/**
 * Komponen upah sebelum periode berjalan, direkonstruksi dari log perubahan upah (profile_wage_changes)
 * sejak `since`: nilai lama pada perubahan PERTAMA tiap kolom setelah `since`; kolom tanpa perubahan
 * memakai nilai sekarang. Null bila tidak ada perubahan sama sekali (tidak perlu dibandingkan).
 * Upah tetapnya dihitung pemanggil dengan rumus yang sama seperti nilai sekarang (getFullMonthlyWage).
 */
export function previousWageFromChanges(
  current: WageComponents,
  changes: readonly WageChange[],
  since: string,
): Required<WageComponents> | null {
  const relevant = changes.filter((c) => c.changed_at > since).sort((a, b) => a.changed_at.localeCompare(b.changed_at));
  if (relevant.length === 0) return null;
  const firstOld = new Map<string, number>();
  for (const c of relevant) if (!firstOld.has(c.field)) firstOld.set(c.field, Number(c.old_value) || 0);
  const value = (field: keyof WageComponents) => (firstOld.has(field) ? firstOld.get(field)! : Number(current[field]) || 0);
  return {
    basic_salary: value("basic_salary"),
    tunjangan_jabatan: value("tunjangan_jabatan"),
    tunjangan_operasional: value("tunjangan_operasional"),
    tunjangan_kehadiran_tetap: value("tunjangan_kehadiran_tetap"),
  };
}

/** Pembanding untuk getWageScaleWarnings.previous dari upah tetap penuh & gaji pokok sebelumnya. */
export function wageBaseline(fixedWage: number, basicSalary: number): { basicSalary: number; fixedAllowances: number } {
  const basic = Number(basicSalary) || 0;
  return { basicSalary: basic, fixedAllowances: (Number(fixedWage) || 0) - basic };
}

export interface WageWarningSummary {
  red: number;
  amber: number;
  byKey: Record<string, string[]>;
}

/** Ringkasan per jenis peringatan (nama karyawan) untuk toast/daftar saat generate payroll. */
export function summarizeWageWarnings(rows: ReadonlyArray<{ name: string; warnings: readonly WageWarning[] }>): WageWarningSummary {
  const summary: WageWarningSummary = { red: 0, amber: 0, byKey: {} };
  for (const row of rows) {
    if (row.warnings.some((w) => w.severity === "red")) summary.red += 1;
    else if (row.warnings.length > 0) summary.amber += 1;
    for (const w of row.warnings) (summary.byKey[w.key] ??= []).push(row.name);
  }
  return summary;
}
