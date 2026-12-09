// Mengikuti pola isolated-temp-schema di attendanceLocationSafeguards.test.js: menyalin
// DEFINISI fungsi yang SUDAH TERPASANG di database (pg_get_functiondef) ke skema pg_temp,
// lalu menjalankannya di transaksi yang selalu di-rollback. Karena itu test ini BARU BISA
// JALAN setelah migration 0018_mandatory_late_reason_before_save.sql ter-apply ke database
// target (SUPABASE_DB_URL) — tidak bisa dijalankan dari sesi penulisan migrasi ini sendiri.
//
// get_work_hours_for_date sudah ada sejak migration 0005, jadi diambil apa adanya dari DB
// (tidak diubah oleh 0018); compute_attendance_timing, preview_attendance_status,
// enforce_employee_attendance_clock (versi baru) dan create_late_reason_from_attendance
// baru ada setelah 0018 diterapkan.
import { test, expect } from "bun:test";
import postgres from "postgres";

const employee = "00000000-0000-0000-0000-000000000001";
const admin = "00000000-0000-0000-0000-000000000002";

// Minute-of-day in Asia/Jakarta (UTC+7, no DST) right now, formatted as "HH:MM".
function jakartaHHMM(offsetMinutes = 0) {
  const now = new Date();
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  let total = (utcMinutes + 7 * 60 + offsetMinutes) % (24 * 60);
  if (total < 0) total += 24 * 60;
  const h = Math.floor(total / 60)
    .toString()
    .padStart(2, "0");
  const m = Math.floor(total % 60)
    .toString()
    .padStart(2, "0");
  return `${h}:${m}`;
}

async function isolated(opts, check) {
  if (!process.env.SUPABASE_DB_URL) throw new Error("Database connection required");
  const {
    caller = employee,
    isAdmin = false,
    hr = false,
    serviceRole = false,
    checkInEndOffset = 60, // minutes from now; deadline defaults far in the future (on-time)
    checkOutStartOffset = -60, // deadline defaults far in the past (on-time)
    lateTolerance = 0,
    earlyTolerance = 0,
  } = opts;
  const sql = postgres(process.env.SUPABASE_DB_URL, { max: 1, prepare: false });
  try {
    await sql.begin(async (tx) => {
      const workHours = {
        check_in_start: "08:00",
        check_in_end: jakartaHHMM(checkInEndOffset),
        check_out_start: jakartaHHMM(checkOutStartOffset),
        check_out_end: "20:00",
        late_tolerance_minutes: lateTolerance,
        early_leave_tolerance_minutes: earlyTolerance,
        friday_enabled: false,
      };
      await tx.unsafe(`
        DROP TABLE IF EXISTS pg_temp.config, pg_temp.system_settings, pg_temp.profiles, pg_temp.attendance, pg_temp.late_reasons, pg_temp.attendance_notifications, pg_temp.user_roles CASCADE;
        CREATE TEMP TABLE config(admin boolean, hr boolean, service_role boolean) ON COMMIT DROP;
        INSERT INTO config VALUES (${isAdmin}, ${hr}, ${serviceRole});
        CREATE TEMP TABLE system_settings(key text, value jsonb) ON COMMIT DROP;
        INSERT INTO system_settings VALUES
          ('work_hours', '${JSON.stringify(workHours)}'::jsonb),
          ('special_work_hours', '{"periods":[]}'::jsonb);
        CREATE TEMP TABLE profiles(id uuid PRIMARY KEY, status text DEFAULT 'Active', account_status text DEFAULT 'active', departemen text DEFAULT 'IT', work_type text) ON COMMIT DROP;
        INSERT INTO profiles(id) VALUES ('${employee}'), ('${admin}');
        CREATE TEMP TABLE attendance(
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
          check_in_time timestamptz, check_out_time timestamptz,
          check_in_latitude double precision, check_in_longitude double precision,
          check_out_latitude double precision, check_out_longitude double precision,
          check_in_photo_url text, check_out_photo_url text,
          face_recognition_validated boolean, gps_validated boolean,
          status public.attendance_status NOT NULL DEFAULT 'hadir', duration_minutes integer, notes text, late_minutes integer,
          check_in_reason text, check_out_reason text,
          created_at timestamptz
        ) ON COMMIT DROP;
        CREATE TEMP TABLE late_reasons(
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), attendance_id uuid, user_id uuid,
          reason text, description text, attachment_url text, submitted_at timestamptz DEFAULT now(),
          status text DEFAULT 'pending', approved_by uuid, approved_at timestamptz, rejection_reason text,
          created_at timestamptz DEFAULT now()
        ) ON COMMIT DROP;
        CREATE TEMP TABLE attendance_notifications(
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
          related_id uuid, target_role text, created_at timestamptz DEFAULT now()
        ) ON COMMIT DROP;
        CREATE TEMP TABLE user_roles(user_id uuid, role text) ON COMMIT DROP;
        INSERT INTO user_roles VALUES ('${admin}', 'admin');
        CREATE OR REPLACE FUNCTION pg_temp.caller() RETURNS uuid LANGUAGE sql AS $$ SELECT '${caller}'::uuid $$;
        CREATE OR REPLACE FUNCTION pg_temp.caller_role() RETURNS text LANGUAGE sql AS $$ SELECT CASE WHEN (SELECT service_role FROM pg_temp.config) THEN 'service_role' ELSE 'authenticated' END $$;
        CREATE OR REPLACE FUNCTION pg_temp.is_discipline_admin() RETURNS boolean LANGUAGE sql AS 'SELECT admin OR hr FROM pg_temp.config';
      `);
      for (const name of ["get_work_hours_for_date", "compute_attendance_timing", "preview_attendance_status", "enforce_employee_attendance_clock", "create_late_reason_from_attendance"]) {
        const [fn] = await tx`SELECT pg_get_functiondef(oid) AS definition FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=${name}`;
        if (!fn) throw new Error(`Missing installed rule: ${name} (apply migration 0018 first)`);
        const definition = fn.definition
          .replace(/SECURITY DEFINER/g, "SECURITY INVOKER")
          .replace(/public\.(enforce_employee_attendance_clock|compute_attendance_timing|preview_attendance_status|create_late_reason_from_attendance|get_work_hours_for_date|is_discipline_admin|attendance_notifications|late_reasons|user_roles|profiles|system_settings|attendance\b)/g, "pg_temp.$1")
          .replace(/auth\.uid\(\)/g, "pg_temp.caller()")
          .replace(/auth\.role\(\)/g, "pg_temp.caller_role()");
        await tx.unsafe(definition);
      }
      await tx.unsafe(`
        CREATE TRIGGER clockrule BEFORE INSERT OR UPDATE ON attendance FOR EACH ROW EXECUTE FUNCTION pg_temp.enforce_employee_attendance_clock();
        CREATE TRIGGER latereasonrule AFTER INSERT ON attendance FOR EACH ROW EXECUTE FUNCTION pg_temp.create_late_reason_from_attendance();
      `);
      await check(tx);
    });
  } finally {
    await sql.end();
  }
}

// --- 1. Pure helper: identical formula used by both the trigger and the preview RPC ---

test("compute_attendance_timing: check-in sebelum deadline = hadir, late_minutes 0", async () => {
  await isolated({}, async (tx) => {
    const [row] = await tx`SELECT pg_temp.compute_attendance_timing('checkin', '2024-01-01 09:10'::timestamp, '{"check_in_end":"09:00","late_tolerance_minutes":15}'::jsonb) AS calc`;
    expect(row.calc.status).toBe("hadir");
    expect(row.calc.late_minutes).toBe(0);
  });
});

test("compute_attendance_timing: check-in 5 menit lewat toleransi = terlambat, late_minutes 5", async () => {
  await isolated({}, async (tx) => {
    const [row] = await tx`SELECT pg_temp.compute_attendance_timing('checkin', '2024-01-01 09:20'::timestamp, '{"check_in_end":"09:00","late_tolerance_minutes":15}'::jsonb) AS calc`;
    expect(row.calc.status).toBe("terlambat");
    expect(row.calc.late_minutes).toBe(5);
  });
});

test("compute_attendance_timing: check-out sebelum deadline minus toleransi = pulang_cepat", async () => {
  await isolated({}, async (tx) => {
    const [row] = await tx`SELECT pg_temp.compute_attendance_timing('checkout', '2024-01-01 16:30'::timestamp, '{"check_out_start":"17:00","early_leave_tolerance_minutes":15}'::jsonb) AS calc`;
    expect(row.calc.status).toBe("pulang_cepat");
  });
});

test("compute_attendance_timing: check-out tepat di dalam toleransi = hadir (tidak pulang cepat)", async () => {
  await isolated({}, async (tx) => {
    const [row] = await tx`SELECT pg_temp.compute_attendance_timing('checkout', '2024-01-01 16:50'::timestamp, '{"check_out_start":"17:00","early_leave_tolerance_minutes":15}'::jsonb) AS calc`;
    expect(row.calc.status).toBe("hadir");
  });
});

// --- 2. Check-in tepat waktu: tidak ada kewajiban alasan ---

test("1. check-in tepat waktu, tanpa alasan -> berhasil, status hadir, check_in_reason NULL", async () => {
  await isolated({ checkInEndOffset: 60 }, async (tx) => {
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, -6.2, 106.8) RETURNING status, check_in_reason`;
    expect(row.status).toBe("hadir");
    expect(row.check_in_reason).toBeNull();
  });
});

// --- 3. Check-in terlambat tanpa alasan / alasan terlalu pendek -> server menolak ---

test("2/3. check-in terlambat tanpa alasan atau alasan < 20 karakter -> ditolak ALASAN_WAJIB_TERLAMBAT, tidak ada baris tersimpan", async () => {
  await isolated({ checkInEndOffset: -10, lateTolerance: 0 }, async (tx) => {
    await expect(
      tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, -6.2, 106.8)`
    ).rejects.toThrow("ALASAN_WAJIB_TERLAMBAT");
    await expect(
      tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude, check_in_reason) VALUES (${employee}, -6.2, 106.8, 'kurang dari dua puluh')`
    ).rejects.toThrow("ALASAN_WAJIB_TERLAMBAT"); // 19 karakter
    const rows = await tx`SELECT * FROM attendance`;
    expect(rows.length).toBe(0);
  });
});

// --- 4. Check-in terlambat, alasan valid -> tersimpan + late_reasons pending + notifikasi HR ---

test("4. check-in terlambat, alasan >= 20 karakter -> tersimpan, late_reasons pending, notifikasi HR terkirim", async () => {
  await isolated({ checkInEndOffset: -10, lateTolerance: 0 }, async (tx) => {
    const reason = "Ban motor bocor di jalan tol pagi ini";
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude, check_in_reason) VALUES (${employee}, -6.2, 106.8, ${reason}) RETURNING id, status, late_minutes, check_in_reason`;
    expect(row.status).toBe("terlambat");
    expect(row.late_minutes).toBeGreaterThan(0);
    expect(row.check_in_reason).toBe(reason);
    const [lr] = await tx`SELECT * FROM late_reasons WHERE attendance_id = ${row.id}`;
    expect(lr.reason).toBe(reason);
    expect(lr.status).toBe("pending");
    const [notif] = await tx`SELECT * FROM attendance_notifications WHERE related_id = ${lr.id}`;
    expect(notif.notif_type).toBe("late_reason_pending");
    expect(notif.target_role).toBe("hr");
  });
});

// --- 5. Check-out normal: tidak ada kewajiban alasan ---

test("5. check-out tepat waktu, tanpa alasan -> berhasil, check_out_reason tetap NULL", async () => {
  await isolated({ checkInEndOffset: 60, checkOutStartOffset: 60 }, async (tx) => {
    const [checkin] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, -6.2, 106.8) RETURNING id`;
    const [row] = await tx`UPDATE attendance SET check_out_time = now(), check_out_latitude = -6.2, check_out_longitude = 106.8 WHERE id = ${checkin.id} RETURNING status, check_out_reason`;
    expect(row.status).toBe("hadir");
    expect(row.check_out_reason).toBeNull();
  });
});

// --- 7. Check-out pulang cepat, alasan valid -> tersimpan ---

test("7. check-out pulang cepat, alasan >= 20 karakter -> tersimpan, status pulang_cepat, check_out_reason terisi", async () => {
  await isolated({ checkInEndOffset: 60, checkOutStartOffset: -10, earlyTolerance: 0 }, async (tx) => {
    const [checkin] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, -6.2, 106.8) RETURNING id`;
    const reason = "Anak sakit dan harus dijemput dari sekolah";
    const [row] = await tx`UPDATE attendance SET check_out_time = now(), check_out_latitude = -6.2, check_out_longitude = 106.8, check_out_reason = ${reason} WHERE id = ${checkin.id} RETURNING status, check_out_reason`;
    expect(row.status).toBe("pulang_cepat");
    expect(row.check_out_reason).toBe(reason);
  });
});

test("check-out pulang cepat tanpa alasan -> ditolak ALASAN_WAJIB_PULANG_CEPAT, check_out_time tetap NULL", async () => {
  await isolated({ checkInEndOffset: 60, checkOutStartOffset: -10, earlyTolerance: 0 }, async (tx) => {
    const [checkin] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, -6.2, 106.8) RETURNING id`;
    await expect(
      tx`UPDATE attendance SET check_out_time = now(), check_out_latitude = -6.2, check_out_longitude = 106.8 WHERE id = ${checkin.id}`
    ).rejects.toThrow("ALASAN_WAJIB_PULANG_CEPAT");
    const [row] = await tx`SELECT check_out_time FROM attendance WHERE id = ${checkin.id}`;
    expect(row.check_out_time).toBeNull();
  });
});

// --- 8. Admin/HR tidak terkena aturan alasan wajib ---

test("8. admin menambahkan absen terlambat secara manual tanpa alasan -> tidak ditolak (bypass admin)", async () => {
  await isolated({ caller: admin, isAdmin: true, checkInEndOffset: -10, lateTolerance: 0 }, async (tx) => {
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, -6.2, 106.8) RETURNING id`;
    expect(row.id).toBeTruthy();
  });
});

// --- 9. check_in_reason tidak bisa diubah setelah tersimpan ---

test("9. employee tidak bisa mengubah check_in_reason lewat UPDATE lain setelah tersimpan", async () => {
  await isolated({ checkInEndOffset: -10, lateTolerance: 0 }, async (tx) => {
    const reason = "Ban motor bocor di jalan tol pagi ini";
    const [checkin] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude, check_in_reason) VALUES (${employee}, -6.2, 106.8, ${reason}) RETURNING id`;
    const [row] = await tx`UPDATE attendance SET check_in_reason = 'mencoba mengubah alasan setelah tersimpan' WHERE id = ${checkin.id} RETURNING check_in_reason`;
    expect(row.check_in_reason).toBe(reason); // tetap nilai lama, tidak berubah
  });
});

// --- preview_attendance_status: requires_reason mengikuti is_discipline_admin ---

test("preview_attendance_status: requires_reason true untuk karyawan yang akan terlambat", async () => {
  await isolated({ checkInEndOffset: -10, lateTolerance: 0 }, async (tx) => {
    const [row] = await tx`SELECT pg_temp.preview_attendance_status('checkin') AS preview`;
    expect(row.preview.status).toBe("terlambat");
    expect(row.preview.requires_reason).toBe(true);
    expect(row.preview.min_reason_length).toBe(20);
  });
});

test("preview_attendance_status: requires_reason false untuk admin walau akan terlambat", async () => {
  await isolated({ caller: admin, isAdmin: true, checkInEndOffset: -10, lateTolerance: 0 }, async (tx) => {
    const [row] = await tx`SELECT pg_temp.preview_attendance_status('checkin') AS preview`;
    expect(row.preview.status).toBe("terlambat");
    expect(row.preview.requires_reason).toBe(false);
  });
});

test("preview_attendance_status: requires_reason false untuk check-in tepat waktu", async () => {
  await isolated({ checkInEndOffset: 60 }, async (tx) => {
    const [row] = await tx`SELECT pg_temp.preview_attendance_status('checkin') AS preview`;
    expect(row.preview.status).toBe("hadir");
    expect(row.preview.requires_reason).toBe(false);
  });
});
