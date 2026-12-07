import { useState, useEffect } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { RotateCcw, Loader2, Info, Download } from "lucide-react";
import { formatRupiah, getPphLabel, roundRupiahTax } from "@/lib/payrollCalculation";
import { findResignCandidates, computeResignReconciliation, type ResignCandidate, type ResignReconciliationResult } from "@/lib/resignTaxReconciliation";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

const currentYear = new Date().getFullYear();

type SavedRow = {
  id: string;
  status: string;
  bpa1_number: string | null;
  spt_pembetulan_note: string | null;
  refund_paid_at: string | null;
  refund_reference: string | null;
  notes: string | null;
} & ResignReconciliationResultDbShape;

// Shape of the numeric snapshot fields as stored in the DB (snake_case), shared by both
// a freshly-saved row and a live (not-yet-saved) preview once mapped for display.
interface ResignReconciliationResultDbShape {
  tax_year: number;
  resign_date: string;
  last_tax_month: number;
  months_worked: number;
  ptkp_status: string;
  ptkp_value: number;
  bruto: number;
  biaya_jabatan: number;
  iuran_pegawai: number;
  neto: number;
  pkp: number;
  pph_terutang: number;
  pph_dipotong_sebelumnya: number;
  pph_bulan_terakhir_tersimpan: number;
  pph_masa_terakhir_seharusnya: number;
  total_pengembalian: number;
}

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft", approved: "Disetujui", paid: "Sudah Dibayar", reported: "Sudah Dilaporkan",
};
const STATUS_VARIANTS: Record<string, "outline" | "default" | "secondary"> = {
  draft: "outline", approved: "secondary", paid: "default", reported: "default",
};

const toDbShape = (r: ResignReconciliationResult): ResignReconciliationResultDbShape => ({
  tax_year: r.taxYear, resign_date: r.resignDate, last_tax_month: r.lastTaxMonth, months_worked: r.monthsWorked,
  ptkp_status: r.ptkpStatus, ptkp_value: r.ptkpValue, bruto: r.bruto, biaya_jabatan: r.biayaJabatan,
  iuran_pegawai: r.iuranPegawai, neto: r.neto, pkp: r.pkp, pph_terutang: r.pphTerutang,
  pph_dipotong_sebelumnya: r.pphDipotongSebelumnya, pph_bulan_terakhir_tersimpan: r.pphBulanTerakhirTersimpan,
  pph_masa_terakhir_seharusnya: r.pphMasaTerakhirSeharusnya, total_pengembalian: r.totalPengembalian,
});

const ResignTaxReconciliation = () => {
  const [selectedYear, setSelectedYear] = useState(currentYear);
  const [candidates, setCandidates] = useState<ResignCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();
  const { user } = useAuth();
  const years = Array.from({ length: 5 }, (_, i) => currentYear - 3 + i);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [activeCandidate, setActiveCandidate] = useState<ResignCandidate | null>(null);
  const [savedRow, setSavedRow] = useState<SavedRow | null>(null);
  const [livePreview, setLivePreview] = useState<ResignReconciliationResult | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [refundPaidAt, setRefundPaidAt] = useState("");
  const [refundReference, setRefundReference] = useState("");
  const [bpa1Number, setBpa1Number] = useState("");
  const [sptNote, setSptNote] = useState("");

  useEffect(() => { fetchCandidates(); }, [selectedYear]);

  const fetchCandidates = async () => {
    setLoading(true);
    try {
      setCandidates(await findResignCandidates(selectedYear));
    } catch (error: any) {
      toast({ title: "Gagal memuat kandidat", description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const openDetail = async (candidate: ResignCandidate) => {
    setActiveCandidate(candidate);
    setDetailOpen(true);
    setDetailLoading(true);
    setSavedRow(null);
    setLivePreview(null);
    setRefundPaidAt(""); setRefundReference(""); setBpa1Number(""); setSptNote("");
    try {
      const { data: existing, error } = await supabase
        .from("pph21_resign_reconciliations")
        .select("*")
        .eq("user_id", candidate.userId)
        .eq("tax_year", selectedYear)
        .maybeSingle();
      if (error) throw error;
      if (existing) {
        setSavedRow(existing as SavedRow);
      } else {
        setLivePreview(await computeResignReconciliation(candidate.userId, selectedYear));
      }
    } catch (error: any) {
      toast({ title: "Gagal memuat rincian", description: error.message, variant: "destructive" });
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const resolvePeriodId = async (year: number, month: number) => {
    const { data, error } = await supabase
      .from("payroll_periods").select("id").eq("year", year).eq("month", month).maybeSingle();
    if (error || !data) throw new Error("Periode payroll bulan terakhir tidak ditemukan");
    return data.id;
  };

  const logAudit = async (periodId: string, periodMonth: number, periodYear: number, affectedUserId: string, reason: string, before: unknown, after: unknown) => {
    await supabase.from("payroll_audit_logs").insert({
      period_id: periodId, period_month: periodMonth, period_year: periodYear,
      action_type: "resign_tax_reconciliation", performed_by: user!.id, reason,
      affected_user_id: affectedUserId, before_data: before as never, after_data: after as never,
    });
  };

  const handleSaveDraft = async () => {
    if (!livePreview || !activeCandidate) return;
    setActionLoading(true);
    try {
      const snapshot = toDbShape(livePreview);
      const { data: inserted, error } = await supabase
        .from("pph21_resign_reconciliations")
        .insert({ user_id: activeCandidate.userId, ...snapshot, status: "draft", created_by: user!.id })
        .select("*").single();
      if (error) throw error;
      await logAudit(livePreview.lastPeriodId, livePreview.lastTaxMonth, selectedYear, activeCandidate.userId,
        "Simpan draft rekonsiliasi PPh 21 resign susulan", null, { status: "draft", ...snapshot });
      setSavedRow(inserted as SavedRow);
      setLivePreview(null);
      toast({ title: "Draft tersimpan" });
      fetchCandidates();
    } catch (error: any) {
      toast({ title: "Gagal menyimpan draft", description: error.message, variant: "destructive" });
    } finally {
      setActionLoading(false);
    }
  };

  const updateStatus = async (patch: Record<string, unknown>, reason: string) => {
    if (!savedRow || !activeCandidate) return;
    setActionLoading(true);
    try {
      const periodId = await resolvePeriodId(savedRow.tax_year, savedRow.last_tax_month);
      const { data: updated, error } = await supabase
        .from("pph21_resign_reconciliations").update(patch).eq("id", savedRow.id).select("*").single();
      if (error) throw error;
      await logAudit(periodId, savedRow.last_tax_month, savedRow.tax_year, activeCandidate.userId,
        reason, { status: savedRow.status }, { status: (updated as SavedRow).status, ...patch });
      setSavedRow(updated as SavedRow);
      toast({ title: "Status diperbarui" });
      fetchCandidates();
    } catch (error: any) {
      toast({ title: "Gagal memperbarui status", description: error.message, variant: "destructive" });
    } finally {
      setActionLoading(false);
    }
  };

  const handleApprove = () => updateStatus({ status: "approved", approved_by: user!.id }, "Setujui rekonsiliasi PPh 21 resign susulan");
  const handleMarkPaid = () => {
    if (!refundPaidAt) { toast({ title: "Tanggal pembayaran wajib diisi", variant: "destructive" }); return; }
    updateStatus({ status: "paid", refund_paid_at: refundPaidAt, refund_reference: refundReference || null },
      "Tandai pengembalian PPh 21 resign susulan sudah dibayar");
  };
  const handleMarkReported = () => {
    if (!bpa1Number) { toast({ title: "Nomor BPA1 wajib diisi", variant: "destructive" }); return; }
    updateStatus({ status: "reported", bpa1_number: bpa1Number, spt_pembetulan_note: sptNote || null },
      "Tandai rekonsiliasi PPh 21 resign susulan sudah dilaporkan (BPA1 & pembetulan SPT Masa)");
  };

  const displayData: ResignReconciliationResultDbShape | null = savedRow || livePreview ? (savedRow ?? toDbShape(livePreview!)) : null;

  const downloadWorksheet = () => {
    if (!displayData || !activeCandidate) return;
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const pageWidth = doc.internal.pageSize.getWidth();
    const mx = 15;
    doc.setFontSize(13); doc.setFont("helvetica", "bold");
    doc.text("LEMBAR KERJA REKONSILIASI PPh 21", pageWidth / 2, 18, { align: "center" });
    doc.text("MASA PAJAK TERAKHIR", pageWidth / 2, 25, { align: "center" });
    doc.setFontSize(9); doc.setFont("helvetica", "normal");
    doc.text(`Tahun Pajak: ${displayData.tax_year}  |  Karyawan: ${activeCandidate.fullName}`, pageWidth / 2, 32, { align: "center" });

    autoTable(doc, {
      startY: 40,
      head: [["No", "Uraian", "Jumlah (Rp)"]],
      body: [
        ["1", "Penghasilan Bruto (Jan s.d. bulan resign)", formatRupiah(roundRupiahTax(displayData.bruto))],
        ["2", `Biaya Jabatan (${displayData.months_worked} bulan kerja)`, `(${formatRupiah(displayData.biaya_jabatan)})`],
        ["3", "Iuran JHT + JP Karyawan", `(${formatRupiah(displayData.iuran_pegawai)})`],
        ["4", "Penghasilan Netto", formatRupiah(displayData.neto)],
        ["5", `PTKP (${displayData.ptkp_status})`, `(${formatRupiah(displayData.ptkp_value)})`],
        ["6", "Penghasilan Kena Pajak (PKP)", formatRupiah(displayData.pkp)],
        ["7", "PPh 21 Terutang Setahun", formatRupiah(roundRupiahTax(displayData.pph_terutang))],
        ["8", "PPh 21 Dipotong Masa Sebelumnya", formatRupiah(roundRupiahTax(displayData.pph_dipotong_sebelumnya))],
        ["9", "PPh 21 Masa Terakhir (tersimpan, TER)", formatRupiah(roundRupiahTax(displayData.pph_bulan_terakhir_tersimpan))],
        ["10", "PPh 21 Masa Terakhir (seharusnya)", formatRupiah(roundRupiahTax(displayData.pph_masa_terakhir_seharusnya))],
        ["11", getPphLabel(displayData.total_pengembalian), formatRupiah(roundRupiahTax(displayData.total_pengembalian))],
      ],
      margin: { left: mx, right: mx },
      styles: { fontSize: 9, cellPadding: 3 },
      headStyles: { fillColor: [0, 135, 81], textColor: 255, fontStyle: "bold" },
      columnStyles: { 0: { cellWidth: 12, halign: "center" }, 1: { cellWidth: 110 }, 2: { halign: "right" } },
    });

    const finalY = (doc as any).lastAutoTable?.finalY || 120;
    doc.setFontSize(8); doc.setTextColor(128);
    doc.text("Bukan bukti potong resmi. BPA1 resmi diterbitkan melalui Coretax DJP.", mx, finalY + 10);
    doc.text(`Dicetak pada: ${new Date().toLocaleString("id-ID")}`, mx, finalY + 14);

    doc.save(`Lembar-Kerja-Resign_${activeCandidate.fullName.replace(/\s+/g, "_")}_${displayData.tax_year}.pdf`);
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <RotateCcw className="h-7 w-7 text-primary" /> Rekonsiliasi PPh 21 Resign
            </h1>
            <p className="text-muted-foreground text-sm mt-1">
              Khusus kasus lama: bulan resign terlanjur dihitung TER padahal periodenya sudah final
            </p>
          </div>
          <Select value={String(selectedYear)} onValueChange={(v) => setSelectedYear(Number(v))}>
            <SelectTrigger className="w-[100px]"><SelectValue /></SelectTrigger>
            <SelectContent>{years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
          </Select>
        </div>

        <Alert>
          <Info className="h-4 w-4" />
          <AlertDescription>
            Payroll dan slip yang sudah final tidak diubah. Pengembalian dibayar terpisah; pembetulan SPT Masa
            bulan resign dan penerbitan BPA1 dilakukan di Coretax.
          </AlertDescription>
        </Alert>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Karyawan Resign — {selectedYear}</CardTitle>
            <CardDescription>Klik baris untuk melihat rincian dan melakukan rekonsiliasi</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
            ) : candidates.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">
                <RotateCcw className="h-12 w-12 mx-auto mb-3 opacity-30" />
                <p className="font-medium">Tidak ada karyawan resign pada tahun ini</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Nama</TableHead>
                      <TableHead>PTKP</TableHead>
                      <TableHead>Tanggal Resign</TableHead>
                      <TableHead>Bulan Terakhir</TableHead>
                      <TableHead>Mode PPh</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Total Pengembalian</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {candidates.map((c) => (
                      <TableRow key={c.userId} className="cursor-pointer hover:bg-muted/50" onClick={() => openDetail(c)}>
                        <TableCell className="font-medium">{c.fullName}</TableCell>
                        <TableCell><Badge variant="outline">{c.ptkpStatus || "-"}</Badge></TableCell>
                        <TableCell className="text-sm">{new Date(c.resignDate).toLocaleDateString("id-ID")}</TableCell>
                        <TableCell className="text-sm">{c.lastTaxMonth || "-"}</TableCell>
                        <TableCell className="text-sm">{c.lastTaxMode}</TableCell>
                        <TableCell>
                          {c.status === "otomatis" && <Badge variant="secondary">Otomatis (REKONSILIASI)</Badge>}
                          {c.status === "sudah_direkonsiliasi" && <Badge variant="default">Sudah Direkonsiliasi</Badge>}
                          {c.status === "perlu_rekonsiliasi" && <Badge variant="destructive">Perlu Rekonsiliasi</Badge>}
                        </TableCell>
                        <TableCell className="text-right text-sm">
                          {c.totalPengembalian !== null ? formatRupiah(c.totalPengembalian) : "-"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Rincian Rekonsiliasi — {activeCandidate?.fullName}</DialogTitle>
            <DialogDescription>
              {savedRow ? `Status: ${STATUS_LABELS[savedRow.status] || savedRow.status} (snapshot tersimpan)` : "Pratinjau — belum disimpan"}
            </DialogDescription>
          </DialogHeader>

          {detailLoading ? (
            <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
          ) : displayData ? (
            <div className="space-y-4">
              {savedRow && (
                <Badge variant={STATUS_VARIANTS[savedRow.status] || "outline"}>{STATUS_LABELS[savedRow.status] || savedRow.status}</Badge>
              )}
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div className="text-muted-foreground">Penghasilan Bruto</div><div className="text-right">{formatRupiah(displayData.bruto)}</div>
                <div className="text-muted-foreground">Biaya Jabatan ({displayData.months_worked} bln)</div><div className="text-right">({formatRupiah(displayData.biaya_jabatan)})</div>
                <div className="text-muted-foreground">Iuran JHT + JP Karyawan</div><div className="text-right">({formatRupiah(displayData.iuran_pegawai)})</div>
                <div className="text-muted-foreground font-medium">Penghasilan Netto</div><div className="text-right font-medium">{formatRupiah(displayData.neto)}</div>
                <div className="text-muted-foreground">PTKP ({displayData.ptkp_status})</div><div className="text-right">({formatRupiah(displayData.ptkp_value)})</div>
                <div className="text-muted-foreground font-medium">PKP</div><div className="text-right font-medium">{formatRupiah(displayData.pkp)}</div>
                <div className="text-muted-foreground font-medium">PPh 21 Terutang Setahun</div><div className="text-right font-medium">{formatRupiah(displayData.pph_terutang)}</div>
                <div className="text-muted-foreground">PPh Dipotong Masa Sebelumnya</div><div className="text-right">{formatRupiah(displayData.pph_dipotong_sebelumnya)}</div>
                <div className="text-muted-foreground">PPh Masa Terakhir Tersimpan (TER)</div><div className="text-right">{formatRupiah(displayData.pph_bulan_terakhir_tersimpan)}</div>
                <div className="text-muted-foreground">PPh Masa Terakhir Seharusnya</div><div className="text-right">{formatRupiah(displayData.pph_masa_terakhir_seharusnya)}</div>
                <div className="font-semibold">{getPphLabel(displayData.total_pengembalian)}</div>
                <div className="text-right font-semibold text-primary">{formatRupiah(displayData.total_pengembalian)}</div>
              </div>

              {savedRow?.status === "paid" && (
                <div className="text-sm text-muted-foreground">
                  Dibayar: {savedRow.refund_paid_at ? new Date(savedRow.refund_paid_at).toLocaleDateString("id-ID") : "-"}
                  {savedRow.refund_reference ? ` (Ref: ${savedRow.refund_reference})` : ""}
                </div>
              )}
              {savedRow?.status === "reported" && (
                <div className="text-sm text-muted-foreground">
                  Nomor BPA1: {savedRow.bpa1_number || "-"}
                  {savedRow.spt_pembetulan_note ? ` — ${savedRow.spt_pembetulan_note}` : ""}
                </div>
              )}

              {savedRow?.status === "paid" && (
                <div className="space-y-2 border-t pt-4">
                  <Label htmlFor="bpa1Number">Nomor BPA1 (Coretax)</Label>
                  <Input id="bpa1Number" value={bpa1Number} onChange={(e) => setBpa1Number(e.target.value)} placeholder="Nomor BPA1 dari Coretax" />
                  <Label htmlFor="sptNote">Catatan pembetulan SPT Masa</Label>
                  <Textarea id="sptNote" value={sptNote} onChange={(e) => setSptNote(e.target.value)} placeholder="Catatan pembetulan SPT Masa (PER-12/PJ/2026)" />
                </div>
              )}
              {savedRow?.status === "approved" && (
                <div className="space-y-2 border-t pt-4">
                  <Label htmlFor="refundPaidAt">Tanggal pembayaran pengembalian</Label>
                  <Input id="refundPaidAt" type="date" value={refundPaidAt} onChange={(e) => setRefundPaidAt(e.target.value)} />
                  <Label htmlFor="refundReference">Referensi pembayaran</Label>
                  <Input id="refundReference" value={refundReference} onChange={(e) => setRefundReference(e.target.value)} placeholder="No. transfer / referensi" />
                </div>
              )}
            </div>
          ) : null}

          <DialogFooter className="flex-wrap gap-2">
            {displayData && (
              <Button variant="outline" onClick={downloadWorksheet} className="gap-2">
                <Download className="h-4 w-4" /> Unduh lembar kerja (PDF)
              </Button>
            )}
            {!savedRow && livePreview && (
              <Button onClick={handleSaveDraft} disabled={actionLoading}>Simpan sebagai draft</Button>
            )}
            {savedRow?.status === "draft" && (
              <Button onClick={handleApprove} disabled={actionLoading}>Setujui</Button>
            )}
            {savedRow?.status === "approved" && (
              <Button onClick={handleMarkPaid} disabled={actionLoading}>Tandai sudah dibayar</Button>
            )}
            {savedRow?.status === "paid" && (
              <Button onClick={handleMarkReported} disabled={actionLoading}>Tandai sudah dilaporkan</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
};

export default ResignTaxReconciliation;
