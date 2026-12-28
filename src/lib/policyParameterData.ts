import { supabase } from "@/integrations/supabase/client";
import {
  getPayrollPeriodEndDate,
  type PolicyParameterDefinition,
  type PolicyParameterVersion,
} from "@/lib/policyParameters";
import { isFixedAttendanceAllowanceActive, type PolicyEffectiveConfig } from "@/lib/fixedAttendanceAllowance";

// Akses Supabase untuk parameter kebijakan. Logika murni ada di policyParameters.ts.

export interface PolicyParameterSnapshot {
  definitions: PolicyParameterDefinition[];
  versions: PolicyParameterVersion[];
  finalizedPeriodEnds: string[];
  cutoffDay: number;
}

export async function loadCutoffDay(): Promise<number> {
  const { data } = await supabase.from("system_settings").select("value").eq("key", "attendance_allowance").maybeSingle();
  const raw = Number((data?.value as { cutoff_day?: number } | null)?.cutoff_day);
  return Number.isInteger(raw) && raw >= 1 && raw <= 28 ? raw : 21;
}

/** Semua definisi + versi (admin/HR), plus tanggal akhir periode payroll final untuk penguncian. */
export async function loadPolicyParameterSnapshot(): Promise<PolicyParameterSnapshot> {
  const [defs, versions, periods, cutoffDay] = await Promise.all([
    supabase.from("policy_parameter_definitions").select("*").order("display_order"),
    supabase.from("policy_parameters").select("*").order("effective_from", { ascending: false }),
    supabase.from("payroll_periods").select("year, month").eq("status", "finalized"),
    loadCutoffDay(),
  ]);
  if (defs.error) throw defs.error;
  if (versions.error) throw versions.error;
  if (periods.error) throw periods.error;
  return {
    definitions: (defs.data ?? []) as unknown as PolicyParameterDefinition[],
    versions: (versions.data ?? []) as unknown as PolicyParameterVersion[],
    finalizedPeriodEnds: (periods.data ?? []).map((p) => getPayrollPeriodEndDate(p.year, p.month, cutoffDay)),
    cutoffDay,
  };
}

/** Nilai parameter pada tanggal tertentu lewat public.policy_param (null bila belum ada). */
export async function getPolicyParameter<T = unknown>(key: string, date: string): Promise<T | null> {
  const { data, error } = await supabase.rpc("policy_param", { p_key: key, p_date: date });
  if (error) throw error;
  return (data ?? null) as T | null;
}

/** system_settings.policy_parameters_config (admin/HR). Melempar error bila belum diisi (migrasi 0027). */
export async function loadPolicyEffectiveConfig(): Promise<PolicyEffectiveConfig> {
  const { data, error } = await supabase.from("system_settings").select("value").eq("key", "policy_parameters_config").maybeSingle();
  if (error) throw error;
  const value = data?.value as Partial<PolicyEffectiveConfig> | null;
  if (!value?.pp2027_effective_from) throw new Error("policy_parameters_config.pp2027_effective_from belum diisi");
  return { pp2027_effective_from: value.pp2027_effective_from, pp2027_first_period: value.pp2027_first_period };
}

/** Status tunjangan tetap kehadiran pada tanggal tsb + nominal default & pengecualian dari parameter. */
export async function loadFixedAttendancePolicy(date: string): Promise<{
  active: boolean;
  defaultAmount: number;
  excludedWorkTypes: string[];
}> {
  const cfg = await loadPolicyEffectiveConfig();
  const active = isFixedAttendanceAllowanceActive(date, cfg.pp2027_effective_from);
  if (!active) return { active, defaultAmount: 0, excludedWorkTypes: [] };
  const [amount, excluded] = await Promise.all([
    getPolicyParameter<number>("allowance.fixed_attendance_default", date),
    getPolicyParameter<string[]>("allowance.fixed_attendance_excluded_work_types", date),
  ]);
  return { active, defaultAmount: Number(amount) || 0, excludedWorkTypes: Array.isArray(excluded) ? excluded : [] };
}
