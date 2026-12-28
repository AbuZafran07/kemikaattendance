import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// Menjalankan drizzle/migrations/0027_policy_parameters.sql pada Postgres dalam memori
// dengan tabel pendukung minimal. Tidak pernah menyentuh database produksi.
const db = new PGlite();
const hr = '00000000-0000-0000-0000-0000000000a1';
const admin = '00000000-0000-0000-0000-0000000000a2';
const employee = '00000000-0000-0000-0000-0000000000e1';
const migration = readFileSync(new URL('../../drizzle/migrations/0027_policy_parameters.sql', import.meta.url), 'utf8');

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY);
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text NOT NULL, request_id uuid NOT NULL,
    action_type text NOT NULL, performed_by uuid NOT NULL, target_user_id uuid NOT NULL, details jsonb, notes text, created_at timestamptz DEFAULT now());
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid NOT NULL, notif_type text NOT NULL,
    title text NOT NULL, message text NOT NULL, target_role text, event_key text, created_at timestamptz DEFAULT now(),
    CONSTRAINT attendance_notifications_notif_type_check CHECK (notif_type IN ('late_reason_pending')));
  CREATE UNIQUE INDEX attendance_notifications_event_key_key ON public.attendance_notifications(event_key) WHERE event_key IS NOT NULL;
  INSERT INTO public.profiles VALUES ('${hr}'),('${admin}'),('${employee}');
  INSERT INTO public.user_roles VALUES ('${hr}','hr'),('${admin}','admin'),('${employee}','employee');
  INSERT INTO public.system_settings(key, value) VALUES
    ('attendance_allowance', '{"cutoff_day": 21}'),
    ('overtime_policy', '{"holidays": [{"date": "2026-12-25", "name": "Natal"}]}');
  INSERT INTO public.payroll_periods(month, year, status)
    SELECT m, 2026, 'finalized' FROM generate_series(1, 12) m;`);
  await db.exec(migration);
});
afterAll(() => db.close());

async function as(uid, fn) {
  await db.exec('BEGIN');
  try {
    await db.query("SELECT set_config('test.uid', $1, true)", [uid]);
    return await fn();
  } finally {
    await db.exec('ROLLBACK');
  }
}
// Error yang diharapkan di dalam transaksi uji: pakai SAVEPOINT agar transaksi tetap hidup.
async function rejects(fn, message) {
  await db.exec('SAVEPOINT expect_error');
  let error = null;
  try { await fn(); } catch (e) { error = e; }
  await db.exec('ROLLBACK TO SAVEPOINT expect_error');
  expect(error?.message ?? 'tidak ada error').toContain(message);
}
async function rejectsOutsideTx(fn, message) {
  await db.exec('BEGIN');
  try { await rejects(fn, message); } finally { await db.exec('ROLLBACK'); }
}
const param = async (key, date) =>
  (await db.query('SELECT public.policy_param($1, $2::date) AS v', [key, date])).rows[0].v;
const create = (key, value, from, note = 'SK Direksi uji') =>
  db.query('SELECT public.policy_parameter_create_version($1, $2::jsonb, $3::date, $4) AS id', [key, JSON.stringify(value), from, note]);

test('migrasi idempoten: dijalankan ulang tidak menggandakan data', async () => {
  const before = (await db.query('SELECT count(*)::int n FROM public.policy_parameters')).rows[0].n;
  await db.exec(migration);
  const after = (await db.query('SELECT count(*)::int n FROM public.policy_parameters')).rows[0].n;
  expect(after).toBe(before);
  expect(before).toBeGreaterThan(20);
});

test('payroll Desember 2026 dan Januari 2027 memakai versi berbeda', async () => {
  const end = async (y, m) => (await db.query('SELECT public.payroll_period_end_date($1,$2)::text d', [y, m])).rows[0].d;
  expect(await end(2026, 12)).toBe('2026-12-20');
  expect(await end(2027, 1)).toBe('2027-01-20');
  expect(await param('divisor.leave_payout', '2026-12-20')).toBe(25);
  expect(await param('divisor.leave_payout', '2027-01-20')).toBe(21);
  expect(await param('divisor.hourly_wage', '2026-12-20')).toBe(173);
  expect(await param('divisor.hourly_wage', '2027-01-20')).toBe(173);
  expect(await param('contract.pkwt_max_total_months', '2026-12-20')).toBeNull();
  expect(await param('contract.pkwt_max_total_months', '2027-01-20')).toBe(48);
  expect(await param('wage.umk_by_region', '2027-01-20')).toBeNull();
});

test('karyawan hanya boleh membaca parameter publik dan tidak boleh menulis', async () => {
  await as(employee, async () => {
    expect(await param('leave.request_notice_days', '2027-01-20')).toBe(7);
    await rejects(() => param('divisor.daily_wage', '2027-01-20'), 'AKSES_DITOLAK');
    await rejects(() => create('divisor.daily_wage', 22, '2027-07-01'), 'AKSES_DITOLAK');
  });
  await as('', async () => {
    await rejects(() => create('divisor.daily_wage', 22, '2027-07-01'), 'AKSES_DITOLAK');
  });
});

test('validasi nilai, catatan, dan parameter tak dikenal', async () => {
  await as(hr, async () => {
    await rejects(() => create('fine.max_total_deduction_percent', 150, '2027-07-01'), 'PERSEN_0_100');
    await rejects(() => create('divisor.daily_wage', 0, '2027-07-01'), 'DI_BAWAH_MINIMUM');
    await rejects(() => create('divisor.daily_wage', 21.5, '2027-07-01'), 'HARUS_BILANGAN_BULAT');
    await rejects(() => create('allowance.fixed_attendance_excluded_work_types', ['remote'], '2027-07-01'), 'PILIHAN_TIDAK_DIKENAL');
    await rejects(() => create('wage.grade_ranges', [{ grade: 'G1', min: 5, mid: 4, max: 6 }], '2027-07-01'), 'RENTANG_TIDAK_URUT');
    await rejects(() => create('divisor.daily_wage', 22, '2027-07-01', '  '), 'CATATAN_WAJIB');
    await rejects(() => create('tidak.ada', 1, '2027-07-01'), 'PARAMETER_TIDAK_DIKENAL');
  });
});

test('versi baru menutup versi sebelumnya dan tercatat di audit', async () => {
  await as(hr, async () => {
    await create('divisor.daily_wage', 22, '2027-07-01', 'Kepgub uji 2027');
    const rows = (await db.query("SELECT value, effective_from::text f, effective_until::text u FROM public.policy_parameters WHERE key='divisor.daily_wage' ORDER BY effective_from")).rows;
    expect(rows).toEqual([
      { value: 21, f: '2026-12-21', u: '2027-06-30' },
      { value: 22, f: '2027-07-01', u: null },
    ]);
    expect(await param('divisor.daily_wage', '2027-06-30')).toBe(21);
    expect(await param('divisor.daily_wage', '2027-07-20')).toBe(22);
    const audit = (await db.query("SELECT action_type, performed_by, notes, details->'old'->>'effective_until' old_until, details->'new'->>'effective_until' new_until FROM public.approval_audit_logs WHERE request_type='policy_parameter' ORDER BY action_type")).rows;
    expect(audit).toEqual([
      { action_type: 'close', performed_by: hr, notes: 'Kepgub uji 2027', old_until: null, new_until: '2027-06-30' },
      { action_type: 'create', performed_by: hr, notes: 'Kepgub uji 2027', old_until: null, new_until: null },
    ]);
    // Versi di tengah: tanggal akhirnya mengikuti versi berikutnya.
    await create('divisor.daily_wage', 23, '2027-03-01');
    const mid = (await db.query("SELECT effective_until::text u FROM public.policy_parameters WHERE key='divisor.daily_wage' AND effective_from='2027-03-01'")).rows[0];
    expect(mid.u).toBe('2027-06-30');
    await rejects(() => create('divisor.daily_wage', 24, '2027-03-01'), 'VERSI_SUDAH_ADA');
  });
});

test('versi yang dipakai payroll final terkunci, hanya bisa ditutup', async () => {
  await as(hr, async () => {
    const legacy = (await db.query("SELECT id FROM public.policy_parameters WHERE key='divisor.leave_payout' AND effective_from='2000-01-01'")).rows[0].id;
    await rejects(() => db.query("SELECT public.policy_parameter_update_version($1, '26'::jsonb, 'ubah')", [legacy]), 'VERSI_TERKUNCI_PAYROLL_FINAL');
    await rejects(() => db.query("SELECT public.policy_parameter_delete_version($1, 'hapus')", [legacy]), 'VERSI_TERKUNCI_PAYROLL_FINAL');
    // Versi baru yang mulai di dalam periode final juga ditolak.
    await rejects(() => create('divisor.leave_payout', 22, '2026-12-01'), 'MENGUBAH_PAYROLL_FINAL');
  });
  // Bahkan update langsung (bukan lewat RPC) ditolak trigger.
  await rejectsOutsideTx(() => db.query("UPDATE public.policy_parameters SET value='30' WHERE key='divisor.leave_payout' AND effective_from='2000-01-01'"), 'VERSI_TERKUNCI_PAYROLL_FINAL');
  await rejectsOutsideTx(() => db.query("UPDATE public.policy_parameters SET effective_until='2026-06-30' WHERE key='divisor.leave_payout' AND effective_from='2000-01-01'"), 'VERSI_TERKUNCI_PAYROLL_FINAL');
});

test('versi 2027 bisa diubah/dihapus sebelum Januari 2027 final, lalu terkunci', async () => {
  await as(hr, async () => {
    const id = (await db.query("SELECT id FROM public.policy_parameters WHERE key='leave.annual_quota'")).rows[0].id;
    await db.query("SELECT public.policy_parameter_update_version($1, '13'::jsonb, 'koreksi')", [id]);
    expect(await param('leave.annual_quota', '2027-01-20')).toBe(13);
    await db.exec("INSERT INTO public.payroll_periods(month, year, status) VALUES (1, 2027, 'finalized')");
    await rejects(() => db.query("SELECT public.policy_parameter_update_version($1, '12'::jsonb, 'koreksi')", [id]), 'VERSI_TERKUNCI_PAYROLL_FINAL');
    // Ditutup oleh versi baru setelah periode final tetap boleh.
    await create('leave.annual_quota', 14, '2027-02-01');
    expect(await param('leave.annual_quota', '2027-01-20')).toBe(13);
    expect(await param('leave.annual_quota', '2027-02-20')).toBe(14);
  });
});

test('hapus versi menyambung versi sebelumnya tanpa celah', async () => {
  await as(hr, async () => {
    const { rows } = await create('divisor.daily_wage', 25, '2027-09-01');
    await db.query("SELECT public.policy_parameter_delete_version($1, 'salah input')", [rows[0].id]);
    const tail = (await db.query("SELECT effective_until FROM public.policy_parameters WHERE key='divisor.daily_wage' ORDER BY effective_from DESC LIMIT 1")).rows[0];
    expect(tail.effective_until).toBeNull();
  });
});

test('tanggal tumpang tindih ditolak meski insert langsung', async () => {
  await rejectsOutsideTx(() => db.query("INSERT INTO public.policy_parameters(key, value, effective_from) VALUES ('divisor.daily_wage', '30', '2027-05-01')"), 'TANGGAL_TUMPANG_TINDIH');
});

test('salin semua dari tahun lalu', async () => {
  await as(hr, async () => {
    const r = (await db.query("SELECT public.policy_parameter_copy_forward('2028-01-01', 'Persiapan 2028') AS r")).rows[0].r;
    expect(r.created).toContain('divisor.daily_wage');
    expect(r.created).toContain('leave.annual_quota');
    expect(r.skipped).toContain('wage.umk_by_region');
    expect(await param('leave.request_notice_days', '2028-01-20')).toBe(7);
    const again = (await db.query("SELECT public.policy_parameter_copy_forward('2028-01-01', 'Persiapan 2028') AS r")).rows[0].r;
    expect(again.created).toEqual([]);
  });
});

test('pengingat tahunan hanya 1 Nov dan 15 Des, sekali per hari, ke HR dan admin', async () => {
  await db.exec('BEGIN');
  try {
    const send = async (d) => (await db.query('SELECT public.send_policy_parameter_reminders($1::date) n', [d])).rows[0].n;
    expect(await send('2026-11-02')).toBe(0);
    expect(await send('2026-11-01')).toBe(2);
    expect(await send('2026-11-01')).toBe(0);
    const n = (await db.query("SELECT user_id, target_role, message FROM public.attendance_notifications ORDER BY user_id")).rows;
    expect(n.map((r) => r.user_id)).toEqual([hr, admin]);
    expect(n[0].target_role).toBe('hr');
    expect(n[0].message).toContain('UMK');
    expect(n[0].message).toContain('libur nasional/cuti bersama');
    expect(await send('2026-12-15')).toBe(2);
  } finally {
    await db.exec('ROLLBACK');
  }
});

test('is_admin_account mengenali akun super admin', async () => {
  const r = (await db.query('SELECT public.is_admin_account($1) a, public.is_admin_account($2) b', [admin, hr])).rows[0];
  expect(r).toEqual({ a: true, b: false });
});

test('validasi TypeScript sama persis dengan SQL', async () => {
  const { validatePolicyValue } = await import('./policyParameters.ts');
  const cases = [
    ['percent', 150, null, null, null], ['percent', 50, null, null, null], ['integer', 0, 1, 31, null],
    ['integer', 1.5, 1, 31, null], ['integer', 40, 1, 31, null], ['rupiah', '700000', 0, null, null],
    ['decimal', 1.75, 0, 10, null], ['boolean', 'ya', null, null, null], ['boolean', false, null, null, null],
    ['integer_list', [30, 7], 1, 365, null], ['integer_list', [], 1, 365, null], ['integer_list', [7, 7], 1, 365, null],
    ['string_list', ['wfa'], null, null, ['wfo', 'wfa', 'hybrid']], ['string_list', ['x'], null, null, ['wfo']],
    ['string_list', [], null, null, ['wfo']], ['region_amounts', { Tangerang: 5000000 }, null, null, null],
    ['region_amounts', { Tangerang: 0 }, null, null, null], ['region_amounts', {}, null, null, null],
    ['grade_ranges', [{ grade: 'G1', min: 1, mid: 2, max: 3 }], null, null, null],
    ['grade_ranges', [{ grade: 'G1', min: 1, mid: 2, max: 3 }, { grade: 'G1', min: 1, mid: 2, max: 3 }], null, null, null],
    ['grade_ranges', [{ grade: '', min: 1, mid: 2, max: 3 }], null, null, null],
    ['fine_tiers', [{ from_occurrence: 1, amount: 0 }, { from_occurrence: 3, amount: 5 }], null, null, null],
    ['fine_tiers', [{ from_occurrence: 0, amount: 5 }], null, null, null],
    ['severance_table', { efisiensi: { pesangon: 1, upmk: 1, uang_pisah: 0 } }, null, null, null],
    ['severance_table', { efisiensi: { pesangon: -1, upmk: 1, uang_pisah: 0 } }, null, null, null],
  ];
  for (const [kind, value, min, max, allowed] of cases) {
    const sql = (await db.query('SELECT public.policy_param_validate($1, $2::jsonb, $3, $4, $5::jsonb) AS e',
      [kind, JSON.stringify(value), min, max, allowed ? JSON.stringify(allowed) : null])).rows[0].e;
    const ts = validatePolicyValue({ value_kind: kind, min_value: min, max_value: max, allowed_values: allowed }, value);
    expect({ kind, value, ts }).toEqual({ kind, value, ts: sql });
  }
});
