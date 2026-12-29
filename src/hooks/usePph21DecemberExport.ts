import { useCallback, useEffect, useState } from "react";
import { format } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { type BPJSRatesConfig, isResignTaxPeriod } from "@/lib/payrollCalculation";
import { loadTaxConfig } from "@/lib/payrollTaxData";
import { getCutoffPeriodBounds } from "@/lib/tenureCalculation";
import { buildPph21Export, shouldIncludeEmployee, type StoredPayrollRow } from "@/lib/pph21DecemberExport";

const PAYROLL_COLUMNS = [
  "user_id", "period_id", "basic_salary", "allowance", "overtime_total", "tunjangan_operasional", "tunjangan_jabatan", "tunjangan_kehadiran_tetap",
  "tunjangan_komunikasi", "tunjangan_kesehatan", "tunjangan_perjalanan_dinas", "thr", "insentif_kinerja", "insentif_penjualan",
  "bonus_tahunan", "bonus_lainnya", "pengembalian_employee", "kompensasi_pkwt", "bpjs_jkk_employer", "bpjs_jkm_employer", "bpjs_jht_employer",
  "bpjs_jp_employer", "bpjs_kes_employer", "bpjs_ketenagakerjaan", "bpjs_kesehatan", "loan_deduction", "other_deduction",
  "bruto_income", "bruto_basis", "pph21_ter_rate", "pph21_monthly", "take_home_pay", "ptkp_status",
].join(",");
const PAGE = 1000;

const parseLocalDate = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};

async function getTaxPeriodBounds(month: number, year: number) {
  const { data } = await supabase.from("system_settings").select("value").eq("key", "attendance_allowance").maybeSingle();
  const cutoffDay = (data?.value as { cutoff_day?: number } | null)?.cutoff_day || 21;
  return getCutoffPeriodBounds(month, year, cutoffDay);
}

async function fetchStoredPayroll(periodIds: string[]) {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from("payroll").select(PAYROLL_COLUMNS)
      .in("period_id", periodIds).order("id").range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...((data as unknown as Record<string, unknown>[]) || []));
    if (!data || data.length < PAGE) return rows;
  }
}

export function usePph21DecemberExport(month: number, year: number) {
  const { toast } = useToast();
  const [hasResignInPeriod, setHasResignInPeriod] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (month === 12) return;
    let active = true;
    setHasResignInPeriod(false);
    (async () => {
      const { start, end } = await getTaxPeriodBounds(month, year);
      const { count } = await supabase.from("profiles").select("id", { count: "exact", head: true })
        .gte("resign_date", format(start, "yyyy-MM-dd")).lte("resign_date", format(end, "yyyy-MM-dd"));
      if (active) setHasResignInPeriod((count || 0) > 0);
    })();
    return () => { active = false; };
  }, [month, year]);

  const exportRincian = useCallback(async () => {
    setExporting(true);
    try {
      const { data: periods, error: periodError } = await supabase.from("payroll_periods").select("id, month")
        .eq("year", year).lte("month", month);
      if (periodError) throw periodError;
      if (!periods?.length) throw new Error("Belum ada periode payroll di tahun ini.");

      const [payrolls, taxConfig, bpjsRes, adminRes, bounds] = await Promise.all([
        fetchStoredPayroll(periods.map(p => p.id)),
        loadTaxConfig(),
        supabase.rpc("get_bpjs_config"),
        supabase.from("user_roles").select("user_id").eq("role", "admin"),
        getTaxPeriodBounds(month, year),
      ]);
      if (adminRes.error) throw adminRes.error;
      const adminIds = new Set((adminRes.data || []).map(r => r.user_id));
      const monthByPeriod = new Map(periods.map(p => [p.id, p.month]));
      const rowsByUser = new Map<string, StoredPayrollRow[]>();
      for (const p of payrolls) {
        const userId = p.user_id as string;
        if (adminIds.has(userId)) continue;
        const list = rowsByUser.get(userId) || [];
        list.push({ ...(p as unknown as StoredPayrollRow), month: monthByPeriod.get(p.period_id as string) || 0 });
        rowsByUser.set(userId, list);
      }
      if (!rowsByUser.size) throw new Error("Tidak ada data payroll tersimpan untuk diekspor.");

      const { data: profiles, error: profileError } = await supabase.from("profiles").select("id, full_name, resign_date")
        .in("id", [...rowsByUser.keys()]);
      if (profileError) throw profileError;
      const employees = (profiles || [])
        .filter(p => shouldIncludeEmployee(month, isResignTaxPeriod(p.resign_date ? parseLocalDate(p.resign_date) : null, bounds.start, bounds.end)))
        .map(p => ({ userId: p.id, name: p.full_name || "Tanpa Nama", rows: rowsByUser.get(p.id) || [] }));
      if (!employees.length) throw new Error("Tidak ada karyawan dengan masa pajak terakhir di periode ini.");

      const bpjsConfig = bpjsRes.error ? undefined : (bpjsRes.data as unknown as BPJSRatesConfig);
      const { sheets, mismatches } = buildPph21Export(employees, year, taxConfig, bpjsConfig);
      const { buildPph21Workbook, pph21ExportFileName } = await import("@/lib/pph21DecemberWorkbook");
      const wb = await buildPph21Workbook(sheets, { month, year, config: taxConfig });
      const buffer = await wb.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = pph21ExportFileName(month, year);
      a.click();
      URL.revokeObjectURL(url);

      if (mismatches.length) {
        toast({
          title: "PPh masa terakhir berbeda dengan data tersimpan",
          description: `Lihat kolom Selisih di sheet Rekap: ${mismatches.join(", ")}`,
          variant: "destructive",
        });
      } else {
        toast({ title: "Export berhasil", description: `Rincian PPh 21 untuk ${sheets.length} karyawan telah diunduh.` });
      }
    } catch (e) {
      toast({ title: "Gagal export Rincian PPh 21", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    } finally {
      setExporting(false);
    }
  }, [month, year, toast]);

  return { available: month === 12 || hasResignInPeriod, exporting, exportRincian };
}
