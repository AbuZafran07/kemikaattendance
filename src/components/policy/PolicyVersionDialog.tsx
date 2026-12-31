import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { PolicyValueEditor } from "@/components/policy/PolicyValueEditor";
import { getAdminUserIds } from "@/lib/adminAccounts";
import { getFullMonthlyWage } from "@/lib/payrollPolicy";
import {
  addDaysIso,
  countEmployeesBelowUmk,
  firstPayrollPeriodOnOrAfter,
  isIsoDate,
  planNewVersion,
  resolvePolicyValue,
  validatePolicyValue,
  type PolicyParameterDefinition,
  type PolicyParameterVersion,
  type WageEmployee,
} from "@/lib/policyParameters";
import { loadPolicyEffectiveConfig, type PolicyParameterSnapshot } from "@/lib/policyParameterData";
import { isFixedAttendanceAllowanceActive, withFixedAttendanceForDate } from "@/lib/fixedAttendanceAllowance";
import { formatPolicyValue, fromDraft, toDraft, type PolicyDraft } from "@/lib/policyValueDraft";
import { usePolicyErrorMessage, usePolicyValueLabels } from "@/components/policy/policyText";
import { useDepartmentJabatan } from "@/hooks/useDepartmentJabatan";
import { OVERTIME_EXEMPT_KEY, addedPositions, exemptWageViolations, noteHasSkNumber, parseExemptPositions } from "@/lib/overtimeEligibility";
import { loadJabatanWageData, type JabatanWageData } from "@/lib/overtimeEligibilityData";

export type PolicyVersionDialogMode = { type: "create" } | { type: "edit"; version: PolicyParameterVersion };

interface PolicyVersionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  definition: PolicyParameterDefinition | null;
  mode: PolicyVersionDialogMode;
  snapshot: PolicyParameterSnapshot;
  onSaved: () => void;
}

const defaultEffectiveFrom = (def: PolicyParameterDefinition, versions: PolicyParameterVersion[]) => {
  const own = versions.filter((v) => v.key === def.key);
  if (own.length === 0 && def.required_from && def.required_from > "2000-01-01") return def.required_from;
  return `${new Date().getFullYear() + 1}-01-01`;
};

export const PolicyVersionDialog = ({ open, onOpenChange, definition, mode, snapshot, onSaved }: PolicyVersionDialogProps) => {
  const { t, i18n } = useTranslation();
  const errorMessage = usePolicyErrorMessage();
  const valueLabels = usePolicyValueLabels();
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [draft, setDraft] = useState<PolicyDraft | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [umkData, setUmkData] = useState<{ employees: WageEmployee[]; adminIds: Set<string>; fixedAttendanceFrom: string | null } | null>(null);

  // Isi awal form setiap kali dialog dibuka.
  useEffect(() => {
    if (!open || !definition) return;
    if (mode.type === "edit") {
      setEffectiveFrom(mode.version.effective_from);
      setDraft(toDraft(definition.value_kind, mode.version.value));
      setNote(mode.version.note);
    } else {
      const from = defaultEffectiveFrom(definition, snapshot.versions);
      setEffectiveFrom(from);
      setDraft(toDraft(definition.value_kind, resolvePolicyValue(snapshot.versions, definition.key, addDaysIso(from, -1))));
      setNote("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, definition?.key, mode.type === "edit" ? mode.version.id : "create"]);

  // Data karyawan untuk pratinjau dampak UMK (akun super admin dikecualikan).
  useEffect(() => {
    if (!open || definition?.value_kind !== "region_amounts" || umkData) return;
    let cancelled = false;
    Promise.all([
      supabase
        .from("profiles")
        .select("id, full_name, basic_salary, tunjangan_jabatan, tunjangan_operasional, tunjangan_kehadiran_tetap")
        .eq("status", "Active"),
      getAdminUserIds(),
      loadPolicyEffectiveConfig().then((c) => c.pp2027_effective_from).catch(() => null),
    ])
      .then(([{ data }, adminIds, fixedAttendanceFrom]) => {
        if (!cancelled) setUmkData({ employees: (data ?? []) as WageEmployee[], adminIds, fixedAttendanceFrom });
      })
      .catch(() => {
        if (!cancelled) setUmkData({ employees: [], adminIds: new Set(), fixedAttendanceFrom: null });
      });
    return () => {
      cancelled = true;
    };
  }, [open, definition?.value_kind, umkData]);

  // Jabatan tanpa upah lembur: pilihan dari daftar jabatan (bukan teks bebas) + data upah untuk cek PP 35/2021 Pasal 27.
  const isExemptPositions = definition?.key === OVERTIME_EXEMPT_KEY;
  const { jabatanOptions } = useDepartmentJabatan();
  const [jabatanData, setJabatanData] = useState<JabatanWageData | null>(null);
  useEffect(() => {
    if (!open || !isExemptPositions || jabatanData) return;
    let cancelled = false;
    loadJabatanWageData()
      .then((d) => { if (!cancelled) setJabatanData(d); })
      .catch(() => { if (!cancelled) setJabatanData({ jabatanInUse: [], rows: [] }); });
    return () => { cancelled = true; };
  }, [open, isExemptPositions, jabatanData]);

  const value = draft ? fromDraft(draft) : null;
  const validationError = definition && draft ? validatePolicyValue(definition, value) : null;

  const plan = useMemo(() => {
    if (!definition || mode.type !== "create") return null;
    return planNewVersion(snapshot.versions, definition.key, effectiveFrom, snapshot.finalizedPeriodEnds);
  }, [definition, mode.type, snapshot, effectiveFrom]);

  if (!definition || !draft) return null;

  const fmt = (v: unknown) => formatPolicyValue(definition.value_kind, v, valueLabels);
  const previousValue =
    mode.type === "edit"
      ? mode.version.value
      : isIsoDate(effectiveFrom)
        ? resolvePolicyValue(snapshot.versions, definition.key, addDaysIso(effectiveFrom, -1))
        : null;
  const firstPeriod = isIsoDate(effectiveFrom) ? firstPayrollPeriodOnOrAfter(effectiveFrom, snapshot.cutoffDay) : null;
  const umkImpact =
    definition.value_kind === "region_amounts" && !validationError && umkData
      ? countEmployeesBelowUmk(umkData.employees, value as Record<string, number>, umkData.adminIds, (emp) =>
          // Tunjangan Tetap Kehadiran ikut upah bila sudah berlaku pada tanggal mulai UMK.
          getFullMonthlyWage(withFixedAttendanceForDate(emp, isFixedAttendanceAllowanceActive(effectiveFrom, umkData.fixedAttendanceFrom)), "basic_plus_fixed"),
        )
      : null;

  const noteMissing = !note.trim();
  const planError = plan?.error ?? null;
  const exemptOptions = isExemptPositions
    ? [...new Set([...jabatanOptions, ...(jabatanData?.jabatanInUse ?? []), ...(draft.kind === "string_list" ? draft.values : [])])].sort()
    : null;
  const newlyExempt = isExemptPositions && !validationError ? addedPositions(previousValue, value) : [];
  const skMissing = newlyExempt.length > 0 && !noteHasSkNumber(note);
  const exemptWageIssues = isExemptPositions && !validationError && jabatanData
    ? exemptWageViolations(jabatanData.rows, parseExemptPositions(value))
    : [];
  const canSave = !saving && !validationError && !noteMissing && !skMissing && !planError && isIsoDate(effectiveFrom);

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const { error } =
        mode.type === "create"
          ? await supabase.rpc("policy_parameter_create_version", {
              p_key: definition.key,
              p_value: value as Json,
              p_effective_from: effectiveFrom,
              p_note: note.trim(),
            })
          : await supabase.rpc("policy_parameter_update_version", {
              p_id: mode.version.id,
              p_value: value as Json,
              p_note: note.trim(),
            });
      if (error) {
        toast.error(errorMessage(error.message));
        return;
      }
      toast.success(t("policyParams.saved"));
      onOpenChange(false);
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{mode.type === "create" ? t("policyParams.newVersion") : t("policyParams.editVersion")}</DialogTitle>
          <DialogDescription>{t(`policyParams.params.${definition.key}.label`)}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="policy-effective-from">{t("policyParams.effectiveFrom")}</Label>
            <Input
              id="policy-effective-from"
              type="date"
              value={effectiveFrom}
              disabled={mode.type === "edit"}
              onChange={(e) => setEffectiveFrom(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label>{t(`policyParams.params.${definition.key}.label`)}</Label>
            <PolicyValueEditor
              draft={draft}
              onChange={setDraft}
              allowedValues={exemptOptions ?? definition.allowed_values}
              disabled={saving}
            />
            {validationError && <p className="text-xs text-destructive">{t(`policyParams.errors.${validationError}`)}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="policy-note">{t("policyParams.note")}</Label>
            <Textarea
              id="policy-note"
              rows={2}
              value={note}
              placeholder={t("policyParams.notePlaceholder")}
              onChange={(e) => setNote(e.target.value)}
            />
            {noteMissing && <p className="text-xs text-muted-foreground">{t("policyParams.noteRequired")}</p>}
            {skMissing && (
              <p className="text-xs text-destructive">{t("overtimeExempt.skRequired", { positions: newlyExempt.join(", ") })}</p>
            )}
          </div>

          <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm space-y-1">
            <p className="text-xs font-semibold uppercase text-muted-foreground">{t("policyParams.preview.title")}</p>
            <p>
              {previousValue == null
                ? t("policyParams.preview.noPrevious")
                : t("policyParams.preview.change", { old: fmt(previousValue), new: validationError ? "—" : fmt(value) })}
            </p>
            {plan?.closes && (
              <p>
                {t("policyParams.preview.closes", {
                  from: plan.closes.effective_from,
                  until: addDaysIso(effectiveFrom, -1),
                })}
              </p>
            )}
            {plan?.until && <p>{t("policyParams.preview.until", { until: plan.until })}</p>}
            {firstPeriod && (
              <p>
                {t("policyParams.preview.firstPeriod", {
                  period: new Date(firstPeriod.year, firstPeriod.month - 1, 1).toLocaleDateString(
                    i18n.language?.startsWith("en") ? "en-US" : "id-ID",
                    { month: "long", year: "numeric" },
                  ),
                  end: firstPeriod.end,
                })}
              </p>
            )}
            {umkImpact && (
              <div className="pt-1 space-y-0.5">
                {umkImpact.map((r) => (
                  <p key={r.region} className={r.employees.length ? "text-amber-700 dark:text-amber-300" : undefined}>
                    {r.employees.length
                      ? t("policyParams.preview.belowUmk", { region: r.region, count: r.employees.length, names: r.employees.join(", ") })
                      : t("policyParams.preview.noneBelowUmk", { region: r.region })}
                  </p>
                ))}
                <p className="text-xs text-muted-foreground">{t("policyParams.preview.umkNote")}</p>
              </div>
            )}
            {exemptWageIssues.length > 0 && (
              <div className="pt-1 space-y-0.5 text-amber-700 dark:text-amber-300">
                <p className="font-medium">{t("overtimeExempt.wageRule")}</p>
                {exemptWageIssues.map((w) => (
                  <p key={w.jabatan}>{t("overtimeExempt.wageIssue", { jabatan: w.jabatan, entitled: w.entitledJabatan })}</p>
                ))}
              </div>
            )}
            {planError && <p className="text-destructive">{t(`policyParams.errors.${planError}`)}</p>}
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t("policyParams.cancel")}
          </Button>
          <Button onClick={handleSave} disabled={!canSave}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {saving ? t("policyParams.saving") : t("policyParams.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PolicyVersionDialog;
