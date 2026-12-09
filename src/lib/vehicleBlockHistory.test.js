import { test, expect, beforeAll, afterAll } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const fixtures = new URL('./fixtures/vehicle-block/', import.meta.url);
const proposal = new URL('../../drizzle/lovable-applied/0003_vehicle_overdue_attendance_block.sql', import.meta.url);
const activationAccess = new URL('../../drizzle/lovable-applied/0004_restrict_vehicle_block_activation_read.sql', import.meta.url);
let db;
const employee='00000000-0000-4000-8000-000000000001';
const manager='00000000-0000-4000-8000-000000000002';
const other='00000000-0000-4000-8000-000000000003';
const car='00000000-0000-4000-8000-000000000004';
const booking='00000000-0000-4000-8000-000000000005';
const today="(now() AT TIME ZONE 'Asia/Jakarta')::date";
async function actor(id,role='authenticated') { await db.query(`SELECT set_config('request.jwt.claims',$1,true)`,[JSON.stringify({sub:id,role})]); }
async function isolated(check) {
 await db.exec('BEGIN');
 try {
  await actor(employee);
  await db.exec(`UPDATE public.vehicle_attendance_block_activation SET enabled_from=${today}-10;
   INSERT INTO public.profiles(id,full_name) VALUES('${employee}','Employee'),('${manager}','GA'),('${other}','Other');
   INSERT INTO public.user_roles VALUES('${employee}','employee'),('${other}','employee');
   INSERT INTO public.vehicle_managers VALUES('${manager}');
   INSERT INTO public.vehicles(id,name,plate_number,current_km) VALUES('${car}','Car','TEST',100);
   INSERT INTO public.vehicle_bookings(id,user_id,vehicle_id,start_date,end_date,purpose,status,pickup_at)
   VALUES('${booking}','${employee}','${car}',${today}-5,${today}-2,'Dinas','dipakai',now()-interval '5 days');`);
  await check();
 } finally { await db.exec('RESET ROLE; ROLLBACK'); }
}
async function exempt(offset=0) { return (await db.query(`SELECT public.vehicle_attendance_day_exempt($1,${today}+$2::int) AS result`,[employee,offset])).rows[0].result; }
beforeAll(async () => {
 db=new PGlite();
 await db.exec(readFileSync(new URL('bootstrap.sql',fixtures),'utf8'));
 for(const fn of ['create_attendance_violation','enforce_employee_attendance_clock','recheck_rejected_attendance_request','vehicle_due_reminders','vehicle_return','send_vehicle_reminders']) await db.exec(readFileSync(new URL(fn+'.sql',fixtures),'utf8'));
 await db.exec(`CREATE TRIGGER enforce_clock BEFORE INSERT OR UPDATE ON public.attendance FOR EACH ROW EXECUTE FUNCTION public.enforce_employee_attendance_clock();
 CREATE TRIGGER leave_recheck AFTER UPDATE OF status ON public.leave_requests FOR EACH ROW EXECUTE FUNCTION public.recheck_rejected_attendance_request();
 CREATE TRIGGER travel_recheck AFTER UPDATE OF status ON public.business_travel_requests FOR EACH ROW EXECUTE FUNCTION public.recheck_rejected_attendance_request();`);
 await db.exec(readFileSync(proposal,'utf8'));
 await db.exec(readFileSync(activationAccess,'utf8'));
},60000);
afterAll(async()=>{ await db?.close(); });

test('proposal is idempotent and preserves activation date',async()=>{
 const before=(await db.query('SELECT enabled_from FROM public.vehicle_attendance_block_activation')).rows[0];
 await db.exec(readFileSync(proposal,'utf8'));
 await db.exec(readFileSync(activationAccess,'utf8'));
 expect((await db.query('SELECT enabled_from FROM public.vehicle_attendance_block_activation')).rows[0]).toEqual(before);
});
test('ordinary employee cannot read activation settings directly but exemption still works',async()=>isolated(async()=>{
 await db.exec('SET LOCAL ROLE authenticated');
 expect((await db.query('SELECT count(*)::int AS n FROM public.vehicle_attendance_block_activation')).rows[0].n).toBe(0);
 expect(await exempt()).toBe(true);
}));
test('verified GA can read the activation settings',async()=>isolated(async()=>{
 await actor(manager); await db.exec('SET LOCAL ROLE authenticated');
 expect((await db.query('SELECT count(*)::int AS n FROM public.vehicle_attendance_block_activation')).rows[0].n).toBe(1);
}));
test('anonymous callers have no activation settings read access',async()=>isolated(async()=>{
 await actor(other,'anon'); await db.exec('SET LOCAL ROLE anon; SAVEPOINT denied');
 await expect(db.query('SELECT * FROM public.vehicle_attendance_block_activation')).rejects.toThrow('permission denied');
 await db.exec('ROLLBACK TO SAVEPOINT denied');
}));
test('H+0 and H+1 are not exempt; H+2 is',async()=>isolated(async()=>{
 expect(await exempt(-2)).toBe(false); expect(await exempt(-1)).toBe(false); expect(await exempt()).toBe(true);
}));
test('live check-in opens after actual vehicle_return but day remains exempt',async()=>isolated(async()=>{
 await db.exec(`INSERT INTO storage.objects VALUES('vehicle-photos','${booking}/odo'),('vehicle-photos','${booking}/fuel'),('vehicle-photos','${booking}/key')`);
 const photos=[{kind:'odometer_akhir',storage_path:booking+'/odo'},{kind:'bbm_akhir',storage_path:booking+'/fuel'},{kind:'kunci_kembali',storage_path:booking+'/key'}];
 await db.query('SELECT public.vehicle_return($1,100,4,$2::jsonb,NULL,NULL,NULL)',[booking,JSON.stringify(photos)]);
 expect((await db.query(`SELECT public.vehicle_attendance_block_status($1,${today}) AS result`,[employee])).rows[0].result.blocked).toBe(false);
 expect(await exempt()).toBe(true);
 await db.exec('SET LOCAL ROLE authenticated');
 await db.exec(`INSERT INTO public.attendance(user_id) VALUES('${employee}')`);
 expect((await db.query(`SELECT count(*)::int AS n FROM public.attendance WHERE user_id='${employee}'`)).rows[0].n).toBe(1);
}));
test('GA waiver opens current check-in without erasing historical protection',async()=>isolated(async()=>{
 await actor(manager); await db.exec('SET LOCAL ROLE authenticated');
 await db.query('SELECT public.vehicle_waive_block($1,$2)',[booking,'Darurat sakit karyawan']);
 expect(await exempt()).toBe(true);
 expect((await db.query(`SELECT public.vehicle_attendance_block_status($1,${today}) AS result`,[employee])).rows[0].result.blocked).toBe(false);
}));
test('employee cannot forge immutable history or run history writers',async()=>isolated(async()=>{
 await db.exec('SET LOCAL ROLE authenticated');
 for(const sql of [`INSERT INTO public.vehicle_attendance_block_history(booking_id,user_id,blocked_date,end_date) VALUES('${booking}','${employee}',${today},${today}-2)`, 'DELETE FROM public.vehicle_attendance_block_history', 'UPDATE public.vehicle_attendance_block_history SET blocked_date=blocked_date+1', 'SELECT public.snapshot_vehicle_block_history()']) {
  await db.exec('SAVEPOINT denied');
  await expect(db.exec(sql)).rejects.toThrow('permission denied');
  await db.exec('ROLLBACK TO SAVEPOINT denied');
 }
}));
test('history reads are owner/GA scoped; anon cannot execute exemption',async()=>isolated(async()=>{
 await actor(other); await db.exec('SET LOCAL ROLE authenticated');
 expect((await db.query('SELECT count(*)::int AS n FROM public.vehicle_attendance_block_history')).rows[0].n).toBe(0);
 await db.exec('SAVEPOINT denied'); await expect(exempt()).rejects.toThrow('Not authorized'); await db.exec('ROLLBACK TO SAVEPOINT denied');
 await actor(manager);
 expect((await db.query('SELECT count(*)::int AS n FROM public.vehicle_attendance_block_history')).rows[0].n).toBe(1);
 await db.exec('RESET ROLE');
 expect((await db.query("SELECT has_function_privilege('anon','public.vehicle_attendance_day_exempt(uuid,date)','EXECUTE') AS allowed")).rows[0].allowed).toBe(false);
}));
test('return before first snapshot still captures OLD blocked dates',async()=>isolated(async()=>{
 // Simulate a booking that became overdue after its last snapshot.
 await db.exec(`DELETE FROM public.vehicle_attendance_block_history; UPDATE public.vehicle_bookings SET status='menunggu_konfirmasi' WHERE id='${booking}'`);
 expect(await exempt()).toBe(true);
}));
test('booking deletion does not erase history',async()=>isolated(async()=>{
 await db.exec(`DELETE FROM public.vehicle_bookings WHERE id='${booking}'`); expect(await exempt()).toBe(true);
}));
test('repeated snapshots do not duplicate blocked dates',async()=>isolated(async()=>{
 await actor(employee,'service_role'); await db.exec('SET LOCAL ROLE service_role');
 await db.exec('SELECT public.snapshot_vehicle_block_history(); SELECT public.snapshot_vehicle_block_history()');
 expect((await db.query('SELECT count(*)::int AS n FROM public.vehicle_attendance_block_history')).rows[0].n).toBe(1);
}));
test('dates before activation and future dates are not invented',async()=>isolated(async()=>{
 await db.exec(`DELETE FROM public.vehicle_attendance_block_history; UPDATE public.vehicle_attendance_block_activation SET enabled_from=${today};`);
 expect(await exempt(-1)).toBe(false); expect(await exempt(1)).toBe(false); expect(await exempt()).toBe(true);
}));
test('pickup day bounds historical protection even if booking deadline is older',async()=>isolated(async()=>{
 await db.exec(`DELETE FROM public.vehicle_attendance_block_history; UPDATE public.vehicle_bookings SET status='disetujui' WHERE id='${booking}'; DELETE FROM public.vehicle_attendance_block_history;
 UPDATE public.vehicle_bookings SET status='dipakai',end_date=${today}-5,pickup_at=now() WHERE id='${booking}'`);
 expect(await exempt(-1)).toBe(false); expect(await exempt()).toBe(true);
}));
for(const type of ['no_attendance_record','absent_without_permission','permission_rejected','leave_rejected']) test(`${type} is skipped after return, even HR historical decisions`,async()=>isolated(async()=>{
 await db.exec(`UPDATE public.vehicle_bookings SET status='menunggu_konfirmasi' WHERE id='${booking}'`);
 await actor(manager,'service_role');
 const result=(await db.query(`SELECT public.create_attendance_violation($1,NULL,${today},$2,'test','hr',NULL) AS id`,[employee,type])).rows[0];
 expect(result.id).toBeNull(); expect((await db.query('SELECT count(*)::int AS n FROM public.attendance_violations')).rows[0].n).toBe(0);
}));
test('ordinary unblocked absence still creates violation',async()=>isolated(async()=>{
 await actor(manager,'service_role');
 const result=(await db.query(`SELECT public.create_attendance_violation($1,NULL,${today}-1,'no_attendance_record','test','system',NULL) AS id`,[employee])).rows[0];
 expect(result.id).toBeString(); expect((await db.query('SELECT count(*)::int AS n FROM public.attendance_violations')).rows[0].n).toBe(1);
}));
test('lateness violations remain unchanged on an exempt date',async()=>isolated(async()=>{
 await actor(manager,'service_role');
 const result=(await db.query(`SELECT public.create_attendance_violation($1,NULL,${today},'late_reason_rejected','test','hr',NULL) AS id`,[employee])).rows[0];
 expect(result.id).toBeString();
}));
test('HR rejected leave and travel recheck cannot create historical absence',async()=>isolated(async()=>{
 // A previous weekday is protected even though the booking has been returned.
 await db.exec(`DELETE FROM public.vehicle_attendance_block_history;
 UPDATE public.vehicle_bookings SET end_date=${today}-10,pickup_at=now()-interval '12 days' WHERE id='${booking}';
 UPDATE public.vehicle_bookings SET status='menunggu_konfirmasi' WHERE id='${booking}';
 INSERT INTO public.leave_requests(user_id,status,start_date,end_date) VALUES('${employee}','pending',${today}-3,${today}-1);
 INSERT INTO public.business_travel_requests(user_id,status,start_date,end_date) VALUES('${employee}','pending',${today}-3,${today}-1);`);
 await actor(manager,'service_role');
 await db.exec("UPDATE public.leave_requests SET status='rejected'; UPDATE public.business_travel_requests SET status='rejected'");
 expect((await db.query('SELECT count(*)::int AS n FROM public.attendance_violations')).rows[0].n).toBe(0);
}));
test('legacy handover and SQL regression DO assertions still pass',async()=>{
 await db.exec(readFileSync(new URL('../../.lovable/reviews/vehicle-overdue-attendance-block.tests.sql',import.meta.url),'utf8'));
 expect((await db.query('SELECT count(*)::int AS n FROM public.vehicle_bookings')).rows[0].n).toBe(0);
});
