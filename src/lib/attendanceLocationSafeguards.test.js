// Mengikuti pola isolated-temp-schema di attendance-server-rules.test.js: menyalin DEFINISI
// fungsi yang SUDAH TERPASANG di database (pg_get_functiondef) ke skema pg_temp, lalu
// menjalankannya di transaksi yang selalu di-rollback. Karena itu test ini BARU BISA JALAN
// setelah migration 0017_attendance_location_safeguards.sql ter-apply ke database target
// (SUPABASE_DB_URL) — tidak bisa dijalankan dari sesi penulisan migrasi ini sendiri.
import { test, expect } from "bun:test";
import postgres from "postgres";

const employee = "00000000-0000-0000-0000-000000000001";
const admin = "00000000-0000-0000-0000-000000000002";
const OFFICE = { id: "o1", name: "Kantor Pusat", latitude: -6.2, longitude: 106.8, radius: 100 };

// ~1.2km east of OFFICE — well outside radius+tolerance+accuracy-credit under any realistic config.
const FAR_LAT = -6.2;
const FAR_LON = 106.812;

async function isolated(opts, check) {
  if (!process.env.SUPABASE_DB_URL) throw new Error("Database connection required");
  const { caller = employee, admin: isAdmin = false, hr = false, mode = "log_only", tolerance = 25, credit = 50, workType = null } = opts;
  const sql = postgres(process.env.SUPABASE_DB_URL, { max: 1, prepare: false });
  try {
    await sql.begin(async (tx) => {
      await tx.unsafe(`
        DROP TABLE IF EXISTS pg_temp.config, pg_temp.system_settings, pg_temp.profiles, pg_temp.attendance, pg_temp.attendance_security_log CASCADE;
        CREATE TEMP TABLE config(admin boolean, hr boolean) ON COMMIT DROP;
        INSERT INTO config VALUES (${isAdmin}, ${hr});
        CREATE TEMP TABLE system_settings(key text, value jsonb) ON COMMIT DROP;
        INSERT INTO system_settings VALUES
          ('office_locations', '${JSON.stringify([OFFICE])}'::jsonb),
          ('attendance_geofence_enforcement', '${JSON.stringify({ mode, tolerance_m: tolerance, max_accuracy_credit_m: credit })}'::jsonb);
        CREATE TEMP TABLE profiles(id uuid, work_type text) ON COMMIT DROP;
        INSERT INTO profiles VALUES ('${employee}', ${workType ? `'${workType}'` : "NULL"}), ('${admin}', NULL);
        CREATE TEMP TABLE attendance(
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, check_in_time timestamptz DEFAULT now(),
          check_out_time timestamptz, check_in_latitude double precision, check_in_longitude double precision,
          check_out_latitude double precision, check_out_longitude double precision,
          check_in_gps_accuracy numeric, check_in_gps_timestamp timestamptz,
          check_out_gps_accuracy numeric, check_out_gps_timestamp timestamptz
        ) ON COMMIT DROP;
        CREATE TEMP TABLE attendance_security_log(
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), attendance_id uuid, user_id uuid, event text,
          gps_accuracy numeric, gps_timestamp timestamptz, ip_address text, flags text[] DEFAULT '{}', created_at timestamptz DEFAULT now()
        ) ON COMMIT DROP;
        CREATE OR REPLACE FUNCTION pg_temp.caller() RETURNS uuid LANGUAGE sql AS $$ SELECT '${caller}'::uuid $$;
        CREATE OR REPLACE FUNCTION pg_temp.caller_role() RETURNS text LANGUAGE sql AS $$ SELECT 'authenticated'::text $$;
        CREATE OR REPLACE FUNCTION pg_temp.is_discipline_admin() RETURNS boolean LANGUAGE sql AS 'SELECT admin OR hr FROM pg_temp.config';
      `);
      for (const name of ["enforce_attendance_geofence", "log_attendance_security_event"]) {
        const [fn] = await tx`SELECT pg_get_functiondef(oid) AS definition FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=${name}`;
        if (!fn) throw new Error(`Missing installed rule: ${name} (apply migration 0017 first)`);
        const definition = fn.definition
          .replace(/SECURITY DEFINER/g, "SECURITY INVOKER")
          .replace(/public\.(enforce_attendance_geofence|log_attendance_security_event|is_discipline_admin|profiles|system_settings|attendance_security_log|attendance\b)/g, "pg_temp.$1")
          .replace(/auth\.uid\(\)/g, "pg_temp.caller()")
          .replace(/auth\.role\(\)/g, "pg_temp.caller_role()");
        await tx.unsafe(definition);
      }
      await tx.unsafe(`
        CREATE TRIGGER geofence BEFORE INSERT OR UPDATE ON attendance FOR EACH ROW EXECUTE FUNCTION pg_temp.enforce_attendance_geofence();
        CREATE TRIGGER seclog AFTER INSERT OR UPDATE ON attendance FOR EACH ROW EXECUTE FUNCTION pg_temp.log_attendance_security_event();
      `);
      await check(tx);
    });
  } finally { await sql.end(); }
}

test("absen normal dalam radius lolos di mode log_only", async () => {
  await isolated({ mode: "log_only" }, async (tx) => {
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, ${OFFICE.latitude}, ${OFFICE.longitude}) RETURNING id`;
    expect(row.id).toBeTruthy();
    const [log] = await tx`SELECT flags FROM attendance_security_log WHERE attendance_id = ${row.id}`;
    expect(log.flags).not.toContain("DI_LUAR_RADIUS_SERVER");
  });
});

test("absen normal dalam radius lolos di mode enforce", async () => {
  await isolated({ mode: "enforce" }, async (tx) => {
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, ${OFFICE.latitude}, ${OFFICE.longitude}) RETURNING id`;
    expect(row.id).toBeTruthy();
  });
});

test("karyawan WFA lolos di mana saja walau mode enforce", async () => {
  await isolated({ mode: "enforce", workType: "wfa" }, async (tx) => {
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, ${FAR_LAT}, ${FAR_LON}) RETURNING id`;
    expect(row.id).toBeTruthy();
  });
});

test("admin menambah absen manual di luar radius tidak ditolak dan tidak ditandai, walau mode enforce", async () => {
  await isolated({ mode: "enforce", caller: admin, admin: true }, async (tx) => {
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, 0, 0) RETURNING id`;
    expect(row.id).toBeTruthy();
    const logs = await tx`SELECT * FROM attendance_security_log WHERE attendance_id = ${row.id}`;
    expect(logs.length).toBe(0); // dilewati sepenuhnya oleh kedua trigger untuk pelaku admin
  });
});

test("mode log_only: absen di luar radius tetap lolos dan tercatat DI_LUAR_RADIUS_SERVER", async () => {
  await isolated({ mode: "log_only" }, async (tx) => {
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, ${FAR_LAT}, ${FAR_LON}) RETURNING id`;
    expect(row.id).toBeTruthy();
    const [log] = await tx`SELECT flags FROM attendance_security_log WHERE attendance_id = ${row.id}`;
    expect(log.flags).toContain("DI_LUAR_RADIUS_SERVER");
  });
});

test("mode enforce: absen di luar radius ditolak dengan pesan LOKASI_DI_LUAR_AREA_KANTOR", async () => {
  await isolated({ mode: "enforce" }, async (tx) => {
    await expect(
      tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, ${FAR_LAT}, ${FAR_LON})`
    ).rejects.toThrow("LOKASI_DI_LUAR_AREA_KANTOR");
  });
});

test("mode off: tidak pernah memvalidasi, lolos walau jauh di luar radius", async () => {
  await isolated({ mode: "off" }, async (tx) => {
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, ${FAR_LAT}, ${FAR_LON}) RETURNING id`;
    expect(row.id).toBeTruthy();
  });
});

test("koordinat tepat di tepi radius + toleransi + kredit akurasi lolos", async () => {
  await isolated({ mode: "enforce", tolerance: 25, credit: 50 }, async (tx) => {
    // ~120m utara OFFICE (radius 100) dengan akurasi 50 -> batas = 100+25+50 = 175m, 120m lolos
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude, check_in_gps_accuracy)
      VALUES (${employee}, ${OFFICE.latitude + 0.00108}, ${OFFICE.longitude}, 50) RETURNING id`;
    expect(row.id).toBeTruthy();
  });
});

test("akurasi GPS null tidak menimbulkan error", async () => {
  await isolated({ mode: "enforce" }, async (tx) => {
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude, check_in_gps_accuracy)
      VALUES (${employee}, ${OFFICE.latitude}, ${OFFICE.longitude}, NULL) RETURNING id`;
    expect(row.id).toBeTruthy();
  });
});

test("koordinat kosong untuk non-WFA diperlakukan sebagai di luar area (enforce menolak)", async () => {
  await isolated({ mode: "enforce" }, async (tx) => {
    await expect(
      tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, NULL, NULL)`
    ).rejects.toThrow("LOKASI_DI_LUAR_AREA_KANTOR");
  });
});

test("KOORDINAT_IDENTIK: tiga absensi dengan koordinat persis sama menimbulkan tanda", async () => {
  await isolated({ mode: "off" }, async (tx) => {
    for (let i = 0; i < 3; i++) {
      await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, -6.123456, 106.654321)`;
    }
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, -6.123456, 106.654321) RETURNING id`;
    const [log] = await tx`SELECT flags FROM attendance_security_log WHERE attendance_id = ${row.id}`;
    expect(log.flags).toContain("KOORDINAT_IDENTIK");
  });
});

test("koordinat yang berbeda sedikit setiap kali tidak menimbulkan KOORDINAT_IDENTIK", async () => {
  await isolated({ mode: "off" }, async (tx) => {
    for (let i = 0; i < 3; i++) {
      await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, ${OFFICE.latitude + i * 0.0001}, ${OFFICE.longitude})`;
    }
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, ${OFFICE.latitude + 0.0005}, ${OFFICE.longitude}) RETURNING id`;
    const [log] = await tx`SELECT flags FROM attendance_security_log WHERE attendance_id = ${row.id}`;
    expect(log.flags).not.toContain("KOORDINAT_IDENTIK");
  });
});

test("kegagalan tak terduga di trigger log (fungsi sengaja dirusak) tidak pernah membatalkan absen", async () => {
  await isolated({ mode: "off" }, async (tx) => {
    // Sengaja merusak dependensi internal trigger log untuk mensimulasikan kegagalan tak terduga.
    await tx.unsafe(`DROP TABLE pg_temp.attendance_security_log`);
    const [row] = await tx`INSERT INTO attendance(user_id, check_in_latitude, check_in_longitude) VALUES (${employee}, ${OFFICE.latitude}, ${OFFICE.longitude}) RETURNING id`;
    expect(row.id).toBeTruthy(); // absen tetap berhasil walau pencatatan log gagal total
  });
});
