import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// 0027 + fungsi saldo cuti 0019 + 0030 + 0031..0033 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const m0019 = read('0019_annual_leave_balance_per_year.sql');
const fn = (name) => m0019.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$\\$;`))[0];

const hr = '00000000-0000-0000-0000-0000000000a1';
const vet = '00000000-0000-0000-0000-0000000000e1';   // saldo 2027 = 12
const fresh = '00000000-0000-0000-0000-0000000000e2'; // join 2026-04-06, saldo 2027 = 0

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA storage;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE TYPE public.leave_type AS ENUM ('cuti_tahunan','izin','sakit','lupa_absen','izin_khusus');
  CREATE TYPE public.leave_status AS ENUM ('pending','approved','rejected');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT nullif(current_setting('test.role', true),'') $$;
  CREATE TABLE storage.objects(bucket_id text, name text);
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, join_date date, status text DEFAULT 'Active',
    annual_leave_quota integer DEFAULT 12, remaining_leave integer DEFAULT 12);
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid, target_user_id uuid, details jsonb, notes text);
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    target_role text, event_key text, CONSTRAINT attendance_notifications_notif_type_check CHECK (true));
  CREATE UNIQUE INDEX ON public.attendance_notifications(event_key) WHERE event_key IS NOT NULL;
  CREATE TABLE public.leave_balances(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, year integer NOT NULL,
    quota integer NOT NULL DEFAULT 0, used integer NOT NULL DEFAULT 0, adjustment integer NOT NULL DEFAULT 0,
    expired boolean NOT NULL DEFAULT false, expired_remaining integer, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
    UNIQUE (user_id, year));
  CREATE TABLE public.leave_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, leave_type public.leave_type NOT NULL,
    start_date date NOT NULL, end_date date NOT NULL, total_days integer NOT NULL, reason text DEFAULT '', attachment_url text,
    status public.leave_status NOT NULL DEFAULT 'pending', updated_at timestamptz DEFAULT now());
  CREATE TABLE public.leave_request_allocations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    leave_request_id uuid NOT NULL REFERENCES public.leave_requests(id) ON DELETE CASCADE, user_id uuid NOT NULL, year integer NOT NULL,
    days integer NOT NULL, created_at timestamptz DEFAULT now(), UNIQUE (leave_request_id, year));
  CREATE TABLE public.payroll(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, deduction_notes text);
  INSERT INTO public.profiles(id, join_date) VALUES ('${hr}','2019-01-01'),('${vet}','2020-01-01'),('${fresh}','2026-04-06');
  INSERT INTO public.user_roles VALUES ('${hr}','hr');
  INSERT INTO public.system_settings(key, value) VALUES
    ('attendance_allowance', '{"cutoff_day": 21}'),
    ('overtime_policy', '{"holidays": [{"date":"2027-01-01","type":"libur_nasional"}]}'),
    ('leave_policy', '{"annual_leave_quota": 12}');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec([fn('split_leave_days_by_year'), fn('ensure_leave_balance'), fn('sync_profile_leave')].join('\n'));
  await db.exec(read('0030_annual_leave_2027.sql'));
  for (const f of ['0031_leave_type_izin_tanpa_upah.sql', '0032_mangkir_izin_tanpa_upah.sql', '0033_sick_leave_rules.sql']) await db.exec(read(f));
  await db.exec(read('0033_sick_leave_rules.sql')); // idempoten
  await db.exec(`CREATE TRIGGER trg_refund_leave_on_reject_or_delete AFTER UPDATE OF status OR DELETE ON public.leave_requests
    FOR EACH ROW EXECUTE FUNCTION public.refund_leave_balance_on_cancel();`);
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
const sick = (user, start, end, letter, attachment = null) => as(user,
  `INSERT INTO public.leave_requests(user_id, leave_type, start_date, end_date, total_days, sick_letter, attachment_url)
   VALUES ($1, 'sakit', $2, $3, 1, $4, $5) RETURNING id, sick_letter, sick_letter_due`, [user, start, end, letter, attachment]).then((r) => r.rows[0]);
const approve = (id) => as(hr, "UPDATE public.leave_requests SET status='approved' WHERE id=$1 RETURNING unpaid_days, sick_letter", [id]).then((r) => r.rows[0]);
const bal = async (id, year) => (await db.query('SELECT quota, used FROM public.leave_balances WHERE user_id=$1 AND year=$2', [id, year])).rows[0];

test('dengan surat: tidak dibatasi hari, wajib lampiran bila diajukan karyawan', async () => {
  await expect(sick(vet, '2027-01-04', '2027-01-15', 'with_letter')).rejects.toThrow('SURAT_DOKTER_WAJIB_DILAMPIRKAN');
  const r = await sick(vet, '2027-01-04', '2027-01-15', 'with_letter', `${vet}/surat.pdf`);
  expect((await approve(r.id)).unpaid_days).toBe(0);
  expect(await bal(vet, 2027)).toBeUndefined(); // tidak menyentuh saldo cuti
});

test('karyawan wajib memilih jenis surat; HR/admin membuat langsung = dengan surat', async () => {
  await expect(sick(vet, '2027-01-18', '2027-01-18', null)).rejects.toThrow('SURAT_DOKTER_WAJIB_DIPILIH');
  expect((await sick(hr, '2027-01-18', '2027-01-18', null)).sick_letter).toBe('with_letter');
});

test('tanpa surat: maks 2 hari kerja; memotong cuti tahunan saat disetujui', async () => {
  await expect(sick(vet, '2027-02-01', '2027-02-03', 'without_letter')).rejects.toThrow('SAKIT_TANPA_SURAT_MAKS_2_HARI');
  const r = await sick(vet, '2027-02-01', '2027-02-02', 'without_letter');
  expect((await approve(r.id)).unpaid_days).toBe(0);
  expect((await bal(vet, 2027)).used).toBe(2);
});

test('tanpa surat: cuti belum timbul → izin tanpa upah (unpaid_days), bukan mangkir', async () => {
  const r = await sick(fresh, '2027-02-01', '2027-02-02', 'without_letter');
  expect((await approve(r.id)).unpaid_days).toBe(2);
  expect((await bal(fresh, 2027)).used).toBe(0);
});

test('tanpa surat: maks 3 kali per tahun (pending + approved)', async () => {
  await sick(vet, '2027-03-01', '2027-03-01', 'without_letter');
  await sick(vet, '2027-03-08', '2027-03-08', 'without_letter');
  await expect(sick(vet, '2027-03-15', '2027-03-15', 'without_letter')).rejects.toThrow('SAKIT_TANPA_SURAT_MAKS_3_KALI');
  const s = (await as(vet, 'SELECT public.get_sick_leave_status(2027) s')).rows[0].s;
  expect(s).toMatchObject({ active: true, max_days: 2, max_times: 3, used_times: 3 });
});

test('ditolak setelah disetujui: saldo cuti dikembalikan', async () => {
  const r = (await db.query("SELECT id FROM public.leave_requests WHERE user_id=$1 AND sick_letter='without_letter' AND status='approved'", [vet])).rows[0];
  await as(hr, "UPDATE public.leave_requests SET status='rejected' WHERE id=$1", [r.id]);
  expect((await bal(vet, 2027)).used).toBe(0);
});

test('surat menyusul: batas 1 hari kerja setelah masuk kembali, belum bisa disetujui, unggah lalu setujui', async () => {
  // Sakit Kamis 31 Des 2026; 1 Jan libur → masuk Senin 4 Jan → batas Selasa 5 Jan.
  const r = await sick(vet, '2026-12-31', '2026-12-31', 'letter_pending');
  expect(r.sick_letter_due).toEqual(new Date('2027-01-05'));
  await expect(approve(r.id)).rejects.toThrow('SURAT_DOKTER_BELUM_ADA');
  await expect(as(fresh, 'SELECT public.attach_sick_letter($1, $2)', [r.id, `${fresh}/x.pdf`])).rejects.toThrow('AKSES_DITOLAK');
  await expect(as(vet, 'SELECT public.attach_sick_letter($1, $2)', [r.id, `${vet}/surat2.pdf`])).rejects.toThrow('LAMPIRAN_TIDAK_DITEMUKAN');
  await db.query(`INSERT INTO storage.objects VALUES ('leave-attachments', '${vet}/surat2.pdf')`);
  await as(vet, 'SELECT public.attach_sick_letter($1, $2)', [r.id, `${vet}/surat2.pdf`]);
  expect((await approve(r.id)).sick_letter).toBe('with_letter');
});

test('surat menyusul tidak datang: HR jadikan tanpa surat (batas tetap berlaku)', async () => {
  const r = await sick(fresh, '2027-04-05', '2027-04-06', 'letter_pending');
  await expect(as(vet, 'SELECT public.mark_sick_leave_without_letter($1)', [r.id])).rejects.toThrow('AKSES_DITOLAK');
  await as(hr, 'SELECT public.mark_sick_leave_without_letter($1)', [r.id]);
  expect((await approve(r.id)).unpaid_days).toBe(2);
  const longer = await sick(fresh, '2027-05-03', '2027-05-05', 'letter_pending');
  await expect(as(hr, 'SELECT public.mark_sick_leave_without_letter($1)', [longer.id])).rejects.toThrow('SAKIT_TANPA_SURAT_MAKS_2_HARI');
});

test('sebelum PP 2027 aturan lama: tanpa kolom surat tetap bisa', async () => {
  const r = await sick(vet, '2026-12-01', '2026-12-10', null);
  expect(r.sick_letter).toBeNull();
});
