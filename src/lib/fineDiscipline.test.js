import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { DEFAULT_DISCIPLINE_THRESHOLDS, FINED_NOTICE, FINE_CAP_NOTICE, classifyFineDiscipline } from './fineDiscipline';

// Nilai awal 0038 & 0045.
const tiers = [{ from_occurrence: 1, amount: 25000 }, { from_occurrence: 3, amount: 50000 }, { from_occurrence: 5, amount: 75000 }];
const late = Array(10).fill('late_no_reason_submitted');

test('10 keterlambatan: 1–6 didenda (Rp300.000), 7 teguran, 8 SP1, 9 SP2, 10 SP3', () => {
  const r = classifyFineDiscipline({ violationTypes: late, tiers, maxPerPeriod: 300000, thresholds: DEFAULT_DISCIPLINE_THRESHOLDS });
  expect(r.slice(0, 6).every((e) => e.fined)).toBe(true);
  expect(r.reduce((s, e) => s + e.fineAmount, 0)).toBe(300000);
  expect(r.map((e) => e.level)).toEqual([null, null, null, null, null, null, 'teguran', 'sp1', 'sp2', 'sp3']);
});

test('SP naik satu tingkat dari SP aktif', () => {
  const r = classifyFineDiscipline({ violationTypes: late.slice(0, 8), tiers, maxPerPeriod: 300000, thresholds: DEFAULT_DISCIPLINE_THRESHOLDS, activeSpLevel: 1 });
  expect(r[6].level).toBe('teguran');
  expect(r[7].level).toBe('sp2');
  const top = classifyFineDiscipline({ violationTypes: late.slice(0, 8), tiers, maxPerPeriod: 300000, thresholds: DEFAULT_DISCIPLINE_THRESHOLDS, activeSpLevel: 3 });
  expect(top[7].level).toBe('sp3');
});

test('jenis tanpa denda (tidak hadir) tidak didenda dan tidak memakai kuota denda', () => {
  const types = ['absent_without_permission', ...late.slice(0, 7)];
  const r = classifyFineDiscipline({ violationTypes: types, tiers, maxPerPeriod: 300000, thresholds: DEFAULT_DISCIPLINE_THRESHOLDS });
  expect(r[0]).toEqual({ occurrence: 1, fined: false, fineAmount: 0, level: null });
  expect(r.slice(1, 7).every((e) => e.fined)).toBe(true);
  expect(r[7].level).toBe('sp1'); // kejadian ke-8, keterlambatan ke-7 sudah lewat batas denda
});

// ---------------------------------------------------------------- SQL (0045) di Postgres dalam memori
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const readSb = (f) => readFileSync(new URL(`../../supabase/migrations/${f}`, import.meta.url), 'utf8');
const pick = (src, re) => { const m = src.match(re); if (!m) throw new Error(`tidak ditemukan: ${re}`); return m[0]; };
const hr = '00000000-0000-0000-0000-0000000000a1';
const emp = '00000000-0000-0000-0000-0000000000e1';
const legacy = '00000000-0000-0000-0000-0000000000e2';

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT nullif(current_setting('test.role', true),'') $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, full_name text, email text, status text DEFAULT 'Active', account_status text);
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid, target_user_id uuid, details jsonb, notes text);
  CREATE TABLE public.attendance_audit_logs(id uuid DEFAULT gen_random_uuid(), attendance_id uuid, action_type text, changed_by uuid, old_data jsonb, new_data jsonb, reason text);
  CREATE TABLE public.attendance_notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    related_id uuid, target_role text, attendance_date date, attendance_id uuid, event_key text, created_at timestamptz DEFAULT now(),
    CONSTRAINT attendance_notifications_notif_type_check CHECK (true));
  CREATE UNIQUE INDEX attendance_notifications_event_key_unique ON public.attendance_notifications(user_id,event_key) WHERE event_key IS NOT NULL;
  CREATE TABLE public.account_locks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, locked_at timestamptz DEFAULT now(), reason text,
    violation_count_at_lock int, status text DEFAULT 'locked', unlocked_at timestamptz, unlocked_by uuid);
  CREATE TABLE public.attendance_violations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, attendance_id uuid, late_reason_id uuid,
    violation_date date NOT NULL, violation_type text NOT NULL, description text, is_counted boolean NOT NULL DEFAULT true,
    source text NOT NULL DEFAULT 'system', created_by uuid, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE public.disciplinary_actions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
    warning_type text NOT NULL CHECK (warning_type IN ('sp1','sp2')), period_month date NOT NULL, violation_count_at_issuance integer NOT NULL,
    issue_date timestamptz NOT NULL DEFAULT now(), status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded')),
    document_url text, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (user_id, warning_type, period_month));
  CREATE FUNCTION public.get_attendance_discipline_config() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"enable_progress_notifications": false}'::jsonb $$;
  INSERT INTO public.user_roles VALUES ('${hr}','hr');
  INSERT INTO public.profiles(id, full_name) VALUES ('${hr}','HR'),('${emp}','Karyawan'),('${legacy}','Lama');
  INSERT INTO public.system_settings(key, value) VALUES ('attendance_allowance', '{"cutoff_day": 21}');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec(pick(read('0032_mangkir_izin_tanpa_upah.sql'), /CREATE OR REPLACE FUNCTION public\.policy_param_internal[\s\S]*?\$\$;/));
  await db.exec(readSb('20260908060100_violation_engine.sql'));
  await db.exec(pick(read('0006_close_missing_reason_and_attendance_access_gaps.sql'), /CREATE OR REPLACE FUNCTION public\.reconcile_attendance_discipline[\s\S]*?END; \$\$;/));
  await db.exec(readSb('20260908060400_discipline_dashboard.sql'));
  await db.exec(pick(read('0010_employee_attendance_notifications.sql'), /CREATE OR REPLACE FUNCTION public\.notify_counted_attendance_violation[\s\S]*?EXECUTE FUNCTION public\.notify_counted_attendance_violation\(\);/));
  // fine.enabled = true, tingkat & batas denda seperti 0038.
  await db.exec(`UPDATE public.policy_parameters SET value = 'true' WHERE key = 'fine.enabled';
    INSERT INTO public.policy_parameters(key, value, effective_from) VALUES
      ('fine.tiers', '${JSON.stringify(tiers)}', '2026-12-21'), ('fine.max_per_period', '300000', '2026-12-21');`);
  await db.exec(read('0045_fine_vs_warning_letters.sql'));
  await db.exec(read('0045_fine_vs_warning_letters.sql')); // idempoten
  await db.query("SELECT set_config('test.uid', $1, false)", [hr]);
});
afterAll(() => db.close());

async function addViolations(uid, dates, type = 'late_no_reason_submitted') {
  for (const d of dates) {
    await db.query(`INSERT INTO public.attendance_violations(user_id, violation_date, violation_type) VALUES ($1, $2, $3)`, [uid, d, type]);
  }
}

test('SQL: 10 keterlambatan dalam periode Januari 2027 → denda 1–6, teguran, SP1, SP2, SP3', async () => {
  const dates = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-28', '2026-12-29', '2026-12-30', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07'];
  await addViolations(emp, dates);
  const v = await db.query(`SELECT period_occurrence AS o, fined, fine_amount::int AS a, discipline_level AS l, period_end::text AS e
    FROM public.attendance_violations WHERE user_id = $1 ORDER BY violation_date`, [emp]);
  expect(v.rows.map((r) => r.o)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(v.rows.every((r) => r.e === '2027-01-20')).toBe(true);
  expect(v.rows.map((r) => r.a)).toEqual([25000, 25000, 50000, 50000, 75000, 75000, 0, 0, 0, 0]);
  expect(v.rows.map((r) => r.fined)).toEqual([true, true, true, true, true, true, false, false, false, false]);
  expect(v.rows.map((r) => r.l)).toEqual([null, null, null, null, null, null, 'teguran', 'sp1', 'sp2', 'sp3']);
  const sp = await db.query(`SELECT warning_type, basis, violation_count_at_issuance AS n, period_month::text AS m FROM public.disciplinary_actions WHERE user_id = $1 ORDER BY n`, [emp]);
  expect(sp.rows).toEqual([
    { warning_type: 'teguran', basis: 'fine_period', n: 7, m: '2027-01-01' },
    { warning_type: 'sp1', basis: 'fine_period', n: 8, m: '2027-01-01' },
    { warning_type: 'sp2', basis: 'fine_period', n: 9, m: '2027-01-01' },
    { warning_type: 'sp3', basis: 'fine_period', n: 10, m: '2027-01-01' },
  ]);
  const notes = await db.query(`SELECT notif_type, message FROM public.attendance_notifications WHERE user_id = $1 AND target_role = 'employee' ORDER BY attendance_date`, [emp]);
  expect(notes.rows).toHaveLength(10);
  expect(notes.rows.slice(0, 6).every((n) => n.notif_type === 'violation_fined' && n.message.includes(FINED_NOTICE))).toBe(true);
  expect(notes.rows.slice(6).every((n) => n.message.includes(FINE_CAP_NOTICE))).toBe(true);
  expect(notes.rows.slice(6).map((n) => n.notif_type)).toEqual(['teguran_issued', 'sp1_issued', 'sp2_issued', 'sp3_issued']);
  // Kejadian yang didenda tidak dihitung di jumlah pelanggaran bulanan.
  const jan = await db.query(`SELECT public.get_monthly_violation_count($1, '2027-01-05') AS n`, [emp]);
  expect(jan.rows[0].n).toBe(4);
});

test('SQL: denda nonaktif (sebelum 21 Des 2026) → alur SP bulanan lama tidak berubah', async () => {
  await addViolations(legacy, ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06']);
  const v = await db.query(`SELECT count(*)::int AS n FROM public.attendance_violations WHERE user_id = $1 AND (period_occurrence IS NOT NULL OR fined)`, [legacy]);
  expect(v.rows[0].n).toBe(0);
  const sp = await db.query(`SELECT warning_type, basis FROM public.disciplinary_actions WHERE user_id = $1`, [legacy]);
  expect(sp.rows).toEqual([{ warning_type: 'sp1', basis: 'monthly' }]);
});

test('SQL: patch rekonsiliasi & notifikasi terpasang sekali', async () => {
  const r = await db.query(`SELECT pg_get_functiondef('public.reconcile_attendance_discipline(uuid,date,uuid)'::regprocedure) AS r,
    pg_get_functiondef('public.notify_counted_attendance_violation()'::regprocedure) AS n`);
  expect(r.rows[0].r.match(/basis='monthly'/g)).toHaveLength(1);
  expect(r.rows[0].n.match(/apply_fine_discipline/g)).toHaveLength(1);
  const d = await db.query(`SELECT pg_get_functiondef('public.get_attendance_discipline_employee_rows(date)'::regprocedure) AS d`);
  expect(d.rows[0].d).toContain('discipline_level_rank(da.warning_type) DESC');
});
