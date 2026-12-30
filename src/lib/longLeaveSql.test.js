import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// 0027 + fungsi saldo cuti 0019 + 0030 + 0039 + 0040 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const m0019 = read('0019_annual_leave_balance_per_year.sql');
const fn = (name) => m0019.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$\\$;`))[0];

const hr = '00000000-0000-0000-0000-0000000000a1';
const admin = '00000000-0000-0000-0000-0000000000a2';
const senior = '00000000-0000-0000-0000-0000000000e1'; // join 2021-01-06 → siklus 1
const mid = '00000000-0000-0000-0000-0000000000e2';    // join 2016-06-01 → siklus 2
const junior = '00000000-0000-0000-0000-0000000000e3'; // join 2023-01-01 → belum

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE TYPE public.leave_type AS ENUM ('cuti_tahunan','izin','sakit','lupa_absen','izin_khusus');
  CREATE TYPE public.leave_status AS ENUM ('pending','approved','rejected');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT nullif(current_setting('test.role', true),'') $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, join_date date, status text DEFAULT 'Active',
    annual_leave_quota integer DEFAULT 12, remaining_leave integer DEFAULT 12);
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid NOT NULL, target_user_id uuid, details jsonb, notes text);
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    target_role text, event_key text, CONSTRAINT attendance_notifications_notif_type_check CHECK (true));
  CREATE UNIQUE INDEX ON public.attendance_notifications(event_key) WHERE event_key IS NOT NULL;
  CREATE TABLE public.leave_balances(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, year integer NOT NULL,
    quota integer NOT NULL DEFAULT 0, used integer NOT NULL DEFAULT 0, adjustment integer NOT NULL DEFAULT 0,
    expired boolean NOT NULL DEFAULT false, expired_remaining integer, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
    UNIQUE (user_id, year));
  CREATE TABLE public.leave_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, leave_type public.leave_type NOT NULL,
    start_date date NOT NULL, end_date date NOT NULL, total_days integer NOT NULL, reason text DEFAULT '', attachment_url text,
    approved_by uuid, status public.leave_status NOT NULL DEFAULT 'pending', updated_at timestamptz DEFAULT now());
  INSERT INTO public.profiles(id, join_date) VALUES ('${hr}','2019-01-01'),('${admin}','2010-01-01'),
    ('${senior}','2021-01-06'),('${mid}','2016-06-01'),('${junior}','2023-01-01');
  INSERT INTO public.user_roles VALUES ('${hr}','hr'),('${admin}','admin');
  INSERT INTO public.system_settings(key, value) VALUES
    ('attendance_allowance', '{"cutoff_day": 21}'),
    ('overtime_policy', '{"holidays": []}'),
    ('leave_policy', '{"annual_leave_quota": 12}');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec([fn('split_leave_days_by_year'), fn('ensure_leave_balance'), fn('sync_profile_leave')].join('\n'));
  await db.exec(read('0030_annual_leave_2027.sql'));
  await db.exec(read('0032_mangkir_izin_tanpa_upah.sql').match(/CREATE OR REPLACE FUNCTION public\.policy_param_internal[\s\S]*?\$\$;/)[0]);
  await db.exec(read('0039_leave_types_uu27.sql'));
  // Backfill di akhir 0040 memakai tanggal hari ini; dijalankan dua kali untuk memastikan idempoten.
  await db.exec(read('0040_long_leave.sql'));
  await db.exec(read('0040_long_leave.sql'));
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
const request = (actor, user, start, end) => as(actor,
  `INSERT INTO public.leave_requests(user_id, leave_type, start_date, end_date, total_days)
   VALUES ($1, 'istirahat_panjang', $2, $3, 1) RETURNING id, total_days, long_leave_entitlement_id`, [user, start, end]).then((r) => r.rows[0]);
const setStatus = (id, status) => as(hr, 'UPDATE public.leave_requests SET status=$2, approved_by=$3 WHERE id=$1', [id, status, hr]);
const ent = async (user, cycle) => (await db.query(
  'SELECT cycle_no, eligible_date::text, expires_date::text, days_total, days_used, status, annual_leave_forfeited_year FROM public.long_leave_entitlements WHERE user_id=$1 AND cycle_no=$2',
  [user, cycle])).rows[0];
const bal = async (user, year) => (await db.query('SELECT quota, adjustment, used FROM public.leave_balances WHERE user_id=$1 AND year=$2', [user, year])).rows[0];

test('backfill: hak siklus terakhir dengan eligible_date = tanggal UU, bukan untuk admin/junior', async () => {
  expect(await ent(senior, 1)).toMatchObject({ eligible_date: '2026-10-28', expires_date: '2028-10-27', days_total: 30, days_used: 0, status: 'active' });
  expect(await ent(mid, 2)).toMatchObject({ eligible_date: '2026-10-28', days_total: 30 });
  expect(await ent(mid, 1)).toBeUndefined(); // siklus sebelum UU tidak diberikan
  const others = await db.query('SELECT count(*)::int n FROM public.long_leave_entitlements WHERE user_id IN ($1, $2)', [admin, junior]);
  expect(others.rows[0].n).toBe(0);
  const notif = await db.query("SELECT count(*)::int n FROM public.attendance_notifications WHERE notif_type='long_leave_granted' AND user_id=$1", [senior]);
  expect(notif.rows[0].n).toBe(1);
});

test('karyawan biasa tidak bisa menjalankan grant_long_leave', async () => {
  await expect(as(senior, 'SELECT public.grant_long_leave()')).rejects.toThrow('AKSES_DITOLAK');
});

test('pemberitahuan minimal 7 hari kalender untuk pengajuan karyawan', async () => {
  const soon = (await db.query("SELECT ((now() AT TIME ZONE 'Asia/Jakarta')::date + 2)::text d")).rows[0].d;
  await expect(request(senior, senior, soon, soon)).rejects.toThrow('PEMBERITAHUAN_MINIMAL_7_HARI');
});

test('hari kalender; disetujui → hak terpakai & cuti tahunan tahun itu gugur', async () => {
  const r = await request(hr, senior, '2027-03-01', '2027-03-30');
  expect(r.total_days).toBe(30); // akhir pekan tetap terhitung
  await setStatus(r.id, 'approved');
  expect(await ent(senior, 1)).toMatchObject({ days_used: 30, status: 'used', annual_leave_forfeited_year: 2027 });
  const b = await bal(senior, 2027);
  expect(b.quota + b.adjustment - b.used).toBe(0);
  expect(b.adjustment).toBe(-12);
  const log = await db.query("SELECT notes FROM public.approval_audit_logs WHERE action_type='long_leave_forfeit' AND target_user_id=$1", [senior]);
  expect(log.rows[0].notes).toContain('UU 27/2026 Ps 118 ayat 4');
  await expect(request(hr, senior, '2027-05-03', '2027-05-03')).rejects.toThrow('ISTIRAHAT_PANJANG_TIDAK_ADA_HAK');
});

test('cuti tahunan yang sudah terpakai sebagian: hanya sisanya yang gugur', async () => {
  await as(hr, 'SELECT public.ensure_leave_balance($1, 2027)', [mid]);
  await db.query('UPDATE public.leave_balances SET used = 4 WHERE user_id=$1 AND year=2027', [mid]);
  const r = await request(hr, mid, '2027-02-01', '2027-02-10');
  await setStatus(r.id, 'approved');
  expect(await bal(mid, 2027)).toMatchObject({ quota: 12, used: 4, adjustment: -8 });
});

test('sisa hari dan batas pecahan (maks 2 kali)', async () => {
  await expect(request(hr, mid, '2027-06-01', '2027-06-30')).rejects.toThrow('SISA_ISTIRAHAT_PANJANG_20_HARI');
  await request(hr, mid, '2027-06-01', '2027-06-05');
  await expect(request(hr, mid, '2027-07-01', '2027-07-02')).rejects.toThrow('ISTIRAHAT_PANJANG_MAKS_2_KALI');
});

test('ditolak setelah disetujui: hari & cuti tahunan dikembalikan', async () => {
  const r = (await db.query("SELECT id FROM public.leave_requests WHERE user_id=$1 AND status='approved'", [mid])).rows[0];
  await setStatus(r.id, 'rejected');
  expect((await ent(mid, 2)).days_used).toBe(0);
  expect(await bal(mid, 2027)).toMatchObject({ adjustment: 0, used: 4 });
});

test('siklus ke-2 timbul pada 2031-01-06', async () => {
  await as(admin, "SELECT public.grant_long_leave('2031-01-05')");
  expect(await ent(senior, 2)).toBeUndefined();
  await as(admin, "SELECT public.grant_long_leave('2031-01-06')");
  expect(await ent(senior, 2)).toMatchObject({ eligible_date: '2031-01-06', expires_date: '2033-01-05', status: 'active' });
});

test('penundaan hanya admin/HR, wajib alasan, batas baru lebih lambat', async () => {
  const id = (await db.query('SELECT id FROM public.long_leave_entitlements WHERE user_id=$1 AND cycle_no=2', [mid])).rows[0].id;
  await expect(as(mid, "SELECT public.defer_long_leave($1, '2029-12-31', 'memo')", [id])).rejects.toThrow('AKSES_DITOLAK');
  await expect(as(hr, "SELECT public.defer_long_leave($1, '2029-12-31', ' ')", [id])).rejects.toThrow('CATATAN_WAJIB');
  await as(hr, "SELECT public.defer_long_leave($1, '2029-12-31', 'Memo Direksi no. 1')", [id]);
  expect(await ent(mid, 2)).toMatchObject({ status: 'deferred', expires_date: '2029-12-31' });
});
