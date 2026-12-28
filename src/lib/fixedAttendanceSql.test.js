import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// Menjalankan drizzle/migrations/0028_tunjangan_tetap_kehadiran.sql pada Postgres dalam memori
// dengan tabel pendukung minimal. Tidak pernah menyentuh database produksi.
const db = new PGlite();
const wfo = '00000000-0000-0000-0000-0000000000b1';
const hybrid = '00000000-0000-0000-0000-0000000000b2';
const migration = readFileSync(new URL('../../drizzle/migrations/0028_tunjangan_tetap_kehadiran.sql', import.meta.url), 'utf8');
// Koordinat kantor dan titik sekitar 5 km dari kantor.
const OFFICE = { lat: -6.231856, lon: 106.723893 };
const FAR = { lat: -6.27, lon: 106.75 };

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'authenticated'::text $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE FUNCTION public.is_discipline_admin() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
  CREATE FUNCTION public.haversine_distance_meters(lat1 double precision, lon1 double precision, lat2 double precision, lon2 double precision)
    RETURNS double precision LANGUAGE sql IMMUTABLE AS $$
    SELECT 2 * 6371000 * asin(sqrt(power(sin(radians(lat2 - lat1) / 2), 2)
      + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lon2 - lon1) / 2), 2))) $$;
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, work_type text NOT NULL DEFAULT 'wfo', phone text,
    basic_salary numeric, tunjangan_jabatan numeric, tunjangan_komunikasi numeric, tunjangan_operasional numeric,
    ptkp_status text, jabatan text, departemen text, nik text, status text, contract_type text, join_date date,
    resign_date date, annual_leave_quota int, remaining_leave int, bpjs_kesehatan_enabled boolean,
    bpjs_ketenagakerjaan_enabled boolean, email text);
  ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "Users can view own profile only" ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id);
  CREATE POLICY "Users can update their own profile" ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id);
  GRANT USAGE ON SCHEMA public, auth TO authenticated;
  GRANT SELECT, UPDATE ON public.profiles TO authenticated;
  CREATE TABLE public.payroll(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, allowance numeric DEFAULT 0);
  CREATE TABLE public.attendance(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, check_in_time timestamptz DEFAULT now(),
    check_out_time timestamptz, check_in_latitude double precision, check_in_longitude double precision, check_in_gps_accuracy numeric,
    check_in_gps_timestamp timestamptz, check_out_latitude double precision, check_out_longitude double precision,
    check_out_gps_accuracy numeric, check_out_gps_timestamp timestamptz);
  CREATE TABLE public.attendance_security_log(attendance_id uuid, user_id uuid, event text, gps_accuracy numeric,
    gps_timestamp timestamptz, ip_address text, flags text[]);
  CREATE FUNCTION public.enforce_attendance_geofence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
  CREATE FUNCTION public.log_attendance_security_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
  CREATE TRIGGER trg_geofence BEFORE INSERT OR UPDATE ON public.attendance FOR EACH ROW EXECUTE FUNCTION public.enforce_attendance_geofence();
  CREATE TRIGGER trg_security AFTER INSERT OR UPDATE ON public.attendance FOR EACH ROW EXECUTE FUNCTION public.log_attendance_security_event();
  INSERT INTO public.system_settings(key, value) VALUES
    ('attendance_geofence_enforcement', '{"mode": "enforce", "tolerance_m": 25, "max_accuracy_credit_m": 50}'),
    ('bpjs_config', '{"base_calculation": "basic_plus_fixed", "fixed_allowance_components": {"jabatan": true, "komunikasi": false, "operasional": true}}'),
    ('attendance_allowance', '{"enabled": false, "cutoff_day": 21, "max_amount": 500000}'),
    ('policy_parameters_config', '{"pp2027_effective_from": "2026-12-21", "pp2027_first_period": "2027-01"}'),
    ('office_locations', '[{"name": "Head Office", "radius": 50, "latitude": ${OFFICE.lat}, "longitude": ${OFFICE.lon}}]');
  INSERT INTO public.profiles VALUES ('${wfo}', 'wfo'), ('${hybrid}', 'wfa');`);
  await db.exec(migration);
});
afterAll(() => db.close());

const checkIn = (user, { lat, lon }) =>
  db.query('INSERT INTO public.attendance(user_id, check_in_latitude, check_in_longitude, check_in_gps_accuracy) VALUES ($1, $2, $3, 10) RETURNING id', [user, lat, lon]);

test('wfa lama menjadi hybrid dan hanya wfo/hybrid yang diterima', async () => {
  const rows = (await db.query('SELECT id, work_type FROM public.profiles ORDER BY id')).rows;
  expect(rows).toEqual([{ id: wfo, work_type: 'wfo' }, { id: hybrid, work_type: 'hybrid' }]);
  await expect(db.query(`UPDATE public.profiles SET work_type = 'wfa' WHERE id = '${wfo}'`)).rejects.toThrow('profiles_work_type_check');
});

test('migrasi idempoten', async () => {
  await db.exec(migration);
  expect((await db.query("SELECT count(*)::int n FROM public.profiles WHERE work_type = 'hybrid'")).rows[0].n).toBe(1);
});

test('absensi hybrid di luar kantor tetap diterima dan tercatat tanpa flag akurasi', async () => {
  const { rows } = await checkIn(hybrid, FAR);
  expect(rows).toHaveLength(1);
  const log = (await db.query('SELECT flags FROM public.attendance_security_log WHERE attendance_id = $1', [rows[0].id])).rows[0];
  expect(log.flags).not.toContain('DI_LUAR_RADIUS_SERVER');
});

test('absensi WFO di luar geofence tetap ditolak, di dalam kantor diterima', async () => {
  await expect(checkIn(wfo, FAR)).rejects.toThrow('LOKASI_DI_LUAR_AREA_KANTOR');
  const { rows } = await checkIn(wfo, OFFICE);
  expect(rows).toHaveLength(1);
});

const setting = async (key) => (await db.query('SELECT value FROM public.system_settings WHERE key = $1', [key])).rows[0].value;

test('kolom tunjangan_kehadiran_tetap ada di profiles & payroll, default 0, tidak boleh negatif', async () => {
  const { rows } = await db.query(`SELECT table_name, column_default, is_nullable FROM information_schema.columns
    WHERE column_name = 'tunjangan_kehadiran_tetap' ORDER BY table_name`);
  expect(rows).toEqual([
    { table_name: 'payroll', column_default: '0', is_nullable: 'NO' },
    { table_name: 'profiles', column_default: '0', is_nullable: 'NO' },
  ]);
  await expect(db.query(`UPDATE public.profiles SET tunjangan_kehadiran_tetap = -1 WHERE id = '${wfo}'`)).rejects.toThrow('profiles_tunjangan_kehadiran_tetap_check');
});

test('flag BPJS kehadiran_tetap aktif tanpa mengubah flag lain', async () => {
  expect((await setting('bpjs_config')).fixed_allowance_components).toEqual({ jabatan: true, komunikasi: false, operasional: true, kehadiran_tetap: true });
});

test('tunjangan kehadiran lama berhenti sehari sebelum PP 2027 (dari policy_parameters_config)', async () => {
  const v = await setting('attendance_allowance');
  expect(v.effective_until).toBe('2026-12-20');
  expect(v.max_amount).toBe(500000);
});

test('karyawan tidak bisa mengubah tunjangan tetap kehadiran sendiri, kolom bebas tetap bisa', async () => {
  await db.exec(`UPDATE public.profiles SET tunjangan_kehadiran_tetap = 700000 WHERE id = '${wfo}'`);
  await db.exec('BEGIN');
  try {
    await db.exec(`SET LOCAL ROLE authenticated; SELECT set_config('test.uid', '${wfo}', true);`);
    await db.exec(`UPDATE public.profiles SET phone = '0812' WHERE id = '${wfo}'`);
    await db.exec('SAVEPOINT s');
    let error = null;
    try { await db.exec(`UPDATE public.profiles SET tunjangan_kehadiran_tetap = 9000000 WHERE id = '${wfo}'`); } catch (e) { error = e; }
    await db.exec('ROLLBACK TO SAVEPOINT s');
    expect(String(error?.message)).toContain('row-level security');
  } finally {
    await db.exec('ROLLBACK');
  }
  expect((await db.query(`SELECT tunjangan_kehadiran_tetap::int t FROM public.profiles WHERE id = '${wfo}'`)).rows[0].t).toBe(700000);
});
