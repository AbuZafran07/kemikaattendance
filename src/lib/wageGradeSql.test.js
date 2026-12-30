import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// 0027 (parameter kebijakan) + 0036 (grade, UMK, log perubahan upah) di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');

const hr = '00000000-0000-0000-0000-0000000000a1';
const emp = '00000000-0000-0000-0000-0000000000e1';
const other = '00000000-0000-0000-0000-0000000000e2';
const superAdmin = '00000000-0000-0000-0000-0000000000f1';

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
    remaining_leave int, bpjs_kesehatan_enabled boolean, bpjs_ketenagakerjaan_enabled boolean, work_type text, phone text);
  ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "own select" ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id);
  GRANT USAGE ON SCHEMA auth TO authenticated; GRANT SELECT, UPDATE ON public.profiles TO authenticated;
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid, target_user_id uuid, details jsonb, notes text);
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    target_role text, event_key text, CONSTRAINT attendance_notifications_notif_type_check CHECK (true));
  INSERT INTO public.user_roles VALUES ('${hr}','hr'),('${superAdmin}','admin');
  INSERT INTO public.profiles(id, full_name, basic_salary, tunjangan_jabatan) VALUES
    ('${hr}','HR',9000000,1000000), ('${emp}','Karyawan',5000000,1000000), ('${other}','Karyawan lain',6000000,0),
    ('${superAdmin}','Super admin',0,0);
  INSERT INTO public.system_settings(key, value) VALUES ('attendance_allowance', '{"cutoff_day": 21}');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec(read('0036_wage_grade_umk.sql'));
  await db.exec(read('0036_wage_grade_umk.sql')); // idempoten
});
afterAll(() => db.close());

async function tx(uid, fn, role = null) {
  await db.exec('BEGIN');
  try {
    await db.query("SELECT set_config('test.uid',$1,true)", [uid]);
    if (role) await db.exec(`SET LOCAL ROLE ${role}`);
    return await fn();
  } finally {
    await db.exec('ROLLBACK');
  }
}
async function fails(uid, sql, role = 'authenticated') {
  return tx(uid, async () => {
    try { await db.exec(sql); return null; } catch (e) { return e.message; }
  }, role);
}

test('UMK Kota Tangerang & grade G1–G6 terisi sekali mulai 2026-12-21', async () => {
  const r = await db.query(`SELECT key, value, effective_from::text AS f FROM public.policy_parameters
    WHERE key IN ('wage.umk_by_region','wage.grade_ranges') ORDER BY key`);
  expect(r.rows.length).toBe(2);
  const [grades, umk] = r.rows;
  expect(umk.value).toEqual({ 'Kota Tangerang': 5750389.31 });
  expect(umk.f).toBe('2026-12-21');
  expect(grades.value.map((g) => g.grade)).toEqual(['G1', 'G2', 'G3', 'G4', 'G5', 'G6']);
  expect(grades.value[0]).toEqual({ grade: 'G1', min: 5751000, mid: 6326000, max: 6901000 });
  expect(grades.value[5]).toEqual({ grade: 'G6', min: 11501000, mid: 14377000, max: 17252000 });
});

test('region_amounts boleh 2 desimal, tidak lebih; rupiah tetap harus bulat', async () => {
  const v = async (kind, value) =>
    (await db.query('SELECT public.policy_param_validate($1,$2::jsonb,NULL,NULL,NULL) AS e', [kind, JSON.stringify(value)])).rows[0].e;
  expect(await v('region_amounts', { 'Kota Tangerang': 5750389.31 })).toBeNull();
  expect(await v('region_amounts', { 'Kota Tangerang': 5750389.315 })).toBe('MAKS_2_DESIMAL');
  expect(await v('region_amounts', { 'Kota Tangerang': 0 })).not.toBeNull();
  expect(await v('rupiah', 1000.5)).toBe('HARUS_BILANGAN_BULAT');
});

test('get_my_wage_grade: grade sendiri + rentang; null untuk super admin / tanpa grade', async () => {
  await db.query(`UPDATE public.profiles SET wage_grade='G2' WHERE id=$1`, [emp]);
  await db.query(`UPDATE public.profiles SET wage_grade='G6' WHERE id=$1`, [superAdmin]);
  const mine = await tx(emp, () => db.query('SELECT public.get_my_wage_grade() AS g'));
  // Rentang berlaku mulai 2026-12-21; sebelum itu hanya kode grade.
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  if (today >= '2026-12-21') expect(mine.rows[0].g).toEqual({ grade: 'G2', min: 5923000, max: 7404000, effective_from: '2026-12-21' });
  else expect(mine.rows[0].g).toEqual({ grade: 'G2' });
  expect((await tx(superAdmin, () => db.query('SELECT public.get_my_wage_grade() AS g'))).rows[0].g).toBeNull();
  expect((await tx(other, () => db.query('SELECT public.get_my_wage_grade() AS g'))).rows[0].g).toBeNull();
  await db.query(`UPDATE public.profiles SET wage_grade=NULL`);
});

test('grade kosong/spasi ditolak', async () => {
  const msg = await fails(null, `UPDATE public.profiles SET wage_grade='  ' WHERE id='${emp}'`, null);
  expect(msg).toContain('profiles_wage_grade_check');
});

test('perubahan gaji pokok & tunjangan tetap tercatat; hanya admin/HR yang bisa membaca', async () => {
  await tx(hr, async () => {
    await db.query(`UPDATE public.profiles SET basic_salary=4500000, tunjangan_jabatan=1000000, tunjangan_operasional=200000, full_name='X' WHERE id=$1`, [emp]);
    const r = await db.query(`SELECT field, old_value::float8 AS o, new_value::float8 AS n, changed_by FROM public.profile_wage_changes
      WHERE employee_id=$1 ORDER BY field`, [emp]);
    expect(r.rows).toEqual([
      { field: 'basic_salary', o: 5000000, n: 4500000, changed_by: hr },
      { field: 'tunjangan_operasional', o: 0, n: 200000, changed_by: hr },
    ]);
    await db.exec('SET LOCAL ROLE authenticated');
    expect((await db.query('SELECT count(*)::int AS n FROM public.profile_wage_changes')).rows[0].n).toBe(2);
    await db.query("SELECT set_config('test.uid',$1,true)", [emp]);
    expect((await db.query('SELECT count(*)::int AS n FROM public.profile_wage_changes')).rows[0].n).toBe(0);
  });
  const msg = await fails(hr, `INSERT INTO public.profile_wage_changes(employee_id, field) VALUES ('${emp}','basic_salary')`);
  expect(msg).toContain('permission denied');
});

test('karyawan tidak bisa mengubah grade, masa percobaan, atau gaji sendiri', async () => {
  for (const set of ["wage_grade='G6'", "probation_end_date='2027-12-31'", 'basic_salary=99999999', "contract_end_date='2030-01-01'"]) {
    const msg = await fails(emp, `UPDATE public.profiles SET ${set} WHERE id='${emp}'`);
    expect(msg).toContain('row-level security');
  }
  expect(await fails(emp, `UPDATE public.profiles SET phone='0812' WHERE id='${emp}'`)).toBeNull();
});
