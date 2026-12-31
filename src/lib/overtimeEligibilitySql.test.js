import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// 0027 + policy_param_internal (0032) + 0049 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const ADMIN = '00000000-0000-0000-0000-0000000000a1';
const HR = '00000000-0000-0000-0000-0000000000a2';
const HEAD_WH = '00000000-0000-0000-0000-0000000000e1';
const SPV = '00000000-0000-0000-0000-0000000000e2';
const PROMOTED = '00000000-0000-0000-0000-0000000000e3';
const CEO = '00000000-0000-0000-0000-0000000000d1';

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE TYPE public.leave_status AS ENUM ('pending','approved','rejected');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, jabatan text, join_date date, employment_relation text NOT NULL DEFAULT 'pekerja');
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid, target_user_id uuid, details jsonb, notes text);
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    target_role text, event_key text, CONSTRAINT attendance_notifications_notif_type_check CHECK (true));
  CREATE TABLE public.overtime_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, overtime_date date NOT NULL,
    hours numeric NOT NULL, reason text NOT NULL DEFAULT 'kerja', status public.leave_status NOT NULL DEFAULT 'pending');
  INSERT INTO public.system_settings(key, value) VALUES ('attendance_allowance', '{"cutoff_day": 21}');
  INSERT INTO public.profiles(id, jabatan, join_date, employment_relation) VALUES
    ('${ADMIN}', NULL, '2010-01-01', 'pekerja'), ('${HR}', 'HR & GA Manager', '2019-01-01', 'pekerja'),
    ('${HEAD_WH}', 'Head Warehouse', '2018-01-01', 'pekerja'), ('${SPV}', 'Supervisor Sales', '2020-01-01', 'pekerja'),
    ('${PROMOTED}', 'Head Warehouse', '2017-01-01', 'pekerja'), ('${CEO}', 'CEO', '2015-01-01', 'direksi');
  INSERT INTO public.user_roles VALUES ('${ADMIN}','admin'), ('${HR}','hr');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec(read('0032_mangkir_izin_tanpa_upah.sql').match(/CREATE OR REPLACE FUNCTION public\.policy_param_internal[\s\S]*?\$\$;/)[0]);
  await db.exec(read('0049_overtime_exempt_positions.sql'));
  await db.exec(read('0049_overtime_exempt_positions.sql')); // idempoten
});
afterAll(() => db.close());

const as = async (uid, sql, params = []) => {
  await db.exec('BEGIN');
  try {
    await db.query("SELECT set_config('test.uid', $1, true)", [uid]);
    const r = await db.query(sql, params);
    await db.exec('COMMIT');
    return r;
  } catch (e) { await db.exec('ROLLBACK'); throw e; }
};
const submit = (actor, user, date, extra = {}) => as(actor,
  `INSERT INTO public.overtime_requests(user_id, overtime_date, hours, special_compensation, special_compensation_note)
   VALUES ($1, $2, 2, $3, $4) RETURNING id`, [user, date, extra.special ?? false, extra.note ?? null]).then((r) => r.rows[0].id);
const exempt = async (user, date) => (await db.query('SELECT public.is_overtime_exempt_internal($1, $2) v', [user, date])).rows[0].v;

test('riwayat jabatan awal diisi sejak tanggal masuk', async () => {
  const r = await db.query('SELECT jabatan, effective_from::text f FROM public.position_history WHERE user_id = $1', [SPV]);
  expect(r.rows).toEqual([{ jabatan: 'Supervisor Sales', f: '2020-01-01' }]);
});

test('Head Warehouse mengajukan lembur → diterima dan tidak dikecualikan', async () => {
  expect(await submit(HEAD_WH, HEAD_WH, '2027-01-10')).toBeTruthy();
  expect(await exempt(HEAD_WH, '2027-01-10')).toBe(false);
});

test('Supervisor Sales mengajukan lembur → JABATAN_TANPA_LEMBUR; sebelum aturan berlaku masih boleh', async () => {
  await expect(submit(SPV, SPV, '2027-01-10')).rejects.toThrow('JABATAN_TANPA_LEMBUR');
  expect(await exempt(SPV, '2026-12-20')).toBe(false);
  expect(await submit(SPV, SPV, '2026-12-20')).toBeTruthy();
});

test('Direksi tidak berhak lembur', async () => {
  expect(await exempt(CEO, '2027-01-10')).toBe(true);
});

test('admin/HR tetap bisa mencatat lembur kompensasi khusus dengan catatan; karyawan tidak', async () => {
  await expect(submit(ADMIN, SPV, '2027-01-11', { special: true, note: 'ok' })).rejects.toThrow('CATATAN_KOMPENSASI_WAJIB');
  expect(await submit(ADMIN, SPV, '2027-01-11', { special: true, note: 'SK Direksi 01/2027 kompensasi pameran' })).toBeTruthy();
  expect(await submit(HR, SPV, '2027-01-12')).toBeTruthy();
  await expect(submit(HEAD_WH, HEAD_WH, '2027-01-12', { special: true, note: 'minta dibayar khusus' })).rejects.toThrow('KOMPENSASI_KHUSUS_HANYA_ADMIN');
});

test('promosi ke Supervisor Sales tanggal 15: lembur tanggal 10 dibayar, tanggal 20 tidak', async () => {
  await as(HR, `UPDATE public.profiles SET jabatan = 'Supervisor Sales', jabatan_effective_from = '2027-02-15' WHERE id = $1`, [PROMOTED]);
  await as(HR, `UPDATE public.profiles SET jabatan_effective_from = '2027-01-01' WHERE id = $1`, [PROMOTED]);
  expect((await db.query('SELECT jabatan_effective_from::text f FROM public.profiles WHERE id = $1', [PROMOTED])).rows[0].f).toBe('2027-02-15');
  expect(await exempt(PROMOTED, '2027-02-10')).toBe(false);
  expect(await exempt(PROMOTED, '2027-02-20')).toBe(true);
  const id10 = await submit(HR, PROMOTED, '2027-02-10');
  const id20 = await submit(HR, PROMOTED, '2027-02-20');
  const rows = (await as(HR, `SELECT request_id, jabatan, exempt FROM public.get_overtime_exemptions('2027-02-01', '2027-02-28') WHERE user_id = $1`, [PROMOTED])).rows;
  expect(rows.find((r) => r.request_id === id10)).toMatchObject({ jabatan: 'Head Warehouse', exempt: false });
  expect(rows.find((r) => r.request_id === id20)).toMatchObject({ jabatan: 'Supervisor Sales', exempt: true });
  await expect(as(HEAD_WH, `SELECT * FROM public.get_overtime_exemptions()`)).rejects.toThrow('AKSES_DITOLAK');
});

test('versi parameter baru (tambah jabatan) hanya berlaku sejak effective_from', async () => {
  await db.query(`UPDATE public.policy_parameters SET effective_until = DATE '2027-02-28' WHERE key = 'overtime.exempt_positions'`);
  await db.query(`INSERT INTO public.policy_parameters(key, value, effective_from, note) VALUES ('overtime.exempt_positions',
    '["FAT Manager", "HR & GA Manager", "Supervisor Sales", "Technical & Sales Specialist", "Head Warehouse"]', '2027-03-01', 'SK Direksi 02/2027')`);
  expect(await exempt(HEAD_WH, '2027-02-28')).toBe(false);
  expect(await exempt(HEAD_WH, '2027-03-01')).toBe(true);
});

test('karyawan hanya boleh menanyakan dirinya sendiri', async () => {
  expect((await as(SPV, 'SELECT public.is_overtime_exempt($1, $2) v', [SPV, '2027-01-10'])).rows[0].v).toBe(true);
  await expect(as(SPV, 'SELECT public.is_overtime_exempt($1, $2)', [HEAD_WH, '2027-01-10'])).rejects.toThrow('AKSES_DITOLAK');
});
