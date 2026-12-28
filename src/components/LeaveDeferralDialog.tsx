import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { parseLeaveDeferralError, validateLeaveDeferral } from "@/lib/leaveDeferral";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employeeId: string;
  fromYear: number;
  remaining: number;
  onDone: () => void;
}

/**
 * Tunda sisa cuti ke tahun berikutnya atas permintaan tertulis Perusahaan (PP Pasal 11 ayat 5).
 * Memo diunggah ke dokumen karyawan, lalu RPC defer_leave_balance memindahkan saldo dan mencatat audit.
 */
export function LeaveDeferralDialog({ open, onOpenChange, employeeId, fromYear, remaining, onDone }: Props) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [days, setDays] = useState("");
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) { setDays(String(remaining)); setReason(""); setFile(null); }
  }, [open, remaining]);

  const problem = validateLeaveDeferral({ days, reason, hasMemo: !!file, remaining });

  const submit = async () => {
    if (problem || !file) return;
    setSaving(true);
    try {
      const ext = file.name.split(".").pop() || "pdf";
      const path = `${employeeId}/${Date.now()}-memo-penundaan-cuti-${fromYear}.${ext}`;
      const { error: upErr } = await supabase.storage.from("employee-documents")
        .upload(path, file, { contentType: file.type, upsert: false });
      if (upErr) throw upErr;
      const { data: auth } = await supabase.auth.getUser();
      await supabase.from("employee_documents").insert({
        user_id: employeeId,
        category: "Lainnya",
        title: t("leaveDeferral.memoTitle", { from: fromYear, to: fromYear + 1 }),
        file_path: path,
        file_size: file.size,
        mime_type: file.type || null,
        uploaded_by: auth.user?.id,
        notes: reason.trim(),
      });
      const { error } = await supabase.rpc("defer_leave_balance", {
        p_user_id: employeeId,
        p_from_year: fromYear,
        p_days: Number(days),
        p_reason: reason.trim(),
        p_memo_path: path,
      });
      if (error) throw error;
      toast({ title: t("leaveDeferral.success", { days, to: fromYear + 1 }) });
      onOpenChange(false);
      onDone();
    } catch (e) {
      const code = parseLeaveDeferralError(e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e));
      toast({ title: t("leaveDeferral.failed"), description: t(`leaveDeferral.errors.${code.code}`, { n: code.remaining }), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("leaveDeferral.title", { from: fromYear, to: fromYear + 1 })}</DialogTitle>
          <DialogDescription>{t("leaveDeferral.description", { remaining })}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="deferral-days">{t("leaveDeferral.days")}</Label>
            <Input id="deferral-days" type="number" min={1} max={remaining} value={days}
              onChange={(e) => setDays(e.target.value)} disabled={saving} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="deferral-reason">{t("leaveDeferral.reason")}</Label>
            <Textarea id="deferral-reason" rows={3} value={reason} placeholder={t("leaveDeferral.reasonPlaceholder")}
              onChange={(e) => setReason(e.target.value)} disabled={saving} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="deferral-memo">{t("leaveDeferral.memo")}</Label>
            <Input id="deferral-memo" type="file" accept=".pdf,.jpg,.jpeg,.png"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)} disabled={saving} />
            <p className="text-xs text-muted-foreground">{t("leaveDeferral.memoHint")}</p>
          </div>
          {problem && (days || reason || file) && (
            <p className="text-xs text-destructive">{t(`leaveDeferral.errors.${problem}`, { n: remaining })}</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>{t("leaveDeferral.cancel")}</Button>
          <Button onClick={submit} disabled={saving || !!problem}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t("leaveDeferral.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
