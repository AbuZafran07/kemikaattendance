import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// 0027 (parameter) + split_leave_days_by_year (0019) + 0031 + 0032 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const m0019 = read('0019_annual_leave_balance_per_year.sql');
const fn = (name) => m0019.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$\\$;`))[0];

const a = '00000000-0000-0000-0000-0000000000e1';
const b = '00000000-0000-0000-0000-0000000000e2';

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE TYPE public.leave_type AS ENUM ('cuti_tahunan','izin','sakit','lupa_absen','izin_khusus');
  CREATE TYPE public.leave_status AS ENUM ('pending','approved','rejected');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY);
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid, target_user_id uuid, details jsonb, notes text);
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    target_role text, event_key text, CONSTRAINT attendance_notifications_notif_type_check CHECK (true));
  CREATE TABLE public.leave_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, leave_type public.leave_type NOT NULL,
    start_date date NOT NULL, end_date date NOT NULL, total_days integer NOT NULL, reason text DEFAULT '',
    status public.leave_status NOT NULL DEFAULT 'pending');
  CREATE TABLE public.payroll(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, deduction_notes text);
  INSERT INTO public.payroll(user_id) VALUES ('${a}');
  INSERT INTO public.profiles VALUES ('${a}'),('${b}');
  INSERT INTO public.system_settings(key, value) VALUES
    ('attendance_allowance', '{"cutoff_day": 21}'),
    ('overtime_policy', '{"holidays": [{"date":"2027-01-01","type":"libur_nasional"},{"date":"2027-02-17","type":"cuti_bersama"}]}');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec(fn('split_leave_days_by_year'));
  await db.exec(read('0031_leave_type_izin_tanpa_upah.sql'));
  await db.exec(read('0032_mangkir_izin_tanpa_upah.sql'));
  await db.exec(read('0031_leave_type_izin_tanpa_upah.sql'));
  await db.exec(read('0032_mangkir_izin_tanpa_upah.sql')); // idempoten
});
afterAll(() => db.close());

const ask = (user, start, end, hours = null, type = 'izin_tanpa_upah') => db.query(
  'INSERT INTO public.leave_requests(user_id, leave_type, start_date, end_date, total_days, unpaid_hours) VALUES ($1, $2, $3, $4, 99, $5) RETURNING id, total_days',
  [user, type, start, end, hours]).then((r) => r.rows[0]);
const status = async (user, year) => {
  await db.exec('BEGIN');
  await db.query("SELECT set_config('test.uid', $1, true)", [user]);
  const r = (await db.query('SELECT public.get_unpaid_leave_status($1) s', [year])).rows[0].s;
  await db.exec('COMMIT');
  return r;
};

test('per hari: total_days dihitung server dari hari kerja (libur & cuti bersama dilewati)', async () => {
  expect((await ask(a, '2026-12-31', '2026-12-31')).total_days).toBe(1);
  const r = await ask(a, '2027-02-15', '2027-02-19'); // 17 Feb cuti bersama
  expect(r.total_days).toBe(4);
});

test('kuota 6 hari kerja per tahun kalender (pending + approved), yang ditolak tidak dihitung', async () => {
  await expect(ask(a, '2027-03-01', '2027-03-03')).rejects.toThrow('KUOTA_IZIN_TANPA_UPAH_HABIS_SISA_2');
  const two = await ask(a, '2027-03-01', '2027-03-02');
  expect(two.total_days).toBe(2);
  await expect(ask(a, '2027-03-05', '2027-03-05')).rejects.toThrow('KUOTA_IZIN_TANPA_UPAH_HABIS_SISA_0');
  await db.query("UPDATE public.leave_requests SET status='rejected' WHERE id=$1", [two.id]);
  expect((await ask(a, '2027-03-05', '2027-03-05')).total_days).toBe(1);
});

test('per jam: satu tanggal kerja, kurang dari satu hari (173/21 ≈ 8,24 jam), dihitung ke kuota', async () => {
  const r = await ask(b, '2027-01-04', '2027-01-04', 3);
  expect(r.total_days).toBe(0);
  await expect(ask(b, '2027-01-04', '2027-01-05', 2)).rejects.toThrow('IZIN_PER_JAM_SATU_HARI');
  await expect(ask(b, '2027-01-05', '2027-01-05', 8.5)).rejects.toThrow('JAM_IZIN_MELEBIHI_SEHARI');
  await expect(ask(b, '2027-01-02', '2027-01-02', 2)).rejects.toThrow('BUKAN_HARI_KERJA');
  const s = await status(b, 2027);
  expect(s).toMatchObject({ active: true, quota_days: 6, hours_per_day: 8.24 });
  expect(Number(s.used_days)).toBeCloseTo(3 * 21 / 173, 2);
});

test('belum berlaku sebelum PP 2027 & tidak boleh lintas tahun', async () => {
  await expect(ask(b, '2026-12-10', '2026-12-10')).rejects.toThrow('IZIN_TANPA_UPAH_BELUM_BERLAKU');
  await expect(ask(b, '2027-12-30', '2028-01-03')).rejects.toThrow('IZIN_TANPA_UPAH_LINTAS_TAHUN');
  expect((await status(b, 2025)).active).toBe(true); // dibaca pada hari ini bila 1 Jan sudah lewat
});

test('jenis lain tidak tersentuh; jam hanya untuk izin tanpa upah', async () => {
  expect((await ask(a, '2027-01-04', '2027-01-08', null, 'cuti_tahunan')).total_days).toBe(99);
  await expect(ask(a, '2027-01-04', '2027-01-04', 2, 'izin')).rejects.toThrow('leave_requests_unpaid_hours_check');
});

test('kolom payroll baru bernilai 0 untuk baris lama', async () => {
  const r = (await db.query('SELECT hari_mangkir, potongan_mangkir, potongan_izin_tanpa_upah, koreksi_mangkir, koreksi_mangkir_periode FROM public.payroll')).rows[0];
  expect(r).toEqual({ hari_mangkir: 0, potongan_mangkir: '0', potongan_izin_tanpa_upah: '0', koreksi_mangkir: '0', koreksi_mangkir_periode: null });
});

test('policy_param_internal tidak bisa dipanggil karyawan', async () => {
  const priv = (await db.query("SELECT has_function_privilege('authenticated', 'public.policy_param_internal(text, date)', 'EXECUTE') p")).rows[0].p;
  expect(priv).toBe(false);
});
