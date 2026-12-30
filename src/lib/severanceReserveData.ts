import { supabase } from "@/integrations/supabase/client";
import { getAdminUserIds } from "@/lib/adminAccounts";
import { loadNonWorkerIds } from "@/lib/employmentRelationData";
import { isFixedAttendanceAllowanceActive, withFixedAttendanceForDate } from "@/lib/fixedAttendanceAllowance";
import { getFullMonthlyWage } from "@/lib/payrollPolicy";
import type { SeveranceRow } from "@/lib/policyParameters";
import { getPolicyParameter, loadPolicyEffectiveConfig } from "@/lib/policyParameterData";
import {
  computeSeveranceReserve, defaultSeveranceReason, isReserveEligible, parseSeveranceTable, parseTenureMonths, sumReserves,
  type SeveranceReserve,
} from "@/lib/severanceReserve";
import { loadBpjsConfig } from "@/lib/wageScaleData";

// Akses Supabase untuk laporan cadangan pesangon. Rumus ada di severanceReserve.ts.

export interface SeveranceReserveRow extends SeveranceReserve {
  id: string;
  full_name: string;
  nik: string | null;
  departemen: string | null;
  join_date: string | null;
  fixedWage: number;
}

export interface SeveranceReserveReport {
  asOf: string;
  reasons: Record<string, SeveranceRow>;
  reason: string | null;
  /** true bila tabel bulan upah atau tabel pengali belum diisi pada tanggal tsb. */
  missing: boolean;
  rows: SeveranceReserveRow[];
  totals: { pesangon: number; upmk: number; total: number };
}

export async function loadSeveranceReserve(asOf: string, reason?: string | null): Promise<SeveranceReserveReport> {
  const [pesangonRaw, upmkRaw, tableRaw, effective, bpjs, adminIds, nonWorkerIds, { data: profiles, error }] = await Promise.all([
    getPolicyParameter("compensation.severance_pesangon_months", asOf),
    getPolicyParameter("compensation.severance_upmk_months", asOf),
    getPolicyParameter("compensation.severance_table", asOf),
    loadPolicyEffectiveConfig().catch(() => null),
    loadBpjsConfig(),
    getAdminUserIds(),
    // Komisaris bukan pekerja: tidak ada cadangan pesangon (0047). Sebelum 0047 dijalankan: tidak ada pengecualian.
    loadNonWorkerIds(asOf).catch(() => new Set<string>()),
    supabase
      .from("profiles")
      .select("id, full_name, nik, departemen, join_date, status, contract_type, basic_salary, tunjangan_jabatan, tunjangan_operasional, tunjangan_kehadiran_tetap")
      .eq("status", "Active")
      .order("full_name"),
  ]);
  if (error) throw error;

  const pesangonTable = parseTenureMonths(pesangonRaw);
  const upmkTable = parseTenureMonths(upmkRaw);
  const reasons = parseSeveranceTable(tableRaw);
  const chosen = reason && reasons[reason] ? reason : defaultSeveranceReason(reasons);
  const missing = pesangonTable.length === 0 || upmkTable.length === 0 || !chosen;
  const multipliers = chosen ? reasons[chosen] : { pesangon: 0, upmk: 0 };
  const fixedActive = isFixedAttendanceAllowanceActive(asOf, effective?.pp2027_effective_from);

  const rows: SeveranceReserveRow[] = missing
    ? []
    : (profiles ?? [])
        .filter((p) => isReserveEligible(p, adminIds, nonWorkerIds))
        .map((p) => {
          const fixedWage = getFullMonthlyWage(withFixedAttendanceForDate(p, fixedActive), "basic_plus_fixed", bpjs);
          return {
            id: p.id,
            full_name: p.full_name,
            nik: p.nik,
            departemen: p.departemen,
            join_date: p.join_date,
            fixedWage,
            ...computeSeveranceReserve({ fixedWage, joinDate: p.join_date, asOf, pesangonTable, upmkTable, multipliers }),
          };
        });
  return { asOf, reasons, reason: chosen, missing, rows, totals: sumReserves(rows) };
}
