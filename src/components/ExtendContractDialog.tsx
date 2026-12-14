import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Loader2, FileUp } from "lucide-react";
import {
  CONTRACT_DURATION_OPTIONS,
  PKWT_MAX_MONTHS,
  countPkwtMonths,
  getContractEndDateForDuration,
  getExtensionStartDate,
  getPkwtLimitLevel,
  isValidIsoDate,
  translateContractRpcError,
  validateContractExtension,
  type ContractExtensionMode,
} from "@/lib/contractExtension";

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

const todayIso = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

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
    if (fileInputRef.current) fileInputRef.current.value = "";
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
  });

  const level = validation.totalMonths != null ? getPkwtLimitLevel(validation.totalMonths) : null;
  const exceeded = level === "exceeded";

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
    if (!employee || !validation.canSubmit) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc("extend_employee_contract", {
        p_employee_id: employee.id,
        p_mode: mode,
        p_contract_number: contractNumber.trim(),
        p_start_date: startDate,
        p_end_date: (mode === "extend" ? endDate : null) as string,
        p_notes: notes.trim(),
      });
      if (error) {
        toast.error(translateContractRpcError(error.message));
        return;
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

          {mode === "extend" && validation.totalMonths != null && level && (
            <div className={cn("rounded-lg border p-3 text-sm", levelStyles[level])}>
              Total masa PKWT setelah perpanjangan: <strong>{validation.totalMonths} bulan</strong> dari batas{" "}
              {PKWT_MAX_MONTHS} bulan (PP 35/2021)
              {exceeded && (
                <p className="mt-1 font-medium">Batas PKWT terlampaui – pilih Angkat jadi karyawan tetap</p>
              )}
            </div>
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

          {!exceeded && validation.errors.length > 0 && (startDate || endDate) && (
            <ul className="text-xs text-destructive list-disc pl-4 space-y-0.5">
              {validation.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Batal
          </Button>
          <Button onClick={handleSubmit} disabled={saving || !validation.canSubmit} className="h-auto whitespace-normal">
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {mode === "extend"
              ? exceeded
                ? "Batas PKWT terlampaui – pilih Angkat jadi karyawan tetap"
                : "Simpan perpanjangan"
              : "Simpan pengangkatan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ExtendContractDialog;
