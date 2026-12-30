import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import {
  calculateOvertimePayPP35, holidayOvertimeLimitError, maxHolidayOvertimeHours,
} from './payrollCalculation';
import { overtimeDayType } from './holidays';
import { validatePolicyValue } from './policyParameters';

const wage = 6_920_000;

test('13 jam lembur di hari libur (5 hari kerja) ditolak dengan pesan jelas', () => {
  expect(() => calculateOvertimePayPP35(wage, 13, 'holiday', 5, 173, 12))
    .toThrow('Lembur pada hari istirahat/libur maksimal 12 jam untuk minggu kerja 5 hari (diajukan 13 jam)');
  expect(() => calculateOvertimePayPP35(wage, 13, 'weekend', 5)).toThrow(/maksimal 12 jam/);
});

test('12 jam (5 hari) dan 11 jam (6 hari) masih boleh; 12 jam di minggu 6 hari ditolak', () => {
  expect(calculateOvertimePayPP35(wage, 12, 'holiday', 5, 173, 12).breakdown).toHaveLength(12);
  expect(calculateOvertimePayPP35(wage, 11, 'weekend', 6, 173, 12).breakdown).toHaveLength(11);
  expect(() => calculateOvertimePayPP35(wage, 12, 'weekend', 6, 173, 12)).toThrow(/maksimal 11 jam untuk minggu kerja 6 hari/);
  expect(maxHolidayOvertimeHours(5, 12)).toBe(12);
  expect(maxHolidayOvertimeHours(6, 12)).toBe(11);
});

test('hari kerja biasa tidak dibatasi aturan ini; parameter kosong (sebelum UU 27) = tanpa batas', () => {
  expect(holidayOvertimeLimitError(14, 'weekday', 5, 12)).toBeNull();
  expect(holidayOvertimeLimitError(14, 'holiday', 5, null)).toBeNull();
  expect(calculateOvertimePayPP35(wage, 13, 'holiday', 5, 173, null).breakdown).toHaveLength(13);
});

test('pembagi upah per jam dari parameter dipakai simulasi', () => {
  const r = calculateOvertimePayPP35(wage, 1, 'weekday', 5, 160, 12);
  expect(r.total).toBe(Math.round((wage / 160) * 1.5));
});

test('cuti bersama dihitung hari kerja biasa (weekday), libur nasional = holiday', () => {
  const holidays = [
    { date: '2026-12-24', name: 'Cuti bersama Natal', type: 'cuti_bersama' },
    { date: '2026-12-25', name: 'Natal', type: 'national' },
  ];
  const weekend = (d) => [0, 6].includes(new Date(`${d}T00:00:00`).getDay());
  expect(overtimeDayType('2026-12-24', holidays, weekend)).toBe('weekday');
  expect(overtimeDayType('2026-12-25', holidays, weekend)).toBe('holiday');
  // 13 jam di hari cuti bersama tidak terkena batas hari libur.
  expect(calculateOvertimePayPP35(wage, 13, overtimeDayType('2026-12-24', holidays, weekend), 5, 173, 12).breakdown).toHaveLength(13);
});

// 0027 + 0044 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, full_name text, email text, status text DEFAULT 'Active');
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    target_role text, event_key text, CONSTRAINT attendance_notifications_notif_type_check CHECK (true));
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid, target_user_id uuid, details jsonb, notes text);
  INSERT INTO public.system_settings(key, value) VALUES ('attendance_allowance', '{"cutoff_day": 21}');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec(`UPDATE public.system_settings SET value = value || '{"uu27_effective_from": "2026-10-28"}' WHERE key = 'policy_parameters_config'`);
  await db.exec(read('0044_overtime_holiday_cap.sql'));
  await db.exec(read('0044_overtime_holiday_cap.sql')); // idempoten
});
afterAll(() => db.close());

test('0044: overtime.max_hours_holiday = 12 sejak 2026-10-28, sekali saja, valid', async () => {
  const r = await db.query(`SELECT p.value, p.effective_from::text AS f, d.group_key, d.value_kind, d.min_value, d.max_value
    FROM public.policy_parameters p JOIN public.policy_parameter_definitions d USING (key) WHERE key = 'overtime.max_hours_holiday'`);
  expect(r.rows).toHaveLength(1);
  const row = r.rows[0];
  expect([row.value, row.f, row.group_key]).toEqual([12, '2026-10-28', 'overtime']);
  const def = { key: 'overtime.max_hours_holiday', value_kind: row.value_kind, min_value: Number(row.min_value), max_value: Number(row.max_value), allowed_values: null };
  expect(validatePolicyValue(def, 12)).toBeNull();
});
