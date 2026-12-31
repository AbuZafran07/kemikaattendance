import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";
import type { LeaveEligibility } from "@/lib/leaveEligibility";

/** Ringkasan pilihan sesuai hak + alasan jenis yang belum tersedia (di bawah dropdown jenis). */
export function LeaveEligibilityNotice({ eligibility }: { eligibility: LeaveEligibility }) {
  const { t } = useTranslation();
  const dateLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      {eligibility.allowed.length > 0 && (
        <p>{t("leaveEligibility.summary", { types: eligibility.allowed.map((type) => t(`leaveEligibility.types.${type}`)).join(", ") })}</p>
      )}
      {eligibility.infos.map((info) => (
        <p key={info.key} className="flex items-start gap-1">
          <Info className="mt-0.5 h-3 w-3 shrink-0" />
          <span>{t(`leaveEligibility.info.${info.key}`, info.key === "annualNotYet" ? { date: dateLabel(info.values.date) } : info.values)}</span>
        </p>
      ))}
    </div>
  );
}

export default LeaveEligibilityNotice;
