import { test, expect } from 'bun:test';
import {
  addMonthsIso, capReducedPay, computeReducedPay, describeReducedPay, maternityEpisodes, monthNumberSince,
  parsePaySchedule, percentForMonth,
} from './leavePaySchedule';
import { getCutoffPeriodBounds } from './tenureCalculation';
import { format } from 'date-fns';

const maternity = parsePaySchedule([{ from_month: 1, to_month: 4, percent: 100 }, { from_month: 5, to_month: 6, percent: 75 }]);

const period = (month, year) => {
  const b = getCutoffPeriodBounds(month, year, 21);
  return { periodStart: format(b.start, 'yyyy-MM-dd'), periodEnd: format(b.end, 'yyyy-MM-dd') };
};

test('bulan ke-n sejak tanggal mulai', () => {
  expect(monthNumberSince('2027-02-01', '2027-02-01')).toBe(1);
  expect(monthNumberSince('2027-02-01', '2027-02-28')).toBe(1);
  expect(monthNumberSince('2027-02-01', '2027-03-01')).toBe(2);
  expect(monthNumberSince('2027-02-01', '2027-06-01')).toBe(5);
  expect(monthNumberSince('2027-02-01', '2027-07-31')).toBe(6);
  expect(monthNumberSince('2027-01-31', '2027-02-27')).toBe(1);
  expect(monthNumberSince('2027-01-31', '2027-02-28')).toBe(2);
  expect(addMonthsIso('2027-01-31', 1)).toBe('2027-02-28');
});

test('persen per bulan dari parameter; di luar tabel = 100%', () => {
  expect(percentForMonth(maternity, 4)).toBe(100);
  expect(percentForMonth(maternity, 5)).toBe(75);
  expect(percentForMonth(maternity, 7)).toBe(100);
});

// Cuti melahirkan 6 bulan mulai 2027-02-01: dasar 3 bulan + perpanjangan 3 bulan (surat dokter).
const requests = [
  { id: 'base', user_id: 'u', start_date: '2027-02-01', end_date: '2027-04-30', maternity_parent_id: null },
  { id: 'ext', user_id: 'u', start_date: '2027-05-01', end_date: '2027-07-31', maternity_parent_id: 'base' },
];
const run = (month, year) => computeReducedPay({
  episodes: maternityEpisodes(requests), ...period(month, year), holidays: [], tiers: maternity,
  fullFixedWage: 6_300_000, dailyDivisor: 21,
});

test('cuti melahirkan 6 bulan mulai 2027-02-01: bulan ke-5–6 (Juni–Juli 2027) dibayar 75%', () => {
  expect(run(5, 2027)).toEqual({ days: 0, amount: 0, detail: [] }); // 21 Apr – 20 Mei: bulan ke-3–4
  // Periode Juni (21 Mei – 20 Jun): 1–20 Jun = 14 hari kerja bulan ke-5.
  expect(run(6, 2027)).toEqual({ days: 14, amount: 1_050_000, detail: [{ month: 5, percent: 75, days: 14, amount: 1_050_000 }] });
  // Periode Juli (21 Jun – 20 Jul): 21–30 Jun bulan ke-5 (8 hari), 1–20 Jul bulan ke-6 (14 hari).
  const jul = run(7, 2027);
  expect(jul.detail).toEqual([
    { month: 5, percent: 75, days: 8, amount: 600_000 },
    { month: 6, percent: 75, days: 14, amount: 1_050_000 },
  ]);
  // Periode Agustus (21 Jul – 20 Agu): sisa bulan ke-6, 21–30 Jul = 8 hari kerja (31 Jul Sabtu).
  expect(run(8, 2027)).toMatchObject({ days: 8, amount: 600_000 });
  expect(run(9, 2027).amount).toBe(0);
});

test('keguguran 45 hari dibayar penuh: tidak ada jadwal → tanpa potongan', () => {
  const r = computeReducedPay({
    episodes: [{ start: '2027-03-01', ranges: [{ start: '2027-03-01', end: '2027-04-14' }] }],
    ...period(4, 2027), holidays: [], tiers: [], fullFixedWage: 6_300_000, dailyDivisor: 21,
  });
  expect(r.amount).toBe(0);
});

test('hari libur tidak dihitung; potongan dibatasi sisa upah tetap', () => {
  const r = computeReducedPay({
    episodes: maternityEpisodes(requests), ...period(6, 2027), holidays: [{ date: '2027-06-01' }], tiers: maternity,
    fullFixedWage: 6_300_000, dailyDivisor: 21,
  });
  expect(r.days).toBe(13);
  expect(capReducedPay(1_000_000, 400_000)).toBe(400_000);
  expect(capReducedPay(1_000_000, -5)).toBe(0);
});

test('label slip', () => {
  expect(describeReducedPay([{ month: 5, percent: 75 }, { month: 6, percent: 75 }])).toEqual({ months: '5–6', percents: '75%' });
  expect(describeReducedPay([{ month: 9, percent: 50 }])).toEqual({ months: '9', percents: '50%' });
});

const longSick = parsePaySchedule([
  { from_month: 1, to_month: 4, percent: 100 }, { from_month: 5, to_month: 8, percent: 75 },
  { from_month: 9, to_month: 12, percent: 50 }, { from_month: 13, to_month: null, percent: 25 },
]);

test('episode sakit berkepanjangan 10 bulan: bulan 1–4 penuh, 5–8 75%, 9–10 50%', async () => {
  const { longSickEpisodes } = await import('./leavePaySchedule');
  // Dua pengajuan bertanda yang bersambung (berikutnya mulai Senin setelah Jumat) = satu episode.
  const episodes = longSickEpisodes([
    { user_id: 'u', start_date: '2027-01-04', end_date: '2027-05-28' },
    { user_id: 'u', start_date: '2027-05-31', end_date: '2027-11-03' },
  ], []);
  expect(episodes).toHaveLength(1);
  expect(episodes[0].start).toBe('2027-01-04');
  const r = computeReducedPay({ episodes, periodStart: '2027-01-04', periodEnd: '2027-11-03', holidays: [], tiers: longSick, fullFixedWage: 4_200_000, dailyDivisor: 21 });
  expect(r.detail.map((d) => [d.month, d.percent])).toEqual([[5, 75], [6, 75], [7, 75], [8, 75], [9, 50], [10, 50]]);
  const may = r.detail.find((d) => d.month === 5); // 4 Mei – 3 Jun 2027
  expect(may.amount).toBe(Math.round(0.25 * 4_200_000 * may.days / 21));
  const sep = r.detail.find((d) => d.month === 9);
  expect(sep.amount).toBe(Math.round(0.5 * 4_200_000 * sep.days / 21));
  // Bulan 1–4 penuh: tidak ada hari sebelum 4 Mei yang dipotong.
  expect(computeReducedPay({ episodes, periodStart: '2027-01-04', periodEnd: '2027-05-03', holidays: [], tiers: longSick, fullFixedWage: 4_200_000, dailyDivisor: 21 }).amount).toBe(0);
});

test('jeda lebih dari satu hari kerja = episode baru', async () => {
  const { longSickEpisodes } = await import('./leavePaySchedule');
  const eps = longSickEpisodes([
    { user_id: 'u', start_date: '2027-01-04', end_date: '2027-01-29' },
    { user_id: 'u', start_date: '2027-02-02', end_date: '2027-02-05' },
  ], []);
  expect(eps.map((e) => e.start)).toEqual(['2027-01-04', '2027-02-02']);
});

test('status dashboard: mendekati & melewati 12 bulan', async () => {
  const { longSickStatus } = await import('./leavePaySchedule');
  const ep = { start: '2027-01-04', ranges: [{ start: '2027-01-04', end: '2028-03-31' }] };
  expect(longSickStatus(ep, '2027-06-10', longSick, [])).toMatchObject({ month: 6, percent: 75, thresholdMonth: 12, level: 'normal' });
  expect(longSickStatus(ep, '2027-12-10', longSick, [])).toMatchObject({ month: 12, level: 'approaching' });
  expect(longSickStatus(ep, '2027-11-10', longSick, [])).toMatchObject({ month: 11, level: 'approaching' });
  expect(longSickStatus(ep, '2028-01-10', longSick, [])).toMatchObject({ month: 13, percent: 25, level: 'exceeded' });
  expect(longSickStatus(ep, '2028-04-10', longSick, [])).toBeNull(); // sudah kembali bekerja
});
