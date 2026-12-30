import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// 0027 + fungsi saldo cuti 0019 + 0030 + 0039 + 0040 + 0047 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const m0019 = read('0019_annual_leave_balance_per_year.sql');
const fn = (name) => m0019.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$\\$;`))[0];

const hr = '00000000-0000-0000-0000-0000000000a1';
const admin = '00000000-0000-0000-0000-0000000000a2';
const komisaris = '00000000-0000-0000-0000-0000000000c1'; // join 2014-11-15 → siklus 2 dari backfill 0040
const ceo = '00000000-0000-0000-0000-0000000000d1';       // join 2015-01-01, departemen BOD
const worker = '00000000-0000-0000-0000-0000000000e1';    // join 2016-06-01

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE TYPE public.leave_type AS ENUM ('cuti_tahunan','izin','sakit','lupa_absen','izin_khusus');
  CREATE TYPE public.leave_status AS ENUM ('pending','approved','rejected');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT nullif(current_setting('test.role', true),'') $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, join_date date, status text DEFAULT 'Active',
    annual_leave_quota integer DEFAULT 12, remaining_leave integer DEFAULT 12, jabatan text, departemen text, gender text,
    basic_salary numeric, tunjangan_jabatan numeric, tunjangan_komunikasi numeric, tunjangan_operasional numeric, tunjangan_kehadiran_tetap numeric,
    ptkp_status text, nik text, contract_type text, contract_number text, contract_start_date date, contract_end_date date,
    probation_end_date date, wage_grade text, resign_date date, bpjs_kesehatan_enabled boolean, bpjs_ketenagakerjaan_enabled boolean,
    work_type text, email text);
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid NOT NULL, target_user_id uuid, details jsonb, notes text);
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    target_role text, event_key text, CONSTRAINT attendance_notifications_notif_type_check CHECK (true));
  CREATE UNIQUE INDEX ON public.attendance_notifications(event_key) WHERE event_key IS NOT NULL;
  CREATE TABLE public.leave_balances(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, year integer NOT NULL,
    quota integer NOT NULL DEFAULT 0, used integer NOT NULL DEFAULT 0, adjustment integer NOT NULL DEFAULT 0,
    expired boolean NOT NULL DEFAULT false, expired_remaining integer, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
    UNIQUE (user_id, year));
  CREATE TABLE public.leave_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, leave_type public.leave_type NOT NULL,
    start_date date NOT NULL, end_date date NOT NULL, total_days integer NOT NULL, reason text DEFAULT '', attachment_url text,
    approved_by uuid, status public.leave_status NOT NULL DEFAULT 'pending', updated_at timestamptz DEFAULT now());
  INSERT INTO public.profiles(id, join_date, jabatan, departemen) VALUES ('${hr}','2019-01-01','HR & GA Manager','HR & GA Department'),
    ('${admin}','2010-01-01',NULL,NULL), ('${komisaris}','2014-11-15','Komisaris','Komisaris'),
    ('${ceo}','2015-01-01','CEO','BOD'), ('${worker}','2016-06-01','Driver','HR & GA Department');
  INSERT INTO public.user_roles VALUES ('${hr}','hr'),('${admin}','admin');
  INSERT INTO public.system_settings(key, value) VALUES
    ('attendance_allowance', '{"cutoff_day": 21}'),
    ('overtime_policy', '{"holidays": []}'),
    ('leave_policy', '{"annual_leave_quota": 12}');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec([fn('split_leave_days_by_year'), fn('ensure_leave_balance'), fn('sync_profile_leave')].join('\n'));
  await db.exec(read('0030_annual_leave_2027.sql'));
  await db.exec(read('0032_mangkir_izin_tanpa_upah.sql').match(/CREATE OR REPLACE FUNCTION public\.policy_param_internal[\s\S]*?\$\$;/)[0]);
  await db.exec(read('0039_leave_types_uu27.sql'));
  // Backfill di akhir 0040 memakai tanggal hari ini; dijalankan dua kali untuk memastikan idempoten.
  await db.exec(read('0040_long_leave.sql'));
  await db.exec(`INSERT INTO public.leave_balances(user_id, year, quota) VALUES ('${komisaris}', 2027, 12), ('${worker}', 2027, 12)`);
  await db.exec(read('0047_commissioner_not_worker.sql'));
  await db.exec(read('0047_commissioner_not_worker.sql')); // idempoten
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

const ent = async (user) => (await db.query(
  'SELECT cycle_no, status, status_note FROM public.long_leave_entitlements WHERE user_id=$1 ORDER BY cycle_no', [user])).rows;
const relation = async (user) => (await db.query('SELECT employment_relation FROM public.profiles WHERE id=$1', [user])).rows[0].employment_relation;
const setDirectorsRights = (v) => db.query(`UPDATE public.policy_parameters SET value = $1::jsonb WHERE key = 'board.directors_get_employee_rights'`, [JSON.stringify(v)]);

test('hubungan kerja diisi dari jabatan/departemen', async () => {
  expect(await relation(komisaris)).toBe('komisaris');
  expect(await relation(ceo)).toBe('direksi');
  expect(await relation(worker)).toBe('pekerja');
  expect(await relation(hr)).toBe('pekerja');
  await expect(db.query(`UPDATE public.profiles SET employment_relation = 'mitra' WHERE id = $1`, [worker])).rejects.toThrow(/employment_relation_check/);
});

test('hak istirahat panjang Komisaris yang sudah ada menjadi expired dengan catatan, tidak dihapus', async () => {
  expect(await ent(komisaris)).toEqual([{ cycle_no: 2, status: 'expired', status_note: 'Bukan pekerja (Komisaris)' }]);
  expect(await ent(worker)).toEqual([{ cycle_no: 2, status: 'active', status_note: null }]);
});

test('Direksi mengikuti board.directors_get_employee_rights', async () => {
  const before = (await ent(ceo)).length;
  expect(before).toBe(1); // siklus 2 dari backfill 0040
  await setDirectorsRights(false);
  await as(admin, "SELECT public.grant_long_leave('2030-01-05')"); // siklus 3 CEO: 2030-01-01
  expect((await ent(ceo)).length).toBe(1);
  await setDirectorsRights(true);
  await as(admin, "SELECT public.grant_long_leave('2030-01-05')");
  expect((await ent(ceo)).map((e) => e.cycle_no)).toEqual([2, 3]);
});

test('Komisaris tidak mendapat hak istirahat panjang baru; karyawan biasa tetap mendapat', async () => {
  // siklus 3 (15 tahun) Komisaris: 2029-11-15; karyawan 2031-06-01
  await as(admin, "SELECT public.grant_long_leave('2029-11-20')");
  expect((await ent(komisaris)).map((e) => e.cycle_no)).toEqual([2]);
  await as(admin, "SELECT public.grant_long_leave('2031-06-02')");
  expect((await ent(worker)).map((e) => e.cycle_no)).toEqual([2, 3]);
  expect((await ent(komisaris)).map((e) => e.cycle_no)).toEqual([2]);
});

test('cuti tahunan otomatis: Komisaris kuota 0, karyawan tetap', async () => {
  const q = async (user, year) => (await db.query('SELECT quota FROM public.leave_balances WHERE user_id=$1 AND year=$2', [user, year])).rows[0]?.quota;
  expect(await q(komisaris, 2027)).toBe(0); // saldo 2027 yang belum dipakai dinolkan
  expect(await q(worker, 2027)).toBe(12);
  await db.query('SELECT public.ensure_leave_balance($1, 2028)', [komisaris]);
  await db.query('SELECT public.ensure_leave_balance($1, 2028)', [worker]);
  expect(await q(komisaris, 2028)).toBe(0);
  expect(await q(worker, 2028)).toBeGreaterThan(0);
});

test('is_non_worker & get_non_worker_ids', async () => {
  const nw = async (u) => (await db.query('SELECT public.is_non_worker($1) AS v', [u])).rows[0].v;
  expect(await nw(komisaris)).toBe(true);
  expect(await nw(admin)).toBe(true);
  expect(await nw(ceo)).toBe(false);
  expect(await nw(worker)).toBe(false);
  const ids = (await as(hr, 'SELECT * FROM public.get_non_worker_ids()')).rows.map((r) => Object.values(r)[0]);
  expect(ids).toEqual([komisaris]);
  await expect(as(worker, 'SELECT * FROM public.get_non_worker_ids()')).rejects.toThrow('AKSES_DITOLAK');
});
