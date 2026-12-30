// Cadangan pesangon & UPMK — prompt 06/07 bagian M. Satu-satunya tempat rumusnya.
// Angka kebijakan (tabel bulan upah per masa kerja & pengali per alasan PHK) datang dari
// parameter compensation.severance_pesangon_months, compensation.severance_upmk_months,
// compensation.severance_table.

import type { SeveranceRow, TenureMonths } from "@/lib/policyParameters";

export function parseTenureMonths(value: unknown): TenureMonths[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((r): r is TenureMonths =>
      !!r && typeof r === "object" && typeof (r as TenureMonths).from_years === "number" && typeof (r as TenureMonths).months === "number")
    .slice()
    .sort((a, b) => a.from_years - b.from_years);
}

export function parseSeveranceTable(value: unknown): Record<string, SeveranceRow> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter((e): e is [string, SeveranceRow] => {
      const r = e[1] as SeveranceRow | null;
      return !!r && typeof r === "object" && typeof r.pesangon === "number" && typeof r.upmk === "number";
    }),
  );
}

/** Tahun penuh masa kerja dari tanggal masuk sampai tanggal acuan (YYYY-MM-DD). */
export function completedServiceYears(joinDate: string | null | undefined, asOf: string): number {
  if (!joinDate || joinDate > asOf) return 0;
  const [jy, jm, jd] = joinDate.split("-").map(Number);
  const [ay, am, ad] = asOf.split("-").map(Number);
  let years = ay - jy;
  if (am < jm || (am === jm && ad < jd)) years -= 1;
  return Math.max(0, years);
}

/** Bulan upah untuk masa kerja tsb: baris dengan from_years terbesar yang ≤ masa kerja; 0 bila tidak ada. */
export function monthsForService(table: readonly TenureMonths[], years: number): number {
  let months = 0;
  for (const row of table) if (row.from_years <= years) months = row.months;
  return months;
}

export interface SeveranceReserveInput {
  /** Upah tetap PENUH sebulan (gaji pokok + tunjangan tetap). */
  fixedWage: number;
  joinDate: string | null | undefined;
  asOf: string;
  pesangonTable: readonly TenureMonths[];
  upmkTable: readonly TenureMonths[];
  /** Pengali dari compensation.severance_table untuk alasan yang dipilih. */
  multipliers: Pick<SeveranceRow, "pesangon" | "upmk">;
}

export interface SeveranceReserve {
  years: number;
  pesangonMonths: number;
  upmkMonths: number;
  pesangon: number;
  upmk: number;
  total: number;
}

/**
 * pesangon = bulan pesangon(masa kerja) × pengali pesangon × upah tetap
 * upmk     = bulan UPMK(masa kerja)     × pengali UPMK     × upah tetap
 * Dibulatkan ke rupiah penuh per komponen.
 */
export function computeSeveranceReserve(input: SeveranceReserveInput): SeveranceReserve {
  const wage = Math.max(0, Number(input.fixedWage) || 0);
  const years = completedServiceYears(input.joinDate, input.asOf);
  const pesangonMonths = monthsForService(input.pesangonTable, years) * input.multipliers.pesangon;
  const upmkMonths = monthsForService(input.upmkTable, years) * input.multipliers.upmk;
  const pesangon = Math.round(pesangonMonths * wage);
  const upmk = Math.round(upmkMonths * wage);
  return { years, pesangonMonths, upmkMonths, pesangon, upmk, total: pesangon + upmk };
}

/** Karyawan yang dicadangkan: aktif, bukan PKWT (kontrak), bukan akun super admin. */
/** Karyawan tetap aktif; akun admin dan bukan pekerja (Komisaris, get_non_worker_ids) dikecualikan. */
export function isReserveEligible(
  p: { id: string; status?: string | null; contract_type?: string | null },
  adminIds: ReadonlySet<string>,
  nonWorkerIds: ReadonlySet<string> = new Set(),
): boolean {
  return (p.status ?? "Active") === "Active" && p.contract_type !== "contract" && !adminIds.has(p.id) && !nonWorkerIds.has(p.id);
}

export function sumReserves(rows: ReadonlyArray<Pick<SeveranceReserve, "pesangon" | "upmk" | "total">>) {
  return rows.reduce(
    (acc, r) => ({ pesangon: acc.pesangon + r.pesangon, upmk: acc.upmk + r.upmk, total: acc.total + r.total }),
    { pesangon: 0, upmk: 0, total: 0 },
  );
}

/** Alasan default: baris pertama yang pengalinya 1/1 (dasar Pasal 40), selain itu baris pertama. */
export function defaultSeveranceReason(table: Record<string, SeveranceRow>): string | null {
  const entries = Object.entries(table);
  return entries.find(([, r]) => r.pesangon === 1 && r.upmk === 1)?.[0] ?? entries[0]?.[0] ?? null;
}
