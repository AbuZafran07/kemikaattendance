import { resolvePolicyValue, type PolicyParameterVersion } from "@/lib/policyParameters";

// PP Kemika 2027–2029 Pasal 10 ayat 6 (dasar PP 35/2021 Pasal 27): jabatan tertentu tidak berhak upah lembur.
// Logika murni; pasangannya di SQL: public.is_overtime_exempt / jabatan_on (migrasi 0049).

export const OVERTIME_EXEMPT_KEY = "overtime.exempt_positions";
export const OVERTIME_EXEMPT_ERROR = "JABATAN_TANPA_LEMBUR";

export interface PositionHistoryEntry {
  jabatan: string | null;
  effective_from: string;
}

export interface OvertimeProfile {
  jabatan?: string | null;
  employment_relation?: string | null;
  isAdminAccount?: boolean;
  /** Riwayat jabatan (position_history). Kosong → jabatan saat ini dipakai untuk semua tanggal. */
  positionHistory?: readonly PositionHistoryEntry[];
}

export function parseExemptPositions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string" && v.trim() !== "").map((v) => v.trim());
}

/** Jabatan pada tanggal tsb: baris riwayat terakhir yang berlaku ≤ tanggal, atau jabatan saat ini. */
export function jabatanOn(history: readonly PositionHistoryEntry[] | undefined, current: string | null | undefined, date: string): string | null {
  let best: PositionHistoryEntry | null = null;
  for (const h of history ?? []) {
    if (h.effective_from <= date && (!best || h.effective_from > best.effective_from)) best = h;
  }
  return best ? best.jabatan : current ?? null;
}

/** true = tidak berhak upah lembur pada tanggal lembur tsb. */
export function isOvertimeExempt(
  profile: OvertimeProfile,
  date: string,
  versions: readonly PolicyParameterVersion[],
): boolean {
  if (profile.isAdminAccount) return true;
  if ((profile.employment_relation ?? "pekerja") !== "pekerja") return true;
  const positions = parseExemptPositions(resolvePolicyValue(versions, OVERTIME_EXEMPT_KEY, date));
  const jabatan = jabatanOn(profile.positionHistory, profile.jabatan, date);
  return jabatan != null && positions.includes(jabatan);
}

/** Jabatan yang baru ditambahkan pada versi parameter baru (untuk wajib nomor SK Direksi). */
export function addedPositions(previous: unknown, next: unknown): string[] {
  const before = new Set(parseExemptPositions(previous));
  return parseExemptPositions(next).filter((j) => !before.has(j));
}

/** Catatan memuat nomor SK Direksi, mis. "SK Direksi No. 012/SK-DIR/I/2027". */
export function noteHasSkNumber(note: string): boolean {
  return /\bSK\b[^\n]*\d/i.test(note);
}

export interface OvertimeEntry {
  user_id: string;
  hours: number;
  overtime_date: string;
  exempt: boolean;
  special_compensation?: boolean;
}

/**
 * Pisahkan lembur yang dibayar dari yang tidak (jabatan dikecualikan pada tanggal lembur),
 * kecuali dicatat admin sebagai kompensasi khusus.
 */
export function splitPayableOvertime<T extends OvertimeEntry>(entries: readonly T[]): { payable: T[]; unpaidHoursByUser: Map<string, number> } {
  const payable: T[] = [];
  const unpaidHoursByUser = new Map<string, number>();
  for (const e of entries) {
    if (e.exempt && !e.special_compensation) {
      unpaidHoursByUser.set(e.user_id, (unpaidHoursByUser.get(e.user_id) ?? 0) + (Number(e.hours) || 0));
    } else {
      payable.push(e);
    }
  }
  return { payable, unpaidHoursByUser };
}

export interface JabatanWageRow {
  jabatan: string | null | undefined;
  fixedWage: number;
}

export interface ExemptWageViolation {
  jabatan: string;
  lowestWage: number;
  entitledJabatan: string;
  entitledWage: number;
}

/**
 * PP 35/2021 Pasal 27: jabatan tanpa lembur harus berupah lebih tinggi. Pelanggaran = upah tetap terendah
 * suatu jabatan dikecualikan ≤ upah tetap tertinggi jabatan yang masih berhak lembur.
 */
export function exemptWageViolations(rows: readonly JabatanWageRow[], exemptPositions: readonly string[]): ExemptWageViolation[] {
  const exempt = new Set(exemptPositions);
  let top: { jabatan: string; wage: number } | null = null;
  const lowest = new Map<string, number>();
  for (const r of rows) {
    const wage = Number(r.fixedWage) || 0;
    if (!r.jabatan || wage <= 0) continue;
    if (exempt.has(r.jabatan)) {
      lowest.set(r.jabatan, Math.min(lowest.get(r.jabatan) ?? Infinity, wage));
    } else if (!top || wage > top.wage) {
      top = { jabatan: r.jabatan, wage };
    }
  }
  if (!top) return [];
  const t = top;
  return [...lowest.entries()]
    .filter(([, w]) => w <= t.wage)
    .map(([jabatan, w]) => ({ jabatan, lowestWage: w, entitledJabatan: t.jabatan, entitledWage: t.wage }))
    .sort((a, b) => a.jabatan.localeCompare(b.jabatan));
}
