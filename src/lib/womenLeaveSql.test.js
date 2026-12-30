import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { validatePolicyValue } from './policyParameters';

// 0027 + policy_param_internal (0032) + 0039 + 0041 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');

const hr = '00000000-0000-0000-0000-0000000000a1';
const ani = '00000000-0000-0000-0000-0000000000e1'; // P
const budi = '00000000-0000-0000-0000-0000000000e2'; // L

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE TYPE public.leave_type AS ENUM ('cuti_tahunan','izin','sakit','lupa_absen','izin_khusus','izin_tanpa_upah');
  CREATE TYPE public.leave_status AS ENUM ('pending','approved','rejected');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT nullif(current_setting('test.role', true),'') $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, join_date date, status text DEFAULT 'Active', email text, nik text, jabatan text,
    departemen text, basic_salary numeric, tunjangan_jabatan numeric, tunjangan_komunikasi numeric, tunjangan_operasional numeric,
    tunjangan_kehadiran_tetap numeric, ptkp_status text, contract_type text, contract_number text, contract_start_date date,
    contract_end_date date, probation_end_date date, wage_grade text, resign_date date, annual_leave_quota integer,
    remaining_leave integer, bpjs_kesehatan_enabled boolean, bpjs_ketenagakerjaan_enabled boolean, work_type text);
  ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid, target_user_id uuid, details jsonb, notes text);
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    target_role text, event_key text);
  CREATE TABLE public.payroll(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid);
  CREATE TABLE public.leave_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, leave_type public.leave_type NOT NULL,
    start_date date NOT NULL, end_date date NOT NULL, total_days integer NOT NULL, reason text DEFAULT '', attachment_url text,
    status public.leave_status NOT NULL DEFAULT 'pending', updated_at timestamptz DEFAULT now());
  INSERT INTO public.profiles(id, join_date) VALUES ('${hr}','2019-01-01'),('${ani}','2020-01-01'),('${budi}','2020-01-01');
  INSERT INTO public.user_roles VALUES ('${hr}','hr');
  INSERT INTO public.system_settings(key, value) VALUES ('attendance_allowance', '{"cutoff_day": 21}');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec(read('0032_mangkir_izin_tanpa_upah.sql').match(/CREATE OR REPLACE FUNCTION public\.policy_param_internal[\s\S]*?\$\$;/)[0]);
  await db.exec(read('0039_leave_types_uu27.sql'));
  await db.exec(read('0041_maternity_menstrual_leave.sql'));
  await db.exec(read('0041_maternity_menstrual_leave.sql')); // idempoten
  await db.exec(`UPDATE public.profiles SET gender = 'P' WHERE id = '${ani}'; UPDATE public.profiles SET gender = 'L' WHERE id = '${budi}';`);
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
const req = (actor, user, type, start, end, { attachment = null, parent = null } = {}) => as(actor,
  `INSERT INTO public.leave_requests(user_id, leave_type, start_date, end_date, total_days, attachment_url, maternity_parent_id)
   VALUES ($1, $2, $3, $4, 1, $5, $6) RETURNING id, total_days`, [user, type, start, end, attachment, parent]).then((r) => r.rows[0]);
const approve = (id) => as(hr, "UPDATE public.leave_requests SET status='approved' WHERE id=$1", [id]);

test('validasi pay_schedule SQL sama dengan TS', async () => {
  const def = { value_kind: 'pay_schedule', min_value: null, max_value: null, allowed_values: null };
  const cases = [
    [{ from_month: 1, to_month: 4, percent: 100 }, { from_month: 5, to_month: 6, percent: 75 }],
    [{ from_month: 1, to_month: 4, percent: 100 }, { from_month: 13, to_month: null, percent: 25 }],
    [],
    [{ from_month: 0, to_month: 4, percent: 100 }],
    [{ from_month: 1, to_month: 4, percent: 120 }],
    [{ from_month: 5, to_month: 6, percent: 75 }, { from_month: 1, to_month: 4, percent: 100 }],
    [{ from_month: 1, to_month: null, percent: 100 }, { from_month: 5, to_month: 6, percent: 75 }],
    [{ from_month: 1.5, to_month: 4, percent: 100 }],
    [{ from_month: 3, to_month: 2, percent: 100 }],
    [{ from_month: 1, percent: 'x' }],
  ];
  for (const value of cases) {
    const sql = (await db.query("SELECT public.policy_param_validate('pay_schedule', $1::jsonb, NULL, NULL, NULL) e", [JSON.stringify(value)])).rows[0].e;
    expect([JSON.stringify(value), sql]).toEqual([JSON.stringify(value), validatePolicyValue(def, value)]);
  }
  expect(validatePolicyValue(def, cases[0])).toBeNull();
  expect(validatePolicyValue(def, cases[6])).toBe('RENTANG_TIDAK_URUT');
});

test('nilai awal parameter', async () => {
  const v = (await db.query("SELECT public.policy_param_internal('leave.maternity_pay_schedule', '2027-02-01') v")).rows[0].v;
  expect(v).toEqual([{ from_month: 1, to_month: 4, percent: 100 }, { from_month: 5, to_month: 6, percent: 75 }]);
});

test('hanya karyawati; sebelum berlaku ditolak', async () => {
  await expect(req(budi, budi, 'istirahat_haid', '2027-02-01', '2027-02-01')).rejects.toThrow('KHUSUS_KARYAWATI');
  await expect(req(ani, ani, 'istirahat_haid', '2026-12-01', '2026-12-01')).rejects.toThrow('CUTI_UU27_BELUM_BERLAKU');
});

test('karyawan tidak bisa mengubah jenis kelaminnya sendiri', async () => {
  await db.exec(`GRANT SELECT, UPDATE ON public.profiles TO authenticated;
    CREATE POLICY "read all" ON public.profiles FOR SELECT TO authenticated USING (true);`);
  await db.exec('BEGIN');
  try {
    await db.query("SELECT set_config('test.uid', $1, true)", [budi]);
    await db.exec('SET LOCAL ROLE authenticated');
    const r = await db.query("UPDATE public.profiles SET gender = 'P' WHERE id = $1", [budi]).catch((e) => e);
    expect(String(r?.message ?? '')).toContain('row-level security');
  } finally { await db.exec('ROLLBACK'); }
  await db.exec('BEGIN');
  try {
    await db.query("SELECT set_config('test.uid', $1, true)", [budi]);
    await db.exec('SET LOCAL ROLE authenticated');
    const ok = await db.query("UPDATE public.profiles SET nik = 'X1' WHERE id = $1", [budi]).catch((e) => e);
    expect(String(ok?.message ?? '')).toContain('row-level security'); // nik juga dilindungi; kolom lain tetap seperti 0036
  } finally { await db.exec('ROLLBACK'); }
});

test('cuti melahirkan dasar 3 bulan (hari kalender), perpanjangan 3 bulan wajib surat & bersambung', async () => {
  await expect(req(ani, ani, 'cuti_melahirkan', '2027-02-01', '2027-05-01')).rejects.toThrow('CUTI_MELAHIRKAN_MAKS_3_BULAN');
  const base = await req(ani, ani, 'cuti_melahirkan', '2027-02-01', '2027-04-30');
  expect(base.total_days).toBe(89);
  await expect(req(ani, ani, 'cuti_melahirkan', '2027-05-01', '2027-07-31', { parent: base.id, attachment: 'x.pdf' }))
    .rejects.toThrow('CUTI_MELAHIRKAN_INDUK_TIDAK_VALID'); // induk belum disetujui
  await approve(base.id);
  await expect(req(ani, ani, 'cuti_melahirkan', '2027-05-01', '2027-07-31', { parent: base.id })).rejects.toThrow('LAMPIRAN_WAJIB');
  await expect(req(ani, ani, 'cuti_melahirkan', '2027-05-03', '2027-07-31', { parent: base.id, attachment: 'x.pdf' }))
    .rejects.toThrow('PERPANJANGAN_HARUS_BERSAMBUNG');
  await expect(req(ani, ani, 'cuti_melahirkan', '2027-05-01', '2027-08-01', { parent: base.id, attachment: 'x.pdf' }))
    .rejects.toThrow('PERPANJANGAN_MAKS_3_BULAN');
  const ext = await req(ani, ani, 'cuti_melahirkan', '2027-05-01', '2027-07-31', { parent: base.id, attachment: 'x.pdf' });
  expect(ext.total_days).toBe(92);
  await expect(req(ani, ani, 'cuti_melahirkan', '2027-05-01', '2027-07-31', { parent: base.id, attachment: 'y.pdf' }))
    .rejects.toThrow('PERPANJANGAN_SUDAH_DIAJUKAN');
  await expect(req(ani, ani, 'cuti_tahunan', '2027-05-01', '2027-05-01', { parent: base.id })).rejects.toThrow('CUTI_MELAHIRKAN_INDUK_TIDAK_VALID');
});

test('keguguran 45 hari: surat wajib untuk pengajuan karyawan, HR boleh langsung', async () => {
  await expect(req(ani, ani, 'istirahat_keguguran', '2027-09-01', '2027-10-15')).rejects.toThrow('LAMPIRAN_WAJIB');
  expect((await req(ani, ani, 'istirahat_keguguran', '2027-09-01', '2027-10-15', { attachment: 'surat.pdf' })).total_days).toBe(45);
  expect((await req(hr, ani, 'istirahat_keguguran', '2027-11-01', '2027-11-20')).total_days).toBe(20);
});

test('haid maks 2 hari per siklus, tidak boleh bersambung', async () => {
  await expect(req(ani, ani, 'istirahat_haid', '2028-01-03', '2028-01-05')).rejects.toThrow('ISTIRAHAT_HAID_MAKS_2_HARI');
  expect((await req(ani, ani, 'istirahat_haid', '2028-01-03', '2028-01-04')).total_days).toBe(2);
  await expect(req(ani, ani, 'istirahat_haid', '2028-01-05', '2028-01-05')).rejects.toThrow('ISTIRAHAT_HAID_BERURUTAN');
  await req(ani, ani, 'istirahat_haid', '2028-01-31', '2028-02-01');
});
