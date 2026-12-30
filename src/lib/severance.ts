// Pesangon otomatis di Final Settlement (UU 27/2026 Ps 232–249) — prompt 08 bagian D.
// Logika murni (tanpa Supabase). Tabel masa kerja dipakai ulang dari severanceReserve.ts.
//   UP        = pengali_pesangon × bulan_pesangon(masa kerja) × upah_tetap
//   UPMK      = pengali_upmk × bulan_upmk(masa kerja) × upah_tetap
//   UPH       = (sisa cuti tahunan + sisa istirahat panjang) × upah_tetap ÷ divisor.leave_payout
//               + biaya pulang ke tempat diterima kerja + hak lain di PK/PP (input manual)
//   Uang pisah = bulan_uang_pisah(masa kerja) × faktor × upah_tetap
//               faktor: mengundurkan diri = 1; mangkir 5 hari = separation_pay_absent_percent ÷ 100;
//               alasan PHK lain = kolom uang_pisah di compensation.severance_table.
// upah_tetap = gaji pokok + tunjangan tetap bulan terakhir (Ps 234). Masa kerja = tahun penuh sejak
// mulai bekerja (PKWT yang diangkat tetap dihitung sejak kontrak pertama) s.d. tanggal resign.
// Contoh: 7,8 tahun, upah 6.915.000, Pensiun 2×/1× → UP = 2 × 8 × 6.915.000; UPMK = 1 × 3 × 6.915.000.

import type { SeveranceRow, TenureMonths } from "@/lib/policyParameters";
import { completedServiceYears, monthsForService } from "@/lib/severanceReserve";

export const RESIGN_REASON = "Mengundurkan diri";
export const ABSENT_REASON = "Mangkir 5 hari berturut-turut";

export type SettlementReason =
  | { kind: "phk"; label: string; multipliers: SeveranceRow }
  | { kind: "resign"; label: string }
  | { kind: "mangkir"; label: string };

/** Baris tabel yang bukan alasan PHK: dasar cadangan (Pasal 40), mengundurkan diri & mangkir (punya rumus sendiri). */
const isNonPhkRow = (label: string) => {
  const l = label.trim().toLowerCase();
  return l === RESIGN_REASON.toLowerCase() || l.startsWith("dasar cadangan") || l.includes("mangkir");
};

/** Pilihan alasan: kunci tabel PHK + mengundurkan diri + mangkir. */
export function settlementReasonOptions(table: Record<string, SeveranceRow>): SettlementReason[] {
  const phk = Object.entries(table)
    .filter(([label]) => !isNonPhkRow(label))
    .map(([label, multipliers]): SettlementReason => ({ kind: "phk", label, multipliers }));
  return [...phk, { kind: "resign", label: RESIGN_REASON }, { kind: "mangkir", label: ABSENT_REASON }];
}

/** Mulai masa kerja: tanggal masuk atau kontrak PKWT pertama, mana yang lebih awal. */
export function serviceStartDate(joinDate: string | null | undefined, contractStarts: readonly (string | null | undefined)[]): string | null {
  const dates = [joinDate, ...contractStarts].filter((d): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  return dates[0] ?? null;
}

export interface SeveranceInput {
  fixedWage: number;
  serviceStart: string | null;
  resignDate: string;
  reason: SettlementReason;
  pesangonTable: readonly TenureMonths[];
  upmkTable: readonly TenureMonths[];
  separationTable: readonly TenureMonths[];
  /** compensation.separation_pay_absent_percent (mis. 50). */
  absentPercent: number;
  annualLeaveDays: number;
  longLeaveDays: number;
  /** divisor.leave_payout pada tanggal resign. */
  leaveDivisor: number;
  travelHome: number;
  otherRights: number;
}

export interface SeveranceComponent {
  months: number;
  factor: number;
  amount: number;
}

export interface SeveranceBreakdown {
  reason: string;
  kind: SettlementReason["kind"];
  wage: number;
  serviceStart: string | null;
  years: number;
  up: SeveranceComponent;
  upmk: SeveranceComponent;
  uph: { annualLeaveDays: number; longLeaveDays: number; leaveDivisor: number; leaveAmount: number; travelHome: number; otherRights: number; amount: number };
  separation: SeveranceComponent;
  total: number;
}

const nonNeg = (n: number) => Math.max(0, Number(n) || 0);

export function computeSeverance(i: SeveranceInput): SeveranceBreakdown {
  if (!(i.leaveDivisor > 0)) throw new Error("Pembagi sisa cuti harus lebih dari 0");
  const wage = nonNeg(i.fixedWage);
  const years = i.serviceStart ? completedServiceYears(i.serviceStart, i.resignDate) : 0;
  const component = (table: readonly TenureMonths[], factor: number): SeveranceComponent => {
    const months = monthsForService(table, years);
    return { months, factor, amount: Math.round(factor * months * wage) };
  };
  const r = i.reason;
  const up = component(i.pesangonTable, r.kind === "phk" ? r.multipliers.pesangon : 0);
  const upmk = component(i.upmkTable, r.kind === "phk" ? r.multipliers.upmk : 0);
  const sepFactor = r.kind === "resign" ? 1 : r.kind === "mangkir" ? nonNeg(i.absentPercent) / 100 : r.multipliers.uang_pisah;
  const separation = component(i.separationTable, sepFactor);
  const annualLeaveDays = nonNeg(i.annualLeaveDays);
  const longLeaveDays = nonNeg(i.longLeaveDays);
  const leaveAmount = Math.round(((annualLeaveDays + longLeaveDays) * wage) / i.leaveDivisor);
  const travelHome = Math.round(nonNeg(i.travelHome));
  const otherRights = Math.round(nonNeg(i.otherRights));
  const uph = { annualLeaveDays, longLeaveDays, leaveDivisor: i.leaveDivisor, leaveAmount, travelHome, otherRights, amount: leaveAmount + travelHome + otherRights };
  return {
    reason: r.label, kind: r.kind, wage, serviceStart: i.serviceStart, years,
    up, upmk, uph, separation,
    total: up.amount + upmk.amount + uph.amount + separation.amount,
  };
}

/** Nominal akhir berbeda dari rekomendasi wajib alasan; mengembalikan kunci i18n error atau null. */
export function severanceOverrideError(recommended: number, finalAmount: number, reason: string): string | null {
  if (!Number.isFinite(finalAmount) || finalAmount < 0) return "severance.errors.amount";
  if (Math.round(finalAmount) !== Math.round(recommended) && !reason.trim()) return "severance.errors.reasonRequired";
  return null;
}
