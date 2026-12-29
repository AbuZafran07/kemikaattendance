import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const db = new PGlite();
const read = (f) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), 'utf8');
// 0024 lalu 0035 (batas UU 27/2026 dari policy_parameters 0027).
const admin = '00000000-0000-0000-0000-000000000001';
const employee = '00000000-0000-0000-0000-000000000002';
beforeAll(async () => {
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
 CREATE TYPE public.app_role AS ENUM ('admin','hr','employee');
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
 CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
 CREATE FUNCTION public.has_role(uuid,public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role=$2) $$;
 CREATE TABLE public.profiles(id uuid PRIMARY KEY, join_date date, contract_type text, contract_number text, contract_start_date date, contract_end_date date);
 CREATE TABLE public.contract_history(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),employee_id uuid, contract_number text, contract_type text,start_date date,end_date date,changes jsonb,created_by uuid,created_at timestamptz DEFAULT now(),notes text);
 CREATE FUNCTION public.log_contract_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF ROW(NEW.contract_number,NEW.contract_type,NEW.contract_start_date,NEW.contract_end_date) IS DISTINCT FROM ROW(OLD.contract_number,OLD.contract_type,OLD.contract_start_date,OLD.contract_end_date) THEN
 INSERT INTO public.contract_history(employee_id,contract_number,contract_type,start_date,end_date,created_by) VALUES(NEW.id,NEW.contract_number,NEW.contract_type,NEW.contract_start_date,NEW.contract_end_date,auth.uid()); END IF; RETURN NEW; END $$;
 CREATE TRIGGER trg_log_contract_change AFTER UPDATE OF contract_number,contract_type,contract_start_date,contract_end_date ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.log_contract_change();
 CREATE TABLE public.system_settings(id uuid DEFAULT gen_random_uuid(), key text UNIQUE, value jsonb, description text);
 CREATE TABLE public.payroll_periods(id uuid DEFAULT gen_random_uuid(), month int, year int, status text);
 CREATE TABLE public.approval_audit_logs(id uuid DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text, performed_by uuid, target_user_id uuid, details jsonb, notes text);
 CREATE TABLE public.attendance_notifications(id uuid DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text, target_role text, event_key text);
 CREATE TABLE public.contract_reminders_log(employee_id uuid, contract_end_date date, reminder_type text, channels jsonb, status text);
 CREATE TABLE public.payroll_overrides(user_id uuid, period_month int, period_year int, updated_at timestamptz, UNIQUE(user_id, period_month, period_year));
 CREATE TABLE public.payroll(id uuid DEFAULT gen_random_uuid());
 INSERT INTO public.user_roles VALUES('${admin}','admin');
 INSERT INTO public.profiles VALUES('${employee}','2022-01-01','contract','OLD','2026-01-01','2026-12-31');`);
 await db.exec(read('0024_contract_extension.sql'));
 await db.exec(read('0027_policy_parameters.sql'));
 await db.exec(read('0032_mangkir_izin_tanpa_upah.sql').match(/CREATE OR REPLACE FUNCTION public\.policy_param_internal[\s\S]*?\$\$;/)[0]);
 await db.exec(read('0035_pkwt_probation.sql'));
});
afterAll(() => db.close());
async function run(uid, mode, start, end, number='NEW') {
 await db.exec('BEGIN');
 try {
 await db.query("SELECT set_config('test.uid',$1,true)",[uid]);
 return (await db.query('SELECT public.extend_employee_contract($1,$2,$3,$4::date,$5::date,$6) AS result',[employee,mode,number,start,end,'Catatan pengujian'])).rows[0].result;
 } finally { await db.exec('ROLLBACK'); }
}
test('server rejects employee caller and signed-out caller', async () => {
 await expect(run(employee,'extend','2027-01-01','2027-12-31')).rejects.toThrow('AKSES_DITOLAK');
 await expect(run('','extend','2027-01-01','2027-12-31')).rejects.toThrow('AKSES_DITOLAK');
});
test('server enforces connected dates, required data and ordered dates', async () => {
 await expect(run(admin,'extend','2027-01-02','2027-12-31')).rejects.toThrow('TANGGAL_MULAI_TIDAK_SAMBUNG');
 await expect(run(admin,'extend','2027-01-01','2027-12-31','')).rejects.toThrow('DATA_KONTRAK_TIDAK_LENGKAP');
 await expect(run(admin,'extend','2027-01-01','2027-01-01')).rejects.toThrow('TANGGAL_AKHIR_TIDAK_VALID');
});
test('server rejects PKWT past forty-eight months', async () => {
 await expect(run(admin,'extend','2027-01-01','2027-12-31')).rejects.toThrow('PKWT_MELEBIHI_MAKS_48_BULAN');
});
test('server allows exactly forty-eight months and writes one annotated history row', async () => {
 await db.exec('BEGIN');
 try {
 await db.query("SELECT set_config('test.uid',$1,true)",[admin]);
 await db.exec("UPDATE public.profiles SET join_date='2024-01-01'; DELETE FROM public.contract_history;");
 const r=await db.query("SELECT public.extend_employee_contract($1,'extend','NEW','2027-01-01','2027-12-31','Evaluasi baik') AS result",[employee]);
 expect(r.rows[0].result.total_pkwt_months).toBe(48);
 const h=await db.query('SELECT contract_number,notes,created_by FROM public.contract_history');
 expect(h.rows).toEqual([{contract_number:'NEW',notes:'[Perpanjang PKWT] Evaluasi baik',created_by:admin}]);
 } finally {await db.exec('ROLLBACK');}
});
test('permanent appointment clears end date and annotates history', async () => {
 await db.exec('BEGIN');
 try {
 await db.query("SELECT set_config('test.uid',$1,true)",[admin]);
 await db.query("SELECT public.extend_employee_contract($1,'permanent','','2027-01-01',NULL,'Evaluasi baik')",[employee]);
 const p=(await db.query('SELECT contract_type,contract_end_date,contract_number FROM public.profiles')).rows[0];
 expect(p).toEqual({contract_type:'permanent',contract_end_date:null,contract_number:'OLD'});
 expect((await db.query('SELECT notes FROM public.contract_history')).rows[0].notes).toBe('[Angkat karyawan tetap] Evaluasi baik');
 } finally {await db.exec('ROLLBACK');}
});
test('number suggestion follows requested year and roman month and checks caller', async () => {
 await db.exec('BEGIN');
 try {
 await db.query("SELECT set_config('test.uid',$1,true)",[admin]);
 expect((await db.query("SELECT public.suggest_contract_number('2027-02-01') AS number")).rows[0].number).toBe('PKWT/001/HRD/II/2027');
 await db.query("SELECT set_config('test.uid',$1,true)",[employee]);
 await expect(db.query("SELECT public.suggest_contract_number('2027-02-01')")).rejects.toThrow('AKSES_DITOLAK');
 } finally {await db.exec('ROLLBACK');}
});
