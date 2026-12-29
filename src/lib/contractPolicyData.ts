import { supabase } from "@/integrations/supabase/client";
import type { BPJSRatesConfig } from "@/lib/payrollCalculation";
import { getFullMonthlyWage } from "@/lib/payrollPolicy";
import { isFixedAttendanceAllowanceActive, withFixedAttendanceForDate } from "@/lib/fixedAttendanceAllowance";
import { firstPayrollPeriodOnOrAfter } from "@/lib/policyParameters";
import { getPolicyParameter, loadCutoffDay, loadPolicyEffectiveConfig } from "@/lib/policyParameterData";
import type { PkwtLimits } from "@/lib/contractExtension";

// Akses Supabase untuk aturan PKWT. Logika murni ada di contractExtension.ts.

const toNumber = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function todayWib(): string {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Batas PKWT yang berlaku pada tanggal tsb (null bila salah satu parameter belum diisi). */
export async function loadPkwtLimits(date: string): Promise<PkwtLimits | null> {
  const [maxTotal, firstMax, maxExt] = await Promise.all([
    getPolicyParameter<number>("contract.pkwt_max_total_months", date),
    getPolicyParameter<number>("contract.pkwt_first_max_months", date),
    getPolicyParameter<number>("contract.pkwt_max_extensions", date),
  ]);
  const limits = { maxTotalMonths: toNumber(maxTotal), firstMaxMonths: toNumber(firstMax), maxExtensions: toNumber(maxExt) };
  if (limits.maxTotalMonths == null || limits.firstMaxMonths == null || limits.maxExtensions == null) return null;
  return limits as PkwtLimits;
}

/** Tanggal mulai kontrak PKWT yang tercatat di riwayat (untuk menghitung jumlah perpanjangan). */
export async function loadContractStarts(employeeId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from("contract_history")
    .select("start_date")
    .eq("employee_id", employeeId)
    .eq("contract_type", "contract");
  if (error) throw error;
  return (data ?? []).map((r) => r.start_date).filter((d): d is string => !!d);
}

export async function loadProbationPolicy(date: string): Promise<{ maxMonths: number | null; minPercent: number | null; umkByRegion: Record<string, number> | null }> {
  const [maxMonths, minPercent, umk] = await Promise.all([
    getPolicyParameter<number>("contract.probation_max_months", date),
    getPolicyParameter<number>("contract.probation_min_wage_percent", date),
    getPolicyParameter<Record<string, number>>("wage.umk_by_region", date),
  ]);
  return {
    maxMonths: toNumber(maxMonths),
    minPercent: toNumber(minPercent),
    umkByRegion: umk && typeof umk === "object" && !Array.isArray(umk) ? umk : null,
  };
}

export interface PkwtCompensationContext {
  /** Upah tetap bulan terakhir (gaji pokok + tunjangan tetap, sesuai flag komponen tetap). */
  monthlyWage: number;
  multiplier: number | null;
  /** Periode payroll default: periode yang memuat tanggal berakhir kontrak. */
  period: { month: number; year: number };
}

const WAGE_COLUMNS = "basic_salary, tunjangan_jabatan, tunjangan_operasional, tunjangan_kehadiran_tetap";

export async function loadPkwtCompensationContext(employeeId: string, contractEndDate: string): Promise<PkwtCompensationContext> {
  const [{ data: profile, error }, { data: bpjs }, multiplier, cutoffDay, effective] = await Promise.all([
    supabase.from("profiles").select(WAGE_COLUMNS).eq("id", employeeId).maybeSingle(),
    supabase.rpc("get_bpjs_config"),
    getPolicyParameter<number>("compensation.pkwt_multiplier", contractEndDate),
    loadCutoffDay(),
    loadPolicyEffectiveConfig().catch(() => null),
  ]);
  if (error) throw error;
  const fixedActive = isFixedAttendanceAllowanceActive(contractEndDate, effective?.pp2027_effective_from);
  const monthlyWage = getFullMonthlyWage(
    withFixedAttendanceForDate(profile ?? {}, fixedActive),
    "basic_plus_fixed",
    (bpjs ?? undefined) as unknown as BPJSRatesConfig | undefined,
  );
  const period = firstPayrollPeriodOnOrAfter(contractEndDate, cutoffDay);
  return { monthlyWage, multiplier: toNumber(multiplier), period: { month: period.month, year: period.year } };
}
