import { useTranslation } from "react-i18next";
import { Palmtree } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { LongLeaveSummary } from "@/hooks/useLongLeave";

export function LongLeaveCard({ summary }: { summary: LongLeaveSummary | null }) {
  const { t } = useTranslation();
  const ent = summary?.entitlement;
  if (!ent) return null;
  const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
  return (
    <Card className="mb-4">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <Palmtree className="h-4 w-4" /> {t("longLeave.card.title")}
          <Badge variant={ent.status === "expired" || ent.status === "used" ? "secondary" : "default"} className="ml-auto">
            {t(`longLeave.status.${ent.status}`)}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="text-sm space-y-1">
        <p>{t("longLeave.card.remaining", { remaining: summary.remaining, total: ent.days_total })}</p>
        {summary.pendingDays > 0 && (
          <p className="text-xs text-muted-foreground">{t("longLeave.card.pending", { n: summary.pendingDays })}</p>
        )}
        <p className="text-xs text-muted-foreground">
          {t("longLeave.card.window", { from: fmt(ent.eligible_date), until: fmt(ent.expires_date) })}
        </p>
        <p className="text-xs text-muted-foreground">{t("longLeave.card.note")}</p>
      </CardContent>
    </Card>
  );
}

export default LongLeaveCard;
