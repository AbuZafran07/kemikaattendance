import jsPDF from "jspdf";
import { loadImageAsBase64 } from "@/lib/payslipPdfGenerator";
import type { SettlementTax, SeveranceBreakdown, SeveranceTaxLayer } from "@/lib/severance";

// PDF rincian Final Settlement (prompt 08 bagian D): pesangon/UPMK/UPH/uang pisah beserta rumusnya,
// PPh 21 final pesangon per lapisan (prompt 09 bagian A), dan bukti potong PPh 21 final (1721-VI).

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
  tax?: SettlementTax | null;
}

const COMPONENT_LABEL: Record<string, string> = {
  up: "Uang pesangon", upmk: "UPMK", uph: "Uang penggantian hak", separation: "Uang pisah",
};
const layerLabel = (l: SeveranceTaxLayer) =>
  `${idrShort(l.from)} – ${l.to === null ? "seterusnya" : idrShort(l.to)} × ${l.rate}%`;
const idrShort = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;

/** Tabel lapisan PPh final; mengembalikan posisi y berikutnya. */
function drawTaxLayers(doc: jsPDF, layers: readonly SeveranceTaxLayer[], mx: number, right: number, startY: number): number {
  let y = startY;
  doc.setFont("helvetica", "bold");
  doc.text("Lapisan penghasilan bruto", mx, y);
  doc.text("Bagian kena pajak", mx + 95, y);
  doc.text("PPh 21", right, y, { align: "right" });
  doc.setFont("helvetica", "normal");
  y += 2;
  doc.line(mx, y, right, y);
  y += 6;
  for (const l of layers) {
    doc.text(layerLabel(l), mx, y);
    doc.text(idrShort(l.taxable), mx + 95, y);
    doc.text(idrShort(l.tax), right, y, { align: "right" });
    y += 6;
  }
  return y;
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
  if (data.tax) {
    y += 2;
    doc.setFont("helvetica", "bold");
    doc.text("PPh 21 final pesangon (PP 68/2009)", mx, y);
    doc.setFont("helvetica", "normal");
    y += 6;
    const taxed = data.tax.taxedComponents.map((c) => COMPONENT_LABEL[c] ?? c).join(", ") || "-";
    const lines = doc.splitTextToSize(`Dasar pengenaan (${taxed})`, 120);
    doc.text(lines, mx, y);
    doc.text(idr(data.tax.taxBase), right, y, { align: "right" });
    y += lines.length * 5 + 2;
    y = drawTaxLayers(doc, data.tax.layers, mx, right, y);
    doc.setFont("helvetica", "bold");
    doc.text("Total PPh 21 final", mx, y);
    doc.text(`− ${idr(data.tax.tax)}`, right, y, { align: "right" });
    doc.setFont("helvetica", "normal");
    y += 7;
  }
  doc.text("Pelunasan pinjaman", mx, y);
  doc.text(`− ${idr(data.loanPayoff)}`, right, y, { align: "right" });
  y += 7;
  doc.setFont("helvetica", "bold");
  doc.text("Neto diterima", mx, y);
  doc.text(idr(data.netAmount), right, y, { align: "right" });
  doc.setFont("helvetica", "normal");
  y += 10;
  doc.setFontSize(8);
  doc.text(doc.splitTextToSize(
    "PPh 21 final pesangon dihitung otomatis sesuai PP 68/2009. Konfirmasi ke konsultan pajak bila ada pembayaran bertahap (> 2 tahun pajak).",
    right - mx), mx, y);

  doc.save(`final-settlement-${data.employeeName.replace(/\s+/g, "-").toLowerCase()}.pdf`);
}

// ── Bukti potong PPh 21 final atas pesangon (formulir 1721-VI), terpisah dari 1721-A1 ──

export interface SeveranceTaxSlipData {
  number: string;
  employeeName: string;
  nik?: string | null;
  npwp?: string | null;
  address?: string | null;
  paymentDate: string;
  taxBase: number;
  tax: number;
  layers: readonly SeveranceTaxLayer[];
  withholder: { npwp?: string; nitku?: string; nama?: string; alamat?: string; penandatangan_nama?: string; penandatangan_nik_npwp?: string; kota_penerbitan?: string } | null;
}

export async function generateSeveranceTaxSlipPDF(data: SeveranceTaxSlipData, logoSrc: string): Promise<void> {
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
  doc.setFontSize(12);
  doc.text("BUKTI PEMOTONGAN PPh PASAL 21 YANG BERSIFAT FINAL", pw / 2, 36, { align: "center" });
  doc.setFontSize(10);
  doc.text("ATAS UANG PESANGON, UPMK, DAN UANG PENGGANTIAN HAK (Formulir 1721-VI)", pw / 2, 42, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`Nomor: ${data.number}`, pw / 2, 48, { align: "center" });
  doc.line(mx, 52, right, 52);

  const w = data.withholder;
  let y = 60;
  const section = (title: string, rows: [string, string][]) => {
    doc.setFont("helvetica", "bold");
    doc.text(title, mx, y);
    doc.setFont("helvetica", "normal");
    y += 6;
    for (const [k, v] of rows) {
      doc.text(k, mx, y);
      doc.text(`: ${v}`, mx + 50, y);
      y += 6;
    }
    y += 3;
  };
  section("A. Identitas penerima penghasilan", [
    ["Nama", data.employeeName],
    ["NIK", data.nik || "-"],
    ["NPWP", data.npwp || "-"],
    ["Alamat", data.address || "-"],
  ]);
  section("B. Penghasilan dan PPh dipotong", [
    ["Jenis penghasilan", "Pesangon/UPMK/UPH sekaligus (PP 68/2009)"],
    ["Tanggal dibayar", date(data.paymentDate)],
    ["Penghasilan bruto", idr(data.taxBase)],
  ]);
  doc.setFontSize(9);
  y = drawTaxLayers(doc, data.layers, mx, right, y);
  doc.setFont("helvetica", "bold");
  doc.text("PPh 21 final dipotong", mx, y);
  doc.text(idr(data.tax), right, y, { align: "right" });
  doc.setFont("helvetica", "normal");
  y += 10;
  section("C. Identitas pemotong", [
    ["NPWP / NITKU", `${w?.npwp || "-"} / ${w?.nitku || "-"}`],
    ["Nama", w?.nama || "-"],
    ["Alamat", w?.alamat || "-"],
  ]);
  y += 4;
  doc.text(`${w?.kota_penerbitan || ""}, ${date(data.paymentDate)}`, right, y, { align: "right" });
  y += 22;
  doc.text(w?.penandatangan_nama || "(Penandatangan)", right, y, { align: "right" });
  y += 5;
  doc.text(w?.penandatangan_nik_npwp || "", right, y, { align: "right" });
  y += 10;
  doc.setFontSize(8);
  doc.text(doc.splitTextToSize(
    "Bukti potong ini terpisah dari 1721-A1: penghasilan pesangon tidak digabung dengan penghasilan teratur dan tidak dihitung ulang di SPT Tahunan. Pembayaran bertahap lebih dari 2 tahun pajak: konfirmasi ke konsultan pajak.",
    right - mx), mx, y);

  doc.save(`bukti-potong-1721-VI-${data.employeeName.replace(/\s+/g, "-").toLowerCase()}.pdf`);
}
