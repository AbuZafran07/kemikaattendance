import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// 0027 + validator 0041 + 0042 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');

const hr = '00000000-0000-0000-0000-0000000000a1';
const emp = '00000000-0000-0000-0000-0000000000e1';

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE TYPE public.leave_type AS ENUM ('cuti_tahunan','izin','sakit');
  CREATE TYPE public.leave_status AS ENUM ('pending','approved','rejected');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT nullif(current_setting('test.role', true),'') $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY);
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid NOT NULL, target_user_id uuid, details jsonb, notes text);
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    target_role text, event_key text);
  CREATE TABLE public.payroll(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid);
  CREATE TABLE public.leave_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, leave_type public.leave_type NOT NULL,
    start_date date NOT NULL, end_date date NOT NULL, total_days integer NOT NULL DEFAULT 1, attachment_url text,
    status public.leave_status NOT NULL DEFAULT 'approved', updated_at timestamptz DEFAULT now());
  INSERT INTO public.user_roles VALUES ('${hr}','hr');
  INSERT INTO public.system_settings(key, value) VALUES ('attendance_allowance', '{"cutoff_day": 21}');`);
  await db.exec(read('0027_policy_parameters.sql'));
  const m41 = read('0041_maternity_menstrual_leave.sql');
  await db.exec(m41.slice(m41.indexOf('ALTER TABLE public.policy_parameter_definitions DROP CONSTRAINT'), m41.indexOf('-- 3. Parameter')));
  await db.exec(read('0042_long_sick_pay.sql'));
  await db.exec(read('0042_long_sick_pay.sql')); // idempoten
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
const sick = (attachment) => db.query(
  "INSERT INTO public.leave_requests(user_id, leave_type, start_date, end_date, attachment_url) VALUES ($1, 'sakit', '2027-01-04', '2027-05-28', $2) RETURNING id",
  [emp, attachment]).then((r) => r.rows[0].id);

test('nilai awal jadwal upah sakit berkepanjangan', async () => {
  const v = (await db.query("SELECT value FROM public.policy_parameters WHERE key = 'leave.long_sick_pay_schedule'")).rows[0].value;
  expect(v.map((t) => t.percent)).toEqual([100, 75, 50, 25]);
  expect(v[3].to_month).toBeNull();
  const err = (await db.query("SELECT public.policy_param_validate('pay_schedule', $1::jsonb, NULL, NULL, NULL) e", [JSON.stringify(v)])).rows[0].e;
  expect(err).toBeNull();
});

test('hanya admin/HR yang menandai; wajib surat dokter; tercatat di audit', async () => {
  const id = await sick('surat.pdf');
  await expect(as(emp, 'SELECT public.set_long_sick_flag($1, true)', [id])).rejects.toThrow('AKSES_DITOLAK');
  await expect(as(emp, 'UPDATE public.leave_requests SET long_sick = true WHERE id = $1', [id])).rejects.toThrow('AKSES_DITOLAK');
  await as(hr, 'SELECT public.set_long_sick_flag($1, true)', [id]);
  const row = (await db.query('SELECT long_sick, long_sick_marked_by FROM public.leave_requests WHERE id = $1', [id])).rows[0];
  expect(row).toEqual({ long_sick: true, long_sick_marked_by: hr });
  const log = await db.query("SELECT count(*)::int n FROM public.approval_audit_logs WHERE action_type = 'long_sick_marked' AND request_id = $1", [id]);
  expect(log.rows[0].n).toBe(1);
  const noLetter = await sick(null);
  await expect(as(hr, 'SELECT public.set_long_sick_flag($1, true)', [noLetter])).rejects.toThrow('SURAT_DOKTER_WAJIB_DILAMPIRKAN');
  const annual = (await db.query("INSERT INTO public.leave_requests(user_id, leave_type, start_date, end_date) VALUES ($1, 'cuti_tahunan', '2027-01-04', '2027-01-04') RETURNING id", [emp])).rows[0].id;
  await expect(as(hr, 'SELECT public.set_long_sick_flag($1, true)', [annual])).rejects.toThrow('SAKIT_BERKEPANJANGAN_HANYA_SAKIT');
});
