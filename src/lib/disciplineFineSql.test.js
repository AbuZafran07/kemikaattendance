import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// 0027 + policy_param_internal (0032) + split_leave_days_by_year (0019) + 0038 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const internalFn = read('0032_mangkir_izin_tanpa_upah.sql').match(/CREATE OR REPLACE FUNCTION public\.policy_param_internal[\s\S]*?\$\$;/)[0];
const splitFn = read('0019_annual_leave_balance_per_year.sql').match(/CREATE OR REPLACE FUNCTION public\.split_leave_days_by_year[\s\S]*?END; \$\$;/)[0];

const admin = '00000000-0000-0000-0000-0000000000f1';
const hr = '00000000-0000-0000-0000-0000000000a1';
const emp = '00000000-0000-0000-0000-0000000000e1';
const other = '00000000-0000-0000-0000-0000000000e2';
const period = '00000000-0000-0000-0000-00000000p001'.replace('p', 'a');
const payrollId = '00000000-0000-0000-0000-0000000000c1';
const otherPayroll = '00000000-0000-0000-0000-0000000000c2';
const lateReason = '00000000-0000-0000-0000-0000000000d1';

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE FUNCTION public.is_discipline_admin() RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'hr') $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, full_name text);
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.payroll(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, period_id uuid);
  CREATE TABLE public.late_reasons(id uuid PRIMARY KEY, user_id uuid, attendance_id uuid, reason text, status text DEFAULT 'pending');
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid, target_user_id uuid, details jsonb, notes text);
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    target_role text, event_key text, CONSTRAINT attendance_notifications_notif_type_check CHECK (true));
  GRANT USAGE ON SCHEMA auth TO authenticated;
  INSERT INTO public.user_roles VALUES ('${admin}','admin'),('${hr}','hr');
  INSERT INTO public.profiles VALUES ('${admin}','Admin'),('${hr}','HR'),('${emp}','Karyawan'),('${other}','Lain');
  INSERT INTO public.system_settings(key, value) VALUES ('attendance_allowance', '{"cutoff_day": 21}'), ('overtime_policy', '{"holidays": []}');
  INSERT INTO public.payroll_periods(id, month, year, status) VALUES ('${period}', 1, 2027, 'draft');
  INSERT INTO public.payroll(id, user_id, period_id) VALUES ('${payrollId}','${emp}','${period}'), ('${otherPayroll}','${other}','${period}');
  INSERT INTO public.late_reasons(id, user_id, reason) VALUES ('${lateReason}','${emp}','Banjir di jalan tol');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec(internalFn);
  await db.exec(splitFn);
  await db.exec(read('0038_discipline_fines.sql'));
  await db.exec(read('0038_discipline_fines.sql')); // idempoten
  await db.query(`UPDATE public.payroll SET denda_disiplin=50000, denda_disiplin_detail=$1::jsonb WHERE id=$2`, [JSON.stringify([
    { date: '2027-01-04', type: 'telat', counted: true, occurrence: 1, tier_amount: 25000, amount: 25000 },
    { date: '2027-01-05', type: 'tidak_absen_pulang', counted: true, occurrence: 2, tier_amount: 25000, amount: 25000 },
    { date: '2027-01-06', type: 'telat', counted: false, excluded: 'darurat', occurrence: null, tier_amount: 0, amount: 0 },
  ]), payrollId]);
});
afterAll(() => db.close());

async function as(uid, fn) {
  await db.exec('BEGIN');
  try {
    await db.query("SELECT set_config('test.uid',$1,true)", [uid]);
    return await fn();
  } finally {
    await db.exec('ROLLBACK');
  }
}
const err = async (uid, sql, params = []) => as(uid, async () => {
  try { await db.query(sql, params); return null; } catch (e) { return e.message; }
});
const submit = `SELECT public.submit_fine_objection($1::uuid, $2::date, $3, $4) AS id`;

test('denda default nonaktif; tingkat & batas per periode terisi', async () => {
  const r = await db.query(`SELECT key, value FROM public.policy_parameters WHERE key LIKE 'fine.%' ORDER BY key`);
  const v = Object.fromEntries(r.rows.map((x) => [x.key, x.value]));
  expect(v['fine.enabled']).toBe(false);
  expect(v['fine.tiers']).toEqual([{ from_occurrence: 1, amount: 25000 }, { from_occurrence: 3, amount: 50000 }, { from_occurrence: 5, amount: 75000 }]);
  expect(v['fine.max_per_period']).toBe(300000);
  expect(v['fine.max_total_deduction_percent']).toBe(50);
  expect(v['fine.objection_days']).toBe(3);
});

test('kategori darurat hanya oleh admin/HR', async () => {
  expect(await err(emp, `SELECT public.set_late_reason_category($1,'darurat')`, [lateReason])).toContain('Only admin/HR');
  expect(await err(hr, `SELECT public.set_late_reason_category($1,'lain')`, [lateReason])).toContain('KATEGORI_TIDAK_DIKENAL');
  await as(hr, async () => {
    await db.query(`SELECT public.set_late_reason_category($1,'darurat')`, [lateReason]);
    expect((await db.query('SELECT category FROM public.late_reasons WHERE id=$1', [lateReason])).rows[0].category).toBe('darurat');
  });
});

test('keberatan: slip harus terbit, milik sendiri, kejadian berdenda, sekali saja', async () => {
  expect(await err(emp, submit, [payrollId, '2027-01-04', 'telat', 'Saya sudah izin lewat telepon'])).toContain('SLIP_BELUM_TERBIT');
  await db.query(`UPDATE public.payroll_periods SET status='finalized' WHERE id=$1`, [period]);
  expect((await db.query('SELECT finalized_at IS NOT NULL AS ok FROM public.payroll_periods')).rows[0].ok).toBe(true);
  expect(await err(emp, submit, [otherPayroll, '2027-01-04', 'telat', 'Bukan slip saya sendiri ya'])).toContain('SLIP_TIDAK_DITEMUKAN');
  expect(await err(emp, submit, [payrollId, '2027-01-06', 'telat', 'Kejadian darurat tanpa denda'])).toContain('KEJADIAN_TANPA_DENDA');
  await as(emp, async () => {
    const { rows } = await db.query(submit, [payrollId, '2027-01-04', 'telat', 'Saya sudah izin lewat telepon']);
    const o = (await db.query('SELECT amount::int AS a, status FROM public.fine_objections WHERE id=$1', [rows[0].id])).rows[0];
    expect(o).toEqual({ a: 25000, status: 'pending' });
    await expect(db.query(submit, [payrollId, '2027-01-04', 'telat', 'Pengajuan kedua kali'])).rejects.toThrow('KEBERATAN_SUDAH_DIAJUKAN');
  });
});

test('keberatan lewat dari 3 hari kerja setelah slip terbit ditolak', async () => {
  // 6 hari kalender selalu memuat ≥ 4 hari kerja (batas 3).
  await db.query(`UPDATE public.payroll_periods SET finalized_at = now() - interval '6 days' WHERE id=$1`, [period]);
  try {
    expect(await err(emp, submit, [payrollId, '2027-01-05', 'tidak_absen_pulang', 'Lupa absen karena rapat di luar'])).toContain('BATAS_KEBERATAN_LEWAT_3');
  } finally {
    await db.query(`UPDATE public.payroll_periods SET finalized_at = now() WHERE id=$1`, [period]);
  }
});

test('keputusan hanya admin; kolom keputusan tidak bisa diubah langsung', async () => {
  await as(emp, () => db.query(submit, [payrollId, '2027-01-05', 'tidak_absen_pulang', 'Lupa absen karena rapat di luar']));
  const id = (await db.query(`INSERT INTO public.fine_objections(user_id,payroll_id,event_date,event_type,amount,reason)
    VALUES ($1,$2,'2027-01-05','tidak_absen_pulang',25000,'Lupa absen karena rapat') RETURNING id`, [emp, payrollId])).rows[0].id;
  expect(await err(hr, `SELECT public.decide_fine_objection($1,true)`, [id])).toContain('HANYA_ADMIN');
  expect(await err(admin, `SELECT public.decide_fine_objection($1,false)`, [id])).toContain('CATATAN_WAJIB');
  expect(await err(admin, `UPDATE public.fine_objections SET status='approved' WHERE id=$1`, [id])).toContain('KEBERATAN_HANYA_LEWAT_RPC');
  expect(await err(admin, `UPDATE public.fine_objections SET refund_period_id=$2 WHERE id=$1`, [id, period])).toContain('PENGEMBALIAN_HANYA_UNTUK');
  await as(admin, async () => {
    await db.query(`SELECT public.decide_fine_objection($1,true,'Bukti rapat valid')`, [id]);
    await db.query(`UPDATE public.fine_objections SET refund_period_id=$2 WHERE id=$1`, [id, period]);
    const o = (await db.query('SELECT status, decided_by, refund_period_id FROM public.fine_objections WHERE id=$1', [id])).rows[0];
    expect(o).toEqual({ status: 'approved', decided_by: admin, refund_period_id: period });
    await expect(db.query(`SELECT public.decide_fine_objection($1,false,'x')`, [id])).rejects.toThrow('KEBERATAN_TIDAK_MENUNGGU');
  });
});
