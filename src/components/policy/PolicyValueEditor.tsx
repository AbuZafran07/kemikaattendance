import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { PolicyDraft } from "@/lib/policyValueDraft";

interface PolicyValueEditorProps {
  draft: PolicyDraft;
  onChange: (draft: PolicyDraft) => void;
  allowedValues?: string[] | null;
  disabled?: boolean;
}

type RowField = { name: string; label: string; numeric?: boolean };

function RowsEditor<T extends Record<string, string>>({
  rows,
  fields,
  empty,
  onChange,
  disabled,
}: {
  rows: T[];
  fields: RowField[];
  empty: T;
  onChange: (rows: T[]) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const update = (index: number, name: string, value: string) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, [name]: value } : row)));
  return (
    <div className="space-y-2">
      {rows.map((row, index) => (
        <div key={index} className="grid gap-2 items-end" style={{ gridTemplateColumns: `repeat(${fields.length}, minmax(0, 1fr)) auto` }}>
          {fields.map((f) => (
            <div key={f.name} className="space-y-1">
              {index === 0 && <Label className="text-xs text-muted-foreground">{f.label}</Label>}
              <Input
                value={row[f.name] ?? ""}
                inputMode={f.numeric ? "decimal" : undefined}
                disabled={disabled}
                onChange={(e) => update(index, f.name, e.target.value)}
              />
            </div>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={disabled}
            aria-label={t("policyParams.editor.removeRow")}
            onClick={() => onChange(rows.filter((_, i) => i !== index))}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => onChange([...rows, { ...empty }])}>
        <Plus className="mr-1.5 h-4 w-4" />
        {t("policyParams.editor.addRow")}
      </Button>
    </div>
  );
}

export const PolicyValueEditor = ({ draft, onChange, allowedValues, disabled }: PolicyValueEditorProps) => {
  const { t } = useTranslation();
  const e = (key: string) => t(`policyParams.editor.${key}`);

  switch (draft.kind) {
    case "rupiah":
    case "integer":
    case "decimal":
    case "percent":
      return (
        <Input
          value={draft.text}
          inputMode="decimal"
          disabled={disabled}
          onChange={(ev) => onChange({ ...draft, text: ev.target.value })}
        />
      );
    case "boolean":
      return (
        <div className="flex items-center gap-2">
          <Switch checked={draft.value} disabled={disabled} onCheckedChange={(value) => onChange({ ...draft, value })} />
          <span className="text-sm">{draft.value ? e("yes") : e("no")}</span>
        </div>
      );
    case "integer_list":
      return (
        <div className="space-y-1">
          <Input value={draft.text} disabled={disabled} onChange={(ev) => onChange({ ...draft, text: ev.target.value })} />
          <p className="text-xs text-muted-foreground">{e("listHint")}</p>
        </div>
      );
    case "string_list":
      return (
        <div className="space-y-2">
          {(allowedValues ?? []).map((option) => (
            <label key={option} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={draft.values.includes(option)}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  onChange({
                    ...draft,
                    values: checked ? [...draft.values, option] : draft.values.filter((v) => v !== option),
                  })
                }
              />
              {t(`policyParams.editor.options.${option}`, { defaultValue: t(`policyParams.editor.workTypes.${option}`, { defaultValue: option }) })}
            </label>
          ))}
        </div>
      );
    case "region_amounts":
      return (
        <RowsEditor
          rows={draft.rows}
          disabled={disabled}
          empty={{ region: "", amount: "" }}
          fields={[
            { name: "region", label: e("region") },
            { name: "amount", label: e("amount"), numeric: true },
          ]}
          onChange={(rows) => onChange({ ...draft, rows })}
        />
      );
    case "grade_ranges":
      return (
        <RowsEditor
          rows={draft.rows}
          disabled={disabled}
          empty={{ grade: `G${draft.rows.length + 1}`, min: "", mid: "", max: "" }}
          fields={[
            { name: "grade", label: e("grade") },
            { name: "min", label: e("min"), numeric: true },
            { name: "mid", label: e("mid"), numeric: true },
            { name: "max", label: e("max"), numeric: true },
          ]}
          onChange={(rows) => onChange({ ...draft, rows })}
        />
      );
    case "fine_tiers":
      return (
        <RowsEditor
          rows={draft.rows}
          disabled={disabled}
          empty={{ from_occurrence: "", amount: "" }}
          fields={[
            { name: "from_occurrence", label: e("fromOccurrence"), numeric: true },
            { name: "amount", label: e("fineAmount"), numeric: true },
          ]}
          onChange={(rows) => onChange({ ...draft, rows })}
        />
      );
    case "severance_table":
      return (
        <RowsEditor
          rows={draft.rows}
          disabled={disabled}
          empty={{ reason: "", pesangon: "", upmk: "", uang_pisah: "" }}
          fields={[
            { name: "reason", label: e("reason") },
            { name: "pesangon", label: e("pesangon"), numeric: true },
            { name: "upmk", label: e("upmk"), numeric: true },
            { name: "uang_pisah", label: e("uangPisah"), numeric: true },
          ]}
          onChange={(rows) => onChange({ ...draft, rows })}
        />
      );
    case "tenure_months":
      return (
        <RowsEditor
          rows={draft.rows}
          disabled={disabled}
          empty={{ from_years: "", months: "" }}
          fields={[
            { name: "from_years", label: e("fromYears"), numeric: true },
            { name: "months", label: e("wageMonths"), numeric: true },
          ]}
          onChange={(rows) => onChange({ ...draft, rows })}
        />
      );
    case "pay_schedule":
      return (
        <div className="space-y-1">
          <RowsEditor
            rows={draft.rows}
            disabled={disabled}
            empty={{ from_month: "", to_month: "", percent: "" }}
            fields={[
              { name: "from_month", label: e("fromMonth"), numeric: true },
              { name: "to_month", label: e("toMonth"), numeric: true },
              { name: "percent", label: e("percentPaid"), numeric: true },
            ]}
            onChange={(rows) => onChange({ ...draft, rows })}
          />
          <p className="text-xs text-muted-foreground">{e("payScheduleHint")}</p>
        </div>
      );
    case "tax_brackets":
      return (
        <div className="space-y-1">
          <RowsEditor
            rows={draft.rows}
            disabled={disabled}
            empty={{ up_to: "", rate: "" }}
            fields={[
              { name: "up_to", label: e("upTo"), numeric: true },
              { name: "rate", label: e("taxRate"), numeric: true },
            ]}
            onChange={(rows) => onChange({ ...draft, rows })}
          />
          <p className="text-xs text-muted-foreground">{e("taxBracketsHint")}</p>
        </div>
      );
    case "date":
      return (
        <Input type="date" value={draft.text} disabled={disabled} onChange={(ev) => onChange({ ...draft, text: ev.target.value })} />
      );
  }
};

export default PolicyValueEditor;
