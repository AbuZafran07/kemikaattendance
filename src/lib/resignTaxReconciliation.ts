import { supabase } from "@/integrations/supabase/client";
import { summarizeTaxYear, calculatePPh21Reconciliation } from "./payrollCalculation";
import { loadTaxConfig } from "./payrollTaxData";

export type ResignCandidateStatus = "otomatis" | "sudah_direkonsiliasi" | "perlu_rekonsiliasi";

export interface ResignCandidate {
  userId: string;
  fullName: string;
  ptkpStatus: string | null;
  resignDate: string;
  lastTaxMonth: number;
  lastTaxMode: string;
  status: ResignCandidateStatus;
  totalPengembalian: number | null;
}

/**
 * Karyawan dengan profiles.resign_date di tahun `year`. Status "perlu_rekonsiliasi" hanya
 * untuk kasus lama di mana bulan payroll terakhir masih memakai mode TER (bukan REKONSILIASI).
 */
export async function findResignCandidates(year: number): Promise<ResignCandidate[]> {
  const { data: profiles, error: profileError } = await supabase
    .from("profiles")
    .select("id, full_name, ptkp_status, resign_date")
    .not("resign_date", "is", null)
    .gte("resign_date", `${year}-01-01`)
    .lte("resign_date", `${year}-12-31`);
  if (profileError) throw profileError;
  if (!profiles?.length) return [];

  const userIds = profiles.map((p) => p.id);

  const { data: periods, error: periodError } = await supabase
    .from("payroll_periods").select("id, month").eq("year", year);
  if (periodError) throw periodError;
  const periodIds = (periods || []).map((p) => p.id);
  const monthByPeriod = new Map((periods || []).map((p) => [p.id, p.month]));

  const { data: payrollRows, error: payrollError } = periodIds.length
    ? await supabase
        .from("payroll")
        .select("user_id, period_id, pph21_mode")
        .in("period_id", periodIds)
        .in("user_id", userIds)
    : { data: [], error: null };
  if (payrollError) throw payrollError;

  const { data: reconciled, error: reconError } = await supabase
    .from("pph21_resign_reconciliations")
    .select("user_id, total_pengembalian")
    .eq("tax_year", year)
    .in("user_id", userIds);
  if (reconError) throw reconError;
  const reconByUser = new Map((reconciled || []).map((r) => [r.user_id, r.total_pengembalian]));

  const lastByUser = new Map<string, { month: number; mode: string }>();
  for (const row of payrollRows || []) {
    const month = monthByPeriod.get(row.period_id);
    if (!month) continue;
    const existing = lastByUser.get(row.user_id);
    if (!existing || month > existing.month) lastByUser.set(row.user_id, { month, mode: row.pph21_mode });
  }

  return profiles
    .map((p): ResignCandidate => {
      const last = lastByUser.get(p.id);
      const totalPengembalian = reconByUser.get(p.id) ?? null;
      const status: ResignCandidateStatus =
        totalPengembalian !== null ? "sudah_direkonsiliasi"
        : last?.mode === "REKONSILIASI" ? "otomatis"
        : "perlu_rekonsiliasi";
      return {
        userId: p.id,
        fullName: p.full_name,
        ptkpStatus: p.ptkp_status,
        resignDate: p.resign_date!,
        lastTaxMonth: last?.month ?? 0,
        lastTaxMode: last?.mode ?? "-",
        status,
        totalPengembalian,
      };
    })
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export interface ResignReconciliationResult {
  userId: string;
  taxYear: number;
  resignDate: string;
  lastTaxMonth: number;
  lastPeriodId: string;
  monthsWorked: number;
  ptkpStatus: string;
  ptkpValue: number;
  bruto: number;
  biayaJabatan: number;
  iuranPegawai: number;
  neto: number;
  pkp: number;
  pphTerutang: number;
  pphDipotongSebelumnya: number;
  pphBulanTerakhirTersimpan: number;
  pphMasaTerakhirSeharusnya: number;
  totalPengembalian: number;
}

/**
 * Hitung rekonsiliasi masa pajak terakhir untuk satu karyawan/tahun, memakai fungsi pajak
 * yang sudah ada (tidak menduplikasi rumus). Tidak menulis apa pun — murni perhitungan;
 * pemanggil yang menyimpan snapshot ke pph21_resign_reconciliations.
 */
export async function computeResignReconciliation(userId: string, year: number): Promise<ResignReconciliationResult> {
  const { data: profile, error: profileError } = await supabase
    .from("profiles").select("resign_date").eq("id", userId).single();
  if (profileError) throw profileError;
  if (!profile.resign_date) throw new Error("Karyawan ini tidak memiliki tanggal resign");

  const { data: periods, error: periodError } = await supabase
    .from("payroll_periods").select("id, month").eq("year", year);
  if (periodError) throw periodError;
  const periodIds = (periods || []).map((p) => p.id);
  const monthByPeriod = new Map((periods || []).map((p) => [p.id, p.month]));

  const { data: payrollRows, error: payrollError } = periodIds.length
    ? await supabase
        .from("payroll")
        .select("period_id, bruto_income, bruto_basis, bpjs_jht_employer, bpjs_jp_employer, bpjs_ketenagakerjaan, pph21_monthly, ptkp_status, ptkp_value")
        .in("period_id", periodIds)
        .eq("user_id", userId)
    : { data: [], error: null };
  if (payrollError) throw payrollError;
  if (!payrollRows?.length) throw new Error("Tidak ada data payroll karyawan ini pada tahun tersebut");

  const rows = payrollRows
    .map((r) => ({ ...r, month: monthByPeriod.get(r.period_id) || 0 }))
    .sort((a, b) => a.month - b.month);
  const lastTaxMonth = Math.max(...rows.map((r) => r.month));
  const lastRow = rows.find((r) => r.month === lastTaxMonth)!;
  const priorRows = rows.filter((r) => r.month < lastTaxMonth);

  const summary = summarizeTaxYear(rows);
  const pphDipotongSebelumnya = priorRows.reduce((sum, r) => sum + r.pph21_monthly, 0);
  const pphBulanTerakhirTersimpan = lastRow.pph21_monthly;

  const taxConfig = await loadTaxConfig();
  const recon = calculatePPh21Reconciliation(
    summary.bruto, summary.bpjsEmployee, lastRow.ptkp_value, pphDipotongSebelumnya,
    taxConfig.rate, taxConfig.maxYearly, taxConfig.brackets, summary.monthsWorked,
  );

  const totalPengembalian = pphDipotongSebelumnya + pphBulanTerakhirTersimpan - recon.yearlyTax;

  return {
    userId,
    taxYear: year,
    resignDate: profile.resign_date,
    lastTaxMonth,
    lastPeriodId: lastRow.period_id,
    monthsWorked: summary.monthsWorked,
    ptkpStatus: lastRow.ptkp_status,
    ptkpValue: lastRow.ptkp_value,
    bruto: summary.bruto,
    biayaJabatan: recon.biayaJabatan,
    iuranPegawai: summary.bpjsEmployee,
    neto: recon.yearlyNetto,
    pkp: recon.pkp,
    pphTerutang: recon.yearlyTax,
    pphDipotongSebelumnya,
    pphBulanTerakhirTersimpan,
    pphMasaTerakhirSeharusnya: recon.adjustment,
    totalPengembalian,
  };
}
