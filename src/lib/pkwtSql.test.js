import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// 0027 (parameter) + policy_param_internal (0032) + 0035 di Postgres dalam memori.
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
const internalFn = read('0032_mangkir_izin_tanpa_upah.sql').match(/CREATE OR REPLACE FUNCTION public\.policy_param_internal[\s\S]*?\$\$;/)[0];

const hr = '00000000-0000-0000-0000-0000000000a1';
const boss = '00000000-0000-0000-0000-0000000000b1';
const pkwt = '00000000-0000-0000-0000-0000000000e1';
const superAdmin = '00000000-0000-0000-0000-0000000000f1';

beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
  CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
  CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
  CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, full_name text, jabatan text, join_date date, status text DEFAULT 'Active',
    contract_type text, contract_number text, contract_start_date date, contract_end_date date, reports_to uuid);
  CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
  CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
  CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
    performed_by uuid, target_user_id uuid, details jsonb, notes text);
  CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
    target_role text, event_key text, CONSTRAINT attendance_notifications_notif_type_check CHECK (true));
  CREATE UNIQUE INDEX ON public.attendance_notifications(event_key) WHERE event_key IS NOT NULL;
  CREATE TABLE public.contract_history(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), employee_id uuid, contract_number text, contract_type text,
    start_date date, end_date date, changes jsonb, created_by uuid, created_at timestamptz DEFAULT now(), notes text);
  CREATE FUNCTION public.log_contract_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF ROW(NEW.contract_number,NEW.contract_type,NEW.contract_start_date,NEW.contract_end_date) IS DISTINCT FROM ROW(OLD.contract_number,OLD.contract_type,OLD.contract_start_date,OLD.contract_end_date) THEN
    INSERT INTO public.contract_history(employee_id,contract_number,contract_type,start_date,end_date,created_by) VALUES(NEW.id,NEW.contract_number,NEW.contract_type,NEW.contract_start_date,NEW.contract_end_date,auth.uid()); END IF; RETURN NEW; END $$;
  CREATE TRIGGER trg_log_contract_change AFTER UPDATE OF contract_number,contract_type,contract_start_date,contract_end_date ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.log_contract_change();
  CREATE TABLE public.contract_reminders_log(id uuid DEFAULT gen_random_uuid(), employee_id uuid NOT NULL, contract_end_date date NOT NULL,
    reminder_type text NOT NULL CONSTRAINT contract_reminders_log_reminder_type_check CHECK (reminder_type IN ('H30','H7','EXPIRED')),
    sent_at timestamptz DEFAULT now(), channels jsonb, recipients jsonb, status text DEFAULT 'sent', error_message text);
  CREATE UNIQUE INDEX idx_reminder_unique ON public.contract_reminders_log(employee_id, contract_end_date, reminder_type);
  CREATE TABLE public.payroll_overrides(id uuid DEFAULT gen_random_uuid(), user_id uuid NOT NULL, period_month int NOT NULL, period_year int NOT NULL,
    bonus_lainnya numeric NOT NULL DEFAULT 0, updated_at timestamptz DEFAULT now(), UNIQUE(user_id, period_month, period_year));
  CREATE TABLE public.payroll(id uuid DEFAULT gen_random_uuid(), user_id uuid);
  INSERT INTO public.user_roles VALUES ('${hr}','hr'),('${superAdmin}','admin');
  INSERT INTO public.profiles(id, full_name, join_date, contract_type, contract_number, contract_start_date, contract_end_date, reports_to) VALUES
    ('${hr}','HR','2019-01-01','permanent',NULL,NULL,NULL,NULL),
    ('${boss}','Atasan','2019-01-01','permanent',NULL,NULL,NULL,NULL),
    ('${pkwt}','Karyawan PKWT','2025-01-01','contract','PKWT/001','2025-01-01','2026-12-31','${boss}'),
    ('${superAdmin}','Super admin','2025-11-26','contract','X','2025-11-26','2027-01-15',NULL);
  INSERT INTO public.system_settings(key, value) VALUES ('attendance_allowance', '{"cutoff_day": 21}');`);
  await db.exec(read('0027_policy_parameters.sql'));
  await db.exec(internalFn);
  await db.exec(read('0035_pkwt_probation.sql'));
  await db.exec(read('0035_pkwt_probation.sql')); // idempoten
});
afterAll(() => db.close());

async function tx(uid, fn) {
  await db.exec('BEGIN');
  try {
    await db.query("SELECT set_config('test.uid',$1,true)", [uid]);
    return await fn();
  } finally {
    await db.exec('ROLLBACK');
  }
}
const extend = (start, end, extra = {}) =>
  db.query(`SELECT public.extend_employee_contract($1,'extend','PKWT/NEW',$2::date,$3::date,'Evaluasi baik',
      p_disnaker_registered_date => $4::date, p_compensation_wage => $5, p_compensation_recommended => $6,
      p_compensation_amount => $7, p_compensation_reason => $8, p_compensation_month => $9, p_compensation_year => $10) AS r`,
    [pkwt, start, end, extra.disnaker ?? null, extra.wage ?? null, extra.recommended ?? null, extra.amount ?? null,
     extra.reason ?? null, extra.month ?? null, extra.year ?? null]);

test('pengali kompensasi PKWT terisi 1 dan versi 6 argumen lama terhapus', async () => {
  const m = await db.query("SELECT value FROM public.policy_parameters WHERE key='compensation.pkwt_multiplier'");
  expect(m.rows).toEqual([{ value: 1 }]);
  const f = await db.query("SELECT count(*)::int AS n FROM pg_proc WHERE proname='extend_employee_contract'");
  expect(f.rows[0].n).toBe(1);
  expect((await db.query("SELECT public.pkwt_months('2025-01-01','2026-12-31') AS n")).rows[0].n).toBe(24);
});

test('hanya admin/HR yang boleh memperpanjang', async () => {
  await tx(pkwt, () => expect(extend('2027-01-01', '2027-12-31')).rejects.toThrow('AKSES_DITOLAK'));
});

test('total PKWT maks 48 bulan dari parameter', async () => {
  await tx(hr, async () => {
    const ok = await extend('2027-01-01', '2028-12-31');
    expect(ok.rows[0].r.total_pkwt_months).toBe(48);
  });
  await tx(hr, () => expect(extend('2027-01-01', '2029-01-31')).rejects.toThrow('PKWT_MELEBIHI_MAKS_48_BULAN'));
});

test('perpanjangan maks 2 kali setelah kontrak pertama', async () => {
  await tx(hr, async () => {
    await extend('2027-01-01', '2027-06-30');
    await db.query(`UPDATE public.profiles SET contract_start_date='2027-07-01', contract_end_date='2027-12-31' WHERE id=$1`, [pkwt]);
    await expect(extend('2028-01-01', '2028-06-30')).rejects.toThrow('PKWT_PERPANJANGAN_MAKS_2_KALI');
  });
});

test('Disnaker & kompensasi tersimpan dalam transaksi perpanjangan', async () => {
  await tx(hr, async () => {
    const r = await extend('2027-01-01', '2027-12-31', { disnaker: '2026-12-28', wage: 6000000, recommended: 12000000,
      amount: 12000000, month: 1, year: 2027 });
    expect(r.rows[0].r.compensation.amount).toBe(12000000);
    const h = await db.query("SELECT disnaker_registered_date::text AS d FROM public.contract_history WHERE start_date='2027-01-01'");
    expect(h.rows).toEqual([{ d: '2026-12-28' }]);
    const c = await db.query('SELECT months, amount::int, source, contract_history_id IS NOT NULL AS linked FROM public.pkwt_compensations');
    expect(c.rows).toEqual([{ months: 24, amount: 12000000, source: 'extension', linked: true }]);
    const o = await db.query('SELECT period_month, period_year, kompensasi_pkwt::int AS k FROM public.payroll_overrides');
    expect(o.rows).toEqual([{ period_month: 1, period_year: 2027, k: 12000000 }]);
  });
});

test('koreksi kompensasi wajib alasan, menyesuaikan selisih, dan menolak periode final', async () => {
  await tx(hr, async () => {
    await expect(extend('2027-01-01', '2027-12-31', { wage: 6000000, recommended: 12000000, amount: 10000000, month: 1, year: 2027 }))
      .rejects.toThrow('KOMPENSASI_ALASAN_WAJIB');
  });
  await tx(hr, async () => {
    await db.query("INSERT INTO public.payroll_overrides(user_id, period_month, period_year, bonus_lainnya) VALUES ($1,1,2027,500)", [pkwt]);
    await extend('2027-01-01', '2027-12-31', { wage: 6000000, recommended: 12000000, amount: 12000000, month: 1, year: 2027 });
    const args = [pkwt, 'PKWT/001', '2025-01-01', '2026-12-31', 6000000, 12000000];
    await db.query('SELECT public.record_pkwt_compensation($1,$2,$3::date,$4::date,$5,$6,11000000,$7,2,2027)', [...args, 'Kesepakatan']);
    const o = await db.query('SELECT period_month, kompensasi_pkwt::int AS k, bonus_lainnya::int AS b FROM public.payroll_overrides ORDER BY period_month');
    expect(o.rows).toEqual([{ period_month: 1, k: 0, b: 500 }, { period_month: 2, k: 11000000, b: 0 }]);
    await db.query("INSERT INTO public.payroll_periods(month, year, status) VALUES (2,2027,'finalized')");
    await expect(db.query('SELECT public.record_pkwt_compensation($1,$2,$3::date,$4::date,$5,$6,0,$7,3,2027)', [...args, 'Batal']))
      .rejects.toThrow('PERIODE_PAYROLL_SUDAH_FINAL');
  });
  await tx(hr, () => expect(db.query("SELECT public.record_pkwt_compensation($1,'X','2025-11-26','2027-01-15',1,1,1,'',1,2027)", [superAdmin]))
    .rejects.toThrow('AKUN_ADMIN_BUKAN_KARYAWAN'));
});

const fails = (uid, sql, params, msg) => tx(uid, () => expect(db.query(sql, params)).rejects.toThrow(msg));
const newEmployee = (cols, vals) =>
  `INSERT INTO public.profiles(id, full_name, join_date, ${cols}) VALUES (gen_random_uuid(),'Baru','2027-01-04',${vals})`;

test('masa percobaan hanya PKWTT dan maks 3 bulan sejak masuk', async () => {
  await fails(hr, "UPDATE public.profiles SET probation_end_date='2025-03-31' WHERE id=$1", [pkwt], 'PERCOBAAN_HANYA_PKWTT');
  await tx(hr, () => db.query(newEmployee('contract_type, probation_end_date', "'permanent','2027-04-03'")));
  await fails(hr, newEmployee('contract_type, probation_end_date', "'permanent','2027-04-04'"), [], 'PERCOBAAN_MAKS_3_BULAN');
  await fails(hr, newEmployee('contract_type, probation_end_date', "'permanent','2027-01-03'"), [], 'PERCOBAAN_TIDAK_VALID');
});

test('kontrak pertama maks 24 bulan', async () => {
  const cols = 'contract_type, contract_start_date, contract_end_date';
  await tx(hr, () => db.query(newEmployee(cols, "'contract','2027-01-04','2029-01-03'")));
  await fails(hr, newEmployee(cols, "'contract','2027-01-04','2029-01-04'"), [], 'PKWT_PERTAMA_MAKS_24_BULAN');
});

test('pengingat H-30 ke HR/atasan, H-7 juga ke karyawan, tanpa dobel dan tanpa akun admin', async () => {
  await tx('', async () => {
    await db.query("UPDATE public.profiles SET contract_start_date='2027-01-01', contract_end_date='2027-02-09' WHERE id=$1", [pkwt]);
    const first = await db.query("SELECT employee_id, reminder_type, notify_employee FROM public.send_contract_reminders('2027-01-10')");
    expect(first.rows).toEqual([{ employee_id: pkwt, reminder_type: 'H30', notify_employee: false }]);
    expect((await db.query("SELECT * FROM public.send_contract_reminders('2027-01-10')")).rows).toEqual([]);
    // Jadwal terlewat: hari ke-5 sebelum berakhir tetap mengirim H7 satu kali.
    const late = await db.query("SELECT reminder_type, days_left, notify_employee FROM public.send_contract_reminders('2027-02-04')");
    expect(late.rows).toEqual([{ reminder_type: 'H7', days_left: 5, notify_employee: true }]);
    const n = await db.query(`SELECT user_id, notif_type, target_role FROM public.attendance_notifications ORDER BY notif_type, target_role, user_id`);
    expect(n.rows).toEqual([
      { user_id: pkwt, notif_type: 'contract_ending_notice', target_role: 'employee' },
      { user_id: boss, notif_type: 'contract_ending_reminder', target_role: 'employee' },
      { user_id: boss, notif_type: 'contract_ending_reminder', target_role: 'employee' },
      { user_id: hr, notif_type: 'contract_ending_reminder', target_role: 'hr' },
      { user_id: superAdmin, notif_type: 'contract_ending_reminder', target_role: 'hr' },
      { user_id: hr, notif_type: 'contract_ending_reminder', target_role: 'hr' },
      { user_id: superAdmin, notif_type: 'contract_ending_reminder', target_role: 'hr' },
    ].sort((a, b) => (a.notif_type + a.target_role + a.user_id).localeCompare(b.notif_type + b.target_role + b.user_id)));
    const expired = await db.query("SELECT reminder_type FROM public.send_contract_reminders('2027-02-09')");
    expect(expired.rows).toEqual([{ reminder_type: 'EXPIRED' }]);
  });
});
