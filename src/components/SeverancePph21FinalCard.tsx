import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Loader2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { formatRupiah } from "@/lib/payrollCalculation";
import type { SeveranceTaxLayer } from "@/lib/severance";
import type { SeveranceTaxSlipData } from "@/lib/finalSettlementPdfGenerator";
import logo from "@/assets/logo.png";

// Bukti potong PPh 21 final atas pesangon (1721-VI), terpisah dari 1721-A1. Sumber: final_settlements
// dengan pph21_final_pesangon > 0 yang tanggal resign-nya di tahun pajak terpilih (prompt 09 bagian A).

interface Row {
  id: string;
  userId: string;
  name: string;
  nik: string | null;
  npwp: string | null;
  address: string | null;
  resignDate: string;
  paymentDate: string;
  status: string;
  taxBase: number;
  tax: number;
  layers: SeveranceTaxLayer[];
}

interface Props {
  year: number;
  withholder: SeveranceTaxSlipData["withholder"];
}

const slipNumber = (year: number, seq: number) => `1721-VI/${year}/${String(seq).padStart(4, "0")}`;

export function SeverancePph21FinalCard({ year, withholder }: Props) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      const { data: settlements } = await supabase
        .from("final_settlements")
        .select("id, user_id, resign_date, paid_at, status, pph21_final_pesangon, severance_detail")
        .gt("pph21_final_pesangon", 0)
        .gte("resign_date", `${year}-01-01`)
        .lte("resign_date", `${year}-12-31`)
        .order("resign_date");
      const list = settlements ?? [];
      const { data: profiles } = list.length
        ? await supabase.from("profiles").select("id, full_name, nik, npwp, address").in("id", list.map((s) => s.user_id))
        : { data: [] };
      const byId = new Map((profiles ?? []).map((p) => [p.id, p]));
      const next = list.map((s): Row => {
        const p = byId.get(s.user_id);
        const tax = ((s.severance_detail as Record<string, unknown> | null)?.tax ?? {}) as { tax_base?: number; layers?: SeveranceTaxLayer[] };
        return {
          id: s.id, userId: s.user_id, name: p?.full_name ?? "-", nik: p?.nik ?? null, npwp: p?.npwp ?? null, address: p?.address ?? null,
          resignDate: s.resign_date ?? `${year}-12-31`, paymentDate: (s.paid_at ?? s.resign_date ?? `${year}-12-31`).slice(0, 10),
          status: s.status, taxBase: Number(tax.tax_base) || 0, tax: Number(s.pph21_final_pesangon) || 0, layers: tax.layers ?? [],
        };
      });
      if (!cancelled) setRows(next);
    })()
      .catch(() => { if (!cancelled) setRows([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [year]);

  const download = async (row: Row, index: number) => {
    const { generateSeveranceTaxSlipPDF } = await import("@/lib/finalSettlementPdfGenerator");
    await generateSeveranceTaxSlipPDF({
      number: slipNumber(year, index + 1), employeeName: row.name, nik: row.nik, npwp: row.npwp, address: row.address,
      paymentDate: row.paymentDate, taxBase: row.taxBase, tax: row.tax, layers: row.layers, withholder,
    }, logo);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t("severance.slip.title", { year })}</CardTitle>
        <CardDescription>{t("severance.slip.desc")}</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
        ) : rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("severance.slip.empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("severance.slip.number")}</TableHead>
                  <TableHead>{t("severance.slip.name")}</TableHead>
                  <TableHead>{t("severance.slip.resignDate")}</TableHead>
                  <TableHead className="text-right">{t("severance.slip.base")}</TableHead>
                  <TableHead className="text-right">{t("severance.slip.tax")}</TableHead>
                  <TableHead>{t("severance.slip.status")}</TableHead>
                  <TableHead className="w-[80px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row, i) => (
                  <TableRow key={row.id}>
                    <TableCell className="text-sm">{slipNumber(year, i + 1)}</TableCell>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell className="text-sm">{row.resignDate}</TableCell>
                    <TableCell className="text-right text-sm">{formatRupiah(row.taxBase)}</TableCell>
                    <TableCell className="text-right text-sm text-destructive">{formatRupiah(row.tax)}</TableCell>
                    <TableCell>
                      <Badge variant={row.status === "paid" ? "secondary" : "outline"}>
                        {row.status === "paid" ? t("severance.slip.paid") : t("severance.slip.pending")}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Button variant="ghost" size="sm" className="h-7 gap-1 px-2" onClick={() => download(row, i)}>
                        <Download className="h-3.5 w-3.5" /> PDF
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default SeverancePph21FinalCard;
