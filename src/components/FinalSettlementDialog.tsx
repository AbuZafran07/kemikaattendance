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
  const netSettlement = totalBonus - totalDeduction;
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
    setSaving(true);
    try {
      const breakdown: string[] = [
        `[Final Settlement ${MONTHS[month - 1]} ${year}]`,
        `Resign: ${format(resignDate, "dd MMM yyyy")}`,
        `Sisa cuti ${remainingLeaveDays} hari dipakai sbg hari kerja s/d tgl resign (tidak diuangkan)`,
        `Pesangon/uang pisah: ${formatRp(pesangonAmount)}`,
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
        notes: mergedNotes,
        status: "pending",
        created_by: user?.id ?? null,
      };

      if ((existing as any)?.id) {
        const { error } = await supabase.from("final_settlements" as any).update(payload).eq("id", (existing as any).id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("final_settlements" as any).insert(payload);
        if (error) throw error;
      }

      if (endingContract && compRecommendation && compCtx && comp.enabled) {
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
            Sisa cuti <b>tidak diuangkan</b> — dipakai sebagai hari kerja s/d tanggal resign.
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

            <Alert><Info className="h-4 w-4" /><AlertDescription>PPh 21 atas pesangon dihitung terpisah (tarif khusus), konfirmasikan ke konsultan pajak sebelum dibayarkan.</AlertDescription></Alert>
            <div className="space-y-2">
              <Label htmlFor="last-work-date">Tanggal terakhir masuk kerja sebelum cuti</Label>
              <Input id="last-work-date" type="date" max={employee.resign_date || undefined} value={lastWorkDate} onChange={e => setLastWorkDate(e.target.value)} />
              <p className="text-xs text-muted-foreground">Harus ada persetujuan tertulis karyawan bahwa cuti diambil sebelum tanggal resign.</p>
              {availableLeaveDays !== null && <p className="text-sm">Hari kerja tersedia setelah tanggal terakhir masuk: {availableLeaveDays} hari.</p>}
              {leaveShortfall && leaveShortfall.days > 0 && <Alert><AlertDescription>Sisa cuti {leaveShortfall.days} hari belum tertampung sebelum tanggal resign; selisihnya perlu dibayar tunai (upah per hari = (gaji pokok + tunjangan tetap) / {leaveDivisor}). Nominal catatan: <strong>{formatRp(leaveShortfall.amount)}</strong>. Tidak ditambahkan ke pembayaran otomatis.</AlertDescription></Alert>}
            </div>
            <Separator />

            {/* Pesangon */}
            <div className="space-y-1">
              <Label>Pesangon / Uang pisah (UU 6/2023 + PP 35/2021)</Label>
              <Input
                type="number" min={0}
                value={pesangonAmount}
                onChange={(e) => setPesangonAmount(Math.max(0, Number(e.target.value) || 0))}
              />
              <p className="text-xs text-muted-foreground">Isi sesuai perhitungan HR (kosongkan = 0 bila tidak ada).</p>
            </div>

            {endingContract && compRecommendation && compCtx && (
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
              <div className="flex justify-between"><span>Pesangon / uang pisah</span><span>{formatRp(pesangonAmount)}</span></div>
              <div className="flex justify-between font-medium"><span>Total Bonus (bonus_lainnya)</span><span>{formatRp(totalBonus)}</span></div>
              <div className="flex justify-between text-destructive"><span>Pelunasan pinjaman</span><span>− {formatRp(totalDeduction)}</span></div>
              <Separator className="my-1" />
              <div className="flex justify-between font-semibold text-base"><span>Net Final Settlement</span><span>{formatRp(netSettlement)}</span></div>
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
          <Button onClick={handleSave} disabled={saving || loading || !resignDate}>
            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Simpan ke Payroll Override
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default FinalSettlementDialog;
