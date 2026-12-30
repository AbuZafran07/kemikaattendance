import { useState, useEffect } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { FileText, Loader2, Download, Info, Sheet as SheetIcon } from "lucide-react";
import { formatRupiah, roundRupiahTax } from "@/lib/payrollCalculation";
import { loadTaxConfig } from "@/lib/payrollTaxData";
import { buildBpa1Summary, type BpaPayrollRow, type BpaProfile, type Bpa1Summary } from "@/lib/bpa1Summary";
import { exportToExcelFile } from "@/lib/excelExport";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import logo from "@/assets/logo.png";
import { SeverancePph21FinalCard } from "@/components/SeverancePph21FinalCard";

interface EmployeeBpa1Row {
  userId: string;
  profile: BpaProfile;
  summary: Bpa1Summary;
}

interface TaxWithholderConfig {
  npwp: string;
  nitku: string;
  nama: string;
  alamat: string;
  penandatangan_nama: string;
  penandatangan_nik_npwp: string;
  kota_penerbitan: string;
}

const currentYear = new Date().getFullYear();

const loadImageAsBase64 = (src: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width; canvas.height = img.height;
      canvas.getContext("2d")!.drawImage(img, 0, 0);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = reject;
    img.src = src;
  });

const BuktiPotong1721A1 = () => {
  const [selectedYear, setSelectedYear] = useState(currentYear);
  const [data, setData] = useState<EmployeeBpa1Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [withholderConfig, setWithholderConfig] = useState<TaxWithholderConfig | null>(null);
  const { toast } = useToast();
  const years = Array.from({ length: 5 }, (_, i) => currentYear - 3 + i);

  useEffect(() => { fetchData(); }, [selectedYear]);
  useEffect(() => { fetchWithholderConfig(); }, []);

  const fetchWithholderConfig = async () => {
    try {
      const { data: cfg, error } = await supabase.rpc("get_tax_withholder_config");
      if (error) throw error;
      setWithholderConfig(cfg as unknown as TaxWithholderConfig);
    } catch (error) {
      console.error("Error fetching tax withholder config:", error);
    }
  };

  const fetchData = async () => {
    setLoading(true);
    try {
      const taxConfig = await loadTaxConfig();
      const { data: periods } = await supabase
        .from("payroll_periods").select("id, month")
        .eq("year", selectedYear).eq("status", "finalized");

      if (!periods || periods.length === 0) { setData([]); setLoading(false); return; }

      const periodIds = periods.map((p) => p.id);
      const monthByPeriod = new Map(periods.map((p) => [p.id, p.month]));
      const { data: payrolls } = await supabase
        .from("payroll")
        .select("user_id, period_id, basic_salary, allowance, overtime_total, bruto_income, bruto_basis, bpjs_jht_employer, bpjs_jp_employer, bpjs_kes_employer, bpjs_jkk_employer, bpjs_jkm_employer, bpjs_ketenagakerjaan, pph21_monthly, ptkp_status, ptkp_value, thr, bonus_tahunan, insentif_kinerja, insentif_penjualan, bonus_lainnya, kompensasi_pkwt, potongan_mangkir, potongan_izin_tanpa_upah, koreksi_mangkir, potongan_cuti_melahirkan, potongan_sakit_berkepanjangan")
        .in("period_id", periodIds);

      if (!payrolls || payrolls.length === 0) { setData([]); setLoading(false); return; }

      const rowsByUser = new Map<string, BpaPayrollRow[]>();
      for (const p of payrolls) {
        const month = monthByPeriod.get(p.period_id);
        if (!month) continue;
        const arr = rowsByUser.get(p.user_id) || [];
        arr.push({ ...p, month, year: selectedYear });
        rowsByUser.set(p.user_id, arr);
      }

      const userIds = [...rowsByUser.keys()];
      const { data: profiles } = await supabase
        .from("profiles").select("id, full_name, nik, npwp, jabatan, departemen, address, resign_date")
        .in("id", userIds);
      const profileMap = new Map((profiles || []).map((p) => [p.id, p]));

      const { data: reconRows } = await supabase
        .from("pph21_resign_reconciliations").select("*")
        .eq("tax_year", selectedYear).in("user_id", userIds);
      const reconMap = new Map((reconRows || []).map((r) => [r.user_id, r]));

      const summaries: EmployeeBpa1Row[] = userIds
        .map((uid): EmployeeBpa1Row | null => {
          const profile = profileMap.get(uid);
          const rows = rowsByUser.get(uid);
          if (!profile || !rows?.length) return null;
          const recon = reconMap.get(uid);
          const summary = buildBpa1Summary(rows, profile, taxConfig, recon ? {
            bruto: recon.bruto, biaya_jabatan: recon.biaya_jabatan, iuran_pegawai: recon.iuran_pegawai,
            neto: recon.neto, ptkp_value: recon.ptkp_value, pkp: recon.pkp, pph_terutang: recon.pph_terutang,
            pph_dipotong_sebelumnya: recon.pph_dipotong_sebelumnya, pph_masa_terakhir_seharusnya: recon.pph_masa_terakhir_seharusnya,
            bpa1_number: recon.bpa1_number,
          } : undefined);
          return { userId: uid, profile, summary };
        })
        .filter((v): v is EmployeeBpa1Row => v !== null)
        .sort((a, b) => a.profile.full_name.localeCompare(b.profile.full_name));

      setData(summaries);
    } catch (error: any) {
      toast({ title: "Gagal memuat data", description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const generatePDF = async (emp: EmployeeBpa1Row) => {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const pageWidth = doc.internal.pageSize.getWidth();
    const mx = 15;

    try {
      const logoBase64 = await loadImageAsBase64(logo);
      doc.addImage(logoBase64, "PNG", mx, 10, 20, 20);
    } catch {}

    const withholderName = withholderConfig?.nama || "PT. KEMIKA KARYA PRATAMA";
    doc.setFontSize(14); doc.setFont("helvetica", "bold");
    doc.text(withholderName, mx + 24, 18);
    doc.setFontSize(9); doc.setFont("helvetica", "normal");
    doc.text(`NPWP: ${withholderConfig?.npwp || "-"}  NITKU: ${withholderConfig?.nitku || "-"}`, mx + 24, 24);
    doc.setDrawColor(0, 135, 81); doc.setLineWidth(1);
    doc.line(mx, 34, pageWidth - mx, 34);

    doc.setFontSize(12); doc.setFont("helvetica", "bold");
    doc.text("REKAP PERHITUNGAN PPh PASAL 21 TAHUNAN", pageWidth / 2, 44, { align: "center" });
    doc.setFontSize(10);
    doc.text("LEMBAR KERJA BPA1", pageWidth / 2, 50, { align: "center" });
    doc.setFontSize(9); doc.setFont("helvetica", "normal");
    doc.text(`Tahun Pajak: ${selectedYear}  |  Masa Perolehan: ${emp.summary.masaPerolehan}`, pageWidth / 2, 56, { align: "center" });
    doc.text(`Nomor BPA1: ${emp.summary.bpa1Number || "(diterbitkan Coretax)"}`, pageWidth / 2, 61, { align: "center" });

    let y = 69;
    doc.setFontSize(10); doc.setFont("helvetica", "bold");
    doc.text("A. IDENTITAS PENERIMA PENGHASILAN", mx, y); y += 6;
    doc.setFont("helvetica", "normal"); doc.setFontSize(9);
    for (const [label, val] of [
      ["Nama", emp.summary.identitas.nama],
      ["NIK", emp.summary.identitas.nik],
      ["NPWP", emp.summary.identitas.npwp],
      ["Jabatan", emp.summary.identitas.jabatan],
      ["Alamat", emp.summary.identitas.alamat],
      ["Status PTKP", `${emp.summary.identitas.ptkpStatus} (${emp.summary.identitas.jumlahTanggungan} tanggungan)`],
      ["Jenis Kelamin", emp.summary.identitas.jenisKelamin],
      ["Kode Objek Pajak", emp.summary.kodeObjekPajak],
      ["Jenis Pemotongan", emp.summary.jenisPemotongan],
      ["Status", emp.summary.status],
    ]) {
      doc.text(`${label}`, mx, y);
      doc.text(`: ${val}`, mx + 42, y);
      y += 5;
    }
    y += 3;

    doc.setFont("helvetica", "bold"); doc.setFontSize(10);
    doc.text("B. RINCIAN PENGHASILAN DAN PENGHITUNGAN PPh 21 (urutan BPA1)", mx, y); y += 5;

    autoTable(doc, {
      startY: y,
      head: [["No", "Uraian", "Jumlah (Rp)"]],
      body: emp.summary.lines.map((line) => [String(line.no), line.label, formatRupiah(roundRupiahTax(line.value))]),
      margin: { left: mx, right: mx },
      styles: { fontSize: 8, cellPadding: 2.5 },
      headStyles: { fillColor: [0, 135, 81], textColor: 255, fontStyle: "bold" },
      columnStyles: { 0: { cellWidth: 10, halign: "center" }, 1: { cellWidth: 110 }, 2: { halign: "right" } },
      didParseCell: (data) => {
        if ([8, 13, 15, 17, 19, 21, 23].includes(Number(data.row.raw?.[0]))) data.cell.styles.fontStyle = "bold";
      },
    });

    const finalY = (doc as any).lastAutoTable?.finalY || y + 150;

    if (emp.summary.brutoMismatch) {
      doc.setFontSize(8); doc.setTextColor(200, 0, 0);
      doc.text(`Catatan: rincian baris 1-7 tidak cocok dengan jumlah bruto tersimpan (selisih ${formatRupiah(emp.summary.brutoMismatchAmount)}).`, mx, finalY + 6);
      doc.setTextColor(0);
    }

    const signX = pageWidth - mx - 65;
    const kota = withholderConfig?.kota_penerbitan || "-";
    doc.setFontSize(9); doc.setFont("helvetica", "normal");
    doc.text(`${kota}, ${new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}`, signX, finalY + 14);
    doc.text("Pemotong Pajak,", signX, finalY + 20);
    doc.text(withholderConfig?.penandatangan_nama || "-", signX, finalY + 40);
    doc.text(withholderConfig?.penandatangan_nik_npwp || "", signX, finalY + 45);

    doc.setFontSize(8); doc.setFont("helvetica", "bold"); doc.setTextColor(180, 0, 0);
    doc.text("Bukan bukti potong resmi. BPA1 resmi diterbitkan dan diunduh melalui Coretax DJP.", mx, finalY + 55);
    doc.setTextColor(128); doc.setFont("helvetica", "normal"); doc.setFontSize(7);
    doc.text(`Dicetak pada: ${new Date().toLocaleString("id-ID")}`, mx, finalY + 60);

    doc.save(`Rekap-BPA1_${emp.profile.full_name.replace(/\s+/g, "_")}_${selectedYear}.pdf`);
    toast({ title: "PDF rekap BPA1 berhasil di-download" });
  };

  const generateAllPDF = async () => {
    for (const emp of data) {
      await generatePDF(emp);
    }
    toast({ title: "Semua rekap berhasil di-download", description: `${data.length} file PDF` });
  };

  const handleExportXlsx = async () => {
    const rows = data.map((emp) => {
      const base: Record<string, string | number> = {
        "Nama": emp.profile.full_name,
        "NIK": emp.profile.nik,
        "NPWP": emp.profile.npwp || "-",
        "Jabatan": emp.profile.jabatan,
        "PTKP": emp.summary.identitas.ptkpStatus,
        "Tanggungan": emp.summary.identitas.jumlahTanggungan,
        "Masa Perolehan": emp.summary.masaPerolehan,
        "Jenis Pemotongan": emp.summary.jenisPemotongan,
        "Kode Objek Pajak": emp.summary.kodeObjekPajak,
        "Status": emp.summary.status,
        "Rekonsiliasi Resign": emp.summary.isResignReconciliation ? "Ya" : "Tidak",
        "Nomor BPA1": emp.summary.bpa1Number || "",
      };
      for (const line of emp.summary.lines) base[`${line.no}. ${line.label}`] = roundRupiahTax(line.value);
      return base;
    });
    await exportToExcelFile(rows, "Rekap PPh21 BPA1", `Rekap-PPh21-BPA1-${selectedYear}.xlsx`);
    toast({ title: "Ekspor XLSX berhasil" });
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <FileText className="h-7 w-7 text-primary" /> Rekap PPh 21 Tahunan (BPA1)
            </h1>
            <p className="text-muted-foreground text-sm mt-1">
              Lembar kerja urutan BPA1 untuk input ke Coretax — bukan bukti potong resmi
            </p>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <Select value={String(selectedYear)} onValueChange={(v) => setSelectedYear(Number(v))}>
              <SelectTrigger className="w-[100px]"><SelectValue /></SelectTrigger>
              <SelectContent>{years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
            </Select>
            {data.length > 0 && (
              <>
                <Button onClick={handleExportXlsx} variant="outline" className="gap-2">
                  <SheetIcon className="h-4 w-4" /> Ekspor rekap (XLSX)
                </Button>
                <Button onClick={generateAllPDF} variant="outline" className="gap-2">
                  <Download className="h-4 w-4" /> Download Semua PDF
                </Button>
              </>
            )}
          </div>
        </div>

        {!withholderConfig?.npwp && (
          <Alert>
            <Info className="h-4 w-4" />
            <AlertDescription>
              Identitas pemotong belum diisi. Rekap tetap bisa dipakai, tetapi lengkapi di Pengaturan Biaya Jabatan
              → Identitas Pemotong PPh 21 agar PDF menampilkan NPWP/NITKU/kota/penandatangan yang benar.
            </AlertDescription>
          </Alert>
        )}
        <Alert>
          <Info className="h-4 w-4" />
          <AlertDescription>
            Bukan bukti potong resmi. BPA1 resmi diterbitkan dan diunduh melalui Coretax DJP — rekap ini hanya
            lembar kerja agar input ke Coretax tinggal menyalin.
          </AlertDescription>
        </Alert>

        {data.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card><CardContent className="pt-6"><p className="text-2xl font-bold">{data.length}</p><p className="text-xs text-muted-foreground">Total Karyawan</p></CardContent></Card>
            <Card><CardContent className="pt-6"><p className="text-lg font-bold">{formatRupiah(data.reduce((s, d) => s + d.summary.byLine[8], 0))}</p><p className="text-xs text-muted-foreground">Total Bruto Tahunan</p></CardContent></Card>
            <Card><CardContent className="pt-6"><p className="text-lg font-bold text-destructive">{formatRupiah(data.reduce((s, d) => s + d.summary.byLine[21], 0))}</p><p className="text-xs text-muted-foreground">Total PPh 21 Terutang</p></CardContent></Card>
          </div>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Data Pajak Tahunan — {selectedYear}</CardTitle>
            <CardDescription>Berdasarkan payroll yang sudah difinalisasi</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
            ) : data.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">
                <FileText className="h-12 w-12 mx-auto mb-3 opacity-30" />
                <p className="font-medium">Belum ada data payroll yang difinalisasi</p>
                <p className="text-sm mt-1">Finalisasi payroll terlebih dahulu untuk membuat rekap</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[40px]">No</TableHead>
                      <TableHead>Nama</TableHead>
                      <TableHead>PTKP</TableHead>
                      <TableHead>Masa Perolehan</TableHead>
                      <TableHead>Jenis Pemotongan</TableHead>
                      <TableHead className="text-right">Bruto (8)</TableHead>
                      <TableHead className="text-right">PKP (17)</TableHead>
                      <TableHead className="text-right">PPh Terutang (21)</TableHead>
                      <TableHead className="text-right">PPh Masa Terakhir (23)</TableHead>
                      <TableHead>Kecocokan</TableHead>
                      <TableHead>Resign</TableHead>
                      <TableHead className="w-[80px]"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.map((emp, idx) => (
                      <TableRow key={emp.userId}>
                        <TableCell className="text-muted-foreground">{idx + 1}</TableCell>
                        <TableCell className="font-medium">{emp.profile.full_name}</TableCell>
                        <TableCell><Badge variant="outline">{emp.summary.identitas.ptkpStatus}</Badge></TableCell>
                        <TableCell className="text-sm">{emp.summary.masaPerolehan}</TableCell>
                        <TableCell className="text-sm">{emp.summary.jenisPemotongan}</TableCell>
                        <TableCell className="text-right text-sm">{formatRupiah(emp.summary.byLine[8])}</TableCell>
                        <TableCell className="text-right text-sm">{formatRupiah(emp.summary.byLine[17])}</TableCell>
                        <TableCell className="text-right text-sm text-destructive">{formatRupiah(emp.summary.byLine[21])}</TableCell>
                        <TableCell className="text-right text-sm">{formatRupiah(emp.summary.byLine[23])}</TableCell>
                        <TableCell>
                          {emp.summary.brutoMismatch
                            ? <Badge variant="destructive">Rincian tidak cocok</Badge>
                            : <Badge variant="secondary">Cocok</Badge>}
                        </TableCell>
                        <TableCell>
                          {emp.summary.isResignReconciliation && <Badge variant="outline">Rekonsiliasi resign</Badge>}
                        </TableCell>
                        <TableCell>
                          <Button variant="ghost" size="sm" className="h-7 px-2 gap-1" onClick={() => generatePDF(emp)}>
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

        <SeverancePph21FinalCard year={selectedYear} withholder={withholderConfig} />
      </div>
    </DashboardLayout>
  );
};

export default BuktiPotong1721A1;
