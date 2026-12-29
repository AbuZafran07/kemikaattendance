import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { compensationNeedsReason, type PkwtCompensation } from "@/lib/contractExtension";

export interface PkwtCompensationValue {
  enabled: boolean;
  amount: number;
  reason: string;
  month: number;
  year: number;
}

interface Props {
  idPrefix: string;
  contractLabel: string;
  recommendation: PkwtCompensation;
  eligible: boolean;
  monthlyWage: number;
  multiplier: number | null;
  value: PkwtCompensationValue;
  onChange: (next: PkwtCompensationValue) => void;
  /** Sembunyikan centang (mis. Final Settlement yang selalu mencatat). */
  alwaysEnabled?: boolean;
  hint?: string;
}

export const formatRupiah = (n: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n || 0);

const MONTH_COUNT = 12;

/** Rekomendasi kompensasi PKWT yang bisa dikoreksi HR (wajib alasan) + periode payroll pembayaran. */
export const PkwtCompensationFields = ({
  idPrefix, contractLabel, recommendation, eligible, monthlyWage, multiplier, value, onChange, alwaysEnabled, hint,
}: Props) => {
  const { t, i18n } = useTranslation();
  const needsReason = compensationNeedsReason(recommendation.amount, value.amount);
  const monthName = (m: number) => new Date(2000, m - 1, 1).toLocaleDateString(i18n.language === "en" ? "en-US" : "id-ID", { month: "long" });
  const years = [value.year - 1, value.year, value.year + 1];

  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <div className="space-y-0.5">
        <p className="text-sm font-semibold">{t("contract.compensation.title")}</p>
        <p className="text-xs text-muted-foreground">{contractLabel}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>

      {!alwaysEnabled && (
        <label className="flex items-center gap-2 text-sm" htmlFor={`${idPrefix}-enabled`}>
          <Checkbox
            id={`${idPrefix}-enabled`}
            checked={value.enabled}
            onCheckedChange={(c) => onChange({ ...value, enabled: c === true })}
          />
          {t("contract.compensation.enable")}
        </label>
      )}

      {(alwaysEnabled || value.enabled) && (
        <>
          {multiplier == null ? (
            <p className="text-xs text-destructive">{t("contract.compensation.multiplierMissing")}</p>
          ) : !eligible ? (
            <p className="text-xs text-muted-foreground">{t("contract.compensation.notEligible")}</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t("contract.compensation.formula", {
                months: recommendation.months,
                multiplier,
                wage: formatRupiah(monthlyWage),
              })}
            </p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>{t("contract.compensation.recommended")}</Label>
              <p className="h-10 flex items-center text-sm font-medium">{formatRupiah(recommendation.amount)}</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${idPrefix}-amount`}>{t("contract.compensation.amount")}</Label>
              <Input
                id={`${idPrefix}-amount`}
                type="number"
                min={0}
                value={value.amount}
                onChange={(e) => onChange({ ...value, amount: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
              />
            </div>
          </div>

          {needsReason && (
            <div className="space-y-1">
              <Label htmlFor={`${idPrefix}-reason`}>{t("contract.compensation.reason")}</Label>
              <Textarea
                id={`${idPrefix}-reason`}
                rows={2}
                value={value.reason}
                placeholder={t("contract.compensation.reasonPlaceholder")}
                onChange={(e) => onChange({ ...value, reason: e.target.value })}
              />
            </div>
          )}

          <div className="space-y-1">
            <Label>{t("contract.compensation.period")}</Label>
            <div className="grid grid-cols-2 gap-2">
              <Select value={String(value.month)} onValueChange={(v) => onChange({ ...value, month: Number(v) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Array.from({ length: MONTH_COUNT }, (_, i) => i + 1).map((m) => (
                    <SelectItem key={m} value={String(m)}>{monthName(m)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={String(value.year)} onValueChange={(v) => onChange({ ...value, year: Number(v) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t("contract.compensation.note")}</p>
        </>
      )}
    </div>
  );
};

/** Nilai siap kirim ke RPC, atau pesan error validasi. */
export function compensationSubmitError(value: PkwtCompensationValue, recommended: number): string | null {
  if (!value.enabled) return null;
  if (compensationNeedsReason(recommended, value.amount) && !value.reason.trim()) return "contract.errors.compensationReasonRequired";
  return null;
}

export default PkwtCompensationFields;
