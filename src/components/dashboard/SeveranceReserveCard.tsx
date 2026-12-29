import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { PiggyBank } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { todayWib } from "@/lib/contractPolicyData";
import { loadSeveranceReserve } from "@/lib/severanceReserveData";

const idr = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);

/** Total cadangan pesangon & UPMK (dasar default) untuk dashboard HR. Tidak tampil bila parameter belum diisi. */
export default function SeveranceReserveCard() {
  const { t } = useTranslation();
  const [summary, setSummary] = useState<{ total: number; count: number; asOf: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadSeveranceReserve(todayWib())
      .then((r) => { if (!cancelled && !r.missing) setSummary({ total: r.totals.total, count: r.rows.length, asOf: r.asOf }); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  if (!summary) return null;
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
        <div>
          <CardDescription>{t("severanceReserve.dashboardTitle")}</CardDescription>
          <CardTitle className="text-2xl">{idr(summary.total)}</CardTitle>
        </div>
        <PiggyBank className="h-5 w-5 text-muted-foreground" />
      </CardHeader>
      <CardContent className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{t("severanceReserve.dashboardDesc", { count: summary.count, date: new Date(`${summary.asOf}T00:00:00`).toLocaleDateString("id-ID") })}</span>
        <Link to="/dashboard/reports/severance-reserve" className="text-primary hover:underline">{t("severanceReserve.dashboardLink")}</Link>
      </CardContent>
    </Card>
  );
}
