import { supabase } from "@/integrations/supabase/client";
import type { BPJSRatesConfig } from "@/lib/payrollCalculation";
import type { GradeRange } from "@/lib/policyParameters";
import { getPolicyParameter } from "@/lib/policyParameterData";
import { parseGradeRanges, parseUmkByRegion, type WageChange } from "@/lib/wageScale";

// Akses Supabase untuk skala upah & UMK. Logika murni ada di wageScale.ts.

export interface WageScalePolicy {
  gradeRanges: GradeRange[];
  umkByRegion: Record<string, number>;
  basicMinPercent: number | null;
}

export function wageScalePolicyFromValues(grades: unknown, umk: unknown, basicMinPercent: unknown): WageScalePolicy {
  return {
    gradeRanges: parseGradeRanges(grades),
    umkByRegion: parseUmkByRegion(umk),
    basicMinPercent: typeof basicMinPercent === "number" && Number.isFinite(basicMinPercent) ? basicMinPercent : null,
  };
}

/** Parameter skala upah yang berlaku pada tanggal tsb (kosong bila belum diisi → tidak ada peringatan). */
export async function loadWageScalePolicy(date: string): Promise<WageScalePolicy> {
  const [grades, umk, pct] = await Promise.all([
    getPolicyParameter("wage.grade_ranges", date),
    getPolicyParameter("wage.umk_by_region", date),
    getPolicyParameter("wage.basic_salary_min_percent", date),
  ]);
  return wageScalePolicyFromValues(grades, umk, pct);
}

export async function loadBpjsConfig(): Promise<BPJSRatesConfig | undefined> {
  const { data } = await supabase.rpc("get_bpjs_config");
  return (data ?? undefined) as unknown as BPJSRatesConfig | undefined;
}

/** Log perubahan gaji pokok & tunjangan tetap sejak `sinceIso` (admin/HR). */
export async function loadWageChangesSince(sinceIso: string): Promise<WageChange[]> {
  const { data, error } = await supabase
    .from("profile_wage_changes")
    .select("employee_id, field, old_value, new_value, changed_at")
    .gt("changed_at", sinceIso)
    .order("changed_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as WageChange[];
}
