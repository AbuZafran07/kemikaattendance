import { test, expect, describe } from 'bun:test';
import { findFineEvents, tierAmount, computeFine, applyDeductionCap, trimDetailToTotal } from './disciplineFine.ts';

// Nilai parameter PP 2027 (fine.*), diberikan sebagai input — bukan konstanta kode.
const tiers = [{ from_occurrence: 1, amount: 25000 }, { from_occurrence: 3, amount: 50000 }, { from_occurrence: 5, amount: 75000 }];
const cap = 300000;

const lateEvents = (n) => Array.from({ length: n }, (_, i) => ({
  date: `2027-01-${String(4 + i).padStart(2, '0')}`, type: 'telat', counted: true,
}));

describe('tingkat & batas per periode', () => {
  test('nominal per urutan kejadian', () => {
    expect([1, 2, 3, 4, 5, 9].map((n) => tierAmount(tiers, n))).toEqual([25000, 25000, 50000, 50000, 75000, 75000]);
    expect(tierAmount([], 1)).toBe(0);
  });

  test('0, 2, 4, 7 kejadian', () => {
    expect(computeFine([], tiers, cap)).toEqual({ detail: [], count: 0, total: 0 });
    expect(computeFine(lateEvents(2), tiers, cap).total).toBe(50000);
    expect(computeFine(lateEvents(4), tiers, cap).total).toBe(150000);
    // 25+25+50+50+75+75 = 300.000, kejadian ke-7 sudah di batas → 0
    const seven = computeFine(lateEvents(7), tiers, cap);
    expect(seven.total).toBe(300000);
    expect(seven.count).toBe(7);
    expect(seven.detail[6]).toMatchObject({ occurrence: 7, tier_amount: 75000, amount: 0 });
  });

  test('12 kejadian: total tetap batas, semua tetap dihitung untuk SP', () => {
    const r = computeFine(lateEvents(12), tiers, cap);
    expect(r.total).toBe(300000);
    expect(r.count).toBe(12);
    expect(r.detail.filter((d) => d.amount > 0)).toHaveLength(6);
  });

  test('batas memotong sebagian kejadian', () => {
    const r = computeFine(lateEvents(5), tiers, 200000);
    expect(r.detail.map((d) => d.amount)).toEqual([25000, 25000, 50000, 50000, 50000]);
    expect(computeFine(lateEvents(9), tiers, null).total).toBe(25000 * 2 + 50000 * 2 + 75000 * 5);
  });
});

describe('findFineEvents', () => {
  const base = {
    lateReasons: new Map(), forgotCovered: [], permitCovered: [], lastCountableDate: '2027-01-20',
  };
  const row = (id, date, extra = {}) => ({ id, date, late_minutes: 0, status: 'hadir', check_out_time: `${date}T10:00:00Z`, ...extra });

  test('telat tanpa alasan disetujui dihitung; darurat & alasan disetujui tidak (tetap tercatat)', () => {
    const lateReasons = new Map([
      ['b', { status: 'approved', category: 'darurat', attachment_url: 'bukti.jpg' }],
      ['c', { status: 'approved', category: 'biasa' }],
      ['d', { status: 'pending' }],
      ['e', { status: 'rejected' }],
      ['f', { status: 'approved', category: 'darurat', attachment_url: null }],
    ]);
    const attendance = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => row(id, `2027-01-0${4 + i}`, { late_minutes: 10, status: 'terlambat' }));
    const ev = findFineEvents({ ...base, attendance, lateReasons });
    expect(ev.map((e) => [e.counted, e.excluded ?? null])).toEqual([
      [true, null], [false, 'darurat'], [false, 'alasan_disetujui'], [false, 'alasan_menunggu'], [true, null], [false, 'alasan_disetujui'],
    ]);
  });

  test('tidak absen pulang & pulang cepat, kecuali ada pengajuan yang disetujui', () => {
    const attendance = [
      row('a', '2027-01-04', { check_out_time: null }),
      row('b', '2027-01-05', { check_out_time: null }),
      row('c', '2027-01-06', { status: 'pulang_cepat' }),
      row('d', '2027-01-07', { status: 'pulang_cepat' }),
      row('e', '2027-01-08', { late_minutes: 5, status: 'pulang_cepat' }),
    ];
    const ev = findFineEvents({
      ...base, attendance,
      forgotCovered: [{ start: '2027-01-05', end: '2027-01-05' }],
      permitCovered: [{ start: '2027-01-07', end: '2027-01-07' }],
    });
    expect(ev.map((e) => `${e.date}:${e.type}:${e.counted}`)).toEqual([
      '2027-01-04:tidak_absen_pulang:true', '2027-01-05:tidak_absen_pulang:false',
      '2027-01-06:pulang_cepat:true', '2027-01-07:pulang_cepat:false',
      '2027-01-08:telat:true', '2027-01-08:pulang_cepat:true',
    ]);
  });

  test('hari ini belum dinilai; Direksi/Komisaris dikecualikan', () => {
    const attendance = [row('a', '2027-01-21', { check_out_time: null })];
    expect(findFineEvents({ ...base, attendance })).toEqual([]);
    expect(findFineEvents({ ...base, exempt: true, attendance: [row('a', '2027-01-04', { late_minutes: 30 })] })).toEqual([]);
  });
});

describe('batas total potongan 50% upah yang dibayarkan', () => {
  test('denda utuh bila masih di bawah batas', () => {
    expect(applyDeductionCap({ fine: 150000, paidWage: 6000000, loanDeduction: 1000000, otherDeduction: 0, maxPercent: 50 }))
      .toEqual({ applied: 150000, skipped: 0 });
  });

  test('sisa denda tidak dipotong bila melewati batas', () => {
    // 50% × 4.000.000 = 2.000.000; pinjaman 1.800.000 → ruang 200.000
    expect(applyDeductionCap({ fine: 300000, paidWage: 4000000, loanDeduction: 1800000, otherDeduction: 0, maxPercent: 50 }))
      .toEqual({ applied: 200000, skipped: 100000 });
    expect(applyDeductionCap({ fine: 300000, paidWage: 4000000, loanDeduction: 1500000, otherDeduction: 600000, maxPercent: 50 }))
      .toEqual({ applied: 0, skipped: 300000 });
  });

  test('detail ikut dipangkas dari kejadian terakhir', () => {
    const { detail } = computeFine(lateEvents(4), tiers, cap); // 25+25+50+50
    expect(trimDetailToTotal(detail, 80000).map((d) => d.amount)).toEqual([25000, 25000, 30000, 0]);
  });
});

test('baris slip denda: kosong untuk payroll lama, jumlah kejadian dihitung', async () => {
  const { getFineSlipLines } = await import('./disciplineFine.ts');
  expect(getFineSlipLines({})).toEqual({ deduction: null, refund: null });
  const { detail, total } = computeFine([...lateEvents(7), { date: '2027-01-30', type: 'telat', counted: false, excluded: 'darurat' }], tiers, cap);
  expect(getFineSlipLines({ denda_disiplin: total, denda_disiplin_detail: detail, pengembalian_denda: 25000 })).toEqual({
    deduction: { label: 'Denda Disiplin (7 kejadian)', amount: 300000 },
    refund: { label: 'Pengembalian Denda Disiplin', amount: 25000 },
  });
});

test('pesan error keberatan diterjemahkan', async () => {
  const { translateFineError } = await import('./disciplineFineErrors.ts');
  expect(translateFineError('BATAS_KEBERATAN_LEWAT_3')).toEqual({ key: 'disciplineFine.errors.BATAS_KEBERATAN_LEWAT', values: { days: 3 } });
  expect(translateFineError('ERROR: KEBERATAN_SUDAH_DIAJUKAN').key).toBe('disciplineFine.errors.KEBERATAN_SUDAH_DIAJUKAN');
  expect(translateFineError('new row violates check constraint "fine_objections_reason_check"').key).toBe('disciplineFine.errors.ALASAN_PENDEK');
  expect(translateFineError('x').key).toBe('disciplineFine.errors.raw');
});

test('dana kesejahteraan: total per periode & saldo berjalan', async () => {
  const { summarizeWelfareFund } = await import('./welfareFund.ts');
  const rows = summarizeWelfareFund(
    [{ id: 'feb', month: 2, year: 2027 }, { id: 'jan', month: 1, year: 2027 }],
    [
      { period_id: 'jan', denda_disiplin: 50000 }, { period_id: 'jan', denda_disiplin: 300000 }, { period_id: 'jan', denda_disiplin: 0 },
      { period_id: 'feb', denda_disiplin: 25000, pengembalian_denda: 25000 }, { period_id: 'feb', pengembalian_denda: 50000 },
    ],
  );
  expect(rows.map((r) => [r.month, r.employees, r.fines, r.refunds, r.net, r.balance])).toEqual([
    [1, 2, 350000, 0, 350000, 350000],
    [2, 1, 25000, 75000, -50000, 300000],
  ]);
});
