import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// Tabel special_leave_types seperti migrasi awal (dengan data lama) + 0034 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const m0019 = read('0019_annual_leave_balance_per_year.sql');
const fn = (name) => m0019.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$\\$;`))[0];
const emp = '00000000-0000-0000-0000-0000000000e1';

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE TYPE public.leave_type AS ENUM ('cuti_tahunan','izin','sakit','lupa_absen','izin_khusus');
  CREATE TYPE public.leave_status AS ENUM ('pending','approved','rejected');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.system_settings(key text UNIQUE, value jsonb);
  INSERT INTO public.system_settings VALUES ('overtime_policy', '{"holidays": [{"date":"2027-01-01"}]}');
  CREATE TABLE public.special_leave_types (id uuid primary key default gen_random_uuid(), code text not null unique, name text not null,
    default_duration_days integer not null, requires_document boolean not null default true, is_active boolean not null default true,
    display_order integer not null default 0, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
  INSERT INTO public.special_leave_types (code, name, default_duration_days, requires_document, display_order) VALUES
    ('marriage_self', 'Pernikahan Karyawan', 3, true, 1),
    ('wife_childbirth', 'Istri Melahirkan/Keguguran', 2, true, 4),
    ('family_death', 'Suami/Istri/Orang Tua/Mertua/Anak/Menantu Meninggal', 2, true, 5);
  CREATE TABLE public.leave_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, leave_type public.leave_type NOT NULL,
    start_date date NOT NULL, end_date date NOT NULL, total_days integer NOT NULL, attachment_url text,
    special_leave_type_id uuid REFERENCES public.special_leave_types(id), status public.leave_status NOT NULL DEFAULT 'pending');`);
  await db.exec(fn('split_leave_days_by_year'));
  await db.exec(read('0034_special_leave_2027.sql'));
  await db.exec(read('0034_special_leave_2027.sql')); // idempoten
});
afterAll(() => db.close());

const type = async (code) => (await db.query('SELECT * FROM public.special_leave_types WHERE code=$1', [code])).rows[0];
const ask = async (code, start, end, ext = 0, attachment = 'x.pdf') => {
  await db.exec('BEGIN');
  try {
    await db.query("SELECT set_config('test.uid', $1, true)", [emp]);
    const r = await db.query(`INSERT INTO public.leave_requests(user_id, leave_type, start_date, end_date, total_days, attachment_url,
      special_leave_type_id, special_leave_extension_days) VALUES ($1, 'izin_khusus', $2, $3, 99, $4, $5, $6) RETURNING total_days`,
      [emp, start, end, attachment, (await type(code)).id, ext]);
    await db.exec('COMMIT');
    return r.rows[0];
  } catch (e) { await db.exec('ROLLBACK'); throw e; }
};

test('durasi per kode sesuai PP 2027; family_death dinonaktifkan, tidak dihapus; jenis lain utuh', async () => {
  expect(await type('family_death_core')).toMatchObject({ default_duration_days: 3, is_active: true, max_extension_days: 0 });
  expect(await type('family_death_inlaw')).toMatchObject({ default_duration_days: 2 });
  expect(await type('wife_childbirth')).toMatchObject({ name: 'Istri Melahirkan (pendampingan)', default_duration_days: 2, max_extension_days: 3 });
  expect(await type('wife_miscarriage')).toMatchObject({ default_duration_days: 2 });
  expect(await type('family_hospitalized')).toMatchObject({ default_duration_days: 2 });
  expect(await type('government_summons')).toMatchObject({ manual_duration: true, requires_document: true });
  expect(await type('family_death')).toMatchObject({ is_active: false });
  expect(await type('marriage_self')).toMatchObject({ default_duration_days: 3, is_active: true });
});

test('melahirkan: 2 hari + perpanjangan maks 3 hari', async () => {
  expect((await ask('wife_childbirth', '2027-01-04', '2027-01-05')).total_days).toBe(2);
  expect((await ask('wife_childbirth', '2027-01-04', '2027-01-08', 3)).total_days).toBe(5);
  await expect(ask('wife_childbirth', '2027-01-04', '2027-01-11', 4)).rejects.toThrow('PERPANJANGAN_MAKS_3_HARI');
  await expect(ask('wife_childbirth', '2027-01-04', '2027-01-06')).rejects.toThrow('IZIN_KHUSUS_MAKS_2_HARI');
});

test('hari libur dilewati; panggilan instansi sesuai surat dengan lampiran wajib', async () => {
  expect((await ask('family_death_core', '2026-12-31', '2027-01-05')).total_days).toBe(3); // 1 Jan libur, 2-3 akhir pekan
  expect((await ask('government_summons', '2027-01-04', '2027-01-15')).total_days).toBe(10);
  await expect(ask('government_summons', '2027-01-04', '2027-01-04', 0, null)).rejects.toThrow('LAMPIRAN_WAJIB');
});

test('jenis nonaktif tidak bisa diajukan', async () => {
  await expect(ask('family_death', '2027-01-04', '2027-01-05')).rejects.toThrow('JENIS_IZIN_KHUSUS_TIDAK_AKTIF');
});
