import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Download, Loader2, X } from "lucide-react";
import DashboardLayout from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { formatRupiah } from "@/lib/payrollCalculation";
import { exportToExcelFile } from "@/lib/excelExport";
import { translateFineError } from "@/lib/disciplineFineErrors";
import { summarizeWelfareFund, type WelfareRow } from "@/lib/welfareFund";

interface ObjectionRow {
  id: string;
  user_id: string;
  event_date: string;
  event_type: string;
  amount: number;
  reason: string;
  status: string;
  decision_notes: string | null;
  refund_period_id: string | null;
  created_at: string;
  name: string;
}

const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const fmtDate = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("id-ID");

export default function DisciplineFines() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [objections, setObjections] = useState<ObjectionRow[] | null>(null);
  const [welfare, setWelfare] = useState<WelfareRow[] | null>(null);
  const [rejecting, setRejecting] = useState<ObjectionRow | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const loadObjections = useCallback(async () => {
    const { data, error } = await supabase.from("fine_objections")
      .select("id, user_id, event_date, event_type, amount, reason, status, decision_notes, refund_period_id, created_at")
      .order("created_at", { ascending: false });
    if (error) { toast({ title: error.message, variant: "destructive" }); return; }
    const ids = [...new Set((data ?? []).map((o) => o.user_id))];
    const { data: profiles } = ids.length
      ? await supabase.from("profiles").select("id, full_name").in("id", ids)
      : { data: [] as { id: string; full_name: string }[] };
    const names = new Map((profiles ?? []).map((p) => [p.id, p.full_name]));
    setObjections((data ?? []).map((o) => ({ ...o, name: names.get(o.user_id) ?? "-" })));
  }, [toast]);

  const loadWelfare = useCallback(async () => {
    const { data: periods, error } = await supabase.from("payroll_periods").select("id, month, year").eq("status", "finalized");
    if (error) { toast({ title: error.message, variant: "destructive" }); return; }
    const ids = (periods ?? []).map((p) => p.id);
    const { data: rows } = ids.length
      ? await supabase.from("payroll").select("period_id, denda_disiplin, pengembalian_denda").in("period_id", ids)
      : { data: [] };
    setWelfare(summarizeWelfareFund(periods ?? [], rows ?? []).filter((r) => r.fines > 0 || r.refunds > 0));
  }, [toast]);

  useEffect(() => { loadObjections(); loadWelfare(); }, [loadObjections, loadWelfare]);

  const decide = async (o: ObjectionRow, approve: boolean, decisionNotes?: string) => {
    setBusy(true);
    const { error } = await supabase.rpc("decide_fine_objection", { p_id: o.id, p_approve: approve, p_notes: decisionNotes });
    setBusy(false);
    if (error) {
      const m = translateFineError(error.message);
      toast({ title: t("disciplineFine.admin.decideFailed"), description: t(m.key, m.values), variant: "destructive" });
      return;
    }
    toast({ title: approve ? t("disciplineFine.admin.approved") : t("disciplineFine.admin.rejected") });
    setRejecting(null);
    setNotes("");
    loadObjections();
  };

  const exportWelfare = () => {
    if (!welfare) return;
    const w = (k: string) => t(`disciplineFine.welfare.col.${k}`);
    exportToExcelFile(
      welfare.map((r) => ({
        [w("period")]: `${MONTHS[r.month - 1]} ${r.year}`, [w("employees")]: r.employees,
        [w("fines")]: r.fines, [w("refunds")]: r.refunds, [w("net")]: r.net, [w("balance")]: r.balance,
      })),
      "Dana Kesejahteraan",
      "dana-kesejahteraan-karyawan",
    );
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">{t("disciplineFine.admin.title")}</h1>
          <p className="text-muted-foreground">{t("disciplineFine.admin.subtitle")}</p>
        </div>
        <Alert><AlertDescription>{t("disciplineFine.banner")}</AlertDescription></Alert>

        <Tabs defaultValue="objections">
          <TabsList>
            <TabsTrigger value="objections">{t("disciplineFine.admin.objectionsTab")}</TabsTrigger>
            <TabsTrigger value="welfare">{t("disciplineFine.welfare.tab")}</TabsTrigger>
          </TabsList>

          <TabsContent value="objections">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">{t("disciplineFine.admin.objectionsTab")}</CardTitle>
                <CardDescription>{t("disciplineFine.admin.objectionsDesc")}</CardDescription>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                {!objections ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : objections.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("disciplineFine.admin.empty")}</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("disciplineFine.admin.col.employee")}</TableHead>
                        <TableHead>{t("disciplineFine.admin.col.event")}</TableHead>
                        <TableHead className="text-right">{t("disciplineFine.admin.col.amount")}</TableHead>
                        <TableHead>{t("disciplineFine.admin.col.reason")}</TableHead>
                        <TableHead>{t("disciplineFine.admin.col.status")}</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {objections.map((o) => (
                        <TableRow key={o.id}>
                          <TableCell>
                            <div className="font-medium">{o.name}</div>
                            <div className="text-xs text-muted-foreground">{fmtDate(o.created_at)}</div>
                          </TableCell>
                          <TableCell className="text-sm">{fmtDate(o.event_date)} · {t(`disciplineFine.type.${o.event_type}`)}</TableCell>
                          <TableCell className="text-right">{formatRupiah(o.amount)}</TableCell>
                          <TableCell className="text-sm max-w-xs whitespace-pre-wrap">{o.reason}</TableCell>
                          <TableCell>
                            <Badge variant={o.status === "approved" ? "default" : o.status === "rejected" ? "destructive" : "outline"}>
                              {t(`disciplineFine.objection.status.${o.status}`)}
                            </Badge>
                            {o.status === "approved" && (
                              <div className="text-xs text-muted-foreground mt-1">
                                {o.refund_period_id ? t("disciplineFine.admin.refunded") : t("disciplineFine.admin.refundNext")}
                              </div>
                            )}
                            {o.decision_notes && <div className="text-xs text-muted-foreground mt-1">{o.decision_notes}</div>}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            {o.status === "pending" && (
                              <div className="flex gap-1">
                                <Button size="sm" variant="outline" disabled={busy} onClick={() => decide(o, true)}>
                                  <Check className="h-4 w-4 mr-1" />{t("disciplineFine.admin.approve")}
                                </Button>
                                <Button size="sm" variant="outline" disabled={busy} onClick={() => setRejecting(o)}>
                                  <X className="h-4 w-4 mr-1" />{t("disciplineFine.admin.reject")}
                                </Button>
                              </div>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
                <p className="text-xs text-muted-foreground mt-3">{t("disciplineFine.admin.adminOnly")}</p>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="welfare">
            <Card>
              <CardHeader className="flex flex-row items-start justify-between space-y-0">
                <div>
                  <CardTitle className="text-lg">{t("disciplineFine.welfare.title")}</CardTitle>
                  <CardDescription>{t("disciplineFine.welfare.desc")}</CardDescription>
                </div>
                <Button variant="outline" size="sm" onClick={exportWelfare} disabled={!welfare || welfare.length === 0}>
                  <Download className="h-4 w-4 mr-2" />{t("disciplineFine.welfare.export")}
                </Button>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                {!welfare ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : welfare.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("disciplineFine.welfare.empty")}</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        {["period", "employees", "fines", "refunds", "net", "balance"].map((k) => (
                          <TableHead key={k} className={k === "period" ? "" : "text-right"}>{t(`disciplineFine.welfare.col.${k}`)}</TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {welfare.map((r) => (
                        <TableRow key={r.periodId}>
                          <TableCell>{MONTHS[r.month - 1]} {r.year}</TableCell>
                          <TableCell className="text-right">{r.employees}</TableCell>
                          <TableCell className="text-right">{formatRupiah(r.fines)}</TableCell>
                          <TableCell className="text-right">{formatRupiah(r.refunds)}</TableCell>
                          <TableCell className="text-right">{formatRupiah(r.net)}</TableCell>
                          <TableCell className="text-right font-medium">{formatRupiah(r.balance)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <Dialog open={!!rejecting} onOpenChange={(open) => { if (!open) setRejecting(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("disciplineFine.admin.rejectTitle")}</DialogTitle>
              <DialogDescription>{rejecting && `${rejecting.name} · ${fmtDate(rejecting.event_date)}`}</DialogDescription>
            </DialogHeader>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("disciplineFine.admin.rejectNotes")} />
            <DialogFooter>
              <Button variant="outline" onClick={() => setRejecting(null)}>{t("common.cancel")}</Button>
              <Button disabled={busy || notes.trim().length === 0} onClick={() => rejecting && decide(rejecting, false, notes)}>
                {t("disciplineFine.admin.reject")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </DashboardLayout>
  );
}
