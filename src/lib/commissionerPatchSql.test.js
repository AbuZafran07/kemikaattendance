import { test, expect } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
// 0047 mem-patch fungsi asli (0010, 0030, 0035, 0040, 0045) lewat pg_get_functiondef: setiap fungsi
// memakai is_non_worker tepat satu kali, dan menjalankan ulang 0047 tidak mengubah apa pun.
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const fn = (file, name) => read(file).match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?AS (\\$\\w*\\$)[\\s\\S]*?\\1;`))[0];
test('0047: patch is_non_worker cocok dengan fungsi asli dan idempoten', async () => {
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT null::uuid $$;
   CREATE TYPE public.app_role AS ENUM ('admin','hr');
   CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
   CREATE FUNCTION public.is_admin_account(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
   CREATE FUNCTION public.policy_param_internal(text, date) RETURNS jsonb LANGUAGE sql AS $$ SELECT null::jsonb $$;
   CREATE TABLE public.profiles(id uuid primary key, jabatan text, departemen text);
   CREATE TABLE public.policy_parameter_definitions(key text primary key, group_key text, value_kind text, min_value numeric, max_value numeric, allowed_values jsonb, required_from date, is_public boolean, display_order int);
   CREATE TABLE public.policy_parameters(key text, value jsonb, effective_from date, note text);
   CREATE TABLE public.long_leave_entitlements(user_id uuid, status text, updated_at timestamptz);
   CREATE TABLE public.leave_balances(user_id uuid, year int, quota int, used int, adjustment int, expired boolean, updated_at timestamptz);
   CREATE TABLE public.pkwt_compensations(id uuid);`);
  await db.exec(read('0010_employee_attendance_notifications.sql').match(/CREATE OR REPLACE FUNCTION public\.notify_counted_attendance_violation\(\)[\s\S]*?\$\$;/)[0]);
  await db.exec(fn('0045_fine_vs_warning_letters.sql', 'classify_fine_violation'));
  await db.exec(fn('0035_pkwt_probation.sql', 'apply_pkwt_compensation'));
  await db.exec(fn('0035_pkwt_probation.sql', 'send_contract_reminders'));
  await db.exec(fn('0030_annual_leave_2027.sql', 'ensure_leave_balance'));
  await db.exec(fn('0030_annual_leave_2027.sql', 'grant_first_annual_leave'));
  await db.exec(fn('0040_long_leave.sql', 'grant_long_leave'));
  const sql = read('0047_commissioner_not_worker.sql').replace(/DROP POLICY[\s\S]*?WHERE p\.id = auth\.uid\(\)\)\)\n  \);/, '');
  await db.exec(sql);
  await db.exec(sql);
  for (const f of ['notify_counted_attendance_violation()', 'classify_fine_violation()', 'apply_pkwt_compensation(uuid,text,date,date,numeric,numeric,numeric,text,integer,integer,text,uuid)', 'send_contract_reminders(date)', 'ensure_leave_balance(uuid,integer)', 'grant_first_annual_leave(date)', 'grant_long_leave(date)']) {
    const d = (await db.query(`SELECT pg_get_functiondef('public.${f}'::regprocedure) d`)).rows[0].d;
    const n = (d.match(/is_non_worker/g) || []).length;
    expect(n).toBe(1);
  }
  const pkwt = (await db.query(`SELECT pg_get_functiondef('public.apply_pkwt_compensation(uuid,text,date,date,numeric,numeric,numeric,text,integer,integer,text,uuid)'::regprocedure) d`)).rows[0].d;
  expect(pkwt).toMatch(/AKUN_ADMIN_BUKAN_KARYAWAN'; END IF;\n  IF public\.is_non_worker\(p_employee_id, p_end\) THEN RAISE EXCEPTION 'BUKAN_PEKERJA'/);
  await db.close();
});
