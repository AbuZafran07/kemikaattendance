import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// 0027 (parameter) + fungsi saldo cuti 0019 + 0030 pada Postgres dalam memori. Tidak menyentuh produksi.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const m0019 = read('0019_annual_leave_balance_per_year.sql');
const fn = (name) => m0019.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$\\$;`))[0];
const m0030 = read('0030_annual_leave_2027.sql');

const hr = '00000000-0000-0000-0000-0000000000a1';
const admin = '00000000-0000-0000-0000-0000000000a2';
const veteran = '00000000-0000-0000-0000-0000000000e1'; // join 2020
const qc = '00000000-0000-0000-0000-0000000000e2';      // join 2026-04-06
const sales = '00000000-0000-0000-0000-0000000000e3';   // join 2026-07-23
const early = '00000000-0000-0000-0000-0000000000e4';   // join 2025-10-01 (genap 12 bln sebelum PP 2027)

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA storage;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT nullif(current_setting('test.role', true),'') $$;
  CREATE TABLE storage.objects(bucket_id text, name text);
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE FUNCTION public.is_discipline_admin() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, join_date date, status text DEFAULT 'Active',
    annual_leave_quota integer DEFAULT 12, remaining_leave integer DEFAULT 12);
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text NOT NULL, request_id uuid NOT NULL,
    action_type text NOT NULL, performed_by uuid NOT NULL, target_user_id uuid NOT NULL, details jsonb, notes text, created_at timestamptz DEFAULT now());
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid NOT NULL, notif_type text NOT NULL,
    title text NOT NULL, message text NOT NULL, target_role text, event_key text, created_at timestamptz DEFAULT now(),
    CONSTRAINT attendance_notifications_notif_type_check CHECK (notif_type IN ('late_reason_pending')));
  CREATE UNIQUE INDEX attendance_notifications_event_key_key ON public.attendance_notifications(event_key) WHERE event_key IS NOT NULL;
  CREATE TABLE public.leave_balances(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.profiles(id),
    year integer NOT NULL, quota integer NOT NULL DEFAULT 0, used integer NOT NULL DEFAULT 0, adjustment integer NOT NULL DEFAULT 0,
    expired boolean NOT NULL DEFAULT false, expired_remaining integer, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
    UNIQUE (user_id, year));
  INSERT INTO public.profiles(id, join_date) VALUES ('${hr}','2019-01-01'),('${admin}','2025-11-26'),('${veteran}','2020-03-01'),
    ('${qc}','2026-04-06'),('${sales}','2026-07-23'),('${early}','2025-10-01');
  INSERT INTO public.user_roles VALUES ('${hr}','hr'),('${admin}','admin');
  INSERT INTO public.system_settings(key, value) VALUES
    ('attendance_allowance', '{"cutoff_day": 21}'),
    ('overtime_policy', '{"holidays": []}'),
    ('leave_policy', '{"annual_leave_quota": 12, "auto_reset_on_anniversary": true, "max_carry_over_days": 5, "min_notice_days": 1, "min_days_advance_request": 0, "max_consecutive_days": 12, "sick_leave_quota": 7}');
  INSERT INTO public.payroll_periods(month, year, status) SELECT m, 2026, 'finalized' FROM generate_series(1, 12) m;`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec([fn('ensure_leave_balance'), fn('sync_profile_leave'), fn('close_leave_year')].join('\n'));
  // Saldo 2026 seperti di produksi (dibuat oleh logika lama 0019).
  for (const id of [hr, admin, veteran, qc, sales, early]) await db.query('SELECT public.ensure_leave_balance($1, 2026)', [id]);
  await db.exec(m0030);
});
afterAll(() => db.close());

const bal = async (id, year) => (await db.query('SELECT quota, adjustment, used, expired, expired_remaining FROM public.leave_balances WHERE user_id=$1 AND year=$2', [id, year])).rows[0];
const asUser = async (uid, sql, params = []) => {
  await db.exec('BEGIN');
  try {
    await db.query("SELECT set_config('test.uid', $1, true)", [uid]);
    const r = await db.query(sql, params);
    await db.exec('COMMIT');
    return r;
  } catch (e) { await db.exec('ROLLBACK'); throw e; }
};
const service = (sql, params = []) => db.transaction(async (tx) => {
  await tx.query("SELECT set_config('test.role', 'service_role', true)");
  return tx.query(sql, params);
});

test('saldo 2026 (logika lama) tidak berubah oleh migrasi', async () => {
  expect((await bal(veteran, 2026)).quota).toBe(12);
  expect((await bal(qc, 2026)).quota).toBe(0);
  expect((await bal(early, 2026)).quota).toBe(0); // 3 bulan per 1 Jan 2026
});

test('leave_policy: reset 1 Jan, tanpa carry-over, batas pengajuan dari parameter; kolom lain utuh', async () => {
  const v = (await db.query("SELECT value FROM public.system_settings WHERE key='leave_policy'")).rows[0].value;
  expect(v).toMatchObject({ auto_reset_on_anniversary: false, reset_month: 1, carry_over_enabled: false, max_carry_over_days: 0, min_notice_days: 7, min_days_advance_request: 7, max_consecutive_days: 12, sick_leave_quota: 7 });
});

test('pergantian tahun 2026→2027: yang sudah genap 12 bulan dapat kuota penuh, yang belum 0, admin 0', async () => {
  await service('SELECT public.close_leave_year(2026)');
  expect(await bal(veteran, 2026)).toMatchObject({ expired: true, expired_remaining: 12 });
  expect((await bal(veteran, 2027)).quota).toBe(12);
  expect((await bal(early, 2027)).quota).toBe(12); // genap 2026-10-01 ≤ 1 Jan 2027
  expect((await bal(qc, 2027)).quota).toBe(0);
  expect((await bal(sales, 2027)).quota).toBe(0);
  expect((await bal(admin, 2027)).quota).toBe(0);
});

test('hak pertama di tengah tahun: QC genap 2027-04-06, idempoten, dengan notifikasi', async () => {
  expect((await service("SELECT public.grant_first_annual_leave('2027-04-05') n")).rows[0].n).toBe(0);
  expect((await bal(qc, 2027)).quota).toBe(0);
  expect((await service("SELECT public.grant_first_annual_leave('2027-04-06') n")).rows[0].n).toBe(1);
  expect((await bal(qc, 2027)).quota).toBe(12);
  expect((await bal(sales, 2027)).quota).toBe(0);
  expect((await service("SELECT public.grant_first_annual_leave('2027-04-07') n")).rows[0].n).toBe(0);
  const notif = (await db.query("SELECT notif_type, target_role, message FROM public.attendance_notifications WHERE user_id=$1", [qc])).rows;
  expect(notif).toHaveLength(1);
  expect(notif[0]).toMatchObject({ notif_type: 'leave_entitlement_granted', target_role: 'employee' });
  expect((await service("SELECT public.grant_first_annual_leave('2027-07-23') n")).rows[0].n).toBe(1);
  expect((await bal(sales, 2027)).quota).toBe(12);
});

test('hak pertama tidak mengubah tahun yang sudah ditutup dan tidak berlaku retroaktif', async () => {
  await db.exec(`UPDATE public.leave_balances SET expired = true WHERE user_id='${early}' AND year=2026`);
  expect((await service("SELECT public.grant_first_annual_leave('2026-12-28') n")).rows[0].n).toBe(0);
  expect((await bal(early, 2026)).quota).toBe(0);
});

test('karyawan biasa tidak bisa memanggil grant_first_annual_leave', async () => {
  await expect(asUser(veteran, "SELECT public.grant_first_annual_leave('2027-04-06')")).rejects.toThrow('AKSES_DITOLAK');
});

const memo = (id) => `${id}/memo-penundaan.pdf`;
const defer = (actor, id, year, days, reason = 'Proyek akhir tahun', path = memo(id)) =>
  asUser(actor, 'SELECT public.defer_leave_balance($1, $2, $3, $4, $5) AS id', [id, year, days, reason, path]);

test('penundaan sisa cuti atas permintaan Perusahaan: wajib HR, alasan, memo; tercatat di audit', async () => {
  await db.exec(`INSERT INTO storage.objects VALUES ('employee-documents', '${memo(qc)}'), ('employee-documents', '${memo(veteran)}')`);
  await db.exec(`UPDATE public.leave_balances SET used = 4 WHERE user_id='${qc}' AND year=2027`);
  await expect(defer(veteran, qc, 2027, 3)).rejects.toThrow('AKSES_DITOLAK');
  await expect(defer(hr, qc, 2027, 3, '  ')).rejects.toThrow('ALASAN_WAJIB');
  await expect(defer(hr, qc, 2027, 3, 'Proyek', '')).rejects.toThrow('MEMO_WAJIB');
  await expect(defer(hr, qc, 2027, 3, 'Proyek', `${qc}/tidak-ada.pdf`)).rejects.toThrow('MEMO_TIDAK_DITEMUKAN');
  await expect(defer(hr, qc, 2027, 3, 'Proyek', memo(veteran))).rejects.toThrow('MEMO_TIDAK_DITEMUKAN');
  await expect(defer(hr, qc, 2027, 9)).rejects.toThrow('SISA_TIDAK_CUKUP_8');
  await expect(defer(hr, admin, 2027, 1)).rejects.toThrow('AKUN_ADMIN');

  const id = (await defer(hr, qc, 2027, 3)).rows[0].id;
  expect(await bal(qc, 2027)).toMatchObject({ quota: 12, used: 4, adjustment: -3 });
  expect(await bal(qc, 2028)).toMatchObject({ quota: 12, adjustment: 3 });
  const audit = (await db.query("SELECT request_id, action_type, performed_by, details, notes FROM public.approval_audit_logs WHERE request_type='leave_deferral'")).rows;
  expect(audit).toHaveLength(1);
  expect(audit[0]).toMatchObject({ request_id: id, action_type: 'defer', performed_by: hr, notes: 'Proyek akhir tahun' });
  expect(audit[0].details).toMatchObject({ from_year: 2027, to_year: 2028, days: 3, remaining_before: 8 });
  await expect(defer(hr, qc, 2027, 1)).rejects.toThrow('SUDAH_DITUNDA');
  // Sisa yang hangus saat tutup tahun sudah berkurang sesuai penundaan.
  await service('SELECT public.close_leave_year(2027)');
  expect((await bal(qc, 2027)).expired_remaining).toBe(5);
});

test('penundaan dari tahun yang sudah ditutup memakai sisa yang hangus', async () => {
  // veteran: 2026 & 2027 sudah ditutup (sisa 12). Tujuan 2027 tertutup → ditolak.
  await expect(defer(hr, veteran, 2026, 2)).rejects.toThrow('TAHUN_TUJUAN_SUDAH_TUTUP');
  await expect(defer(hr, veteran, 2027, 13)).rejects.toThrow('SISA_TIDAK_CUKUP_12');
  await defer(hr, veteran, 2027, 2);
  expect(await bal(veteran, 2027)).toMatchObject({ expired: true, adjustment: 0, expired_remaining: 12 });
  expect((await bal(veteran, 2028)).adjustment).toBe(2);
});

test('karyawan tidak bisa menulis leave_deferrals langsung', async () => {
  const rows = (await db.query("SELECT has_table_privilege('authenticated', 'public.leave_deferrals', 'INSERT') ins, has_table_privilege('authenticated', 'public.leave_deferrals', 'SELECT') sel")).rows[0];
  expect(rows).toEqual({ ins: false, sel: true });
});

test('migrasi idempoten', async () => {
  await db.exec(m0030);
  expect((await bal(qc, 2028)).adjustment).toBe(3);
});
