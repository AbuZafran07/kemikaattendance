import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getFixedAttendanceWarning } from "@/lib/fixedAttendanceAllowance";

interface Props {
  id: string;
  value: string;
  onChange: (value: string) => void;
  workType?: string | null;
  departemen?: string | null;
  isAdmin?: boolean;
  className?: string;
}

/** Input Tunjangan Tetap Kehadiran + peringatan non-blokir (hybrid berisi nilai / WFO kosong). */
export function FixedAttendanceField({ id, value, onChange, workType, departemen, isAdmin, className }: Props) {
  const { t } = useTranslation();
  const warning = getFixedAttendanceWarning({ work_type: workType, amount: value, departemen, isAdmin });
  return (
    <div className={className ?? "space-y-2"}>
      <Label htmlFor={id}>{t("fixedAttendance.label")}</Label>
      <Input id={id} type="number" min="0" placeholder="0" value={value} onChange={(e) => onChange(e.target.value)} />
      <p className="text-xs text-muted-foreground">{t("fixedAttendance.hint")}</p>
      {warning && (
        <p className="flex items-start gap-1 text-xs text-warning" role="status">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          {t(warning === "hybrid_has_amount" ? "fixedAttendance.warningHybrid" : "fixedAttendance.warningMissing")}
        </p>
      )}
    </div>
  );
}
