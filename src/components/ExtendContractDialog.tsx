import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Loader2, FileUp } from "lucide-react";
import {
  CONTRACT_DURATION_OPTIONS,
  addDays,
  computePkwtCompensation,
  countCompletedMonths,
  countPkwtMonths,
  getContractEndDateForDuration,
  getExtensionStartDate,
  isValidIsoDate,
  mustBecomePermanent,
  translateContractRpcError,
  validateContractExtension,
  type ContractExtensionMode,
  type ContractMessage,
  type PkwtLimits,
} from "@/lib/contractExtension";
import {
  loadContractStarts,
  loadPkwtCompensationContext,
  loadPkwtLimits,
  todayWib,
  type PkwtCompensationContext,
} from "@/lib/contractPolicyData";
import { getPolicyParameter } from "@/lib/policyParameterData";
import { addWorkingDays, type Holiday } from "@/lib/holidays";
import {
  PkwtCompensationFields,
  compensationSubmitError,
  formatRupiah,
  type PkwtCompensationValue,
} from "@/components/PkwtCompensationFields";

const MAX_PDF_BYTES = 5 * 1024 * 1024;

export interface ExtendContractEmployee {
  id: string;
  full_name: string;
  join_date?: string | null;
  contract_number?: string | null;
  contract_type?: string | null;
  contract_start_date?: string | null;
  contract_end_date?: string | null;
}

interface ExtendContractDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee: ExtendContractEmployee | null;
  onSuccess?: () => void;
}

const todayIso = todayWib;

const formatDate = (value: string | null | undefined) =>
  isValidIsoDate(value)
    ? new Date(`${value}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })
    : "—";

const levelStyles = {
  safe: "border-green-300 bg-green-50 text-green-800 dark:border-green-800 dark:bg-green-950/40 dark:text-green-300",
  warning: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  exceeded: "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300",
} as const;

export const ExtendContractDialog = ({ open, onOpenChange, employee, onSuccess }: ExtendContractDialogProps) => {
  const { profile } = useAuth();
  const { t } = useTranslation();
  const msg = (m: ContractMessage) => t(m.key, m.values);
  const [limits, setLimits] = useState<PkwtLimits | null>(null);
  const [knownStarts, setKnownStarts] = useState<string[]>([]);
  const [compCtx, setCompCtx] = useState<PkwtCompensationContext | null>(null);
  const [comp, setComp] = useState<PkwtCompensationValue>({ enabled: true, amount: 0, reason: "", month: 1, year: 2000 });
  const [disnakerDone, setDisnakerDone] = useState(false);
  const [disnakerDate, setDisnakerDate] = useState("");
  const [disnakerDays, setDisnakerDays] = useState<number | null>(null);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [mode, setMode] = useState<ContractExtensionMode>("extend");
  const [contractNumber, setContractNumber] = useState("");
  const [numberEdited, setNumberEdited] = useState(false);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const previousEnd = employee?.contract_end_date ?? null;
  const autoStart = getExtensionStartDate(previousEnd);
  const joinDate = isValidIsoDate(employee?.join_date) ? employee!.join_date! : null;

  // Reset form setiap kali dialog dibuka untuk karyawan tertentu.
  useEffect(() => {
    if (!open || !employee) return;
    setMode("extend");
    setContractNumber("");
    setNumberEdited(false);
    setStartDate(autoStart ?? todayIso());
    setEndDate("");
    setNotes("");
    setFile(null);
    setDisnakerDone(false);
    setDisnakerDate(todayIso());
    if (fileInputRef.current) fileInputRef.current.value = "";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, employee?.id]);

  // Batas PKWT, riwayat kontrak, batas Disnaker & libur (untuk tanggal batas pencatatan).
  useEffect(() => {
    if (!open || !employee) return;
    let cancelled = false;
    const today = todayIso();
    Promise.all([
      loadPkwtLimits(today).catch(() => null),
      loadContractStarts(employee.id).catch(() => [] as string[]),
      getPolicyParameter<number>("contract.disnaker_deadline_working_days", today).catch(() => null),
      supabase.from("system_settings").select("value").eq("key", "overtime_policy").maybeSingle(),
    ]).then(([lim, starts, days, hol]) => {
      if (cancelled) return;
      setLimits(lim);
      setKnownStarts(starts);
      setDisnakerDays(typeof days === "number" ? days : null);
      setHolidays(((hol.data?.value as { holidays?: Holiday[] } | null)?.holidays ?? []) as Holiday[]);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, employee?.id]);

  // Usulan nomor kontrak (hanya mode perpanjang, selama belum diedit user).
  useEffect(() => {
    if (!open || mode !== "extend" || numberEdited) return;
    const basis = isValidIsoDate(startDate) ? startDate : todayIso();
    let cancelled = false;
    supabase.rpc("suggest_contract_number", { p_date: basis }).then(({ data, error }) => {
      if (cancelled || error || typeof data !== "string") return;
      setContractNumber(data);
    });
    return () => {
      cancelled = true;
    };
  }, [open, mode, startDate, numberEdited]);

  const handleModeChange = (value: string) => {
    if (value !== "extend" && value !== "permanent") return;
    setMode(value);
    setNumberEdited(false);
    setContractNumber("");
    if (value === "extend") setStartDate(autoStart ?? startDate);
  };

  // Kontrak PKWT yang berakhir (dasar kompensasi). Mode pengangkatan: berakhir sehari sebelum tanggal mulai tetap.
  const endingContract = useMemo(() => {
    if (employee?.contract_type !== "contract") return null;
    const start = employee.contract_start_date;
    const end = employee.contract_end_date;
    if (!isValidIsoDate(start) || !isValidIsoDate(end)) return null;
    const cut = mode === "permanent" && isValidIsoDate(startDate) && addDays(startDate, -1) < end ? addDays(startDate, -1) : end;
    return cut >= start ? { start, end: cut } : null;
  }, [employee?.contract_type, employee?.contract_start_date, employee?.contract_end_date, mode, startDate]);

  useEffect(() => {
    if (!open || !employee || !endingContract) {
      setCompCtx(null);
      return;
    }
    let cancelled = false;
    loadPkwtCompensationContext(employee.id, endingContract.end)
      .then((ctx) => {
        if (cancelled) return;
        setCompCtx(ctx);
        const rec = computePkwtCompensation(endingContract.start, endingContract.end, ctx.monthlyWage, ctx.multiplier ?? 0);
        setComp({ enabled: true, amount: rec.amount, reason: "", month: ctx.period.month, year: ctx.period.year });
      })
      .catch(() => {
        if (!cancelled) setCompCtx(null);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, employee?.id, endingContract]);

  const recommendation = endingContract && compCtx
    ? computePkwtCompensation(endingContract.start, endingContract.end, compCtx.monthlyWage, compCtx.multiplier ?? 0)
    : null;

  const pkwtSoFar = useMemo(() => {
    if (!joinDate) return null;
    const until = isValidIsoDate(previousEnd) ? previousEnd : todayIso();
    return until >= joinDate ? countPkwtMonths(joinDate, until) : null;
  }, [joinDate, previousEnd]);

  const validation = validateContractExtension({
    mode,
    joinDate,
    previousEndDate: previousEnd,
    contractNumber,
    startDate: startDate || null,
    endDate: mode === "extend" ? endDate || null : null,
    limits,
    knownContractStarts: [...knownStarts, employee?.contract_type === "contract" ? employee.contract_start_date : null],
  });

  const level = validation.level;
  const exceeded = mode === "extend" && mustBecomePermanent(validation);
  const compensationError = recommendation ? compensationSubmitError(comp, recommendation.amount) : null;
  const disnakerDue = disnakerDays != null && isValidIsoDate(todayIso()) ? addWorkingDays(todayIso(), disnakerDays, holidays) : null;
  const canSubmit = validation.canSubmit && !compensationError && (!disnakerDone || isValidIsoDate(disnakerDate));

  const applyDuration = (months: number) => {
    if (!isValidIsoDate(startDate)) {
      toast.error("Isi tanggal mulai terlebih dahulu");
      return;
    }
    setEndDate(getContractEndDateForDuration(startDate, months));
  };

  const handleFileChange = (picked: File | null) => {
    if (!picked) {
      setFile(null);
      return;
    }
    if (picked.type !== "application/pdf" && !picked.name.toLowerCase().endsWith(".pdf")) {
      toast.error("File kontrak harus berformat PDF");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (picked.size > MAX_PDF_BYTES) {
      toast.error("Ukuran file maksimal 5 MB");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setFile(picked);
  };

  const uploadContractPdf = async (title: string, issued: string, expiry: string | null) => {
    if (!file || !employee) return;
    const path = `${employee.id}/${Date.now()}-${crypto.randomUUID()}.pdf`;
    const { error: upErr } = await supabase.storage
      .from("employee-documents")
      .upload(path, file, { contentType: "application/pdf", upsert: false });
    if (upErr) throw upErr;
    const { error: insErr } = await supabase.from("employee_documents").insert({
      user_id: employee.id,
      category: "Kontrak Kerja",
      title,
      file_path: path,
      file_size: file.size,
      mime_type: "application/pdf",
      issued_date: issued,
      expiry_date: expiry,
      notes: notes.trim() || null,
      uploaded_by: profile?.id,
    });
    if (insErr) {
      await supabase.storage.from("employee-documents").remove([path]);
      throw insErr;
    }
  };

  const handleSubmit = async () => {
    if (!employee || !canSubmit) return;
    setSaving(true);
    try {
      const withComp = !!(recommendation && compCtx && comp.enabled);
      const { error } = await supabase.rpc("extend_employee_contract", {
        p_employee_id: employee.id,
        p_mode: mode,
        p_contract_number: contractNumber.trim(),
        p_start_date: startDate,
        p_end_date: (mode === "extend" ? endDate : null) as string,
        p_notes: notes.trim(),
        p_disnaker_registered_date: mode === "extend" && disnakerDone ? disnakerDate : undefined,
        ...(withComp
          ? {
              p_compensation_wage: compCtx!.monthlyWage,
              p_compensation_recommended: recommendation!.amount,
              p_compensation_amount: comp.amount,
              p_compensation_reason: comp.reason.trim(),
              p_compensation_month: comp.month,
              p_compensation_year: comp.year,
            }
          : {}),
      });
      if (error) {
        toast.error(msg(translateContractRpcError(error.message)));
        return;
      }
      if (withComp && comp.amount > 0) {
        toast.info(t("contract.compensation.recorded", { amount: formatRupiah(comp.amount), period: `${comp.month}/${comp.year}` }));
      }

      const title = contractNumber.trim() || (mode === "permanent" ? "SK Pengangkatan Karyawan Tetap" : "Kontrak Kerja");
      try {
        await uploadContractPdf(title, startDate, mode === "extend" ? endDate : null);
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        toast.warning(`Kontrak tersimpan, tetapi upload PDF gagal: ${reason}. Upload ulang lewat tab Dokumen.`);
      }

      toast.success(
        mode === "extend"
          ? `Kontrak ${employee.full_name} diperpanjang sampai ${formatDate(endDate)}`
          : `${employee.full_name} diangkat menjadi karyawan tetap`,
      );
      onOpenChange(false);
      onSuccess?.();
    } finally {
      setSaving(false);
    }
  };

  if (!employee) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Perpanjang kontrak</DialogTitle>
          <DialogDescription>{employee.full_name}</DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm space-y-1">
          <p className="text-xs font-semibold uppercase text-muted-foreground">Kontrak saat ini</p>
          <div className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1">
            <span className="text-muted-foreground">Nomor</span>
            <span className="font-medium">{employee.contract_number || "—"}</span>
            <span className="text-muted-foreground">Periode</span>
            <span className="font-medium">
              {formatDate(employee.contract_start_date)} – {formatDate(employee.contract_end_date)}
            </span>
            <span className="text-muted-foreground">Masa PKWT</span>
            <span className="font-medium">
              {pkwtSoFar != null ? `${pkwtSoFar} bulan sejak ${formatDate(joinDate)}` : "—"}
            </span>
          </div>
        </div>

        <ToggleGroup
          type="single"
          value={mode}
          onValueChange={handleModeChange}
          className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
        >
          <ToggleGroupItem value="extend" className="data-[state=on]:bg-background data-[state=on]:shadow-sm">
            Perpanjang PKWT
          </ToggleGroupItem>
          <ToggleGroupItem value="permanent" className="data-[state=on]:bg-background data-[state=on]:shadow-sm">
            Angkat jadi karyawan tetap
          </ToggleGroupItem>
        </ToggleGroup>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="contract-number">
              {mode === "extend" ? "Nomor kontrak baru" : "Nomor SK pengangkatan (opsional)"}
            </Label>
            <Input
              id="contract-number"
              value={contractNumber}
              onChange={(e) => {
                setContractNumber(e.target.value);
                setNumberEdited(true);
              }}
              placeholder={mode === "extend" ? "PKWT/001/HRD/I/2026" : "Kosongkan untuk memakai nomor lama"}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="contract-start">Tanggal mulai</Label>
            <Input
              id="contract-start"
              type="date"
              value={startDate}
              readOnly={mode === "extend" && !!autoStart}
              className={cn(mode === "extend" && autoStart && "bg-muted cursor-not-allowed")}
              onChange={(e) => setStartDate(e.target.value)}
            />
            {mode === "extend" && autoStart && (
              <p className="text-xs text-muted-foreground">Otomatis 1 hari setelah kontrak lama berakhir.</p>
            )}
          </div>

          {mode === "extend" && (
            <div className="space-y-1.5">
              <Label htmlFor="contract-end">Tanggal berakhir</Label>
              <div className="flex flex-wrap gap-2">
                {CONTRACT_DURATION_OPTIONS.map((m) => (
                  <Button key={m} type="button" variant="outline" size="sm" onClick={() => applyDuration(m)}>
                    {m} bulan
                  </Button>
                ))}
              </div>
              <Input
                id="contract-end"
                type="date"
                value={endDate}
                min={startDate || undefined}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          )}

          {mode === "extend" && validation.totalMonths != null && level && limits && (
            <div className={cn("rounded-lg border p-3 text-sm space-y-1", levelStyles[exceeded ? "exceeded" : level])}>
              <p>{t("contract.limit.summary", { months: validation.totalMonths, max: limits.maxTotalMonths })}</p>
              {validation.extensionNumber != null && validation.extensionNumber > 0 && (
                <p>{t("contract.limit.extension", { n: validation.extensionNumber, max: limits.maxExtensions })}</p>
              )}
              {exceeded && <p className="font-medium">{t("contract.limit.suggestPermanent")}</p>}
            </div>
          )}

          {mode === "extend" && (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <label className="flex items-center gap-2 text-sm" htmlFor="contract-disnaker">
                <Checkbox id="contract-disnaker" checked={disnakerDone} onCheckedChange={(c) => setDisnakerDone(c === true)} />
                {t("contract.disnaker.label")}
              </label>
              {disnakerDays != null && disnakerDue && (
                <p className="text-xs text-muted-foreground">
                  {t("contract.disnaker.hint", { days: disnakerDays, due: formatDate(disnakerDue) })}
                </p>
              )}
              {disnakerDone && (
                <div className="space-y-1">
                  <Label htmlFor="contract-disnaker-date">{t("contract.disnaker.date")}</Label>
                  <Input
                    id="contract-disnaker-date"
                    type="date"
                    max={todayIso()}
                    value={disnakerDate}
                    onChange={(e) => setDisnakerDate(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}

          {endingContract && recommendation && compCtx && (
            <PkwtCompensationFields
              idPrefix="extend-comp"
              contractLabel={t("contract.compensation.contract", {
                number: employee.contract_number || "—",
                start: formatDate(endingContract.start),
                end: formatDate(endingContract.end),
              })}
              recommendation={recommendation}
              eligible={countCompletedMonths(endingContract.start, endingContract.end) >= 1}
              monthlyWage={compCtx.monthlyWage}
              multiplier={compCtx.multiplier}
              value={comp}
              onChange={setComp}
            />
          )}

          <div className="space-y-1.5">
            <Label htmlFor="contract-pdf">Dokumen kontrak PDF (opsional, maks 5 MB)</Label>
            <div className="flex items-center gap-2">
              <Input
                id="contract-pdf"
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
              />
              <FileUp className="h-4 w-4 shrink-0 text-muted-foreground" />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="contract-notes">Catatan</Label>
            <Textarea
              id="contract-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Mis. hasil evaluasi kinerja, persetujuan atasan"
            />
          </div>

          {!exceeded && (validation.errors.length > 0 || compensationError) && (startDate || endDate) && (
            <ul className="text-xs text-destructive list-disc pl-4 space-y-0.5">
              {validation.errors.map((e) => (
                <li key={e.key}>{msg(e)}</li>
              ))}
              {compensationError && <li>{t(compensationError)}</li>}
            </ul>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Batal
          </Button>
          <Button onClick={handleSubmit} disabled={saving || !canSubmit} className="h-auto whitespace-normal">
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {mode === "extend"
              ? exceeded
                ? t("contract.limit.suggestPermanent")
                : "Simpan perpanjangan"
              : "Simpan pengangkatan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ExtendContractDialog;
