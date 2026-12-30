import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { formatRupiah } from "@/lib/payrollCalculation";
import { getFineSlipLines, pickFineFields, type FineDetailEntry, type FineSlipFields } from "@/lib/disciplineFine";
import { translateFineError } from "@/lib/disciplineFineErrors";

interface Objection {
  event_date: string;
  event_type: string;
  status: string;
  decision_notes: string | null;
}

const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "short" });

/**
 * Rincian denda disiplin & pengembalian di dialog detail slip.
 * allowObjection: karyawan dapat mengajukan keberatan per kejadian (server memeriksa batas hari kerja).
 */
export function FineDetailSection({ row, allowObjection = false }: { row: FineSlipFields & { id: string }; allowObjection?: boolean }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const lines = getFineSlipLines(row);
  const detail = pickFineFields(row).denda_disiplin_detail as FineDetailEntry[];
  const [objections, setObjections] = useState<Objection[]>([]);
  const [target, setTarget] = useState<FineDetailEntry | null>(null);
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);

  const loadObjections = useCallback(async () => {
    const { data } = await supabase.from("fine_objections")
      .select("event_date, event_type, status, decision_notes").eq("payroll_id", row.id);
    setObjections(data ?? []);
  }, [row.id]);

  useEffect(() => {
    if (detail.length > 0) loadObjections();
  }, [detail.length, loadObjections]);

  if (!lines.deduction && !lines.refund && detail.length === 0) return null;

  const objectionFor = (e: FineDetailEntry) => objections.find((o) => o.event_date === e.date && o.event_type === e.type);

  const submit = async () => {
    if (!target) return;
    setSending(true);
    const { error } = await supabase.rpc("submit_fine_objection", {
      p_payroll_id: row.id, p_event_date: target.date, p_event_type: target.type, p_reason: reason,
    });
    setSending(false);
    if (error) {
      const m = translateFineError(error.message);
      toast({ title: t("disciplineFine.objection.failed"), description: t(m.key, m.values), variant: "destructive" });
      return;
    }
    toast({ title: t("disciplineFine.objection.sent") });
    setTarget(null);
    setReason("");
    loadObjections();
  };

  return (
    <div className="grid grid-cols-2 gap-2 border-b border-border pb-3">
      {lines.refund && <>
        <span className="text-muted-foreground">{t("disciplineFine.refundLine")}</span>
        <span className="text-right text-primary">+{formatRupiah(lines.refund.amount)}</span>
      </>}
      {lines.deduction && <>
        <span className="text-muted-foreground">{t("disciplineFine.deductionLine", { count: detail.filter((d) => d.occurrence != null).length })}</span>
        <span className="text-right text-destructive">-{formatRupiah(lines.deduction.amount)}</span>
      </>}
      {detail.length > 0 && (
        <div className="col-span-2 space-y-1 text-xs">
          {detail.map((e) => {
            const o = objectionFor(e);
            return (
              <div key={`${e.date}-${e.type}`} className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">
                  {fmtDate(e.date)} · {t(`disciplineFine.type.${e.type}`)}
                  {e.excluded && <> · {t(`disciplineFine.excluded.${e.excluded}`)}</>}
                </span>
                <span className="flex items-center gap-2">
                  {e.amount > 0 && <span>{formatRupiah(e.amount)}</span>}
                  {o && <Badge variant="outline" title={o.decision_notes ?? undefined}>{t(`disciplineFine.objection.status.${o.status}`)}</Badge>}
                  {allowObjection && !o && e.amount > 0 && (
                    <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setTarget(e)}>
                      {t("disciplineFine.objection.action")}
                    </Button>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={!!target} onOpenChange={(open) => { if (!open) setTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("disciplineFine.objection.title")}</DialogTitle>
            <DialogDescription>
              {target && `${fmtDate(target.date)} · ${t(`disciplineFine.type.${target.type}`)} · ${formatRupiah(target.amount)}`}
            </DialogDescription>
          </DialogHeader>
          <Textarea value={reason} maxLength={1000} placeholder={t("disciplineFine.objection.placeholder")} onChange={(e) => setReason(e.target.value)} />
          <p className="text-xs text-muted-foreground">{t("disciplineFine.objection.hint")}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)}>{t("common.cancel")}</Button>
            <Button onClick={submit} disabled={sending || reason.trim().length < 10}>{t("disciplineFine.objection.submit")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
