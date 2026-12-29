import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FileText, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { getDisnakerStatus } from "@/lib/contractExtension";
import { todayWib } from "@/lib/contractPolicyData";
import { getPolicyParameter } from "@/lib/policyParameterData";
import { addWorkingDays, type Holiday } from "@/lib/holidays";
import { formatRupiah } from "@/components/PkwtCompensationFields";

interface ContractHistoryProps {
  employeeId: string;
  refreshKey?: number;
}

interface ContractHistoryRecord {
  id: string;
  contract_number: string | null;
  contract_type: string | null;
  start_date: string | null;
  end_date: string | null;
  changes: Record<string, { old: any; new: any }> | null;
  notes: string | null;
  created_at: string;
  created_by: string | null;
  disnaker_registered_date: string | null;
}

interface CompensationRecord {
  id: string;
  contract_history_id: string | null;
  contract_start_date: string;
  amount: number;
  recommended_amount: number;
  reason: string;
  period_month: number;
  period_year: number;
}

const wibDate = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
const disnakerStyles = {
  registered: "border-green-300 text-green-700 dark:border-green-800 dark:text-green-300",
  pending: "border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-300",
  overdue: "border-red-300 text-red-700 dark:border-red-800 dark:text-red-300",
} as const;

const fieldLabel: Record<string, string> = {
  contract_number: "No. Kontrak",
  contract_type: "Tipe Kontrak",
  start_date: "Tgl Mulai",
  end_date: "Tgl Berakhir",
};

const fmt = (v: any) => (v == null || v === "" ? "—" : String(v));

export const ContractHistory = ({ employeeId, refreshKey = 0 }: ContractHistoryProps) => {
  const { t } = useTranslation();
  const [rows, setRows] = useState<ContractHistoryRecord[]>([]);
  const [changerNames, setChangerNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [compensations, setCompensations] = useState<CompensationRecord[]>([]);
  const [disnakerDays, setDisnakerDays] = useState<number | null>(null);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [editDate, setEditDate] = useState("");
  const [reload, setReload] = useState(0);
  const today = todayWib();

  const saveDisnaker = async (id: string) => {
    if (!editDate || editDate > today) {
      toast.error(t("contract.errors.disnakerDateInvalid"));
      return;
    }
    const { error } = await supabase.from("contract_history").update({ disnaker_registered_date: editDate }).eq("id", id);
    if (error) {
      toast.error(t("contract.disnaker.saveFailed"));
      return;
    }
    toast.success(t("contract.disnaker.saved"));
    setEditing(null);
    setReload((n) => n + 1);
  };

  useEffect(() => {
    (async () => {
      setLoading(true);
      const [{ data }, { data: comp }, days, { data: hol }] = await Promise.all([
        supabase.from("contract_history").select("*").eq("employee_id", employeeId).order("created_at", { ascending: false }),
        supabase.from("pkwt_compensations")
          .select("id, contract_history_id, contract_start_date, amount, recommended_amount, reason, period_month, period_year")
          .eq("employee_id", employeeId),
        getPolicyParameter<number>("contract.disnaker_deadline_working_days", todayWib()).catch(() => null),
        supabase.from("system_settings").select("value").eq("key", "overtime_policy").maybeSingle(),
      ]);
      setCompensations((comp ?? []) as CompensationRecord[]);
      setDisnakerDays(typeof days === "number" ? days : null);
      setHolidays(((hol?.value as { holidays?: Holiday[] } | null)?.holidays ?? []) as Holiday[]);
      const records = ((data as any) || []) as ContractHistoryRecord[];
      setRows(records);
      const ids = [...new Set(records.map((r) => r.created_by).filter((id): id is string => !!id))];
      if (ids.length) {
        const { data: people } = await supabase.from("profiles").select("id, full_name").in("id", ids);
        setChangerNames(Object.fromEntries((people || []).map((p) => [p.id, p.full_name])));
      } else {
        setChangerNames({});
      }
      setLoading(false);
    })();
  }, [employeeId, refreshKey, reload]);

  if (loading) return <p className="text-sm text-muted-foreground">Memuat riwayat kontrak...</p>;
  if (rows.length === 0)
    return (
      <div className="text-center py-8 text-muted-foreground">
        <FileText className="h-8 w-8 mx-auto mb-2 opacity-40" />
        <p className="text-sm">Belum ada riwayat perubahan kontrak.</p>
      </div>
    );

  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <div key={r.id} className="border border-border rounded-lg p-3 bg-card">
          <div className="flex items-center justify-between mb-2">
            <div className="text-xs text-muted-foreground">
              {new Date(r.created_at).toLocaleString("id-ID")}
              {" · "}
              {r.created_by ? changerNames[r.created_by] || "Pengguna tidak dikenal" : "Sistem"}
            </div>
            <Badge variant="outline" className="text-[10px]">
              {r.contract_type || "—"}
            </Badge>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs mb-2">
            <div>
              <span className="text-muted-foreground">No: </span>
              <span className="font-medium">{fmt(r.contract_number)}</span>
            </div>
            <div>
              <span className="text-muted-foreground">Periode: </span>
              <span className="font-medium">
                {fmt(r.start_date)} → {fmt(r.end_date)}
              </span>
            </div>
          </div>
          {r.changes && Object.keys(r.changes).length > 0 && (
            <div className="mt-2 pt-2 border-t border-border/50 space-y-1">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase">Perubahan</p>
              {Object.entries(r.changes).map(([field, diff]) => (
                <div key={field} className="text-xs flex flex-wrap gap-1">
                  <span className="font-medium">{fieldLabel[field] || field}:</span>
                  <span className="text-red-600 line-through">{fmt(diff.old)}</span>
                  <span>→</span>
                  <span className="text-green-700 font-medium">{fmt(diff.new)}</span>
                </div>
              ))}
            </div>
          )}
          {r.notes && (
            <p className="text-xs mt-2 pt-2 border-t border-border/50">
              <span className="text-muted-foreground">Catatan: </span>
              <span className="whitespace-pre-wrap">{r.notes}</span>
            </p>
          )}
          {compensations
            .filter((c) => c.contract_history_id === r.id)
            .map((c) => (
              <p key={c.id} className="text-xs mt-2 pt-2 border-t border-border/50">
                {Math.round(c.amount) === Math.round(c.recommended_amount)
                  ? t("contract.compensation.history", { amount: formatRupiah(c.amount), period: `${c.period_month}/${c.period_year}` })
                  : t("contract.compensation.historyCorrected", {
                      amount: formatRupiah(c.amount),
                      recommended: formatRupiah(c.recommended_amount),
                      period: `${c.period_month}/${c.period_year}`,
                      reason: c.reason,
                    })}
              </p>
            ))}
          {r.contract_type === "contract" && (() => {
            const due = disnakerDays != null ? addWorkingDays(wibDate(r.created_at), disnakerDays, holidays) : null;
            if (!due && !r.disnaker_registered_date) return null;
            const status = getDisnakerStatus(r.disnaker_registered_date, due ?? today, today);
            return (
              <div className="mt-2 pt-2 border-t border-border/50 flex flex-wrap items-center gap-2">
                <Badge variant="outline" className={`text-[10px] ${disnakerStyles[status]}`}>
                  {status === "registered" && <CheckCircle2 className="h-3 w-3 mr-1" />}
                  {status === "registered"
                    ? t("contract.disnaker.registered", { date: r.disnaker_registered_date })
                    : t(`contract.disnaker.${status}`, { due })}
                </Badge>
                {status !== "registered" && editing !== r.id && (
                  <Button type="button" size="sm" variant="outline" className="h-7 text-xs"
                    onClick={() => { setEditing(r.id); setEditDate(today); }}>
                    {t("contract.disnaker.markDone")}
                  </Button>
                )}
                {editing === r.id && (
                  <div className="flex items-center gap-2">
                    <Input type="date" className="h-7 w-40 text-xs" max={today} value={editDate}
                      aria-label={t("contract.disnaker.date")} onChange={(e) => setEditDate(e.target.value)} />
                    <Button type="button" size="sm" className="h-7 text-xs" onClick={() => saveDisnaker(r.id)}>
                      {t("contract.disnaker.markDone")}
                    </Button>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      ))}
    </div>
  );
};
