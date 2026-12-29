import { useTranslation } from "react-i18next";
import { formatRupiah } from "@/lib/payrollCalculation";
import { formatPayrollPeriodLabel, getUnpaidWageLines, type UnpaidWageStoredRow } from "@/lib/absence";

/** Baris upah tidak dibayar (mangkir, izin tanpa upah, koreksi) di detail payroll. Kosong untuk payroll 2026. */
export function UnpaidWageDetailLines({ row }: { row: UnpaidWageStoredRow }) {
  const { t } = useTranslation();
  const lines = getUnpaidWageLines(row);
  if (lines.length === 0) return null;
  return (
    <div className="grid grid-cols-2 gap-2 border-b border-border pb-3 rounded p-2">
      <span className="col-span-2 text-xs font-semibold text-muted-foreground mb-1">{t("unpaidWage.sectionTitle")}</span>
      {lines.map((l) => (
        <div key={l.kind} className="contents">
          <span className="text-muted-foreground text-xs">
            {t(`unpaidWage.line.${l.kind}`, { days: l.days, hours: l.hours, period: formatPayrollPeriodLabel(l.period) })}
          </span>
          <span className={`text-right text-xs ${l.amount < 0 ? "text-destructive" : ""}`}>
            {l.amount < 0 ? `-${formatRupiah(-l.amount)}` : formatRupiah(l.amount)}
          </span>
        </div>
      ))}
    </div>
  );
}
