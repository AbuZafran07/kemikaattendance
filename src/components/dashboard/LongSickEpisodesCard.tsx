import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Stethoscope } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { getAdminUserIds } from "@/lib/adminAccounts";
import { todayWib } from "@/lib/contractPolicyData";
import type { Holiday } from "@/lib/holidays";
import { longSickEpisodes, longSickStatus, parsePaySchedule, type LongSickStatus } from "@/lib/leavePaySchedule";
import { loadLongSickRequests } from "@/lib/leavePayData";
import { getPolicyParameter } from "@/lib/policyParameterData";

type Row = LongSickStatus & { userId: string; name: string };

/**
 * Episode sakit berkepanjangan yang masih berjalan (dashboard HR): bulan ke-n, persen upah, dan
 * peringatan saat mendekati/melewati 12 bulan (dasar PHK sakit berkepanjangan, pesangon 2× / UPMK 2×).
 */
export default function LongSickEpisodesCard() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const today = todayWib();
      const [tiersValue, requests, adminIds, settings] = await Promise.all([
        getPolicyParameter("leave.long_sick_pay_schedule", today),
        loadLongSickRequests(),
        getAdminUserIds(),
        supabase.from("system_settings").select("value").eq("key", "overtime_policy").maybeSingle(),
      ]);
      const tiers = parsePaySchedule(tiersValue);
      if (tiers.length === 0) { if (!cancelled) setRows([]); return; }
      const holidays: Holiday[] = ((settings.data?.value as { holidays?: Holiday[] } | null)?.holidays) ?? [];
      const active: Omit<Row, "name">[] = [];
      for (const [userId, list] of requests) {
        if (adminIds.has(userId)) continue;
        for (const ep of longSickEpisodes(list, holidays)) {
          const s = longSickStatus(ep, today, tiers, holidays);
          if (s) active.push({ ...s, userId });
        }
      }
      const ids = active.map((r) => r.userId);
      const { data: profiles } = ids.length
        ? await supabase.from("profiles").select("id, full_name").in("id", ids)
        : { data: [] as { id: string; full_name: string }[] };
      const names = new Map((profiles ?? []).map((p) => [p.id, p.full_name]));
      if (!cancelled) setRows(active.map((r) => ({ ...r, name: names.get(r.userId) ?? "-" })).sort((a, b) => b.month - a.month));
    })().catch(() => { if (!cancelled) setRows([]); });
    return () => { cancelled = true; };
  }, []);

  if (!rows || rows.length === 0) return null;
  const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("id-ID");
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
        <div>
          <CardTitle className="text-base">{t("longSick.dashboard.title")}</CardTitle>
          <CardDescription>{t("longSick.dashboard.desc")}</CardDescription>
        </div>
        <Stethoscope className="h-5 w-5 text-muted-foreground" />
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {rows.map((r) => (
          <div key={`${r.userId}-${r.start}`} className="flex items-center justify-between gap-2">
            <div>
              <p className="font-medium">{r.name}</p>
              <p className="text-xs text-muted-foreground">{t("longSick.dashboard.since", { date: fmt(r.start) })}</p>
            </div>
            <div className="text-right">
              <p>{t("longSick.dashboard.month", { month: r.month, percent: r.percent })}</p>
              {r.level !== "normal" && (
                <Badge variant={r.level === "exceeded" ? "destructive" : "secondary"}>
                  {t(`longSick.dashboard.${r.level}`, { n: r.thresholdMonth })}
                </Badge>
              )}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
