import type { PolicyValueKind } from "@/lib/policyParameters";

// Konversi nilai parameter (JSON) ⇄ isian form. Angka disimpan sebagai teks di form
// agar pengguna bisa mengetik bebas; teks kosong/tidak valid menjadi null sehingga
// validatePolicyValue menolaknya dengan pesan yang jelas.

export type RegionRow = { region: string; amount: string };
export type GradeRow = { grade: string; min: string; mid: string; max: string };
export type FineRow = { from_occurrence: string; amount: string };
export type TenureRow = { from_years: string; months: string };
export type PayScheduleRow = { from_month: string; to_month: string; percent: string };
export type TaxBracketRow = { up_to: string; rate: string };
export type SeveranceDraftRow = { reason: string; pesangon: string; upmk: string; uang_pisah: string };

export type PolicyDraft =
  | { kind: "rupiah" | "integer" | "decimal" | "percent"; text: string }
  | { kind: "boolean"; value: boolean }
  | { kind: "integer_list"; text: string }
  | { kind: "string_list"; values: string[] }
  | { kind: "region_amounts"; rows: RegionRow[] }
  | { kind: "grade_ranges"; rows: GradeRow[] }
  | { kind: "fine_tiers"; rows: FineRow[] }
  | { kind: "severance_table"; rows: SeveranceDraftRow[] }
  | { kind: "tenure_months"; rows: TenureRow[] }
  | { kind: "pay_schedule"; rows: PayScheduleRow[] }
  | { kind: "tax_brackets"; rows: TaxBracketRow[] }
  | { kind: "date"; text: string };

/** Teks angka → number. Menerima "700.000", "700000", "1,75"; kosong → null. */
export function parseDraftNumber(text: string, decimal = false): number | null {
  const raw = text.trim();
  if (!raw) return null;
  const normalized = decimal ? raw.replace(/\./g, "").replace(",", ".") : raw.replace(/[.,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

const str = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? String(v) : "");
/** Desimal ditampilkan dengan koma (format Indonesia) agar cocok dengan parseDraftNumber(…, true). */
const decStr = (v: unknown) => str(v).replace(".", ",");
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

export function toDraft(kind: PolicyValueKind, value: unknown): PolicyDraft {
  switch (kind) {
    case "rupiah":
    case "integer":
      return { kind, text: str(value) };
    case "decimal":
    case "percent":
      return { kind, text: decStr(value) };
    case "boolean":
      return { kind, value: value === true };
    case "integer_list":
      return { kind, text: Array.isArray(value) ? value.join(", ") : "" };
    case "string_list":
      return { kind, values: Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [] };
    case "region_amounts":
      return { kind, rows: Object.entries(obj(value)).map(([region, amount]) => ({ region, amount: decStr(amount) })) };
    case "grade_ranges":
      return {
        kind,
        rows: (Array.isArray(value) ? value : []).map((r) => {
          const o = obj(r);
          return { grade: String(o.grade ?? ""), min: str(o.min), mid: str(o.mid), max: str(o.max) };
        }),
      };
    case "fine_tiers":
      return {
        kind,
        rows: (Array.isArray(value) ? value : []).map((r) => {
          const o = obj(r);
          return { from_occurrence: str(o.from_occurrence), amount: str(o.amount) };
        }),
      };
    case "severance_table":
      return {
        kind,
        rows: Object.entries(obj(value)).map(([reason, r]) => {
          const o = obj(r);
          return { reason, pesangon: decStr(o.pesangon), upmk: decStr(o.upmk), uang_pisah: decStr(o.uang_pisah) };
        }),
      };
    case "tenure_months":
      return {
        kind,
        rows: (Array.isArray(value) ? value : []).map((r) => {
          const o = obj(r);
          return { from_years: str(o.from_years), months: decStr(o.months) };
        }),
      };
    case "pay_schedule":
      return {
        kind,
        rows: (Array.isArray(value) ? value : []).map((r) => {
          const o = obj(r);
          return { from_month: str(o.from_month), to_month: str(o.to_month), percent: decStr(o.percent) };
        }),
      };
    case "tax_brackets":
      return {
        kind,
        rows: (Array.isArray(value) ? value : []).map((r) => {
          const o = obj(r);
          return { up_to: str(o.up_to), rate: decStr(o.rate) };
        }),
      };
    case "date":
      return { kind, text: typeof value === "string" ? value : "" };
  }
}

export function fromDraft(draft: PolicyDraft): unknown {
  switch (draft.kind) {
    case "rupiah":
    case "integer":
      return parseDraftNumber(draft.text);
    case "decimal":
    case "percent":
      return parseDraftNumber(draft.text, true);
    case "boolean":
      return draft.value;
    case "integer_list": {
      const parts = draft.text.split(/[,;\s]+/).filter(Boolean);
      return parts.map((p) => parseDraftNumber(p));
    }
    case "string_list":
      return draft.values;
    case "region_amounts":
      return Object.fromEntries(draft.rows.map((r) => [r.region.trim(), parseDraftNumber(r.amount, true)]));
    case "grade_ranges":
      return draft.rows.map((r) => ({
        grade: r.grade.trim(),
        min: parseDraftNumber(r.min),
        mid: parseDraftNumber(r.mid),
        max: parseDraftNumber(r.max),
      }));
    case "fine_tiers":
      return draft.rows.map((r) => ({ from_occurrence: parseDraftNumber(r.from_occurrence), amount: parseDraftNumber(r.amount) }));
    case "severance_table":
      return Object.fromEntries(
        draft.rows.map((r) => [
          r.reason.trim(),
          {
            pesangon: parseDraftNumber(r.pesangon, true),
            upmk: parseDraftNumber(r.upmk, true),
            uang_pisah: parseDraftNumber(r.uang_pisah, true),
          },
        ]),
      );
    case "tenure_months":
      return draft.rows.map((r) => ({ from_years: parseDraftNumber(r.from_years), months: parseDraftNumber(r.months, true) }));
    case "pay_schedule":
      // Bulan akhir kosong = seterusnya (null).
      return draft.rows.map((r) => ({
        from_month: parseDraftNumber(r.from_month),
        to_month: r.to_month.trim() ? parseDraftNumber(r.to_month) : null,
        percent: parseDraftNumber(r.percent, true),
      }));
    case "tax_brackets":
      // Batas atas kosong = seterusnya (null).
      return draft.rows.map((r) => ({
        up_to: r.up_to.trim() ? parseDraftNumber(r.up_to) : null,
        rate: parseDraftNumber(r.rate, true),
      }));
    case "date":
      return draft.text.trim() || null;
  }
}

const rupiah = (n: number) => `Rp${n.toLocaleString("id-ID")}`;

/** Ringkasan nilai untuk tampilan (satu baris). */
export function formatPolicyValue(
  kind: PolicyValueKind,
  value: unknown,
  labels: { yes: string; no: string; workType?: (v: string) => string } = { yes: "Ya", no: "Tidak" },
): string {
  if (value === null || value === undefined) return "—";
  switch (kind) {
    case "rupiah":
      return typeof value === "number" ? rupiah(value) : String(value);
    case "percent":
      return `${value}%`;
    case "integer":
    case "decimal":
      return typeof value === "number" ? value.toLocaleString("id-ID") : String(value);
    case "boolean":
      return value ? labels.yes : labels.no;
    case "integer_list":
      return Array.isArray(value) ? value.join(", ") : String(value);
    case "string_list":
      return Array.isArray(value) && value.length
        ? value.map((v) => (labels.workType ? labels.workType(String(v)) : String(v))).join(", ")
        : "—";
    case "region_amounts":
      return Object.entries(obj(value))
        .map(([k, v]) => `${k}: ${typeof v === "number" ? rupiah(v) : v}`)
        .join("; ");
    case "grade_ranges":
      return (Array.isArray(value) ? value : [])
        .map((r) => {
          const o = obj(r);
          return `${o.grade}: ${rupiah(Number(o.min))}–${rupiah(Number(o.max))}`;
        })
        .join("; ");
    case "fine_tiers":
      return (Array.isArray(value) ? value : [])
        .map((r) => {
          const o = obj(r);
          return `≥${o.from_occurrence}×: ${rupiah(Number(o.amount))}`;
        })
        .join("; ");
    case "severance_table":
      return Object.keys(obj(value)).join(", ");
    case "tenure_months":
      return (Array.isArray(value) ? value : [])
        .map((r) => {
          const o = obj(r);
          return `≥${o.from_years} th: ${Number(o.months).toLocaleString("id-ID")} bln`;
        })
        .join("; ");
    case "pay_schedule":
      return (Array.isArray(value) ? value : [])
        .map((r) => {
          const o = obj(r);
          return `bln ${o.from_month}${o.to_month == null ? "+" : o.to_month === o.from_month ? "" : `–${o.to_month}`}: ${o.percent}%`;
        })
        .join("; ");
    case "tax_brackets":
      return (Array.isArray(value) ? value : [])
        .map((r) => {
          const o = obj(r);
          return `${o.up_to == null ? "seterusnya" : `≤${rupiah(Number(o.up_to))}`}: ${o.rate}%`;
        })
        .join("; ");
    case "date":
      return typeof value === "string" ? value : String(value);
  }
}
