import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Loader2, Search } from "lucide-react";
import DashboardLayout from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { todayWib } from "@/lib/contractPolicyData";
import { exportToExcelFile } from "@/lib/excelExport";
import { loadSeveranceReserve, type SeveranceReserveReport as Report } from "@/lib/severanceReserveData";

const idr = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);
const num = (n: number) => n.toLocaleString("id-ID");
const fmtDate = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("id-ID") : "-");

export default function SeveranceReserveReport() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [asOf, setAsOf] = useState(todayWib());
  const [reason, setReason] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadSeveranceReserve(asOf, reason)
      .then((r) => { if (!cancelled) setReport(r); })
      .catch((e: Error) => { if (!cancelled) toast({ title: t("policyParams.loadFailed"), description: e.message, variant: "destructive" }); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [asOf, reason, t, toast]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (report?.rows ?? []).filter((r) => !q || r.full_name.toLowerCase().includes(q) || (r.nik ?? "").toLowerCase().includes(q));
  }, [report, search]);

  const c = (k: string) => t(`severanceReserve.col.${k}`);
  const handleExport = () => {
    if (!report) return;
    exportToExcelFile(
      report.rows.map((r) => ({
        [c("name")]: r.full_name, [c("nik")]: r.nik ?? "", [c("department")]: r.departemen ?? "", [c("joinDate")]: fmtDate(r.join_date),
        [c("years")]: r.years, [c("wage")]: r.fixedWage, [c("pesangonMonths")]: r.pesangonMonths, [c("pesangon")]: r.pesangon,
        [c("upmkMonths")]: r.upmkMonths, [c("upmk")]: r.upmk, [c("total")]: r.total,
      })),
      "Cadangan Pesangon",
      `cadangan-pesangon-${report.asOf}`,
    );
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">{t("severanceReserve.title")}</h1>
          <p className="text-muted-foreground">{t("severanceReserve.subtitle")}</p>
        </div>

        <Card>
          <CardContent className="pt-6 grid gap-4 md:grid-cols-4 items-end">
            <div className="space-y-2">
              <Label htmlFor="severance_as_of">{t("severanceReserve.asOf")}</Label>
              <Input id="severance_as_of" type="date" value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} />
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label>{t("severanceReserve.reason")}</Label>
              <Select value={report?.reason ?? ""} onValueChange={setReason} disabled={!report || Object.keys(report.reasons).length === 0}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(report?.reasons ?? {}).map(([name, m]) => (
                    <SelectItem key={name} value={name}>{`${name} (${num(m.pesangon)}× / ${num(m.upmk)}×)`}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button variant="outline" onClick={handleExport} disabled={!report || report.rows.length === 0}>
              <Download className="h-4 w-4 mr-2" />{t("severanceReserve.export")}
            </Button>
          </CardContent>
        </Card>

        {report?.missing && !loading && (
          <Alert variant="destructive"><AlertDescription>{t("severanceReserve.paramsMissing")}</AlertDescription></Alert>
        )}

        {report && !report.missing && (
          <div className="grid gap-4 md:grid-cols-3">
            {([["total", report.totals.total], ["pesangonTotal", report.totals.pesangon], ["upmkTotal", report.totals.upmk]] as const).map(([k, v]) => (
              <Card key={k}>
                <CardHeader className="pb-2">
                  <CardDescription>{t(`severanceReserve.${k}`)}</CardDescription>
                  <CardTitle className="text-2xl">{idr(v)}</CardTitle>
                </CardHeader>
                {k === "total" && (
                  <CardContent className="text-sm text-muted-foreground">{t("severanceReserve.employees", { count: report.rows.length })}</CardContent>
                )}
              </Card>
            ))}
          </div>
        )}

        <Card>
          <CardHeader>
            <div className="relative max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input className="pl-9" placeholder={t("severanceReserve.search")} value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <CardDescription>{t("severanceReserve.note")}</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            {loading ? (
              <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("severanceReserve.loading")}</div>
            ) : rows.length === 0 ? (
              <p className="text-muted-foreground">{t("severanceReserve.empty")}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{c("name")}</TableHead>
                    <TableHead>{c("department")}</TableHead>
                    <TableHead>{c("joinDate")}</TableHead>
                    <TableHead className="text-right">{c("years")}</TableHead>
                    <TableHead className="text-right">{c("wage")}</TableHead>
                    <TableHead className="text-right">{c("pesangonMonths")}</TableHead>
                    <TableHead className="text-right">{c("pesangon")}</TableHead>
                    <TableHead className="text-right">{c("upmkMonths")}</TableHead>
                    <TableHead className="text-right">{c("upmk")}</TableHead>
                    <TableHead className="text-right">{c("total")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <div className="font-medium">{r.full_name}</div>
                        <div className="text-xs text-muted-foreground">{r.nik}</div>
                      </TableCell>
                      <TableCell>{r.departemen ?? "-"}</TableCell>
                      <TableCell>{fmtDate(r.join_date)}</TableCell>
                      <TableCell className="text-right">{r.years}</TableCell>
                      <TableCell className="text-right">{idr(r.fixedWage)}</TableCell>
                      <TableCell className="text-right">{num(r.pesangonMonths)}</TableCell>
                      <TableCell className="text-right">{idr(r.pesangon)}</TableCell>
                      <TableCell className="text-right">{num(r.upmkMonths)}</TableCell>
                      <TableCell className="text-right">{idr(r.upmk)}</TableCell>
                      <TableCell className="text-right font-medium">{idr(r.total)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
