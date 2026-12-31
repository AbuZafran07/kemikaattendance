import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { validatePolicyValue } from './policyParameters.ts';

// 0027 + policy_param_internal (0032) + 0048 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const ADMIN = '00000000-0000-0000-0000-0000000000a1';
const HR = '00000000-0000-0000-0000-0000000000a2';
const NEW_EMP = '00000000-0000-0000-0000-0000000000e1'; // join 2026-07-23 (QC/Admin Sales)
const MAN = '00000000-0000-0000-0000-0000000000e2';     // karyawan tetap pria
const WOMAN = '00000000-0000-0000-0000-0000000000e3';

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE TYPE public.leave_type AS ENUM ('cuti_tahunan','izin','sakit','lupa_absen','izin_khusus','izin_tanpa_upah',
    'istirahat_panjang','cuti_melahirkan','istirahat_keguguran','istirahat_haid');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, join_date date, gender text, status text DEFAULT 'Active');
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid, target_user_id uuid, details jsonb, notes text);
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    target_role text, event_key text, CONSTRAINT attendance_notifications_notif_type_check CHECK (true));
  CREATE TABLE public.leave_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, leave_type public.leave_type NOT NULL,
    start_date date NOT NULL, end_date date NOT NULL, total_days integer NOT NULL DEFAULT 1, reason text DEFAULT '', status text DEFAULT 'pending');
  INSERT INTO public.system_settings(key, value) VALUES ('attendance_allowance', '{"cutoff_day": 21}');
  INSERT INTO public.profiles(id, join_date, gender) VALUES ('${ADMIN}','2010-01-01',NULL), ('${HR}','2019-01-01','P'),
    ('${NEW_EMP}','2026-07-23','L'), ('${MAN}','2018-03-01','L'), ('${WOMAN}','2019-05-01','P');
  INSERT INTO public.user_roles VALUES ('${ADMIN}','admin'), ('${HR}','hr');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec(read('0032_mangkir_izin_tanpa_upah.sql').match(/CREATE OR REPLACE FUNCTION public\.policy_param_internal[\s\S]*?\$\$;/)[0]);
  await db.exec(read('0048_leave_type_eligibility.sql'));
  await db.exec(read('0048_leave_type_eligibility.sql')); // idempoten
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
const submit = (actor, user, type, start) => as(actor,
  'INSERT INTO public.leave_requests(user_id, leave_type, start_date, end_date) VALUES ($1, $2, $3, $3) RETURNING id', [user, type, start])
  .then((r) => r.rows[0].id);

test('parameter izin umum nonaktif: 2026-12-21, jenis date, bisa dibaca karyawan', async () => {
  const r = await db.query(`SELECT p.value, p.effective_from::text ef, d.value_kind, d.is_public,
      public.policy_param_validate(d.value_kind, p.value, d.min_value, d.max_value, d.allowed_values) err
    FROM public.policy_parameters p JOIN public.policy_parameter_definitions d USING (key) WHERE key = 'leave.general_permission_disabled_from'`);
  expect(r.rows).toEqual([{ value: '2026-12-21', ef: '2026-12-21', value_kind: 'date', is_public: true, err: null }]);
});

test('validasi jenis nilai date di SQL sama dengan TS', async () => {
  const def = { value_kind: 'date', min_value: null, max_value: null, allowed_values: null };
  for (const [value, code] of [['2027-01-01', null], ['2027-02-30', 'HARUS_TANGGAL'], ['1/1/2027', 'HARUS_TANGGAL'], [5, 'HARUS_TANGGAL']]) {
    const r = await db.query(`SELECT public.policy_param_validate('date', $1::jsonb, NULL, NULL, NULL) AS e`, [JSON.stringify(value)]);
    expect([value, r.rows[0].e]).toEqual([value, code]);
    expect([value, validatePolicyValue(def, value)]).toEqual([value, code]);
  }
});

test('karyawan join 2026-07-23: cuti tahunan 2027-03-01 ditolak dengan tanggal aktif, 2027-07-24 diterima', async () => {
  await expect(submit(NEW_EMP, NEW_EMP, 'cuti_tahunan', '2027-03-01')).rejects.toThrow('CUTI_TAHUNAN_BELUM_TIMBUL_2027-07-23');
  expect(await submit(NEW_EMP, NEW_EMP, 'cuti_tahunan', '2027-07-24')).toBeTruthy();
  expect(await submit(NEW_EMP, NEW_EMP, 'cuti_tahunan', '2027-07-23')).toBeTruthy();
});

test('izin umum 2027-01-05 ditolak; sebelum 2026-12-21 masih boleh (data lama)', async () => {
  await expect(submit(MAN, MAN, 'izin', '2027-01-05')).rejects.toThrow('IZIN_UMUM_TIDAK_BERLAKU');
  expect(await submit(MAN, MAN, 'izin', '2026-12-18')).toBeTruthy();
});

test('jenis karyawati ditolak untuk karyawan pria, diterima untuk karyawati', async () => {
  await expect(submit(MAN, MAN, 'istirahat_haid', '2027-02-01')).rejects.toThrow('KHUSUS_KARYAWATI');
  expect(await submit(WOMAN, WOMAN, 'istirahat_haid', '2027-02-01')).toBeTruthy();
});

test('admin & HR membuat pengajuan yang sama untuk karyawan → diterima (koreksi)', async () => {
  expect(await submit(ADMIN, NEW_EMP, 'cuti_tahunan', '2027-03-01')).toBeTruthy();
  expect(await submit(ADMIN, MAN, 'izin', '2027-01-05')).toBeTruthy();
  expect(await submit(HR, NEW_EMP, 'cuti_tahunan', '2027-03-02')).toBeTruthy();
});

test('ubah pengajuan: hanya dicek saat jenis/tanggal mulai berubah; pengajuan lama tetap', async () => {
  const id = await submit(MAN, MAN, 'izin', '2026-12-15');
  await as(MAN, `UPDATE public.leave_requests SET reason = 'keterangan baru' WHERE id = $1`, [id]);
  await expect(as(MAN, `UPDATE public.leave_requests SET start_date = '2027-01-06', end_date = '2027-01-06' WHERE id = $1`, [id]))
    .rejects.toThrow('IZIN_UMUM_TIDAK_BERLAKU');
  await expect(as(NEW_EMP, `UPDATE public.leave_requests SET leave_type = 'cuti_tahunan' WHERE user_id = $1 AND leave_type = 'cuti_tahunan' AND start_date = '2027-07-24'`, [NEW_EMP])).resolves.toBeTruthy();
});
