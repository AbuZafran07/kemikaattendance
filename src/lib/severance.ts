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

import type { SeveranceRow, TaxBracket, TenureMonths } from "@/lib/policyParameters";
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

// ── PPh 21 final atas pesangon (PP 68/2009, PMK 16/PMK.03/2010; tetap dirujuk PMK 168/2023) — prompt 09 A ──
// Pesangon, UPMK, dan uang penggantian hak yang dibayar sekaligus karena PHK dikenai PPh 21 final dengan tarif
// progresif per lapisan atas jumlah bruto (tax.severance_final_brackets), terpisah dari PPh 21 bulanan/TER.
// Komponen yang masuk dasar pajak diatur tax.severance_final_components.

export type SeveranceTaxComponent = "up" | "upmk" | "uph" | "separation";
export const SEVERANCE_TAX_COMPONENTS: readonly SeveranceTaxComponent[] = ["up", "upmk", "uph", "separation"];

export interface SeveranceTaxLayer {
  from: number;
  to: number | null;
  rate: number;
  taxable: number;
  tax: number;
}

/** Nilai parameter → lapisan valid (urut naik, baris tanpa batas di akhir). Nilai rusak → []. */
export function parseTaxBrackets(raw: unknown): TaxBracket[] {
  if (!Array.isArray(raw)) return [];
  const rows: TaxBracket[] = [];
  for (const r of raw) {
    if (typeof r !== "object" || r === null) return [];
    const o = r as Record<string, unknown>;
    const upTo = o.up_to ?? null;
    if (typeof o.rate !== "number" || (upTo !== null && typeof upTo !== "number")) return [];
    rows.push({ up_to: upTo as number | null, rate: o.rate });
  }
  return rows;
}

export function parseSeveranceTaxComponents(raw: unknown): SeveranceTaxComponent[] {
  if (!Array.isArray(raw)) return [];
  return SEVERANCE_TAX_COMPONENTS.filter((c) => raw.includes(c));
}

/** PPh 21 final atas jumlah bruto: tarif tiap lapisan × bagian bruto pada lapisan itu, dibulatkan per lapisan. */
export function calculateSeveranceFinalTax(amount: number, brackets: readonly TaxBracket[]): { tax: number; layers: SeveranceTaxLayer[] } {
  const gross = Math.max(0, Math.round(Number(amount) || 0));
  const layers: SeveranceTaxLayer[] = [];
  let from = 0;
  for (const b of brackets) {
    const to = b.up_to;
    if (to !== null && to <= from) continue;
    const taxable = Math.max(0, Math.min(gross, to ?? Infinity) - from);
    layers.push({ from, to, rate: b.rate, taxable, tax: Math.round((taxable * b.rate) / 100) });
    if (to === null) break;
    from = to;
  }
  return { tax: layers.reduce((sum, l) => sum + l.tax, 0), layers };
}

/**
 * Nominal final per komponen. Bila HR mengubah total, selisihnya dibagi proporsional terhadap rekomendasi;
 * sisa pembulatan masuk ke komponen terbesar. Rekomendasi 0 tetapi nominal akhir > 0 → seluruhnya dianggap UP.
 */
export function distributeFinalAmount(b: Pick<SeveranceBreakdown, "up" | "upmk" | "uph" | "separation" | "total">, finalAmount: number): Record<SeveranceTaxComponent, number> {
  const target = Math.max(0, Math.round(Number(finalAmount) || 0));
  const base: Record<SeveranceTaxComponent, number> = { up: b.up.amount, upmk: b.upmk.amount, uph: b.uph.amount, separation: b.separation.amount };
  if (target === b.total) return base;
  if (b.total <= 0) return { up: target, upmk: 0, uph: 0, separation: 0 };
  const out = { ...base };
  for (const c of SEVERANCE_TAX_COMPONENTS) out[c] = Math.round((base[c] * target) / b.total);
  const diff = target - SEVERANCE_TAX_COMPONENTS.reduce((sum, c) => sum + out[c], 0);
  const largest = SEVERANCE_TAX_COMPONENTS.reduce((best, c) => (base[c] > base[best] ? c : best), "up" as SeveranceTaxComponent);
  out[largest] += diff;
  return out;
}

export interface SettlementTax {
  components: Record<SeveranceTaxComponent, number>;
  taxedComponents: SeveranceTaxComponent[];
  gross: number;
  taxBase: number;
  tax: number;
  layers: SeveranceTaxLayer[];
  loanPayoff: number;
  /** Neto diterima = bruto − PPh 21 final − pelunasan pinjaman. */
  net: number;
}

export function computeSettlementTax(input: {
  breakdown: Pick<SeveranceBreakdown, "up" | "upmk" | "uph" | "separation" | "total">;
  finalAmount: number;
  taxedComponents: readonly SeveranceTaxComponent[];
  brackets: readonly TaxBracket[];
  loanPayoff: number;
}): SettlementTax {
  const components = distributeFinalAmount(input.breakdown, input.finalAmount);
  const gross = SEVERANCE_TAX_COMPONENTS.reduce((sum, c) => sum + components[c], 0);
  const taxedComponents = SEVERANCE_TAX_COMPONENTS.filter((c) => input.taxedComponents.includes(c));
  const taxBase = taxedComponents.reduce((sum, c) => sum + components[c], 0);
  const { tax, layers } = calculateSeveranceFinalTax(taxBase, input.brackets);
  const loanPayoff = Math.max(0, Math.round(Number(input.loanPayoff) || 0));
  return { components, taxedComponents, gross, taxBase, tax, layers, loanPayoff, net: gross - tax - loanPayoff };
}
