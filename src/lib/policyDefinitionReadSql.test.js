import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// Menguji aturan baca daftar parameter kebijakan pada Postgres dalam memori.
// Tidak pernah menyentuh database produksi.
const db = new PGlite();
const hr = '00000000-0000-0000-0000-0000000000a1';
const admin = '00000000-0000-0000-0000-0000000000a2';
const employee = '00000000-0000-0000-0000-0000000000e1';
const sql = (name) => readFileSync(new URL(`../../drizzle/migrations/${name}`, import.meta.url), 'utf8');

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  GRANT USAGE ON SCHEMA auth TO authenticated;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY);
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text NOT NULL, request_id uuid NOT NULL,
    action_type text NOT NULL, performed_by uuid NOT NULL, target_user_id uuid NOT NULL, details jsonb, notes text, created_at timestamptz DEFAULT now());
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid NOT NULL, notif_type text NOT NULL,
    title text NOT NULL, message text NOT NULL, target_role text, event_key text, created_at timestamptz DEFAULT now(),
    CONSTRAINT attendance_notifications_notif_type_check CHECK (notif_type IN ('late_reason_pending')));
  CREATE UNIQUE INDEX attendance_notifications_event_key_key ON public.attendance_notifications(event_key) WHERE event_key IS NOT NULL;
  INSERT INTO public.profiles VALUES ('${hr}'),('${admin}'),('${employee}');
  INSERT INTO public.user_roles VALUES ('${hr}','hr'),('${admin}','admin'),('${employee}','employee');
  INSERT INTO public.system_settings(key, value) VALUES
    ('attendance_allowance', '{"cutoff_day": 21}'),
    ('overtime_policy', '{"holidays": []}');`);
  await db.exec(sql('0027_policy_parameters.sql'));
  await db.exec(sql('0025_restrict_policy_definition_read.sql'));
});
afterAll(() => db.close());

// Membaca sebagai pengguna yang login, sehingga aturan akses baris benar-benar berlaku.
async function readAs(uid, query) {
  await db.exec('BEGIN');
  try {
    await db.query("SELECT set_config('test.uid', $1, true)", [uid]);
    await db.exec('SET LOCAL ROLE authenticated');
    return (await db.query(query)).rows;
  } finally {
    await db.exec('ROLLBACK');
  }
}
const definitions = 'SELECT key, is_public FROM public.policy_parameter_definitions';

test('karyawan hanya melihat definisi parameter publik', async () => {
  const rows = await readAs(employee, definitions);
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((r) => r.is_public)).toBe(true);
  expect(rows.some((r) => r.key === 'leave.annual_quota')).toBe(true);
  expect(rows.some((r) => r.key === 'wage.umk_by_region')).toBe(false);
});

test('HR dan admin melihat seluruh definisi parameter', async () => {
  const total = (await db.query('SELECT count(*)::int n FROM public.policy_parameter_definitions')).rows[0].n;
  for (const uid of [hr, admin]) {
    const rows = await readAs(uid, definitions);
    expect(rows.length).toBe(total);
    expect(rows.some((r) => r.key === 'wage.umk_by_region')).toBe(true);
  }
});

test('karyawan tetap membaca nilai parameter publik saja', async () => {
  const keys = (await readAs(employee, 'SELECT DISTINCT key FROM public.policy_parameters')).map((r) => r.key);
  expect(keys).toContain('leave.annual_quota');
  expect(keys.some((k) => !k.startsWith('leave.'))).toBe(false);
});
