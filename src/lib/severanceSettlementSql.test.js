import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { validatePolicyValue } from './policyParameters.ts';

// 0027 + 0036 + 0037 + 0043 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const HR = '00000000-0000-0000-0000-0000000000a2';
const EMP = '00000000-0000-0000-0000-0000000000e1';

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
  CREATE TABLE public.final_settlements(id uuid DEFAULT gen_random_uuid() PRIMARY KEY, user_id uuid, pesangon_amount numeric DEFAULT 0);
  INSERT INTO public.system_settings(key, value) VALUES ('attendance_allowance', '{"cutoff_day": 21}');
  INSERT INTO public.user_roles VALUES ('${HR}','hr'), ('${EMP}','employee');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec(read('0036_wage_grade_umk.sql'));
  await db.exec(read('0037_severance_reserve.sql'));
  await db.exec(read('0043_severance_settlement.sql'));
  await db.exec(read('0043_severance_settlement.sql')); // idempoten
  await db.exec(`ALTER TABLE public.approval_audit_logs ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "read all" ON public.approval_audit_logs FOR SELECT USING (true);
    GRANT SELECT, INSERT ON public.approval_audit_logs TO authenticated;`);
});
afterAll(() => db.close());

test('parameter uang pisah terisi sekali dan valid', async () => {
  const r = await db.query(`SELECT p.key, p.value, d.value_kind, d.min_value, d.max_value FROM public.policy_parameters p
    JOIN public.policy_parameter_definitions d USING (key) WHERE p.key LIKE 'compensation.separation%' ORDER BY p.key`);
  expect(r.rows.map((x) => x.key)).toEqual(['compensation.separation_pay_absent_percent', 'compensation.separation_pay_table']);
  const [absent, table] = r.rows;
  expect(absent.value).toBe(50);
  expect(table.value).toEqual([{ from_years: 0, months: 1 }, { from_years: 6, months: 1.5 }, { from_years: 9, months: 2 }]);
  for (const row of r.rows) {
    const def = { key: row.key, value_kind: row.value_kind, min_value: row.min_value, max_value: row.max_value, allowed_values: null };
    expect(validatePolicyValue(def, row.value)).toBeNull();
  }
});

test('kolom severance_detail & severance_reason ada', async () => {
  await db.query(`INSERT INTO public.final_settlements(user_id, severance_reason, severance_detail) VALUES ($1, 'Pensiun', '{"total": 1}')`, [EMP]);
  const r = await db.query(`SELECT severance_detail FROM public.final_settlements`);
  expect(r.rows[0].severance_detail).toEqual({ total: 1 });
});

async function insertAudit(uid, type) {
  await db.exec(`BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('test.uid', '${uid}', true);`);
  try {
    await db.query(`INSERT INTO public.approval_audit_logs(request_type, request_id, action_type, performed_by, target_user_id)
      VALUES ($1, $2, 'severance_override', $3, $2)`, [type, EMP, uid]);
    await db.exec('COMMIT');
    return null;
  } catch (e) {
    await db.exec('ROLLBACK');
    return e.message;
  }
}

test('HR boleh mencatat koreksi final settlement, tidak untuk jenis lain; karyawan tidak boleh', async () => {
  expect(await insertAudit(HR, 'final_settlement')).toBeNull();
  expect(await insertAudit(HR, 'leave')).toMatch(/row-level security/);
  expect(await insertAudit(EMP, 'final_settlement')).toMatch(/row-level security/);
});
