import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { supabase } from "@/integrations/supabase/client";
import { getCutoffPeriodBounds } from "@/lib/tenureCalculation";
import { getPayrollPeriodEndDate } from "@/lib/policyParameters";
import { loadCutoffDay, loadPolicyEffectiveConfig } from "@/lib/policyParameterData";
import { isFixedAttendanceAllowanceActive } from "@/lib/fixedAttendanceAllowance";
import { getAdminUserIds, excludeAdminAccounts } from "@/lib/adminAccounts";
import { lastCountableDateWib, loadPeriodAbsence } from "@/lib/absenceData";
import type { Holiday } from "@/lib/holidays";

interface Row {
  id: string;
  name: string;
  departemen: string;
  absentDates: string[];
  unpaidDays: number;
  unpaidHours: number;
}

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "inactive" }
  | { status: "ready"; rows: Row[]; start: string; end: string; until: string };

/**
 * Pratinjau "Daftar mangkir periode ini" sebelum generate payroll. HR mengoreksi dengan membuat
 * pengajuan (cuti/izin/sakit/lupa absen) untuk karyawan, lalu generate ulang.
 */
export function AbsencePreviewDialog({ open, onOpenChange, month, year }: {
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
      const cfg = await loadPolicyEffectiveConfig();
      if (!isFixedAttendanceAllowanceActive(getPayrollPeriodEndDate(year, month, cutoffDay), cfg.pp2027_effective_from)) {
        if (!cancelled) setState({ status: "inactive" });
        return;
      }
      const [{ data: emps, error }, { data: settings }, adminIds] = await Promise.all([
        supabase.from("profiles").select("id, full_name, departemen, join_date, resign_date")
          .or(`status.eq.Active,and(status.eq.Resigned,resign_date.gte.${start})`),
        supabase.from("system_settings").select("value").eq("key", "overtime_policy").maybeSingle(),
        getAdminUserIds(),
      ]);
      if (error) throw error;
      const employees = excludeAdminAccounts(emps ?? [], adminIds, (e) => e.id);
      const holidays = ((settings?.value as { holidays?: Holiday[] } | null)?.holidays) ?? [];
      const until = lastCountableDateWib();
      const absence = await loadPeriodAbsence(employees, start, end, holidays, until);
      const rows: Row[] = employees
        .map((e) => {
          const a = absence.get(e.id);
          return {
            id: e.id, name: e.full_name, departemen: e.departemen ?? "-",
            absentDates: a?.absentDates ?? [], unpaidDays: a?.unpaid.days ?? 0, unpaidHours: a?.unpaid.hours ?? 0,
          };
        })
        .filter((r) => r.absentDates.length > 0 || r.unpaidDays > 0 || r.unpaidHours > 0)
        .sort((a, b) => b.absentDates.length - a.absentDates.length || a.name.localeCompare(b.name));
      if (!cancelled) setState({ status: "ready", rows, start, end, until });
    })().catch((e: unknown) => {
      if (!cancelled) setState({ status: "error", message: e instanceof Error ? e.message : String(e) });
    });
    return () => { cancelled = true; };
  }, [open, month, year]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("unpaidWage.preview.title")}</DialogTitle>
          <DialogDescription>{t("unpaidWage.preview.description")}</DialogDescription>
        </DialogHeader>
        {state.status === "loading" && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("unpaidWage.preview.loading")}</div>
        )}
        {state.status === "error" && (
          <Alert variant="destructive"><AlertDescription>{state.message}</AlertDescription></Alert>
        )}
        {state.status === "inactive" && (
          <Alert><AlertDescription>{t("unpaidWage.preview.inactive")}</AlertDescription></Alert>
        )}
        {state.status === "ready" && (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">
              {t("unpaidWage.preview.range", { start: state.start, end: state.end < state.until ? state.end : state.until })}
            </p>
            {state.rows.length === 0 ? (
              <p className="text-sm">{t("unpaidWage.preview.empty")}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("unpaidWage.preview.employee")}</TableHead>
                    <TableHead className="text-right">{t("unpaidWage.preview.absentDays")}</TableHead>
                    <TableHead>{t("unpaidWage.preview.dates")}</TableHead>
                    <TableHead className="text-right">{t("unpaidWage.preview.unpaidLeave")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.rows.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <div className="font-medium">{r.name}</div>
                        <div className="text-xs text-muted-foreground">{r.departemen}</div>
                      </TableCell>
                      <TableCell className="text-right">{r.absentDates.length}</TableCell>
                      <TableCell className="text-xs">{r.absentDates.join(", ") || "-"}</TableCell>
                      <TableCell className="text-right text-xs">
                        {r.unpaidDays + r.unpaidHours > 0 ? t("unpaidWage.preview.unpaidValue", { days: r.unpaidDays, hours: r.unpaidHours }) : "-"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <p className="text-xs text-muted-foreground">{t("unpaidWage.preview.howToFix")}</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
