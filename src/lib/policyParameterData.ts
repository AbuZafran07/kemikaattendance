import { supabase } from "@/integrations/supabase/client";
import {
  getPayrollPeriodEndDate,
  type PolicyParameterDefinition,
  type PolicyParameterVersion,
} from "@/lib/policyParameters";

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
