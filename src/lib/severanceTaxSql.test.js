import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { validatePolicyValue } from './policyParameters.ts';
import { calculateSeveranceFinalTax, parseTaxBrackets } from './severance.ts';

// 0027 + 0036 + 0037 + 0043 + 0046 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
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
  CREATE TABLE public.final_settlements(id uuid DEFAULT gen_random_uuid() PRIMARY KEY, user_id uuid, pesangon_amount numeric DEFAULT 0,
    net_amount numeric DEFAULT 0, status text NOT NULL DEFAULT 'pending', paid_at timestamptz);
  INSERT INTO public.system_settings(key, value) VALUES ('attendance_allowance', '{"cutoff_day": 21}');
  `);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec(read('0036_wage_grade_umk.sql'));
  await db.exec(read('0037_severance_reserve.sql'));
  await db.exec(read('0043_severance_settlement.sql'));
  await db.exec(read('0046_severance_final_tax.sql'));
  await db.exec(read('0046_severance_final_tax.sql')); // idempoten
});
afterAll(() => db.close());

test('parameter PPh final pesangon terisi sekali, valid di SQL dan TS', async () => {
  const r = await db.query(`SELECT p.key, p.value, p.effective_from::text AS ef, d.group_key, d.value_kind, d.min_value, d.max_value, d.allowed_values,
      public.policy_param_validate(d.value_kind, p.value, d.min_value, d.max_value, d.allowed_values) AS sql_err
    FROM public.policy_parameters p JOIN public.policy_parameter_definitions d USING (key) WHERE p.key LIKE 'tax.severance%' ORDER BY p.key`);
  expect(r.rows.map((x) => [x.key, x.ef, x.group_key])).toEqual([
    ['tax.severance_final_brackets', '2026-12-21', 'bpjs_tax'],
    ['tax.severance_final_components', '2026-12-21', 'bpjs_tax'],
  ]);
  for (const row of r.rows) {
    expect(row.sql_err).toBeNull();
    expect(validatePolicyValue(row, row.value)).toBeNull();
  }
  expect(calculateSeveranceFinalTax(300_000_000, parseTaxBrackets(r.rows[0].value)).tax).toBe(32_500_000);
  expect(r.rows[1].value).toEqual(['up', 'upmk', 'uph', 'separation']);
});

test('validasi tax_brackets di SQL sama dengan TS', async () => {
  const cases = [
    [[{ up_to: 100, rate: 5 }, { up_to: null, rate: 25 }], null],
    [[], 'DAFTAR_KOSONG'],
    [[{ up_to: 100, rate: 5 }, { up_to: 50, rate: 10 }, { up_to: null, rate: 1 }], 'RENTANG_TIDAK_URUT'],
    [[{ up_to: null, rate: 5 }, { up_to: null, rate: 5 }], 'RENTANG_TIDAK_URUT'],
    [[{ up_to: 100, rate: 5 }], 'LAPISAN_TERAKHIR_TANPA_BATAS'],
    [[{ up_to: null, rate: 120 }], 'PERSEN_0_100'],
    [[{ up_to: 10.5, rate: 1 }, { up_to: null, rate: 2 }], 'HARUS_BILANGAN_BULAT'],
    [[{ up_to: 'a', rate: 1 }], 'HARUS_ANGKA'],
  ];
  const def = { value_kind: 'tax_brackets', min_value: null, max_value: null, allowed_values: null };
  for (const [value, code] of cases) {
    const r = await db.query(`SELECT public.policy_param_validate('tax_brackets', $1::jsonb, NULL, NULL, NULL) AS e`, [JSON.stringify(value)]);
    expect(r.rows[0].e).toBe(code);
    expect(validatePolicyValue(def, value)).toBe(code);
  }
  // komponen di luar pilihan ditolak
  const bad = await db.query(`SELECT public.policy_param_validate('string_list', '["bonus"]', NULL, NULL, '["up","upmk","uph","separation"]') AS e`);
  expect(bad.rows[0].e).toBe('PILIHAN_TIDAK_DIKENAL');
});

test('kolom pph21_final_pesangon default 0; settlement lama tidak dihitung ulang', async () => {
  const r = await db.query(`INSERT INTO public.final_settlements(user_id, pesangon_amount, net_amount) VALUES ($1, 10, 10) RETURNING pph21_final_pesangon, net_amount`, [EMP]);
  expect(Number(r.rows[0].pph21_final_pesangon)).toBe(0);
  expect(Number(r.rows[0].net_amount)).toBe(10);
});

test('settlement yang sudah dibayar terkunci; pending → paid tetap boleh', async () => {
  const { rows: [s] } = await db.query(`INSERT INTO public.final_settlements(user_id, pesangon_amount, net_amount) VALUES ($1, 100, 100) RETURNING id`, [EMP]);
  await db.query(`UPDATE public.final_settlements SET net_amount = 90, pph21_final_pesangon = 10 WHERE id = $1`, [s.id]);
  await db.query(`UPDATE public.final_settlements SET status = 'paid', paid_at = now() WHERE id = $1`, [s.id]);
  await expect(db.query(`UPDATE public.final_settlements SET net_amount = 1 WHERE id = $1`, [s.id])).rejects.toThrow(/SETTLEMENT_SUDAH_DIBAYAR/);
  await expect(db.query(`DELETE FROM public.final_settlements WHERE id = $1`, [s.id])).rejects.toThrow(/SETTLEMENT_SUDAH_DIBAYAR/);
  const { rows: [after] } = await db.query(`SELECT net_amount, status FROM public.final_settlements WHERE id = $1`, [s.id]);
  expect([Number(after.net_amount), after.status]).toEqual([90, 'paid']);
});
