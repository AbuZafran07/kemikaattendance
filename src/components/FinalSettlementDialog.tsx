import { useEffect, useState, useMemo } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Wallet, Info, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { logApprovalAction } from "@/lib/approvalAuditLog";
const parseLocalDate = (s: string): Date => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};
import { getCutoffPeriodBounds } from "@/lib/tenureCalculation";
import { format } from "date-fns";
import { getFullMonthlyWage, getLeaveShortfall } from "@/lib/payrollPolicy";
import { isFixedAttendanceAllowanceActive, withFixedAttendanceForDate } from "@/lib/fixedAttendanceAllowance";
import { getPolicyParameter, loadPolicyEffectiveConfig } from "@/lib/policyParameterData";
import { BPJSRatesConfig } from "@/lib/payrollCalculation";
import { useTranslation } from "react-i18next";
import { computePkwtCompensation, countCompletedMonths, isValidIsoDate, translateContractRpcError } from "@/lib/contractExtension";
import { loadPkwtCompensationContext, type PkwtCompensationContext } from "@/lib/contractPolicyData";
import { PkwtCompensationFields, compensationSubmitError, type PkwtCompensationValue } from "@/components/PkwtCompensationFields";
import { loadContractStarts } from "@/lib/contractPolicyData";
import { parseSeveranceTable, parseTenureMonths } from "@/lib/severanceReserve";
import {
  computeSettlementTax, computeSeverance, parseSeveranceTaxComponents, parseTaxBrackets, serviceStartDate, settlementReasonOptions,
  severanceOverrideError, type SettlementReason, type SeveranceTaxComponent,
} from "@/lib/severance";
import type { SeveranceRow, TaxBracket, TenureMonths } from "@/lib/policyParameters";
import type { Json } from "@/integrations/supabase/types";
import { hasEmployeeRights } from "@/lib/employmentRelation";
import logo from "@/assets/logo.png";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee: any | null;
}

const formatRp = (n: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n || 0);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

export const FinalSettlementDialog = ({ open, onOpenChange, employee }: Props) => {
  const { toast } = useToast();
  const { t } = useTranslation();
  const [compCtx, setCompCtx] = useState<PkwtCompensationContext | null>(null);
  const [comp, setComp] = useState<PkwtCompensationValue>({ enabled: true, amount: 0, reason: "", month: 1, year: 2000 });
  // PKWT yang berakhir karena resign: dari mulai kontrak berjalan s.d. tanggal resign (atau akhir kontrak).
  const endingContract = useMemo(() => {
    if (employee?.contract_type !== "contract" || !isValidIsoDate(employee?.contract_start_date) || !isValidIsoDate(employee?.resign_date)) return null;
    const end = isValidIsoDate(employee.contract_end_date) && employee.contract_end_date < employee.resign_date
      ? employee.contract_end_date : employee.resign_date;
    return end >= employee.contract_start_date ? { start: employee.contract_start_date as string, end: end as string } : null;
  }, [employee?.contract_type, employee?.contract_start_date, employee?.contract_end_date, employee?.resign_date]);
  useEffect(() => {
    if (!open || !employee?.id || !endingContract) { setCompCtx(null); return; }
    let cancelled = false;
    loadPkwtCompensationContext(employee.id, endingContract.end)
      .then((ctx) => {
        if (cancelled) return;
        setCompCtx(ctx);
        const rec = computePkwtCompensation(endingContract.start, endingContract.end, ctx.monthlyWage, ctx.multiplier ?? 0);
        setComp((c) => ({ ...c, enabled: true, amount: rec.amount, reason: "" }));
      })
      .catch(() => { if (!cancelled) setCompCtx(null); });
    return () => { cancelled = true; };
  }, [open, employee?.id, endingContract]);
  const compRecommendation = endingContract && compCtx
    ? computePkwtCompensation(endingContract.start, endingContract.end, compCtx.monthlyWage, compCtx.multiplier ?? 0)
    : null;
  const compError = compRecommendation ? compensationSubmitError(comp, compRecommendation.amount) : null;
  const [cutoffDay, setCutoffDay] = useState(21);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const resignDate = employee?.resign_date ? parseLocalDate(employee.resign_date) : null;

  const [month, setMonth] = useState<number>(new Date().getMonth() + 1);
  const [year, setYear] = useState<number>(new Date().getFullYear());

  // amounts (rupiah)
  const [remainingLeaveDays, setRemainingLeaveDays] = useState<number>(0);
  const [pesangonAmount, setPesangonAmount] = useState<number>(0);
  const [loanPayoff, setLoanPayoff] = useState<number>(0);
  const [notes, setNotes] = useState<string>("");
  const [lastWorkDate, setLastWorkDate] = useState("");
  const [holidayDates, setHolidayDates] = useState<string[]>([]);
  const [bpjsConfig, setBpjsConfig] = useState<BPJSRatesConfig>();
  const [proratedTHP, setProratedTHP] = useState<number | null>(null);

  // Period bounds (informational)
  const bounds = useMemo(() => getCutoffPeriodBounds(month, year, cutoffDay), [month, year, cutoffDay]);
  const basicSalary = Number(employee?.basic_salary) || 0;

  // Default month/year from resign_date when dialog opens
  useEffect(() => {
    if (open && resignDate) {
      const d = resignDate.getDate();
      const m = resignDate.getMonth() + 1;
      const y = resignDate.getFullYear();
      const periodMonth = d >= cutoffDay ? m + 1 : m;
      const periodYear = periodMonth > 12 ? y + 1 : y;
      setMonth(((periodMonth - 1) % 12) + 1);
      setYear(periodYear);
    }
  }, [open, employee?.id, cutoffDay]);

  // Load cutoff_day, profile.remaining_leave (info only) & outstanding loans
  useEffect(() => {
    if (!open || !employee?.id) return;
    setLoading(true);
    (async () => {
      try {
        const [{ data: cutoffSetting }, { data: profile }, { data: loans }, { data: bpjs }, { data: holidays }] = await Promise.all([
          supabase.from("system_settings").select("value").eq("key", "attendance_allowance").maybeSingle(),
          supabase.from("profiles").select("remaining_leave, basic_salary").eq("id", employee.id).maybeSingle(),
          supabase.from("employee_loans").select("remaining_amount, status").eq("user_id", employee.id).eq("status", "active"),
          supabase.rpc("get_bpjs_config"),
          supabase.from("system_settings").select("value").eq("key", "overtime_policy").maybeSingle(),
        ]);
        const cd = (cutoffSetting?.value as any)?.cutoff_day || 21;
        setCutoffDay(cd);
        const leaveLeft = profile?.remaining_leave ?? employee.remaining_leave ?? 0;
        setRemainingLeaveDays(Number(leaveLeft) || 0);
        setBpjsConfig(bpjs as unknown as BPJSRatesConfig);
        setHolidayDates(((holidays?.value as any)?.holidays || []).map((h: { date: string }) => h.date));
        setLastWorkDate("");
        const totalLoan = (loans || []).reduce((s: number, l: any) => s + (Number(l.remaining_amount) || 0), 0);
        setLoanPayoff(Math.round(totalLoan));
        setPesangonAmount(0);
        setNotes("");
      } finally {
        setLoading(false);
      }
    })();
  }, [open, employee?.id]);

  // Fetch prorated THP for the selected resign-month payroll (informational)
  useEffect(() => {
    if (!open || !employee?.id) { setProratedTHP(null); return; }
    (async () => {
      const { data: period } = await supabase
        .from("payroll_periods").select("id").eq("month", month).eq("year", year).maybeSingle();
      if (!period?.id) { setProratedTHP(null); return; }
      const { data: pr } = await supabase
        .from("payroll").select("take_home_pay, thr, tunjangan_perjalanan_dinas")
        .eq("period_id", period.id).eq("user_id", employee.id).maybeSingle();
      if (!pr) { setProratedTHP(null); return; }
      const extra = (Number(pr.take_home_pay) || 0) - (Number(pr.thr) || 0) - (Number((pr as any).tunjangan_perjalanan_dinas) || 0);
      setProratedTHP(Math.max(0, extra));
    })();
  }, [open, employee?.id, month, year]);

  const totalBonus = Math.max(0, pesangonAmount || 0);
  const totalDeduction = Math.max(0, loanPayoff || 0);
  const availableLeaveDays = useMemo(() => {
    if (!lastWorkDate || !resignDate || parseLocalDate(lastWorkDate) > resignDate) return null;
    const day = parseLocalDate(lastWorkDate);
    day.setDate(day.getDate() + 1);
    let days = 0;
    while (day <= resignDate) {
      if (day.getDay() !== 0 && day.getDay() !== 6 && !holidayDates.includes(format(day, "yyyy-MM-dd"))) days++;
      day.setDate(day.getDate() + 1);
    }
    return days;
  }, [lastWorkDate, employee?.resign_date, holidayDates]);
  // Pembagi sisa cuti mengikuti parameter kebijakan yang berlaku pada tanggal resign.
  const [leaveDivisor, setLeaveDivisor] = useState<number | null>(null);
  // Tunjangan Tetap Kehadiran ikut upah bila sudah berlaku pada tanggal resign.
  const [fixedAttendanceActive, setFixedAttendanceActive] = useState(false);
  useEffect(() => {
    if (!open || !employee?.resign_date) { setLeaveDivisor(null); setFixedAttendanceActive(false); return; }
    let cancelled = false;
    getPolicyParameter<number>("divisor.leave_payout", employee.resign_date)
      .then((value) => { if (!cancelled) setLeaveDivisor(typeof value === "number" && value > 0 ? value : null); })
      .catch(() => { if (!cancelled) setLeaveDivisor(null); });
    loadPolicyEffectiveConfig()
      .then((cfg) => { if (!cancelled) setFixedAttendanceActive(isFixedAttendanceAllowanceActive(employee.resign_date, cfg.pp2027_effective_from)); })
      .catch(() => { if (!cancelled) setFixedAttendanceActive(false); });
    return () => { cancelled = true; };
  }, [open, employee?.resign_date]);
  const leaveShortfall = availableLeaveDays === null || leaveDivisor === null ? null : getLeaveShortfall(remainingLeaveDays, availableLeaveDays, getFullMonthlyWage(withFixedAttendanceForDate(employee || {}, fixedAttendanceActive), "basic_plus_fixed", bpjsConfig), leaveDivisor);

  // ── Pesangon otomatis (UU 27/2026 Ps 232–249): rekomendasi sistem, bisa dikoreksi HR dengan alasan ──
  const [sevPolicy, setSevPolicy] = useState<{
    table: Record<string, SeveranceRow>; pesangon: TenureMonths[]; upmk: TenureMonths[]; separation: TenureMonths[]; absentPercent: number | null;
    taxBrackets: TaxBracket[]; taxComponents: SeveranceTaxComponent[];
  } | null>(null);
  const [existingStatus, setExistingStatus] = useState<string | null>(null);
  // Komisaris (dan Direksi bila board.directors_get_employee_rights = Tidak) bukan pekerja: tanpa pesangon otomatis (0047).
  const [directorsGetRights, setDirectorsGetRights] = useState(true);
  const nonWorker = !!employee && !hasEmployeeRights(employee, directorsGetRights);
  const [serviceStart, setServiceStart] = useState<string | null>(null);
  const [reasonLabel, setReasonLabel] = useState("");
  const [uphAnnualDays, setUphAnnualDays] = useState(0);
  const [uphLongDays, setUphLongDays] = useState(0);
  const [travelHome, setTravelHome] = useState(0);
  const [otherRights, setOtherRights] = useState(0);
  const [finalAmountText, setFinalAmountText] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  useEffect(() => {
    if (!open || !employee?.id || !employee?.resign_date) { setSevPolicy(null); return; }
    let cancelled = false;
    const d = employee.resign_date as string;
    (async () => {
      const [table, pesangon, upmk, separation, absent, starts, longLeave, brackets, taxComponents, existing, directorsRights] = await Promise.all([
        getPolicyParameter("compensation.severance_table", d),
        getPolicyParameter("compensation.severance_pesangon_months", d),
        getPolicyParameter("compensation.severance_upmk_months", d),
        getPolicyParameter("compensation.separation_pay_table", d),
        getPolicyParameter<number>("compensation.separation_pay_absent_percent", d),
        loadContractStarts(employee.id).catch(() => [] as string[]),
        supabase.from("long_leave_entitlements").select("days_total, days_used").eq("user_id", employee.id).in("status", ["active", "deferred"]),
        // PPh 21 final pesangon: parameter yang berlaku pada tanggal resign (tanggal PHK).
        getPolicyParameter("tax.severance_final_brackets", d),
        getPolicyParameter("tax.severance_final_components", d),
        supabase.from("final_settlements").select("status").eq("user_id", employee.id).maybeSingle(),
        getPolicyParameter<boolean>("board.directors_get_employee_rights", d).catch(() => null),
      ]);
      if (cancelled) return;
      setSevPolicy({
        table: parseSeveranceTable(table), pesangon: parseTenureMonths(pesangon), upmk: parseTenureMonths(upmk),
        separation: parseTenureMonths(separation), absentPercent: typeof absent === "number" ? absent : null,
        taxBrackets: parseTaxBrackets(brackets), taxComponents: parseSeveranceTaxComponents(taxComponents),
      });
      setExistingStatus(existing.data?.status ?? null);
      setDirectorsGetRights(directorsRights !== false);
      setServiceStart(serviceStartDate(employee.join_date, starts));
      setUphLongDays((longLeave.data ?? []).reduce((sum, r) => sum + Math.max(0, r.days_total - r.days_used), 0));
      setReasonLabel(""); setTravelHome(0); setOtherRights(0); setFinalAmountText(""); setOverrideReason("");
    })().catch(() => { if (!cancelled) setSevPolicy(null); });
    return () => { cancelled = true; };
  }, [open, employee?.id, employee?.resign_date, employee?.join_date]);
  const reasonOptions = useMemo(() => (sevPolicy ? settlementReasonOptions(sevPolicy.table) : []), [sevPolicy]);
  const selectedReason: SettlementReason | null = reasonOptions.find((o) => o.label === reasonLabel) ?? null;
  const settlementWage = getFullMonthlyWage(withFixedAttendanceForDate(employee || {}, fixedAttendanceActive), "basic_plus_fixed", bpjsConfig);
  const severance = useMemo(() => {
    if (nonWorker || !sevPolicy || !selectedReason || !employee?.resign_date || leaveDivisor === null) return null;
    return computeSeverance({
      fixedWage: settlementWage, serviceStart, resignDate: employee.resign_date, reason: selectedReason,
      pesangonTable: sevPolicy.pesangon, upmkTable: sevPolicy.upmk, separationTable: sevPolicy.separation,
      absentPercent: sevPolicy.absentPercent ?? 0, annualLeaveDays: uphAnnualDays, longLeaveDays: uphLongDays,
      leaveDivisor, travelHome, otherRights,
    });
  }, [nonWorker, sevPolicy, selectedReason, employee?.resign_date, leaveDivisor, settlementWage, serviceStart, uphAnnualDays, uphLongDays, travelHome, otherRights]);
  // Sisa cuti tahunan dipakai sebagai hari kerja s/d resign; yang diuangkan di UPH hanya sisa yang tidak
  // tertampung (bila tanggal terakhir masuk diisi). HR dapat mengubah jumlah harinya.
  useEffect(() => { setUphAnnualDays(leaveShortfall ? leaveShortfall.days : 0); }, [leaveShortfall?.days]);
  // Nominal akhir mengikuti rekomendasi sampai HR mengubahnya.
  useEffect(() => { if (severance) { setFinalAmountText(String(severance.total)); setOverrideReason(""); } }, [severance?.total]);
  const finalAmount = finalAmountText.trim() === "" ? (severance?.total ?? 0) : Number(finalAmountText);
  const isOverride = !!severance && Math.round(finalAmount) !== severance.total;
  const sevError = severance ? severanceOverrideError(severance.total, finalAmount, overrideReason) : null;
  useEffect(() => { setPesangonAmount(severance ? Math.max(0, Math.round(finalAmount) || 0) : 0); }, [severance, finalAmount]);
  // PPh 21 final pesangon (PP 68/2009) atas komponen di tax.severance_final_components, memakai nominal final.
  const taxMissing = !!sevPolicy && sevPolicy.taxBrackets.length === 0;
  const settlementTax = useMemo(() => {
    if (!severance || !sevPolicy || taxMissing || sevError) return null;
    return computeSettlementTax({
      breakdown: severance, finalAmount, taxedComponents: sevPolicy.taxComponents, brackets: sevPolicy.taxBrackets, loanPayoff: totalDeduction,
    });
  }, [severance, sevPolicy, taxMissing, sevError, finalAmount, totalDeduction]);
  const pph21Final = settlementTax?.tax ?? 0;
  const netSettlement = totalBonus - pph21Final - totalDeduction;
  const isPaid = existingStatus === "paid";

  const downloadPdf = async () => {
    if (!severance || !employee?.resign_date) return;
    const { generateFinalSettlementPDF } = await import("@/lib/finalSettlementPdfGenerator");
    await generateFinalSettlementPDF({
      employeeName: employee.full_name, nik: employee.nik, jabatan: employee.jabatan, departemen: employee.departemen,
      resignDate: employee.resign_date, periodLabel: `${MONTHS[month - 1]} ${year}`, breakdown: severance,
      finalAmount: Math.round(finalAmount), overrideReason: isOverride ? overrideReason.trim() : null,
      loanPayoff: totalDeduction, netAmount: netSettlement, tax: settlementTax,
    }, logo);
  };

  const handleSave = async () => {
    if (!employee?.id) return;
    if (!resignDate) {
      toast({ title: "Resign date belum diisi", description: "Edit profil & isi tanggal resign terlebih dahulu.", variant: "destructive" });
      return;
    }
    if (compError) {
      toast({ title: t(compError), variant: "destructive" });
      return;
    }
    if (nonWorker) {
      toast({ title: t("severance.nonWorker"), variant: "destructive" });
      return;
    }
    if (!severance) {
      toast({ title: t("severance.errors.reasonMissing"), variant: "destructive" });
      return;
    }
    if (sevError) {
      toast({ title: t(sevError), variant: "destructive" });
      return;
    }
    if (isPaid) {
      toast({ title: t("severance.tax.paidLocked"), variant: "destructive" });
      return;
    }
    if (!settlementTax) {
      toast({ title: t("severance.tax.missing"), variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const breakdown: string[] = [
        `[Final Settlement ${MONTHS[month - 1]} ${year}]`,
        `Resign: ${format(resignDate, "dd MMM yyyy")}`,
        `Sisa cuti ${remainingLeaveDays} hari dipakai sbg hari kerja s/d tgl resign; diuangkan di UPH: ${severance.uph.annualLeaveDays} hari cuti tahunan + ${severance.uph.longLeaveDays} hari istirahat panjang`,
        `Alasan: ${severance.reason}`,
        `Rekomendasi UP ${formatRp(severance.up.amount)} + UPMK ${formatRp(severance.upmk.amount)} + UPH ${formatRp(severance.uph.amount)} + uang pisah ${formatRp(severance.separation.amount)} = ${formatRp(severance.total)}`,
        `Pesangon/uang pisah dibayar (bruto): ${formatRp(pesangonAmount)}`,
        `PPh 21 final pesangon (PP 68/2009) atas ${formatRp(settlementTax.taxBase)}: ${formatRp(pph21Final)}`,
        ...(isOverride ? [`Koreksi HR: ${overrideReason.trim()}`] : []),
        `Pelunasan pinjaman: ${formatRp(loanPayoff)}`,
      ];
      if (notes.trim()) breakdown.push(`Catatan: ${notes.trim()}`);
      const mergedNotes = breakdown.join(" | ");

      const { data: existing } = await supabase
        .from("final_settlements" as any)
        .select("id")
        .eq("user_id", employee.id)
        .maybeSingle();

      const { data: { user } } = await supabase.auth.getUser();

      const payload: any = {
        user_id: employee.id,
        resign_date: employee.resign_date,
        period_month: month,
        period_year: year,
        pesangon_amount: totalBonus,
        loan_payoff: totalDeduction,
        remaining_leave_days: remainingLeaveDays,
        net_amount: netSettlement,
        pph21_final_pesangon: pph21Final,
        notes: mergedNotes,
        severance_reason: severance.reason,
        severance_detail: {
          ...severance, recommended: severance.total, final_amount: pesangonAmount,
          override_reason: isOverride ? overrideReason.trim() : null,
          tax: {
            basis: "PP 68/2009; PMK 16/PMK.03/2010",
            brackets: sevPolicy?.taxBrackets ?? [],
            final_components: settlementTax.components,
            taxed_components: settlementTax.taxedComponents,
            tax_base: settlementTax.taxBase,
            layers: settlementTax.layers,
            pph21_final_pesangon: pph21Final,
            gross: totalBonus,
            loan_payoff: totalDeduction,
            net: netSettlement,
          },
        } as unknown as Json,
        status: "pending",
        created_by: user?.id ?? null,
      };

      let settlementId: string | null = (existing as { id?: string } | null)?.id ?? null;
      if (settlementId) {
        const { error } = await supabase.from("final_settlements" as any).update(payload).eq("id", settlementId);
        if (error) throw error;
      } else {
        const { data: inserted, error } = await supabase.from("final_settlements" as any).insert(payload).select("id").maybeSingle();
        if (error) throw error;
        settlementId = (inserted as { id?: string } | null)?.id ?? null;
      }

      if (isOverride && user?.id) {
        await logApprovalAction({
          request_type: "final_settlement", request_id: settlementId ?? employee.id, action_type: "severance_override",
          performed_by: user.id, target_user_id: employee.id,
          details: { reason: severance.reason, recommended: severance.total, final_amount: pesangonAmount },
          notes: overrideReason.trim(),
        });
      }

      if (endingContract && compRecommendation && compCtx && comp.enabled && !nonWorker) {
        const { error: compErr } = await supabase.rpc("record_pkwt_compensation", {
          p_employee_id: employee.id,
          p_contract_number: employee.contract_number ?? "",
          p_start: endingContract.start,
          p_end: endingContract.end,
          p_monthly_wage: compCtx.monthlyWage,
          p_recommended: compRecommendation.amount,
          p_amount: comp.amount,
          p_reason: comp.reason.trim(),
          p_period_month: month,
          p_period_year: year,
        });
        if (compErr) {
          const m = translateContractRpcError(compErr.message);
          toast({ title: t("contract.settlement.saveFailed"), description: t(m.key, m.values), variant: "destructive" });
        }
      }

      toast({
        title: "Final Settlement tersimpan",
        description: `Tersimpan terpisah dari payroll bulanan. Buka Payroll → menu export → "e-Payroll Final Settlement" untuk transfer ke bank.`,
      });
      onOpenChange(false);
    } catch (e: any) {
      toast({ title: "Gagal menyimpan", description: e.message || String(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  if (!employee) return null;

  const years = Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 1 + i);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wallet className="h-5 w-5" /> Final Settlement — {employee.full_name}
          </DialogTitle>
          <DialogDescription>
            Catatan Final Settlement (pesangon/uang pisah & pelunasan pinjaman) disimpan
            <b> terpisah dari payroll bulanan</b>. Slip Juni/Juli tetap berisi gaji prorata saja,
            sementara nilai settlement diekspor lewat <b>e-Payroll Final Settlement</b> di halaman Payroll.
            Sisa cuti dipakai sebagai hari kerja s/d tanggal resign; sisa yang tidak tertampung dan istirahat panjang
            yang belum diambil diuangkan sebagai uang penggantian hak (UPH).
          </DialogDescription>
        </DialogHeader>

        {!resignDate && (
          <Alert variant="destructive">
            <AlertDescription>
              Tanggal resign karyawan belum diisi. Silakan edit profil dan isi tanggal resign terlebih dahulu.
            </AlertDescription>
          </Alert>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : (
          <div className="space-y-4">
            {/* Period selector */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Periode Payroll — Bulan</Label>
                <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {MONTHS.map((m, i) => <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Tahun</Label>
                <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <Alert>
              <Info className="h-4 w-4" />
              <AlertDescription className="text-xs">
                Periode cut-off: <b>{format(bounds.start, "dd MMM yyyy")}</b> – <b>{format(bounds.end, "dd MMM yyyy")}</b><br />
                Gapok: <b>{formatRp(basicSalary)}</b><br />
                Resign: <b>{resignDate ? format(resignDate, "dd MMM yyyy") : "-"}</b> · Sisa cuti: <b>{remainingLeaveDays} hari</b> (dipakai sbg hari kerja)<br />
                Gaji prorata <b>{format(bounds.start, "dd MMM")} – {resignDate ? format(resignDate, "dd MMM yyyy") : "-"}</b> dihitung otomatis oleh sistem payroll.
              </AlertDescription>
            </Alert>

            <Alert><Info className="h-4 w-4" /><AlertDescription>{t("severance.tax.notice")}</AlertDescription></Alert>
            {isPaid && <Alert variant="destructive"><AlertDescription>{t("severance.tax.paidLocked")}</AlertDescription></Alert>}
            {taxMissing && <Alert variant="destructive"><AlertDescription>{t("severance.tax.missing")}</AlertDescription></Alert>}
            <div className="space-y-2">
              <Label htmlFor="last-work-date">Tanggal terakhir masuk kerja sebelum cuti</Label>
              <Input id="last-work-date" type="date" max={employee.resign_date || undefined} value={lastWorkDate} onChange={e => setLastWorkDate(e.target.value)} />
              <p className="text-xs text-muted-foreground">Harus ada persetujuan tertulis karyawan bahwa cuti diambil sebelum tanggal resign.</p>
              {availableLeaveDays !== null && <p className="text-sm">Hari kerja tersedia setelah tanggal terakhir masuk: {availableLeaveDays} hari.</p>}
              {leaveShortfall && leaveShortfall.days > 0 && <Alert><AlertDescription>Sisa cuti {leaveShortfall.days} hari belum tertampung sebelum tanggal resign; selisihnya perlu dibayar tunai (upah per hari = (gaji pokok + tunjangan tetap) / {leaveDivisor}). Nominal: <strong>{formatRp(leaveShortfall.amount)}</strong>. Jumlah hari ini otomatis masuk ke uang penggantian hak (UPH) di bawah.</AlertDescription></Alert>}
            </div>
            <Separator />

            {/* Pesangon otomatis (UU 27/2026 Ps 232–249) */}
            {nonWorker && <Alert variant="destructive"><AlertDescription>{t("severance.nonWorker")}</AlertDescription></Alert>}
            <div className="space-y-3 rounded-md border p-3">
              <div className="space-y-1">
                <Label>{t("severance.reason")}</Label>
                <Select value={reasonLabel} onValueChange={setReasonLabel} disabled={nonWorker}>
                  <SelectTrigger><SelectValue placeholder={t("severance.reasonPlaceholder")} /></SelectTrigger>
                  <SelectContent>
                    {reasonOptions.map((o) => <SelectItem key={o.label} value={o.label}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                {!sevPolicy && <p className="text-xs text-muted-foreground">{t("severance.loading")}</p>}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>{t("severance.annualLeaveDays")}</Label>
                  <Input type="number" min={0} value={uphAnnualDays} onChange={(e) => setUphAnnualDays(Math.max(0, Number(e.target.value) || 0))} />
                </div>
                <div className="space-y-1">
                  <Label>{t("severance.longLeaveDays")}</Label>
                  <Input type="number" min={0} value={uphLongDays} onChange={(e) => setUphLongDays(Math.max(0, Number(e.target.value) || 0))} />
                </div>
                <div className="space-y-1">
                  <Label>{t("severance.travelHome")}</Label>
                  <Input type="number" min={0} value={travelHome} onChange={(e) => setTravelHome(Math.max(0, Number(e.target.value) || 0))} />
                </div>
                <div className="space-y-1">
                  <Label>{t("severance.otherRights")}</Label>
                  <Input type="number" min={0} value={otherRights} onChange={(e) => setOtherRights(Math.max(0, Number(e.target.value) || 0))} />
                </div>
              </div>
              {severance && (
                <div className="text-sm space-y-1">
                  <p className="text-xs text-muted-foreground">
                    {t("severance.basis", { wage: formatRp(severance.wage), years: severance.years, start: severance.serviceStart ?? "-" })}
                  </p>
                  {([
                    ["up", t("severance.up"), `${severance.up.factor} × ${severance.up.months} ${t("severance.monthsWage")}`, severance.up.amount],
                    ["upmk", t("severance.upmk"), `${severance.upmk.factor} × ${severance.upmk.months} ${t("severance.monthsWage")}`, severance.upmk.amount],
                    ["uph", t("severance.uph"), t("severance.uphFormula", { days: severance.uph.annualLeaveDays + severance.uph.longLeaveDays, divisor: severance.uph.leaveDivisor }), severance.uph.amount],
                    ["sep", t("severance.separation"), `${severance.separation.factor} × ${severance.separation.months} ${t("severance.monthsWage")}`, severance.separation.amount],
                  ] as [string, string, string, number][]).map(([k, label, formula, amount]) => (
                    <div key={k} className="flex justify-between gap-2">
                      <span>{label} <span className="text-xs text-muted-foreground">({formula})</span></span>
                      <span>{formatRp(amount)}</span>
                    </div>
                  ))}
                  <div className="flex justify-between font-medium border-t pt-1">
                    <span>{t("severance.recommended")}</span><span>{formatRp(severance.total)}</span>
                  </div>
                </div>
              )}
              <div className="space-y-1">
                <Label>{t("severance.finalAmount")}</Label>
                <Input type="number" min={0} value={finalAmountText} disabled={!severance} onChange={(e) => setFinalAmountText(e.target.value)} />
              </div>
              {isOverride && (
                <div className="space-y-1">
                  <Label>{t("severance.overrideReason")} <span className="text-destructive">*</span></Label>
                  <Textarea rows={2} value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
                </div>
              )}
              {severance && (
                <Button type="button" variant="outline" size="sm" onClick={downloadPdf}>{t("severance.downloadPdf")}</Button>
              )}
            </div>

            {endingContract && compRecommendation && compCtx && !nonWorker && (
              <PkwtCompensationFields
                idPrefix="settlement-comp"
                contractLabel={t("contract.compensation.contract", {
                  number: employee.contract_number || "—",
                  start: format(parseLocalDate(endingContract.start), "dd MMM yyyy"),
                  end: format(parseLocalDate(endingContract.end), "dd MMM yyyy"),
                })}
                hint={t("contract.settlement.hint")}
                recommendation={compRecommendation}
                eligible={countCompletedMonths(endingContract.start, endingContract.end) >= 1}
                monthlyWage={compCtx.monthlyWage}
                multiplier={compCtx.multiplier}
                value={{ ...comp, month, year }}
                onChange={(next) => { setComp(next); setMonth(next.month); setYear(next.year); }}
              />
            )}

            {/* Loan Payoff */}
            <div className="space-y-1">
              <Label>Pelunasan pinjaman (sisa pokok)</Label>
              <Input
                type="number" min={0}
                value={loanPayoff}
                onChange={(e) => setLoanPayoff(Math.max(0, Number(e.target.value) || 0))}
              />
              <p className="text-xs text-muted-foreground">Default: total sisa pokok pinjaman aktif. Akan dipotong dari final settlement.</p>
            </div>

            {/* Notes */}
            <div className="space-y-1">
              <Label>Catatan tambahan (opsional)</Label>
              <Textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="cth: BPJS Kesehatan akan dinonaktifkan H+1 ..."
              />
            </div>

            <Separator />

            {/* Summary */}
            <div className="rounded-md border p-3 bg-muted/40 text-sm space-y-1">
              <div className="flex justify-between font-medium"><span>{t("severance.tax.gross")}</span><span>{formatRp(totalBonus)}</span></div>
              {settlementTax && (
                <div className="space-y-0.5 pl-2 text-xs text-muted-foreground">
                  <div className="flex justify-between">
                    <span>{t("severance.tax.base", { components: settlementTax.taxedComponents.map((c) => t(`severance.tax.components.${c}`)).join(", ") || "—" })}</span>
                    <span>{formatRp(settlementTax.taxBase)}</span>
                  </div>
                  {settlementTax.layers.filter((l) => l.taxable > 0).map((l) => (
                    <div key={l.from} className="flex justify-between">
                      <span>{t("severance.tax.layer", {
                        from: formatRp(l.from), to: l.to === null ? t("severance.tax.onwards") : formatRp(l.to), rate: l.rate, taxable: formatRp(l.taxable),
                      })}</span>
                      <span>{formatRp(l.tax)}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex justify-between text-destructive"><span>{t("severance.tax.pph")}</span><span>− {formatRp(pph21Final)}</span></div>
              <div className="flex justify-between text-destructive"><span>Pelunasan pinjaman</span><span>− {formatRp(totalDeduction)}</span></div>
              <Separator className="my-1" />
              <div className="flex justify-between font-semibold text-base"><span>{t("severance.tax.net")}</span><span>{formatRp(netSettlement)}</span></div>
              <Separator className="my-1" />
              <div className="flex justify-between text-sm">
                <span>THP prorata {MONTHS[month - 1]} {year} (otomatis dari payroll)</span>
                <span className={proratedTHP === null ? "text-muted-foreground italic" : "font-medium"}>
                  {proratedTHP === null ? "belum di-generate" : formatRp(proratedTHP)}
                </span>
              </div>
              <p className="text-xs text-muted-foreground pt-1">
                * Gaji prorata <b>{format(bounds.start, "dd MMM")} – {resignDate ? format(resignDate, "dd MMM") : "-"}</b> akan otomatis digabung ke <b>e-Payroll Bank bulan sebelumnya</b> (kolom THP merge resign-month).
              </p>
            </div>

            <Alert>
              <Info className="h-4 w-4" />
              <AlertDescription className="text-xs">
                Setelah disimpan, buka halaman <b>Payroll</b> → menu <b>Export</b> →
                <b> e-Payroll Final Settlement</b> untuk men-transfer nilai net ke bank.
                Slip & e-Payroll bulanan tidak terpengaruh.
              </AlertDescription>
            </Alert>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Batal</Button>
          <Button onClick={handleSave} disabled={saving || loading || !resignDate || !severance || !!sevError || !settlementTax || isPaid}>
            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {t("severance.tax.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default FinalSettlementDialog;
