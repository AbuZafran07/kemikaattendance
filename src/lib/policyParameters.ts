// Pusat Pengaturan Parameter — logika murni (tanpa Supabase).
// Pasangan SQL: drizzle/migrations/0027_policy_parameters.sql.
// Semua rumus mengambil angka kebijakan lewat resolvePolicyValue / getPolicyParameter
// dengan tanggal akhir periode payroll atau tanggal kejadian, supaya payroll lama
// tetap memakai versi lama dan payroll baru memakai versi baru.

export type PolicyValueKind =
  | "rupiah"
  | "integer"
  | "decimal"
  | "percent"
  | "boolean"
  | "integer_list"
  | "string_list"
  | "region_amounts"
  | "grade_ranges"
  | "fine_tiers"
  | "severance_table"
  | "tenure_months"
  | "pay_schedule"
  | "tax_brackets"
  | "date";

export interface PolicyParameterDefinition {
  key: string;
  group_key: string;
  value_kind: PolicyValueKind;
  min_value: number | null;
  max_value: number | null;
  allowed_values: string[] | null;
  required_from: string | null;
  is_public: boolean;
  display_order: number;
}

export interface PolicyParameterVersion {
  id: string;
  key: string;
  value: unknown;
  effective_from: string;
  effective_until: string | null;
  note: string;
  updated_by: string | null;
  updated_at: string;
}

export interface GradeRange {
  grade: string;
  min: number;
  mid: number;
  max: number;
}
export interface FineTier {
  from_occurrence: number;
  amount: number;
}
/** Masa kerja ≥ from_years tahun penuh → months bulan upah (tabel pesangon / UPMK). */
export interface TenureMonths {
  from_years: number;
  months: number;
}
/** Bulan ke-from_month s.d. to_month (null = seterusnya) sejak tanggal mulai dibayar percent% upah. */
export interface PayScheduleTier {
  from_month: number;
  to_month: number | null;
  percent: number;
}
/** Lapisan tarif progresif: jumlah bruto s.d. up_to (null = seterusnya) dikenai rate persen. */
export interface TaxBracket {
  up_to: number | null;
  rate: number;
}
export interface SeveranceRow {
  pesangon: number;
  upmk: number;
  uang_pisah: number;
}

/** Urutan kelompok di halaman. Kelompok "link" dikelola di menu lain yang sudah ada. */
export const POLICY_GROUPS = [
  { key: "wage" },
  { key: "allowance" },
  { key: "divisor" },
  { key: "overtime", links: ["/dashboard/settings/overtime"] },
  { key: "leave", links: ["/dashboard/settings/special-leave-types", "/dashboard/settings/leave"] },
  { key: "attendance", links: ["/dashboard/settings/work-hours", "/dashboard/settings/attendance-discipline"] },
  { key: "fine" },
  { key: "contract" },
  { key: "compensation" },
  { key: "board" },
  {
    key: "bpjs_tax",
    links: [
      "/dashboard/settings/bpjs",
      "/dashboard/settings/ptkp",
      "/dashboard/settings/pph21-brackets",
      "/dashboard/settings/biaya-jabatan",
    ],
  },
  { key: "holiday", links: ["/dashboard/settings/holidays"] },
] as const;

export type PolicyGroupKey = (typeof POLICY_GROUPS)[number]["key"];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function addDaysIso(value: string, days: number): string {
  const d = new Date(`${value}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Tanggal akhir periode payroll (cut-off). Sama dengan getCutoffPeriodBounds().end
 * dan public.payroll_period_end_date(): cut-off 21 → tanggal 20 bulan payroll.
 */
export function getPayrollPeriodEndDate(year: number, month: number, cutoffDay = 21): string {
  const d = new Date(Date.UTC(year, month - 1, 1));
  d.setUTCDate(d.getUTCDate() + cutoffDay - 2);
  return d.toISOString().slice(0, 10);
}

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Kode error sama dengan public.policy_param_validate(); null bila valid. */
export function validatePolicyValue(
  def: Pick<PolicyParameterDefinition, "value_kind" | "min_value" | "max_value" | "allowed_values">,
  value: unknown,
): string | null {
  if (value === null || value === undefined) return "NILAI_KOSONG";
  const min = def.min_value ?? 0;
  const max = def.max_value;

  switch (def.value_kind) {
    case "rupiah":
    case "integer":
    case "decimal":
    case "percent": {
      if (!isNumber(value)) return "HARUS_ANGKA";
      if ((def.value_kind === "rupiah" || def.value_kind === "integer") && !Number.isInteger(value))
        return "HARUS_BILANGAN_BULAT";
      if (def.value_kind === "percent" && (value < 0 || value > 100)) return "PERSEN_0_100";
      if (value < min) return "DI_BAWAH_MINIMUM";
      if (max != null && value > max) return "DI_ATAS_MAKSIMUM";
      return null;
    }
    case "boolean":
      return typeof value === "boolean" ? null : "HARUS_YA_TIDAK";
    case "integer_list": {
      if (!Array.isArray(value) || value.length === 0) return "DAFTAR_KOSONG";
      const seen = new Set<number>();
      for (const item of value) {
        if (!isNumber(item)) return "HARUS_ANGKA";
        if (!Number.isInteger(item)) return "HARUS_BILANGAN_BULAT";
        if (item < min) return "DI_BAWAH_MINIMUM";
        if (max != null && item > max) return "DI_ATAS_MAKSIMUM";
        if (seen.has(item)) return "NILAI_GANDA";
        seen.add(item);
      }
      return null;
    }
    case "string_list": {
      if (!Array.isArray(value)) return "HARUS_DAFTAR";
      const seen = new Set<string>();
      for (const item of value) {
        if (typeof item !== "string") return "HARUS_TEKS";
        if (def.allowed_values && !def.allowed_values.includes(item)) return "PILIHAN_TIDAK_DIKENAL";
        if (seen.has(item)) return "NILAI_GANDA";
        seen.add(item);
      }
      return null;
    }
    case "region_amounts": {
      if (!isPlainObject(value) || Object.keys(value).length === 0) return "DAFTAR_KOSONG";
      for (const [region, amount] of Object.entries(value)) {
        if (!region.trim()) return "NAMA_WAJIB";
        if (!isNumber(amount)) return "HARUS_ANGKA";
        // UMK berupa rupiah + sen (mis. 5.750.389,31): maksimal 2 desimal.
        if (Math.round(amount * 100) / 100 !== amount) return "MAKS_2_DESIMAL";
        if (amount <= 0) return "DI_BAWAH_MINIMUM";
      }
      return null;
    }
    case "grade_ranges": {
      if (!Array.isArray(value) || value.length === 0) return "DAFTAR_KOSONG";
      const seen = new Set<string>();
      for (const item of value) {
        if (!isPlainObject(item) || typeof item.grade !== "string" || !item.grade.trim()) return "NAMA_WAJIB";
        if (!isNumber(item.min) || !isNumber(item.mid) || !isNumber(item.max)) return "HARUS_ANGKA";
        if (item.min < 0) return "DI_BAWAH_MINIMUM";
        if (!(item.min <= item.mid && item.mid <= item.max)) return "RENTANG_TIDAK_URUT";
        if (seen.has(item.grade)) return "NILAI_GANDA";
        seen.add(item.grade);
      }
      return null;
    }
    case "fine_tiers": {
      if (!Array.isArray(value) || value.length === 0) return "DAFTAR_KOSONG";
      let prev = 0;
      for (const item of value) {
        if (!isPlainObject(item) || !isNumber(item.from_occurrence) || !isNumber(item.amount)) return "HARUS_ANGKA";
        if (!Number.isInteger(item.from_occurrence) || !Number.isInteger(item.amount)) return "HARUS_BILANGAN_BULAT";
        if (item.from_occurrence < 1 || item.amount < 0) return "DI_BAWAH_MINIMUM";
        if (item.from_occurrence <= prev) return "RENTANG_TIDAK_URUT";
        prev = item.from_occurrence;
      }
      return null;
    }
    case "severance_table": {
      if (!isPlainObject(value) || Object.keys(value).length === 0) return "DAFTAR_KOSONG";
      for (const [reason, row] of Object.entries(value)) {
        if (!reason.trim()) return "NAMA_WAJIB";
        if (!isPlainObject(row) || !isNumber(row.pesangon) || !isNumber(row.upmk) || !isNumber(row.uang_pisah))
          return "HARUS_ANGKA";
        if (row.pesangon < 0 || row.upmk < 0 || row.uang_pisah < 0) return "DI_BAWAH_MINIMUM";
      }
      return null;
    }
    case "tenure_months": {
      if (!Array.isArray(value) || value.length === 0) return "DAFTAR_KOSONG";
      let prev = -1;
      for (const item of value) {
        if (!isPlainObject(item) || !isNumber(item.from_years) || !isNumber(item.months)) return "HARUS_ANGKA";
        if (!Number.isInteger(item.from_years)) return "HARUS_BILANGAN_BULAT";
        if (item.from_years < 0 || item.months < 0) return "DI_BAWAH_MINIMUM";
        if (item.from_years <= prev) return "RENTANG_TIDAK_URUT";
        prev = item.from_years;
      }
      return null;
    }
    case "pay_schedule": {
      if (!Array.isArray(value) || value.length === 0) return "DAFTAR_KOSONG";
      let prev: number | null = 0;
      for (const item of value) {
        if (prev === null) return "RENTANG_TIDAK_URUT"; // baris setelah "seterusnya"
        if (!isPlainObject(item) || !isNumber(item.from_month) || !isNumber(item.percent)) return "HARUS_ANGKA";
        const rawTo = item.to_month ?? null;
        if (rawTo !== null && !isNumber(rawTo)) return "HARUS_ANGKA";
        const to = rawTo as number | null;
        if (!Number.isInteger(item.from_month) || (to !== null && !Number.isInteger(to))) return "HARUS_BILANGAN_BULAT";
        if (item.from_month < 1) return "DI_BAWAH_MINIMUM";
        if (item.percent < 0 || item.percent > 100) return "PERSEN_0_100";
        if (item.from_month <= prev) return "RENTANG_TIDAK_URUT";
        if (to !== null && to < item.from_month) return "RENTANG_TIDAK_URUT";
        prev = to;
      }
      return null;
    }
    case "tax_brackets": {
      // [{up_to, rate}] urut naik; up_to null (seterusnya) wajib dan hanya di baris terakhir.
      if (!Array.isArray(value) || value.length === 0) return "DAFTAR_KOSONG";
      let prev: number | null = 0;
      for (const item of value) {
        if (prev === null) return "RENTANG_TIDAK_URUT";
        if (!isPlainObject(item) || !isNumber(item.rate)) return "HARUS_ANGKA";
        const rawUpTo = item.up_to ?? null;
        if (rawUpTo !== null && !isNumber(rawUpTo)) return "HARUS_ANGKA";
        if (rawUpTo !== null && !Number.isInteger(rawUpTo)) return "HARUS_BILANGAN_BULAT";
        if (item.rate < 0 || item.rate > 100) return "PERSEN_0_100";
        if (rawUpTo !== null && (rawUpTo as number) <= prev) return "RENTANG_TIDAK_URUT";
        prev = rawUpTo as number | null;
      }
      return prev === null ? null : "LAPISAN_TERAKHIR_TANPA_BATAS";
    }
    case "date":
      return isIsoDate(value) ? null : "HARUS_TANGGAL";
    default:
      return "JENIS_TIDAK_DIKENAL";
  }
}

const covers = (v: Pick<PolicyParameterVersion, "effective_from" | "effective_until">, date: string) =>
  v.effective_from <= date && (v.effective_until == null || v.effective_until >= date);

/** Versi yang berlaku pada tanggal tertentu (sama dengan public.policy_param). */
export function resolvePolicyVersion<T extends Pick<PolicyParameterVersion, "key" | "effective_from" | "effective_until">>(
  versions: readonly T[],
  key: string,
  date: string,
): T | null {
  let best: T | null = null;
  for (const v of versions) {
    if (v.key !== key || !covers(v, date)) continue;
    if (!best || v.effective_from > best.effective_from) best = v;
  }
  return best;
}

export function resolvePolicyValue<T = unknown>(
  versions: readonly PolicyParameterVersion[],
  key: string,
  date: string,
): T | null {
  const v = resolvePolicyVersion(versions, key, date);
  return v ? (v.value as T) : null;
}

/** Angka parameter; lempar error bila belum ada agar rumus tidak diam-diam memakai angka lain. */
export function requirePolicyNumber(versions: readonly PolicyParameterVersion[], key: string, date: string): number {
  const value = resolvePolicyValue(versions, key, date);
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Parameter kebijakan "${key}" belum diisi untuk tanggal ${date}`);
  }
  return value;
}

/** Versi terkunci bila rentangnya berisi tanggal akhir periode payroll final. */
export function isVersionLocked(
  version: Pick<PolicyParameterVersion, "effective_from" | "effective_until">,
  finalizedPeriodEnds: readonly string[],
): boolean {
  return finalizedPeriodEnds.some((end) => covers(version, end));
}

/** Parameter wajib yang belum punya versi pada tanggal tersebut. */
export function getMissingRequiredParameters(
  definitions: readonly PolicyParameterDefinition[],
  versions: readonly PolicyParameterVersion[],
  date: string,
): PolicyParameterDefinition[] {
  return definitions.filter(
    (d) => d.required_from != null && d.required_from <= date && !resolvePolicyVersion(versions, d.key, date),
  );
}

export interface NewVersionPlan {
  /** Versi yang akan ditutup (effective_until diubah). */
  closes: PolicyParameterVersion | null;
  /** Tanggal akhir otomatis versi baru (null = berlaku seterusnya). */
  until: string | null;
  error: string | null;
}

/** Pratinjau "Buat versi baru" — mengikuti public.policy_parameter_create_version. */
export function planNewVersion(
  versions: readonly PolicyParameterVersion[],
  key: string,
  effectiveFrom: string,
  finalizedPeriodEnds: readonly string[],
): NewVersionPlan {
  if (!isIsoDate(effectiveFrom)) return { closes: null, until: null, error: "TANGGAL_BERLAKU_WAJIB" };
  const own = versions.filter((v) => v.key === key);
  if (own.some((v) => v.effective_from === effectiveFrom)) return { closes: null, until: null, error: "VERSI_SUDAH_ADA" };
  const next = own
    .filter((v) => v.effective_from > effectiveFrom)
    .sort((a, b) => a.effective_from.localeCompare(b.effective_from))[0];
  const until = next ? addDaysIso(next.effective_from, -1) : null;
  if (isVersionLocked({ effective_from: effectiveFrom, effective_until: until }, finalizedPeriodEnds)) {
    return { closes: null, until, error: "MENGUBAH_PAYROLL_FINAL" };
  }
  const closes =
    own.find(
      (v) => v.effective_from < effectiveFrom && (v.effective_until == null || v.effective_until >= effectiveFrom),
    ) ?? null;
  return { closes, until, error: null };
}

/** Kelompokkan versi per key, terbaru dulu. */
export function groupVersionsByKey(versions: readonly PolicyParameterVersion[]): Map<string, PolicyParameterVersion[]> {
  const map = new Map<string, PolicyParameterVersion[]>();
  for (const v of versions) {
    const list = map.get(v.key) ?? [];
    list.push(v);
    map.set(v.key, list);
  }
  for (const list of map.values()) list.sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return map;
}

export interface WageEmployee {
  id: string;
  full_name: string;
  basic_salary?: number | null;
  tunjangan_jabatan?: number | null;
  tunjangan_operasional?: number | null;
  tunjangan_kehadiran_tetap?: number | null;
}

/**
 * Pratinjau dampak UMK: karyawan (bukan akun admin) yang upah tetapnya di bawah UMK
 * tiap wilayah. Profil belum menyimpan wilayah, jadi dihitung per wilayah.
 */
export function countEmployeesBelowUmk(
  employees: readonly WageEmployee[],
  umkByRegion: Record<string, number>,
  adminIds: ReadonlySet<string>,
  fixedWage: (e: WageEmployee) => number,
): Array<{ region: string; umk: number; employees: string[] }> {
  const eligible = employees.filter((e) => !adminIds.has(e.id) && fixedWage(e) > 0);
  return Object.entries(umkByRegion).map(([region, umk]) => ({
    region,
    umk,
    employees: eligible.filter((e) => fixedWage(e) < umk).map((e) => e.full_name),
  }));
}

const RPC_ERRORS = [
  "AKSES_DITOLAK",
  "PARAMETER_TIDAK_DIKENAL",
  "TANGGAL_BERLAKU_WAJIB",
  "CATATAN_WAJIB",
  "NILAI_TIDAK_VALID",
  "VERSI_SUDAH_ADA",
  "MENGUBAH_PAYROLL_FINAL",
  "VERSI_TERKUNCI_PAYROLL_FINAL",
  "VERSI_TIDAK_DITEMUKAN",
  "TANGGAL_TUMPANG_TINDIH",
] as const;

/** Ambil kode error dari pesan RPC, mis. "NILAI_TIDAK_VALID: PERSEN_0_100". */
export function parsePolicyRpcError(message: string | null | undefined): { code: string | null; detail: string | null } {
  const text = message ?? "";
  const code = RPC_ERRORS.find((c) => text.includes(c)) ?? null;
  const detail = code ? (text.split(`${code}:`)[1]?.trim().split(/\s/)[0] ?? null) : null;
  return { code, detail };
}

/** Periode payroll pertama yang tanggal akhirnya ≥ tanggal tersebut (dipakai pratinjau). */
export function firstPayrollPeriodOnOrAfter(date: string, cutoffDay = 21): { year: number; month: number; end: string } {
  let year = Number(date.slice(0, 4));
  let month = Number(date.slice(5, 7));
  for (let i = 0; i < 3; i++) {
    const end = getPayrollPeriodEndDate(year, month, cutoffDay);
    if (end >= date) return { year, month, end };
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  throw new Error(`Periode payroll tidak ditemukan untuk ${date}`);
}
