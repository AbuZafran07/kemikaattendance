import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { supabase } from "@/integrations/supabase/client";
import { formatRupiah } from "@/lib/payrollCalculation";
import { getCutoffPeriodBounds } from "@/lib/tenureCalculation";
import { getPayrollPeriodEndDate } from "@/lib/policyParameters";
import { getPolicyParameter, loadCutoffDay } from "@/lib/policyParameterData";
import { getAdminUserIds, excludeAdminAccounts } from "@/lib/adminAccounts";
import { lastCountableDateWib } from "@/lib/absenceData";
import { computeFine, type FineDetailEntry } from "@/lib/disciplineFine";
import { fineSettingsFromValues, loadPeriodFineEvents } from "@/lib/disciplineFineData";

interface Row {
  id: string;
  name: string;
  departemen: string;
  count: number;
  total: number;
  pending: number;
  detail: FineDetailEntry[];
}

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; enabled: boolean; rows: Row[]; start: string; end: string; until: string };

const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "short" });

/**
 * Pratinjau denda per karyawan & per kejadian sebelum generate payroll. HR mengoreksi lewat
 * persetujuan alasan telat, kategori darurat, atau pengajuan lupa absen/izin, lalu generate ulang.
 * Batas total potongan (% upah yang dibayarkan) baru diterapkan saat generate.
 */
export function FinePreviewDialog({ open, onOpenChange, month, year }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  month: number;
  year: number;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setState({ status: "loading" });
    (async () => {
      const cutoffDay = await loadCutoffDay();
      const bounds = getCutoffPeriodBounds(month, year, cutoffDay);
      const start = format(bounds.start, "yyyy-MM-dd");
      const end = format(bounds.end, "yyyy-MM-dd");
      const policyDate = getPayrollPeriodEndDate(year, month, cutoffDay);
      const [enabled, tiers, maxPerPeriod, { data: emps, error }, adminIds] = await Promise.all([
        getPolicyParameter("fine.enabled", policyDate),
        getPolicyParameter("fine.tiers", policyDate),
        getPolicyParameter("fine.max_per_period", policyDate),
        supabase.from("profiles").select("id, full_name, departemen")
          .or(`status.eq.Active,and(status.eq.Resigned,resign_date.gte.${start})`),
        getAdminUserIds(),
      ]);
      if (error) throw error;
      const settings = fineSettingsFromValues({ enabled, tiers, maxPerPeriod, maxPercent: null });
      const employees = excludeAdminAccounts(emps ?? [], adminIds, (e) => e.id);
      const until = lastCountableDateWib();
      const events = await loadPeriodFineEvents(employees, start, end, until);
      const rows: Row[] = employees
        .map((e) => {
          const fine = computeFine(events.get(e.id) ?? [], settings.tiers, settings.maxPerPeriod);
          return {
            id: e.id, name: e.full_name, departemen: e.departemen ?? "-",
            count: fine.count, total: fine.total, detail: fine.detail,
            pending: fine.detail.filter((d) => d.excluded === "alasan_menunggu").length,
          };
        })
        .filter((r) => r.detail.length > 0)
        .sort((a, b) => b.total - a.total || b.count - a.count || a.name.localeCompare(b.name));
      if (!cancelled) setState({ status: "ready", enabled: settings.enabled, rows, start, end, until });
    })().catch((e: unknown) => {
      if (!cancelled) setState({ status: "error", message: e instanceof Error ? e.message : String(e) });
    });
    return () => { cancelled = true; };
  }, [open, month, year]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("disciplineFine.preview.title")}</DialogTitle>
          <DialogDescription>{t("disciplineFine.preview.description")}</DialogDescription>
        </DialogHeader>
        {state.status === "loading" && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("disciplineFine.preview.loading")}</div>
        )}
        {state.status === "error" && (
          <Alert variant="destructive"><AlertDescription>{state.message}</AlertDescription></Alert>
        )}
        {state.status === "ready" && (
          <div className="space-y-3">
            {!state.enabled && <Alert><AlertDescription>{t("disciplineFine.preview.disabled")}</AlertDescription></Alert>}
            <p className="text-xs text-muted-foreground">
              {t("disciplineFine.preview.range", { start: state.start, end: state.end < state.until ? state.end : state.until })}
            </p>
            {state.rows.length === 0 ? (
              <p className="text-sm">{t("disciplineFine.preview.empty")}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("disciplineFine.preview.employee")}</TableHead>
                    <TableHead className="text-right">{t("disciplineFine.preview.count")}</TableHead>
                    <TableHead className="text-right">{t("disciplineFine.preview.total")}</TableHead>
                    <TableHead>{t("disciplineFine.preview.events")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.rows.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="align-top">
                        <div className="font-medium">{r.name}</div>
                        <div className="text-xs text-muted-foreground">{r.departemen}</div>
                        {r.pending > 0 && <div className="text-xs text-amber-700 dark:text-amber-300">{t("disciplineFine.preview.pending", { count: r.pending })}</div>}
                      </TableCell>
                      <TableCell className="text-right align-top">{r.count}</TableCell>
                      <TableCell className="text-right align-top">{formatRupiah(r.total)}</TableCell>
                      <TableCell className="text-xs space-y-0.5">
                        {r.detail.map((d) => (
                          <div key={`${d.date}-${d.type}`} className={d.counted ? "" : "text-muted-foreground"}>
                            {fmtDate(d.date)} · {t(`disciplineFine.type.${d.type}`)}
                            {d.counted ? ` · #${d.occurrence} · ${formatRupiah(d.amount)}` : ` · ${t(`disciplineFine.excluded.${d.excluded}`)}`}
                          </div>
                        ))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <p className="text-xs text-muted-foreground">{t("disciplineFine.preview.howToFix")}</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
