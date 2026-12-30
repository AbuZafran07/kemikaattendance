import jsPDF from "jspdf";
import { loadImageAsBase64 } from "@/lib/payslipPdfGenerator";
import type { SeveranceBreakdown } from "@/lib/severance";

// PDF rincian Final Settlement (prompt 08 bagian D): pesangon/UPMK/UPH/uang pisah beserta rumusnya.

export interface FinalSettlementPdfData {
  employeeName: string;
  nik?: string | null;
  jabatan?: string | null;
  departemen?: string | null;
  resignDate: string;
  periodLabel: string;
  breakdown: SeveranceBreakdown;
  finalAmount: number;
  overrideReason?: string | null;
  loanPayoff: number;
  netAmount: number;
}

const idr = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;
const num = (n: number) => n.toLocaleString("id-ID");
const date = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });

export async function generateFinalSettlementPDF(data: FinalSettlementPdfData, logoSrc: string): Promise<void> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pw = doc.internal.pageSize.getWidth();
  const mx = 15;
  const right = pw - mx;
  try {
    doc.addImage(await loadImageAsBase64(logoSrc), "PNG", mx, 12, 35, 16);
  } catch {
    /* logo opsional */
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("RINCIAN FINAL SETTLEMENT", pw / 2, 38, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text("UU No. 27 Tahun 2026 Pasal 232–249 · Peraturan Perusahaan Kemika 2027–2029", pw / 2, 44, { align: "center" });
  doc.setLineWidth(0.4);
  doc.line(mx, 48, right, 48);

  const b = data.breakdown;
  let y = 56;
  doc.setFontSize(10);
  const info: [string, string][] = [
    ["Nama", data.employeeName],
    ["NIK", data.nik || "-"],
    ["Jabatan / Departemen", `${data.jabatan || "-"} / ${data.departemen || "-"}`],
    ["Mulai bekerja", b.serviceStart ? date(b.serviceStart) : "-"],
    ["Tanggal resign", date(data.resignDate)],
    ["Masa kerja", `${b.years} tahun penuh`],
    ["Alasan", b.reason],
    ["Upah tetap (gaji pokok + tunjangan tetap)", idr(b.wage)],
    ["Periode pembayaran", data.periodLabel],
  ];
  for (const [k, v] of info) {
    doc.text(k, mx, y);
    doc.text(`: ${v}`, mx + 70, y);
    y += 6;
  }

  y += 4;
  doc.setFont("helvetica", "bold");
  doc.text("Komponen", mx, y);
  doc.text("Rumus", mx + 55, y);
  doc.text("Nominal", right, y, { align: "right" });
  doc.setFont("helvetica", "normal");
  y += 2;
  doc.line(mx, y, right, y);
  y += 6;
  const rows: [string, string, number][] = [
    ["Uang pesangon (UP)", `${num(b.up.factor)} × ${num(b.up.months)} bln × upah`, b.up.amount],
    ["Uang penghargaan masa kerja (UPMK)", `${num(b.upmk.factor)} × ${num(b.upmk.months)} bln × upah`, b.upmk.amount],
    ["Uang penggantian hak: sisa cuti", `(${num(b.uph.annualLeaveDays)} + ${num(b.uph.longLeaveDays)} hari) × upah ÷ ${b.uph.leaveDivisor}`, b.uph.leaveAmount],
    ["Uang penggantian hak: biaya pulang", "input HR", b.uph.travelHome],
    ["Uang penggantian hak: hak lain PK/PP", "input HR", b.uph.otherRights],
    ["Uang pisah", `${num(b.separation.factor)} × ${num(b.separation.months)} bln × upah`, b.separation.amount],
  ];
  for (const [label, formula, amount] of rows) {
    doc.text(label, mx, y);
    doc.text(doc.splitTextToSize(formula, 70), mx + 55, y);
    doc.text(idr(amount), right, y, { align: "right" });
    y += 7;
  }
  doc.line(mx, y - 3, right, y - 3);
  y += 2;
  doc.setFont("helvetica", "bold");
  doc.text("Rekomendasi sistem", mx, y);
  doc.text(idr(b.total), right, y, { align: "right" });
  y += 7;
  doc.text("Nominal akhir", mx, y);
  doc.text(idr(data.finalAmount), right, y, { align: "right" });
  doc.setFont("helvetica", "normal");
  y += 6;
  if (data.overrideReason) {
    const lines = doc.splitTextToSize(`Alasan koreksi HR: ${data.overrideReason}`, right - mx);
    doc.text(lines, mx, y);
    y += lines.length * 5 + 2;
  }
  doc.text("Pelunasan pinjaman", mx, y);
  doc.text(`− ${idr(data.loanPayoff)}`, right, y, { align: "right" });
  y += 7;
  doc.setFont("helvetica", "bold");
  doc.text("Net final settlement", mx, y);
  doc.text(idr(data.netAmount), right, y, { align: "right" });
  doc.setFont("helvetica", "normal");
  y += 10;
  doc.setFontSize(8);
  doc.text(doc.splitTextToSize(
    "PPh 21 atas pesangon bersifat final dengan tarif terpisah; konfirmasikan ke konsultan pajak sebelum dibayarkan.",
    right - mx), mx, y);

  doc.save(`final-settlement-${data.employeeName.replace(/\s+/g, "-").toLowerCase()}.pdf`);
}
