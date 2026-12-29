import ExcelJS from "exceljs";
import { DEFAULT_TAX_BRACKETS, PTKP_VALUES } from "./payrollCalculation";
import {
  type EmployeePph21Sheet,
  type MonthLine,
  type Pph21ExportTaxConfig,
  MONTH_NAMES_ID,
  monthShortLabel,
  toSheetName,
} from "./pph21DecemberExport";

const NF = '#,##0;(#,##0);"-"';
const PCT = "0.00%";
const GREEN = "FF375623";
const NAVY = "FF1F3864";
const GREY = "FF808080";
const FILL_ER = "FFDDEBF7";
const FILL_EE = "FFEDEDED";
const FILL_LAST = "FFE2EFDA";
const FILL_LEGACY = "FFFFF2CC";
const FILL_PANEL = "FFF2F2F2";
const FILL_RESULT = "FFC6E0B4";
const FILL_TOTAL = "FFD9D9D9";
const FILL_SELISIH = "FFFCE4D6";
const BLUE = "FF0000FF";
const LINK_GREEN = "FF008000";

const font = (opts: Partial<ExcelJS.Font> = {}): Partial<ExcelJS.Font> => ({ name: "Arial", size: 9, ...opts });
const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const thin: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFBFBFBF" } }, bottom: { style: "thin", color: { argb: "FFBFBFBF" } },
  left: { style: "thin", color: { argb: "FFBFBFBF" } }, right: { style: "thin", color: { argb: "FFBFBFBF" } },
};
const quoteSheet = (name: string) => `'${name.replace(/'/g, "''")}'!`;
const fmtRp = (v: number) => new Intl.NumberFormat("id-ID").format(v);

type Col = { header: string; get?: (m: MonthLine) => number; group: "inc" | "er" | "ee" | "pot" };
const INCOME_COLS: Col[] = [
  { header: "Gaji Pokok", get: m => m.gajiPokok, group: "inc" },
  // Upah tetap PP 2027; 0 untuk bulan 2026.
  { header: "Tunj. Tetap Kehadiran", get: m => m.tunjTetapKehadiran, group: "inc" },
  { header: "Tunjangan Kehadiran", get: m => m.tunjKehadiran, group: "inc" },
  { header: "Tunjangan Operasional", get: m => m.tunjOperasional, group: "inc" },
  { header: "Tunjangan Jabatan", get: m => m.tunjJabatan, group: "inc" },
  { header: "Tunjangan Komunikasi", get: m => m.tunjKomunikasi, group: "inc" },
  { header: "Tunjangan Kesehatan", get: m => m.tunjKesehatan, group: "inc" },
  { header: "Tunjangan Perjalanan Dinas", get: m => m.tunjPerjalananDinas, group: "inc" },
  { header: "THR", get: m => m.thr, group: "inc" },
  { header: "Lembur", get: m => m.lembur, group: "inc" },
  { header: "Insentif Kinerja", get: m => m.insentifKinerja, group: "inc" },
  { header: "Insentif Penjualan", get: m => m.insentifPenjualan, group: "inc" },
  { header: "Bonus Tahunan", get: m => m.bonusTahunan, group: "inc" },
  { header: "Bonus Lainnya", get: m => m.bonusLainnya, group: "inc" },
  { header: "Pengembalian Employee", get: m => m.pengembalianEmployee, group: "inc" },
  { header: "Kompensasi PKWT", get: m => m.kompensasiPkwt, group: "inc" },
  { header: "JKK 0,24%", get: m => m.jkk, group: "er" },
  { header: "JKM 0,30%", get: m => m.jkm, group: "er" },
  { header: "JHT 3,7%", get: m => m.jhtEmployer, group: "er" },
  { header: "JP 2%", get: m => m.jpEmployer, group: "er" },
  { header: "Kesehatan 4%", get: m => m.kesEmployer, group: "er" },
  { header: "JHT 2%", get: m => m.jhtEmployee, group: "ee" },
  { header: "JP 1%", get: m => m.jpEmployee, group: "ee" },
  { header: "Kesehatan 1%", get: m => m.kesEmployee, group: "ee" },
  { header: "Pinjaman & Potongan Lain", get: m => m.potonganLain, group: "pot" },
  { header: "Bruto Tercatat", get: m => m.brutoTercatat, group: "pot" },
];
// Column numbers (1-based), diturunkan dari INCOME_COLS: A=Bulan, lalu penghasilan, BPJS perusahaan,
// BPJS karyawan, potongan, bruto tercatat, kemudian kolom hitungan & panel PPh tahunan.
const INC_LAST = 1 + INCOME_COLS.filter(c => c.group === "inc").length;
const C = {
  bulan: 1, incFirst: 2, incLast: INC_LAST,
  jkk: INC_LAST + 1, jkm: INC_LAST + 2, jhtEr: INC_LAST + 3, jpEr: INC_LAST + 4, kesEr: INC_LAST + 5,
  jhtEe: INC_LAST + 6, jpEe: INC_LAST + 7, kesEe: INC_LAST + 8, pot: INC_LAST + 9, brutoTercatat: INC_LAST + 10,
  brutoPajak: INC_LAST + 11, ter: INC_LAST + 12, pph: INC_LAST + 13, thp: INC_LAST + 14, gap: INC_LAST + 15,
  pLabel: INC_LAST + 16, pAux: INC_LAST + 17, pVal: INC_LAST + 18,
};
const L = (col: number) => {
  let s = "";
  for (let c = col; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s;
  return s;
};
const FIRST_ROW = 8;
const TOTAL_ROW = 20;

interface ParamRefs { rate: string; maxMonth: string; ptkpStatus: string; ptkpValue: string; brackets: { rateRef: string; limitRef: string | null; prevLimitRef: string | null; label: string }[] }

function writeParameterSheet(ws: ExcelJS.Worksheet, config: Pph21ExportTaxConfig): ParamRefs {
  ws.columns = [{ width: 42 }, { width: 22 }];
  ws.getCell("A1").value = "Parameter perhitungan PPh 21 tahunan (masa pajak terakhir)";
  ws.getCell("A1").font = font({ bold: true, size: 11 });
  ws.getCell("A3").value = "Status PTKP";
  ws.getCell("B3").value = "PTKP setahun (Rp)";
  ["A3", "B3"].forEach(a => (ws.getCell(a).font = font({ bold: true })));

  const statuses = [...Object.keys(PTKP_VALUES), ...Object.keys(config.ptkp).filter(k => !(k in PTKP_VALUES))];
  let r = 4;
  for (const s of statuses) {
    ws.getCell(r, 1).value = s;
    ws.getCell(r, 1).font = font();
    ws.getCell(r, 2).value = Number(config.ptkp[s] ?? PTKP_VALUES[s] ?? 0);
    ws.getCell(r, 2).numFmt = NF;
    ws.getCell(r, 2).font = font({ color: { argb: BLUE } });
    r++;
  }
  const ptkpFirst = 4;
  const ptkpLast = r - 1;
  ws.getCell(r, 1).value = "Sumber: UU HPP & PMK 101/2016; nilai dari Pengaturan PTKP aplikasi.";
  ws.getCell(r, 1).font = font();
  r += 2;

  const rateRow = r;
  ws.getCell(r, 1).value = "Biaya jabatan";
  ws.getCell(r, 2).value = config.rate;
  ws.getCell(r, 2).numFmt = "0%";
  r++;
  const maxRow = r;
  ws.getCell(r, 1).value = "Maks. biaya jabatan per bulan bekerja";
  ws.getCell(r, 2).value = config.maxYearly / 12;
  ws.getCell(r, 2).numFmt = NF;
  [rateRow, maxRow].forEach(row => {
    ws.getCell(row, 1).font = font({ bold: true });
    ws.getCell(row, 2).font = font({ color: { argb: BLUE } });
  });
  r++;
  ws.getCell(r, 1).value = `Sumber: PMK 168/2023 (maks. Rp${fmtRp(config.maxYearly)} setahun = Rp${fmtRp(config.maxYearly / 12)} × jumlah bulan bekerja).`;
  ws.getCell(r, 1).font = font();
  r += 2;

  ws.getCell(r, 1).value = "Lapisan PKP s.d. (Rp)";
  ws.getCell(r, 2).value = "Tarif Pasal 17";
  ws.getCell(r, 1).font = font({ bold: true });
  ws.getCell(r, 2).font = font({ bold: true });
  r++;
  const brackets = config.brackets?.length ? config.brackets : DEFAULT_TAX_BRACKETS;
  const bracketRefs: ParamRefs["brackets"] = [];
  let prevLimit: number | null = null;
  let prevRow: number | null = null;
  for (const b of brackets) {
    const infinite = !Number.isFinite(b.limit);
    ws.getCell(r, 1).value = infinite ? `di atas ${fmtRp(prevLimit ?? 0)}` : b.limit;
    if (!infinite) ws.getCell(r, 1).numFmt = NF;
    ws.getCell(r, 2).value = b.rate;
    ws.getCell(r, 2).numFmt = "0%";
    ws.getCell(r, 1).font = font({ color: infinite ? undefined : { argb: BLUE } });
    ws.getCell(r, 2).font = font({ color: { argb: BLUE } });
    const pct = `${Math.round(b.rate * 10000) / 100}%`.replace(".", ",");
    const label = infinite ? `${pct} × PKP di atas ${fmtRp(prevLimit ?? 0)}`
      : prevLimit === null ? `${pct} × PKP s.d. ${fmtRp(b.limit)}` : `${pct} × PKP ${fmtRp(prevLimit)}–${fmtRp(b.limit)}`;
    bracketRefs.push({ rateRef: `Parameter!$B$${r}`, limitRef: infinite ? null : `Parameter!$A$${r}`, prevLimitRef: prevRow ? `Parameter!$A$${prevRow}` : null, label });
    prevLimit = infinite ? prevLimit : b.limit;
    prevRow = r;
    r++;
  }
  ws.getCell(r, 1).value = "Sumber: Pasal 17 UU PPh s.t.d.t.d UU HPP; nilai dari Pengaturan tarif PPh 21 aplikasi.";
  ws.getCell(r, 1).font = font();

  return {
    rate: `Parameter!$B$${rateRow}`,
    maxMonth: `Parameter!$B$${maxRow}`,
    ptkpStatus: `Parameter!$A$${ptkpFirst}:$A$${ptkpLast}`,
    ptkpValue: `Parameter!$B$${ptkpFirst}:$B$${ptkpLast}`,
    brackets: bracketRefs,
  };
}

interface PanelRefs { bruto: string; months: string; bj: string; jht: string; jp: string; neto: string; ptkp: string; pkp: string; terutang: string; dipotong: string; masa: string; ket: string }

function writeEmployeeSheet(ws: ExcelJS.Worksheet, sheet: EmployeePph21Sheet, year: number, p: ParamRefs): PanelRefs {
  const lastName = MONTH_NAMES_ID[sheet.lastMonth - 1];
  ws.views = [{ state: "frozen", xSplit: 1, ySplit: 7, topLeftCell: "B8" }];
  for (let c = 1; c <= C.pVal; c++) ws.getColumn(c).width = 11.5;
  ws.getColumn(C.bulan).width = 9;
  ws.getColumn(C.gap).width = 2;
  ws.getColumn(C.pLabel).width = 32;
  ws.getColumn(C.pAux).width = 8;
  ws.getColumn(C.pVal).width = 18;

  ws.getCell("A1").value = `Rincian PPh 21 Tahun Pajak ${year} – Masa Pajak ${lastName} (Rekonsiliasi Tarif Pasal 17)`;
  ws.getCell("A1").font = font({ bold: true, size: 12 });
  const info: [string, string][] = [["Nama", sheet.name], ["Status PTKP", sheet.ptkpStatus], ["Kategori TER", sheet.terCategory]];
  info.forEach(([k, v], i) => {
    ws.getCell(2 + i, 1).value = k;
    ws.getCell(2 + i, 1).font = font({ bold: true });
    ws.getCell(2 + i, 3).value = v;
    ws.getCell(2 + i, 3).font = font();
  });
  const priorRange = sheet.lastMonth > 1 ? `${monthShortLabel(1, year).slice(0, 3)}–${monthShortLabel(sheet.lastMonth - 1, year).slice(0, 3)} = data tersimpan (angka biru), ` : "";
  ws.getCell("A5").value = `${priorRange}masa terakhir (${lastName}) = rumus Pasal 17. Baris kuning = bruto lama termasuk JHT/JP perusahaan.`;
  ws.getCell("A5").font = font({ color: { argb: "FF595959" } });

  // Group headers (row 6) and column headers (row 7)
  const groups: [number, number, string, string][] = [
    [C.incFirst, C.incLast, "PENGHASILAN", GREEN],
    [C.jkk, C.kesEr, "BPJS DIBAYAR PERUSAHAAN", NAVY],
    [C.jhtEe, C.kesEe, "BPJS KARYAWAN", GREY],
    [C.pot, C.thp, "POTONGAN, PAJAK & THP", GREEN],
    [C.pLabel, C.pVal, `PPh 21 Tahunan – Masa Pajak ${lastName} ${year}`, GREEN],
  ];
  for (const [from, to, label, color] of groups) {
    ws.mergeCells(6, from, 6, to);
    const cell = ws.getCell(6, from);
    cell.value = label;
    cell.fill = fill(color);
    cell.font = font({ bold: true, color: { argb: "FFFFFFFF" } });
    cell.alignment = { horizontal: "center", vertical: "middle" };
  }
  const headers = ["Bulan", ...INCOME_COLS.map(c => c.header), "Bruto Kena Pajak", "Tarif TER", "PPh 21", "Take Home Pay"];
  headers.forEach((h, i) => {
    const col = i + 1;
    const cell = ws.getCell(7, col);
    cell.value = h;
    const color = col >= C.jkk && col <= C.kesEr ? NAVY : col >= C.jhtEe && col <= C.kesEe ? GREY : GREEN;
    cell.fill = fill(color);
    cell.font = font({ bold: true, color: { argb: "FFFFFFFF" } });
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = thin;
  });
  ws.getRow(7).height = 36;
  ws.getCell(7, C.brutoTercatat).note = "Bruto Tercatat = bruto_income yang tersimpan di payroll aplikasi. Bulan legacy masih termasuk JHT 3,7% & JP 2% perusahaan.";
  ws.getCell(7, C.brutoPajak).note = "Bruto Kena Pajak = semua penghasilan + JKK + JKM + BPJS Kesehatan perusahaan. JHT 3,7% & JP 2% perusahaan TIDAK termasuk (PMK 168/2023).";

  const panelStart = FIRST_ROW;
  const bracketFirst = panelStart + 10;
  const terutangRow = bracketFirst + p.brackets.length;
  const dipotongRow = terutangRow + 1;
  const masaPanelRow = terutangRow + 2;
  const ketRow = terutangRow + 3;

  for (let m = 1; m <= 12; m++) {
    const r = FIRST_ROW + m - 1;
    const line = sheet.months[m - 1];
    const label = ws.getCell(r, C.bulan);
    label.value = monthShortLabel(m, year);
    label.font = font();
    label.border = thin;
    if (!line) {
      for (let c = 2; c <= C.thp; c++) ws.getCell(r, c).border = thin;
      continue;
    }
    const isLast = line.isLastPeriod;
    const rowFill = isLast ? FILL_LAST : line.isLegacy ? FILL_LEGACY : null;
    INCOME_COLS.forEach((col, i) => {
      const c = i + 2;
      const cell = ws.getCell(r, c);
      cell.value = col.get!(line);
      cell.numFmt = NF;
      cell.font = font({ bold: isLast, color: { argb: BLUE }, italic: (c === C.jhtEe || c === C.jpEe) && line.jhtJpEstimated });
      const groupFill = col.group === "er" ? FILL_ER : col.group === "ee" ? FILL_EE : null;
      const f = rowFill ?? groupFill;
      if (f) cell.fill = fill(f);
      cell.border = thin;
    });
    if (line.jhtJpEstimated) {
      const note = "Estimasi: pembagian JHT 2% / JP 1% dari total BPJS Ketenagakerjaan tersimpan (komponen upah atau konfigurasi tidak lengkap). Total tetap sama dengan data tersimpan.";
      ws.getCell(r, C.jhtEe).note = note;
      ws.getCell(r, C.jpEe).note = note;
    }
    const bruto = ws.getCell(r, C.brutoPajak);
    const incRange = `${L(C.incFirst)}${r}:${L(C.incLast)}${r}`;
    bruto.value = { formula: `SUM(${incRange})+${L(C.jkk)}${r}+${L(C.jkm)}${r}+${L(C.kesEr)}${r}` };
    const ter = ws.getCell(r, C.ter);
    const pph = ws.getCell(r, C.pph);
    const thp = ws.getCell(r, C.thp);
    if (isLast) {
      ter.value = "Pasal 17";
      pph.value = { formula: `${L(C.pVal)}${masaPanelRow}` };
      thp.value = { formula: `SUM(${incRange})-${L(C.jhtEe)}${r}-${L(C.jpEe)}${r}-${L(C.kesEe)}${r}-${L(C.pot)}${r}-${L(C.pph)}${r}` };
    } else {
      ter.value = line.terRate;
      pph.value = line.pph21Stored;
      thp.value = line.takeHomePayStored;
    }
    for (const cell of [bruto, ter, pph, thp]) {
      const stored = !isLast && cell !== bruto;
      cell.numFmt = cell === ter ? PCT : NF;
      cell.font = font({ bold: isLast, color: stored ? { argb: BLUE } : undefined });
      if (rowFill) cell.fill = fill(rowFill);
      cell.border = thin;
    }
    ws.getCell(r, C.bulan).font = font({ bold: isLast });
    if (rowFill) ws.getCell(r, C.bulan).fill = fill(line.isLegacy ? FILL_LEGACY : rowFill);
    if (line.isLegacy) ws.getCell(r, C.bulan).note = "Bruto lama termasuk JHT/JP perusahaan; dikoreksi di rekonsiliasi";
  }

  // Jumlah row
  const jl = ws.getCell(TOTAL_ROW, C.bulan);
  jl.value = "Jumlah";
  for (let c = 1; c <= C.thp; c++) {
    const cell = ws.getCell(TOTAL_ROW, c);
    if (c > 1 && c !== C.ter) {
      cell.value = { formula: `SUM(${L(c)}${FIRST_ROW}:${L(c)}${FIRST_ROW + 11})` };
      cell.numFmt = NF;
    }
    cell.fill = fill(FILL_TOTAL);
    cell.font = font({ bold: true });
    cell.border = thin;
  }

  // Right panel
  const V = (r: number) => `${L(C.pVal)}${r}`;
  const brutoRange = `${L(C.brutoPajak)}${FIRST_ROW}:${L(C.brutoPajak)}${FIRST_ROW + 11}`;
  const lastLineRow = FIRST_ROW + sheet.lastMonth - 1;
  const prior = sheet.lastMonth > 1 ? `SUM(${L(C.pph)}${FIRST_ROW}:${L(C.pph)}${lastLineRow - 1})` : "0";
  const priorLabel = sheet.lastMonth > 1 ? `PPh 21 dipotong ${monthShortLabel(1, year).slice(0, 3)}–${monthShortLabel(sheet.lastMonth - 1, year).slice(0, 3)}` : "PPh 21 dipotong bulan sebelumnya";
  const ketFormula = `IF(${V(masaPanelRow)}<0,"Lebih potong – dikembalikan ke karyawan di ${lastName}",IF(${V(masaPanelRow)}=0,"Nihil","Kurang potong – dipotong di ${lastName}"))`;

  type PanelLine = { row: number; label: string; aux?: ExcelJS.CellValue; auxFmt?: string; formula?: string; bold?: boolean; result?: boolean; fmt?: string };
  const lines: PanelLine[] = [
    { row: panelStart, label: "Penghasilan bruto setahun", formula: `${L(C.brutoPajak)}${TOTAL_ROW}`, bold: true },
    { row: panelStart + 1, label: "Jumlah bulan bekerja", formula: `COUNTIF(${brutoRange},">0")`, fmt: "0" },
    { row: panelStart + 2, label: "Pengurang:" },
    { row: panelStart + 3, label: "• Biaya jabatan", aux: { formula: p.rate }, auxFmt: "0%", formula: `MIN(${V(panelStart)}*${p.rate},${p.maxMonth}*${V(panelStart + 1)})` },
    { row: panelStart + 4, label: "• Iuran JHT karyawan", formula: `${L(C.jhtEe)}${TOTAL_ROW}` },
    { row: panelStart + 5, label: "• Iuran JP karyawan", formula: `${L(C.jpEe)}${TOTAL_ROW}` },
    { row: panelStart + 6, label: "Total pengurang", formula: `SUM(${V(panelStart + 3)}:${V(panelStart + 5)})`, bold: true },
    { row: panelStart + 7, label: "Penghasilan neto setahun", formula: `${V(panelStart)}-${V(panelStart + 6)}`, bold: true },
    { row: panelStart + 8, label: "PTKP", aux: { formula: "C3" }, formula: `INDEX(${p.ptkpValue},MATCH(C3,${p.ptkpStatus},0))` },
    { row: panelStart + 9, label: "PKP (dibulatkan ke bawah ribuan)", formula: `ROUNDDOWN(MAX(0,${V(panelStart + 7)}-${V(panelStart + 8)}),-3)`, bold: true },
    ...p.brackets.map((b, i): PanelLine => {
      const pkp = V(panelStart + 9);
      let formula: string;
      if (!b.prevLimitRef) formula = b.limitRef ? `${b.rateRef}*MIN(${pkp},${b.limitRef})` : `${b.rateRef}*${pkp}`;
      else if (b.limitRef) formula = `${b.rateRef}*MIN(MAX(${pkp}-${b.prevLimitRef},0),${b.limitRef}-${b.prevLimitRef})`;
      else formula = `${b.rateRef}*MAX(${pkp}-${b.prevLimitRef},0)`;
      return { row: bracketFirst + i, label: b.label, aux: { formula: b.rateRef }, auxFmt: "0%", formula };
    }),
    { row: terutangRow, label: "PPh 21 terutang setahun", formula: `SUM(${V(bracketFirst)}:${V(terutangRow - 1)})`, bold: true, result: true },
    { row: dipotongRow, label: priorLabel, formula: prior },
    { row: masaPanelRow, label: `PPh 21 ${lastName}`, formula: `${V(terutangRow)}-${V(dipotongRow)}`, bold: true, result: true },
    { row: ketRow, label: "Keterangan", formula: ketFormula, bold: true, result: true, fmt: "@" },
  ];
  for (const ln of lines) {
    const bg = fill(ln.result ? FILL_RESULT : FILL_PANEL);
    const lc = ws.getCell(ln.row, C.pLabel);
    lc.value = ln.label;
    const ac = ws.getCell(ln.row, C.pAux);
    if (ln.aux !== undefined) ac.value = ln.aux;
    if (ln.auxFmt) ac.numFmt = ln.auxFmt;
    const vc = ws.getCell(ln.row, C.pVal);
    if (ln.formula) vc.value = { formula: ln.formula };
    vc.numFmt = ln.fmt === "@" ? "General" : ln.fmt ?? NF;
    for (const cell of [lc, ac, vc]) {
      cell.fill = bg;
      cell.font = font({ bold: ln.bold });
    }
  }

  return {
    bruto: V(panelStart), months: V(panelStart + 1), bj: V(panelStart + 3), jht: V(panelStart + 4), jp: V(panelStart + 5),
    neto: V(panelStart + 7), ptkp: V(panelStart + 8), pkp: V(panelStart + 9),
    terutang: V(terutangRow), dipotong: V(dipotongRow), masa: V(masaPanelRow), ket: V(ketRow),
  };
}

function writeRekapSheet(ws: ExcelJS.Worksheet, items: { sheet: EmployeePph21Sheet; sheetName: string; refs: PanelRefs }[], monthName: string, year: number) {
  ws.views = [{ state: "frozen", xSplit: 2, ySplit: 3, topLeftCell: "C4" }];
  const headers = [
    "No", "Nama", "Status PTKP", "Bulan Bekerja", "Bruto Setahun", "Biaya Jabatan", "Iuran JHT+JP", "Neto", "PTKP", "PKP",
    "PPh Terutang Setahun", "Dipotong s.d. Bulan Sebelumnya", "PPh Masa Terakhir", "PPh Tersimpan di Aplikasi", "Selisih",
    "Total Koreksi Bruto Lama", "Keterangan",
  ];
  const widths = [5, 24, 11, 9, 15, 13, 13, 15, 13, 14, 15, 15, 15, 15, 13, 15, 44];
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  ws.getCell("A1").value = `Rekap PPh 21 Masa Pajak ${monthName} ${year}`;
  ws.getCell("A1").font = font({ bold: true, size: 12 });
  headers.forEach((h, i) => {
    const cell = ws.getCell(3, i + 1);
    cell.value = h;
    cell.fill = fill(GREEN);
    cell.font = font({ bold: true, color: { argb: "FFFFFFFF" } });
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = thin;
  });
  ws.getRow(3).height = 36;

  let r = 4;
  items.forEach(({ sheet, sheetName, refs }, idx) => {
    const q = quoteSheet(sheetName);
    const legacyRows = sheet.months
      .map((m, i) => (m?.isLegacy ? FIRST_ROW + i : null))
      .filter((x): x is number => x !== null);
    const cells: [ExcelJS.CellValue, "link" | "stored" | "plain" | "selisih"][] = [
      [idx + 1, "plain"],
      [{ formula: `${q}C2` }, "link"],
      [{ formula: `${q}C3` }, "link"],
      [{ formula: `${q}${refs.months}` }, "link"],
      [{ formula: `${q}${refs.bruto}` }, "link"],
      [{ formula: `${q}${refs.bj}` }, "link"],
      [{ formula: `${q}${refs.jht}+${q}${refs.jp}` }, "link"],
      [{ formula: `${q}${refs.neto}` }, "link"],
      [{ formula: `${q}${refs.ptkp}` }, "link"],
      [{ formula: `${q}${refs.pkp}` }, "link"],
      [{ formula: `${q}${refs.terutang}` }, "link"],
      [{ formula: `${q}${refs.dipotong}` }, "link"],
      [{ formula: `${q}${refs.masa}` }, "link"],
      [sheet.storedLastPph, "stored"],
      [sheet.mismatch ? { formula: `M${r}-N${r}` } : null, "selisih"],
      [legacyRows.length ? { formula: legacyRows.map(lr => `${q}${L(C.brutoTercatat)}${lr}-${q}${L(C.brutoPajak)}${lr}`).join("+") } : 0, legacyRows.length ? "link" : "plain"],
      [{ formula: `${q}${refs.ket}` }, "link"],
    ];
    cells.forEach(([value, kind], i) => {
      const cell = ws.getCell(r, i + 1);
      cell.value = value;
      if (i >= 3 && i <= 15) cell.numFmt = i === 3 ? "0" : NF;
      cell.font = font({ color: kind === "link" ? { argb: LINK_GREEN } : kind === "stored" ? { argb: BLUE } : undefined });
      if (kind === "selisih" && sheet.mismatch) cell.fill = fill(FILL_SELISIH);
      cell.border = thin;
    });
    r++;
  });

  const totalRow = r;
  ws.getCell(totalRow, 2).value = "Total";
  for (let c = 1; c <= headers.length; c++) {
    const cell = ws.getCell(totalRow, c);
    if (c >= 5 && c <= 16 && items.length) {
      cell.value = { formula: `SUM(${L(c)}4:${L(c)}${totalRow - 1})` };
      cell.numFmt = NF;
    }
    cell.fill = fill(FILL_TOTAL);
    cell.font = font({ bold: true });
    cell.border = thin;
  }
  const notes = [
    "Angka positif = kurang potong (dipotong di masa terakhir); negatif/(…) = lebih potong (dikembalikan ke karyawan).",
    "Teks hijau = tautan ke sheet karyawan. Angka biru = nilai tersimpan di payroll aplikasi (tidak diubah).",
    "Selisih diisi bila PPh masa terakhir hasil rumus berbeda lebih dari Rp1 dari PPh tersimpan di aplikasi.",
    "Total Koreksi Bruto Lama = JHT/JP perusahaan yang dikeluarkan dari bruto bulan legacy (Bruto Tercatat − Bruto Kena Pajak).",
  ];
  notes.forEach((t, i) => {
    const cell = ws.getCell(totalRow + 2 + i, 1);
    cell.value = t;
    cell.font = font();
  });
}

export async function buildPph21Workbook(
  sheets: EmployeePph21Sheet[],
  opts: { month: number; year: number; config: Pph21ExportTaxConfig },
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Kemika HRIS";
  wb.calcProperties = { fullCalcOnLoad: true };
  const monthName = MONTH_NAMES_ID[opts.month - 1];
  const rekap = wb.addWorksheet("Rekap");
  const used = new Set(["rekap", "parameter"]);
  const named = sheets.map(sheet => ({ sheet, sheetName: toSheetName(sheet.name, used) }));
  const employeeSheets = named.map(n => ({ ...n, ws: wb.addWorksheet(n.sheetName) }));
  const param = wb.addWorksheet("Parameter");
  const refs = writeParameterSheet(param, opts.config);
  const items = employeeSheets.map(({ sheet, sheetName, ws }) => ({ sheet, sheetName, refs: writeEmployeeSheet(ws, sheet, opts.year, refs) }));
  writeRekapSheet(rekap, items, monthName, opts.year);
  return wb;
}

export const pph21ExportFileName = (month: number, year: number) => `Rincian_PPh21_${MONTH_NAMES_ID[month - 1]}_${year}.xlsx`;
