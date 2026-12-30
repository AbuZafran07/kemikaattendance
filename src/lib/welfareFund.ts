// Rekap Dana Kesejahteraan Karyawan: denda disiplin yang dipotong per periode payroll final,
// dikurangi pengembalian dari keberatan yang disetujui, dengan saldo berjalan.

export interface WelfarePeriodInput {
  id: string;
  month: number;
  year: number;
}

export interface WelfareRow {
  periodId: string;
  month: number;
  year: number;
  employees: number;
  fines: number;
  refunds: number;
  net: number;
  balance: number;
}

export function summarizeWelfareFund(
  periods: readonly WelfarePeriodInput[],
  payroll: ReadonlyArray<{ period_id: string; denda_disiplin?: number | null; pengembalian_denda?: number | null }>,
): WelfareRow[] {
  const sorted = [...periods].sort((a, b) => a.year - b.year || a.month - b.month);
  let balance = 0;
  return sorted.map((p) => {
    const rows = payroll.filter((r) => r.period_id === p.id);
    const fines = rows.reduce((s, r) => s + (Number(r.denda_disiplin) || 0), 0);
    const refunds = rows.reduce((s, r) => s + (Number(r.pengembalian_denda) || 0), 0);
    const net = fines - refunds;
    balance += net;
    return {
      periodId: p.id, month: p.month, year: p.year,
      employees: rows.filter((r) => (Number(r.denda_disiplin) || 0) > 0).length,
      fines, refunds, net, balance,
    };
  });
}
