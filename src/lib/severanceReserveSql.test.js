import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { validatePolicyValue } from './policyParameters.ts';

// 0027 + 0036 + 0037 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, full_name text, email text, nik text, jabatan text, departemen text, status text DEFAULT 'Active',
    join_date date, resign_date date, contract_type text, contract_number text, contract_start_date date, contract_end_date date,
    probation_end_date date, basic_salary numeric DEFAULT 0, tunjangan_jabatan numeric DEFAULT 0, tunjangan_komunikasi numeric DEFAULT 0,
    tunjangan_operasional numeric DEFAULT 0, tunjangan_kehadiran_tetap numeric DEFAULT 0, ptkp_status text, annual_leave_quota int,
    remaining_leave int, bpjs_kesehatan_enabled boolean, bpjs_ketenagakerjaan_enabled boolean, work_type text);
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid, target_user_id uuid, details jsonb, notes text);
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    target_role text, event_key text, CONSTRAINT attendance_notifications_notif_type_check CHECK (true));
  INSERT INTO public.system_settings(key, value) VALUES ('attendance_allowance', '{"cutoff_day": 21}');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec(read('0036_wage_grade_umk.sql'));
  await db.exec(read('0037_severance_reserve.sql'));
  await db.exec(read('0037_severance_reserve.sql')); // idempoten
});
afterAll(() => db.close());

test('tabel pesangon, UPMK & pengali alasan PHK terisi sekali', async () => {
  const r = await db.query(`SELECT key, value, effective_from::text AS f FROM public.policy_parameters
    WHERE key LIKE 'compensation.severance%' ORDER BY key`);
  expect(r.rows.map((x) => x.key)).toEqual([
    'compensation.severance_pesangon_months', 'compensation.severance_table', 'compensation.severance_upmk_months']);
  const [pesangon, table, upmk] = r.rows;
  expect(pesangon.value.at(-1)).toEqual({ from_years: 8, months: 9 });
  expect(upmk.value.at(-1)).toEqual({ from_years: 24, months: 10 });
  expect(table.value['Dasar cadangan (Pasal 40)']).toEqual({ pesangon: 1, upmk: 1, uang_pisah: 0 });
  expect(table.value.Pensiun.pesangon).toBe(1.75);
  expect(r.rows.every((x) => x.f === '2026-12-21')).toBe(true);
  const d = await db.query(`SELECT value_kind FROM public.policy_parameter_definitions WHERE key='compensation.severance_upmk_months'`);
  expect(d.rows[0].value_kind).toBe('tenure_months');
});

test('validasi tenure_months sama di SQL dan TypeScript', async () => {
  const cases = [
    [{ from_years: 0, months: 1 }, { from_years: 1, months: 2.5 }], [], [{ from_years: 1.5, months: 1 }],
    [{ from_years: 3, months: 1 }, { from_years: 3, months: 2 }], [{ from_years: 0, months: -1 }], [{ from_years: 'x', months: 1 }],
    { a: 1 },
  ];
  const def = { key: 'a.b', value_kind: 'tenure_months', min_value: null, max_value: null, allowed_values: null };
  for (const value of cases) {
    const sql = (await db.query("SELECT public.policy_param_validate('tenure_months',$1::jsonb,NULL,NULL,NULL) AS e", [JSON.stringify(value)])).rows[0].e;
    expect(sql).toBe(validatePolicyValue(def, value));
  }
  // jenis lama tetap divalidasi seperti 0036
  expect((await db.query(`SELECT public.policy_param_validate('region_amounts','{"X": 1.5}'::jsonb,NULL,NULL,NULL) AS e`)).rows[0].e).toBeNull();
});
