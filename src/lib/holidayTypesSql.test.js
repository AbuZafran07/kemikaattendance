import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// Menjalankan 0029 + split_leave_days_by_year produksi (0019) pada Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const migration = read('0029_holiday_types.sql');
const split = read('0019_annual_leave_balance_per_year.sql').match(/CREATE OR REPLACE FUNCTION public\.split_leave_days_by_year[\s\S]*?\$\$;/)[0];

beforeAll(async () => {
  await db.exec(`CREATE TABLE public.system_settings(key text PRIMARY KEY, value jsonb);
    INSERT INTO public.system_settings VALUES ('overtime_policy', '{"work_days_per_week": 5, "holidays": [
      {"id": "a", "name": "Natal", "date": "2026-12-25"},
      {"id": "b", "name": "Cuti Bersama Natal", "date": "2026-12-24", "type": "cuti_bersama"},
      {"id": "c", "name": "Tipe salah", "date": "2026-08-17", "type": "x"}]}');`);
  await db.exec(split);
  await db.exec(migration);
});
afterAll(() => db.close());

const holidays = async () => (await db.query("SELECT value->'holidays' h FROM public.system_settings WHERE key='overtime_policy'")).rows[0].h;

test('data lama diberi jenis libur_nasional; cuti bersama dipertahankan; urutan & kolom lain utuh', async () => {
  expect(await holidays()).toEqual([
    { id: 'a', name: 'Natal', date: '2026-12-25', type: 'libur_nasional' },
    { id: 'b', name: 'Cuti Bersama Natal', date: '2026-12-24', type: 'cuti_bersama' },
    { id: 'c', name: 'Tipe salah', date: '2026-08-17', type: 'libur_nasional' },
  ]);
  const { rows } = await db.query("SELECT value->'work_days_per_week' w FROM public.system_settings WHERE key='overtime_policy'");
  expect(rows[0].w).toBe(5);
});

test('idempoten', async () => {
  const before = await holidays();
  await db.exec(migration);
  expect(await holidays()).toEqual(before);
});

test('cuti bersama & libur nasional tidak dihitung hari cuti (SQL split_leave_days_by_year)', async () => {
  const days = async (a, b) => (await db.query('SELECT year, days FROM public.split_leave_days_by_year($1, $2)', [a, b])).rows;
  expect(await days('2026-12-21', '2026-12-25')).toEqual([{ year: 2026, days: 3 }]);
  expect(await days('2026-12-22', '2026-12-26')).toEqual([{ year: 2026, days: 2 }]);
  expect(await days('2026-12-28', '2027-01-01')).toEqual([{ year: 2026, days: 4 }, { year: 2027, days: 1 }]);
});
