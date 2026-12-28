import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { loadPolicyParameterSnapshot } from "@/lib/policyParameterData";
import { getMissingRequiredParameters, getPayrollPeriodEndDate } from "@/lib/policyParameters";

interface PolicyParameterWarningProps {
  month: number;
  year: number;
}

/** Peringatan di halaman Payroll bila parameter wajib untuk periode ini belum ada. */
export const PolicyParameterWarning = ({ month, year }: PolicyParameterWarningProps) => {
  const { t } = useTranslation();
  const [missing, setMissing] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    loadPolicyParameterSnapshot()
      .then((snapshot) => {
        if (cancelled) return;
        const date = getPayrollPeriodEndDate(year, month, snapshot.cutoffDay);
        setMissing(getMissingRequiredParameters(snapshot.definitions, snapshot.versions, date).map((d) => d.key));
      })
      .catch(() => {
        if (!cancelled) setMissing([]);
      });
    return () => {
      cancelled = true;
    };
  }, [month, year]);

  if (missing.length === 0) return null;

  return (
    <Alert className="border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>{t("policyParams.payrollWarning.title")}</AlertTitle>
      <AlertDescription className="space-y-1">
        <p>
          {t("policyParams.payrollWarning.desc", {
            list: missing.map((key) => t(`policyParams.params.${key}.label`)).join(", "),
          })}
        </p>
        <Link to="/dashboard/settings/policy-parameters" className="font-medium underline underline-offset-2">
          {t("policyParams.payrollWarning.link")}
        </Link>
      </AlertDescription>
    </Alert>
  );
};

export default PolicyParameterWarning;
