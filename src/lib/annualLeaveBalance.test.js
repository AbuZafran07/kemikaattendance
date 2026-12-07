// Mengikuti pola isolated-temp-schema di mandatoryLateReason.test.js: menyalin DEFINISI
// fungsi yang SUDAH TERPASANG di database (pg_get_functiondef) ke skema pg_temp, lalu
// menjalankannya di transaksi yang selalu di-rollback. Karena itu test ini BARU BISA
// JALAN setelah migration 0019_annual_leave_balance_per_year.sql ter-apply ke database
// target (SUPABASE_DB_URL) — tidak bisa dijalankan dari sesi penulisan migrasi ini sendiri.
import { test, expect } from "bun:test";
import postgres from "postgres";

const employee = "00000000-0000-0000-0000-000000000001";
const admin = "00000000-0000-0000-0000-000000000002";

async function isolated(opts, check) {
  if (!process.env.SUPABASE_DB_URL) throw new Error("Database connection required");
  const {
    caller = employee,
    isAdmin = false,
    hr = false,
    serviceRole = false,
    joinDate = "2020-01-01",
    annualLeaveQuota = 12,
    overtimeHolidays = [],
    leavePolicyQuota = 12,
  } = opts;
  const sql = postgres(process.env.SUPABASE_DB_URL, { max: 1, prepare: false });
  try {
    await sql.begin(async (tx) => {
      await tx.unsafe(`
        DROP TABLE IF EXISTS pg_temp.config, pg_temp.system_settings, pg_temp.profiles, pg_temp.leave_requests, pg_temp.leave_balances, pg_temp.leave_request_allocations, pg_temp.attendance_notifications, pg_temp.approval_audit_logs CASCADE;
        CREATE TEMP TABLE config(admin boolean, hr boolean, service_role boolean) ON COMMIT DROP;
        INSERT INTO config VALUES (${isAdmin}, ${hr}, ${serviceRole});
        CREATE TEMP TABLE system_settings(key text, value jsonb) ON COMMIT DROP;
        INSERT INTO system_settings VALUES
          ('overtime_policy', '${JSON.stringify({ holidays: overtimeHolidays })}'::jsonb),
          ('leave_policy', '${JSON.stringify({ annual_leave_quota: leavePolicyQuota })}'::jsonb);
        CREATE TEMP TABLE profiles(id uuid PRIMARY KEY, status text DEFAULT 'Active', join_date date, annual_leave_quota integer, remaining_leave integer) ON COMMIT DROP;
        INSERT INTO profiles(id, join_date, annual_leave_quota, remaining_leave) VALUES ('${employee}', '${joinDate}', ${annualLeaveQuota}, ${annualLeaveQuota});
        INSERT INTO profiles(id, join_date, annual_leave_quota, remaining_leave) VALUES ('${admin}', '2018-01-01', 12, 12);
        CREATE TEMP TABLE leave_requests(
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
          leave_type text NOT NULL, start_date date NOT NULL, end_date date NOT NULL,
          total_days integer NOT NULL, reason text NOT NULL DEFAULT 'test',
          status text NOT NULL DEFAULT 'pending', approved_by uuid, approved_at timestamptz,
          rejection_reason text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
        ) ON COMMIT DROP;
        CREATE TEMP TABLE leave_balances(
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, year integer NOT NULL,
          quota integer NOT NULL DEFAULT 0, used integer NOT NULL DEFAULT 0, adjustment integer NOT NULL DEFAULT 0,
          expired boolean NOT NULL DEFAULT false, expired_remaining integer,
          created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE(user_id, year)
        ) ON COMMIT DROP;
        CREATE TEMP TABLE leave_request_allocations(
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), leave_request_id uuid NOT NULL, user_id uuid NOT NULL,
          year integer NOT NULL, days integer NOT NULL CHECK (days >= 0), created_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE(leave_request_id, year)
        ) ON COMMIT DROP;
        CREATE TEMP TABLE attendance_notifications(
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, notif_type text, title text, message text,
          related_id uuid, target_role text, is_read boolean DEFAULT false, event_key text, created_at timestamptz DEFAULT now(),
          UNIQUE(event_key)
        ) ON COMMIT DROP;
        CREATE TEMP TABLE approval_audit_logs(
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_type text, request_id uuid, action_type text,
          performed_by uuid, target_user_id uuid, details jsonb DEFAULT '{}'::jsonb, notes text, created_at timestamptz DEFAULT now()
        ) ON COMMIT DROP;
        CREATE OR REPLACE FUNCTION pg_temp.caller() RETURNS uuid LANGUAGE sql AS $$ SELECT '${caller}'::uuid $$;
        CREATE OR REPLACE FUNCTION pg_temp.caller_role() RETURNS text LANGUAGE sql AS $$ SELECT CASE WHEN (SELECT service_role FROM pg_temp.config) THEN 'service_role' ELSE 'authenticated' END $$;
        CREATE OR REPLACE FUNCTION pg_temp.has_role(uid uuid, r text) RETURNS boolean LANGUAGE sql AS 'SELECT CASE WHEN r = ''admin'' THEN admin ELSE hr END FROM pg_temp.config';
        CREATE OR REPLACE FUNCTION pg_temp.is_discipline_admin() RETURNS boolean LANGUAGE sql AS 'SELECT admin OR hr FROM pg_temp.config';
      `);
      for (const name of ["split_leave_days_by_year", "ensure_leave_balance", "sync_profile_leave", "adjust_leave_balance", "close_leave_year", "capture_manual_leave_balance_edit", "deduct_leave_balance", "refund_leave_balance_on_cancel", "block_leave_request_expired_year", "preview_leave_allocation", "send_leave_expiry_reminders"]) {
        const [fn] = await tx`SELECT pg_get_functiondef(oid) AS definition FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=${name}`;
        if (!fn) throw new Error(`Missing installed rule: ${name} (apply migration 0019 first)`);
        const definition = fn.definition
          .replace(/SECURITY DEFINER/g, "SECURITY INVOKER")
          .replace(/public\.(split_leave_days_by_year|ensure_leave_balance|sync_profile_leave|adjust_leave_balance|close_leave_year|capture_manual_leave_balance_edit|deduct_leave_balance|refund_leave_balance_on_cancel|block_leave_request_expired_year|preview_leave_allocation|send_leave_expiry_reminders|has_role|is_discipline_admin|leave_balances|leave_request_allocations|leave_requests\b|attendance_notifications|approval_audit_logs|profiles|system_settings|attendance_status)/g, "pg_temp.$1")
          .replace(/auth\.uid\(\)/g, "pg_temp.caller()")
          .replace(/auth\.role\(\)/g, "pg_temp.caller_role()")
          .replace(/::public\.app_role/g, "::text");
        await tx.unsafe(definition);
      }
      await tx.unsafe(`
        CREATE TRIGGER profile_leave_edit BEFORE UPDATE ON profiles FOR EACH ROW
          WHEN (NEW.annual_leave_quota IS DISTINCT FROM OLD.annual_leave_quota OR NEW.remaining_leave IS DISTINCT FROM OLD.remaining_leave)
          EXECUTE FUNCTION pg_temp.capture_manual_leave_balance_edit();
        CREATE TRIGGER deduct BEFORE INSERT OR UPDATE ON leave_requests FOR EACH ROW EXECUTE FUNCTION pg_temp.deduct_leave_balance();
      `);
      // Separate real trigger name so deduct's BEFORE semantics (AFTER in prod) don't matter for our
      // assertions below: in prod this is AFTER UPDATE; installed as BEFORE here only changes whether
      // NEW's final persisted row reflects the trigger's RETURN NEW, which we don't rely on - we only
      // assert on leave_balances/leave_request_allocations/profiles side effects either way.
      await tx.unsafe(`
        CREATE TRIGGER refund AFTER UPDATE OF status OR DELETE ON leave_requests FOR EACH ROW EXECUTE FUNCTION pg_temp.refund_leave_balance_on_cancel();
        CREATE TRIGGER block_expired BEFORE INSERT ON leave_requests FOR EACH ROW EXECUTE FUNCTION pg_temp.block_leave_request_expired_year();
      `);
      await check(tx);
    });
  } finally {
    await sql.end();
  }
}

// --- split_leave_days_by_year: pure day-splitting, matches calculateWorkingDays rules ---

test("split_leave_days_by_year: rentang dalam satu tahun, lewati akhir pekan", async () => {
  await isolated({}, async (tx) => {
    // Senin 2026-06-01 s.d. Jumat 2026-06-05 = 5 hari kerja, semua di 2026
    const rows = await tx`SELECT * FROM pg_temp.split_leave_days_by_year('2026-06-01', '2026-06-05') ORDER BY year`;
    expect(rows.length).toBe(1);
    expect(rows[0].year).toBe(2026);
    expect(rows[0].days).toBe(5);
  });
});

test("split_leave_days_by_year: lintas tahun terbagi dua baris, total = jumlah hari kerja", async () => {
  await isolated({}, async (tx) => {
    // Rabu 2026-12-30, Kamis 2026-12-31 (2026) lalu Jumat 2027-01-01 (libur tahun baru, dilewati jika terdaftar), Sabtu-Minggu dilewati, Senin 2027-01-04, Selasa 2027-01-05
    const rows = await tx`SELECT * FROM pg_temp.split_leave_days_by_year('2026-12-30', '2027-01-05') ORDER BY year`;
    const total = rows.reduce((s, r) => s + r.days, 0);
    const y2026 = rows.find((r) => r.year === 2026);
    const y2027 = rows.find((r) => r.year === 2027);
    expect(y2026.days).toBe(2); // Rabu, Kamis
    expect(y2027.days).toBe(3); // Jumat 1 Jan, Senin 4, Selasa 5 (tanpa daftar libur di test ini)
    expect(total).toBe(5);
  });
});

test("split_leave_days_by_year: tanggal libur nasional dilewati", async () => {
  await isolated({ overtimeHolidays: [{ date: "2027-01-01", name: "Tahun Baru" }] }, async (tx) => {
    const rows = await tx`SELECT * FROM pg_temp.split_leave_days_by_year('2026-12-30', '2027-01-05') ORDER BY year`;
    const y2027 = rows.find((r) => r.year === 2027);
    expect(y2027.days).toBe(2); // Senin 4, Selasa 5 saja (1 Jan dilewati sebagai libur)
  });
});

// --- ensure_leave_balance: tenure gate as of Jan 1 of target year ---

test("ensure_leave_balance: karyawan lama (tenure lebih dari 12 bulan) dapat quota penuh", async () => {
  await isolated({ joinDate: "2020-01-01", annualLeaveQuota: 12 }, async (tx) => {
    await tx`SELECT pg_temp.ensure_leave_balance(${employee}, 2026)`;
    const [row] = await tx`SELECT * FROM leave_balances WHERE user_id = ${employee} AND year = 2026`;
    expect(row.quota).toBe(12);
  });
});

test("ensure_leave_balance: karyawan baru (belum 12 bulan pada 1 Jan tahun itu) quota 0", async () => {
  await isolated({ joinDate: "2026-08-01", annualLeaveQuota: 0 }, async (tx) => {
    await tx`SELECT pg_temp.ensure_leave_balance(${employee}, 2027)`; // tenure ~5 bulan pada 1 Jan 2027
    const [row] = await tx`SELECT * FROM leave_balances WHERE user_id = ${employee} AND year = 2027`;
    expect(row.quota).toBe(0);
  });
});

test("ensure_leave_balance: idempotent, tidak menimpa baris yang sudah ada", async () => {
  await isolated({}, async (tx) => {
    await tx`SELECT pg_temp.ensure_leave_balance(${employee}, 2026)`;
    await tx`UPDATE leave_balances SET used = 3 WHERE user_id = ${employee} AND year = 2026`;
    await tx`SELECT pg_temp.ensure_leave_balance(${employee}, 2026)`; // panggil lagi
    const [row] = await tx`SELECT used FROM leave_balances WHERE user_id = ${employee} AND year = 2026`;
    expect(row.used).toBe(3); // tidak direset
  });
});

// --- deduct_leave_balance (via trigger terpasang BEFORE untuk test ini): potong & tolak ---

test("cuti_tahunan disetujui dalam satu tahun: used bertambah, profiles.remaining_leave tersinkron", async () => {
  await isolated({ annualLeaveQuota: 12 }, async (tx) => {
    const [lr] = await tx`INSERT INTO leave_requests(user_id, leave_type, start_date, end_date, total_days, status)
      VALUES (${employee}, 'cuti_tahunan', '2026-06-01', '2026-06-05', 5, 'pending') RETURNING id`;
    await tx`UPDATE leave_requests SET status = 'approved' WHERE id = ${lr.id}`;
    const [bal] = await tx`SELECT used FROM leave_balances WHERE user_id = ${employee} AND year = 2026`;
    expect(bal.used).toBe(5);
    const [prof] = await tx`SELECT remaining_leave FROM profiles WHERE id = ${employee}`;
    expect(prof.remaining_leave).toBe(7);
  });
});

test("cuti lintas tahun disetujui: alokasi terbagi dua tahun, total sama dengan total_days", async () => {
  await isolated({ annualLeaveQuota: 12 }, async (tx) => {
    const [lr] = await tx`INSERT INTO leave_requests(user_id, leave_type, start_date, end_date, total_days, status)
      VALUES (${employee}, 'cuti_tahunan', '2026-12-30', '2027-01-05', 5, 'pending') RETURNING id`;
    await tx`UPDATE leave_requests SET status = 'approved' WHERE id = ${lr.id}`;
    const allocs = await tx`SELECT year, days FROM leave_request_allocations WHERE leave_request_id = ${lr.id} ORDER BY year`;
    const total = allocs.reduce((s, a) => s + a.days, 0);
    expect(total).toBe(5);
    expect(allocs.find((a) => a.year === 2026).days).toBe(2);
    expect(allocs.find((a) => a.year === 2027).days).toBe(3);
  });
});

test("saldo tahun berikutnya tidak cukup: persetujuan ditolak, tidak ada perubahan data", async () => {
  await isolated({ annualLeaveQuota: 12 }, async (tx) => {
    // Habiskan dulu quota 2027 via adjustment negatif besar supaya pasti tidak cukup
    await tx`SELECT pg_temp.ensure_leave_balance(${employee}, 2027)`;
    await tx`UPDATE leave_balances SET adjustment = -12 WHERE user_id = ${employee} AND year = 2027`; // sisa 2027 = 0
    const [lr] = await tx`INSERT INTO leave_requests(user_id, leave_type, start_date, end_date, total_days, status)
      VALUES (${employee}, 'cuti_tahunan', '2027-01-04', '2027-01-08', 5, 'pending') RETURNING id`;
    await expect(tx`UPDATE leave_requests SET status = 'approved' WHERE id = ${lr.id}`).rejects.toThrow("SALDO_CUTI_TIDAK_CUKUP_2027");
    const [lrAfter] = await tx`SELECT status FROM leave_requests WHERE id = ${lr.id}`;
    expect(lrAfter.status).toBe("pending"); // tidak berubah
    const allocs = await tx`SELECT * FROM leave_request_allocations WHERE leave_request_id = ${lr.id}`;
    expect(allocs.length).toBe(0); // tidak ada alokasi yang tersimpan
  });
});

test("izin/sakit/izin_khusus tidak memotong saldo cuti tahunan", async () => {
  await isolated({ annualLeaveQuota: 12 }, async (tx) => {
    const [lr] = await tx`INSERT INTO leave_requests(user_id, leave_type, start_date, end_date, total_days, status)
      VALUES (${employee}, 'izin', '2026-06-01', '2026-06-05', 5, 'pending') RETURNING id`;
    await tx`UPDATE leave_requests SET status = 'approved' WHERE id = ${lr.id}`;
    const bal = await tx`SELECT * FROM leave_balances WHERE user_id = ${employee} AND year = 2026`;
    expect(bal.length).toBe(0); // tidak pernah dibuat/disentuh untuk jenis selain cuti_tahunan
  });
});

test("deduct_leave_balance berlaku sama meski yang menjalankan UPDATE approve adalah admin (approve_leave_request selalu admin-only)", async () => {
  await isolated({ caller: admin, isAdmin: true, annualLeaveQuota: 0 }, async (tx) => {
    // Karyawan baru tanpa quota; admin tetap tidak boleh meloloskan potongan tanpa saldo
    // lewat jalur approve biasa - tidak ada bypass admin di deduct_leave_balance karena
    // SEMUA approval memang dilakukan admin (approve_leave_request mengecek admin sendiri).
    const [lr] = await tx`INSERT INTO leave_requests(user_id, leave_type, start_date, end_date, total_days, status)
      VALUES (${employee}, 'cuti_tahunan', '2026-06-01', '2026-06-05', 5, 'pending') RETURNING id`;
    await expect(tx`UPDATE leave_requests SET status = 'approved' WHERE id = ${lr.id}`).rejects.toThrow("SALDO_CUTI_TIDAK_CUKUP_2026");
  });
});

// --- refund on reject/delete ---

test("approved dihapus: used dikembalikan, alokasi terhapus, profil tersinkron", async () => {
  await isolated({ annualLeaveQuota: 12 }, async (tx) => {
    const [lr] = await tx`INSERT INTO leave_requests(user_id, leave_type, start_date, end_date, total_days, status)
      VALUES (${employee}, 'cuti_tahunan', '2026-06-01', '2026-06-05', 5, 'pending') RETURNING id`;
    await tx`UPDATE leave_requests SET status = 'approved' WHERE id = ${lr.id}`;
    await tx`DELETE FROM leave_requests WHERE id = ${lr.id}`;
    const [bal] = await tx`SELECT used FROM leave_balances WHERE user_id = ${employee} AND year = 2026`;
    expect(bal.used).toBe(0);
    const allocs = await tx`SELECT * FROM leave_request_allocations WHERE leave_request_id = ${lr.id}`;
    expect(allocs.length).toBe(0);
    const [prof] = await tx`SELECT remaining_leave FROM profiles WHERE id = ${employee}`;
    expect(prof.remaining_leave).toBe(12);
  });
});

// --- expired year blocks new submissions and approvals ---

test("tahun yang sudah expired menolak pengajuan baru saat submit", async () => {
  await isolated({ annualLeaveQuota: 12 }, async (tx) => {
    await tx`SELECT pg_temp.ensure_leave_balance(${employee}, 2026)`;
    await tx`UPDATE leave_balances SET expired = true WHERE user_id = ${employee} AND year = 2026`;
    await expect(
      tx`INSERT INTO leave_requests(user_id, leave_type, start_date, end_date, total_days, status)
        VALUES (${employee}, 'cuti_tahunan', '2026-06-01', '2026-06-05', 5, 'pending')`
    ).rejects.toThrow("SALDO_CUTI_TAHUN_SUDAH_TUTUP_2026");
  });
});

// --- manual edit interception (BulkUpdateEmployeesDialog-style raw profile UPDATE) ---

test("edit manual remaining_leave langsung di profiles tercatat sebagai adjustment, bukan menimpa mentah", async () => {
  await isolated({ annualLeaveQuota: 12 }, async (tx) => {
    await tx`SELECT pg_temp.ensure_leave_balance(${employee}, 2026)`;
    await tx`UPDATE profiles SET remaining_leave = 20 WHERE id = ${employee}`; // HR menambah 8 hari manual
    const [bal] = await tx`SELECT adjustment FROM leave_balances WHERE user_id = ${employee} AND year = 2026`;
    expect(bal.adjustment).toBe(8);
    const [prof] = await tx`SELECT remaining_leave FROM profiles WHERE id = ${employee}`;
    expect(prof.remaining_leave).toBe(20);
  });
});

test("aktivasi quota bersamaan (quota & remaining_leave diset sekaligus ke nilai sama) tidak dihitung ganda", async () => {
  await isolated({ annualLeaveQuota: 0 }, async (tx) => {
    await tx`UPDATE profiles SET annual_leave_quota = 12, remaining_leave = 12 WHERE id = ${employee}`;
    const [bal] = await tx`SELECT quota, adjustment FROM leave_balances WHERE user_id = ${employee} AND year = 2026`;
    expect(bal.quota).toBe(12);
    expect(bal.adjustment).toBe(0); // tidak ada adjustment ganda
    const [prof] = await tx`SELECT remaining_leave FROM profiles WHERE id = ${employee}`;
    expect(prof.remaining_leave).toBe(12);
  });
});

// --- adjust_leave_balance RPC ---

test("adjust_leave_balance: admin bisa koreksi dengan alasan, tercatat di approval_audit_logs", async () => {
  await isolated({ caller: admin, isAdmin: true, annualLeaveQuota: 12 }, async (tx) => {
    await tx`SELECT pg_temp.ensure_leave_balance(${employee}, 2026)`;
    await tx`SELECT pg_temp.adjust_leave_balance(${employee}, 2026, -2, 'Koreksi kesalahan input awal')`;
    const [bal] = await tx`SELECT adjustment FROM leave_balances WHERE user_id = ${employee} AND year = 2026`;
    expect(bal.adjustment).toBe(-2);
    const [log] = await tx`SELECT * FROM approval_audit_logs WHERE request_type = 'leave_balance_adjustment' AND target_user_id = ${employee}`;
    expect(log.notes).toBe("Koreksi kesalahan input awal");
  });
});

test("adjust_leave_balance: wajib alasan, non-admin ditolak", async () => {
  await isolated({ annualLeaveQuota: 12 }, async (tx) => {
    await expect(tx`SELECT pg_temp.adjust_leave_balance(${employee}, 2026, -2, '')`).rejects.toThrow();
    await expect(tx`SELECT pg_temp.adjust_leave_balance(${employee}, 2026, -2, 'alasan valid')`).rejects.toThrow("Administrator required");
  });
});

// --- close_leave_year: idempotent, creates next year, preserves already-approved next-year leave ---

test("close_leave_year: menutup tahun, membuat baris tahun berikutnya, aman dijalankan dua kali", async () => {
  await isolated({ caller: admin, isAdmin: true, serviceRole: true, annualLeaveQuota: 12 }, async (tx) => {
    await tx`SELECT pg_temp.ensure_leave_balance(${employee}, 2026)`;
    await tx`UPDATE leave_balances SET used = 5 WHERE user_id = ${employee} AND year = 2026`; // sisa 7
    await tx`SELECT pg_temp.close_leave_year(2026)`;
    const [bal2026] = await tx`SELECT expired, expired_remaining FROM leave_balances WHERE user_id = ${employee} AND year = 2026`;
    expect(bal2026.expired).toBe(true);
    expect(bal2026.expired_remaining).toBe(7);
    const [bal2027] = await tx`SELECT quota FROM leave_balances WHERE user_id = ${employee} AND year = 2027`;
    expect(bal2027.quota).toBe(12);
    const [prof] = await tx`SELECT remaining_leave FROM profiles WHERE id = ${employee}`;
    expect(prof.remaining_leave).toBe(12); // menunjukkan tahun baru

    await tx`SELECT pg_temp.close_leave_year(2026)`; // jalankan lagi
    const [bal2026Again] = await tx`SELECT expired_remaining FROM leave_balances WHERE user_id = ${employee} AND year = 2026`;
    expect(bal2026Again.expired_remaining).toBe(7); // tidak berubah
  });
});

test("close_leave_year: cuti tahun berikutnya yang sudah approved sebelumnya tidak berubah", async () => {
  // caller=admin dipakai untuk seluruh harness (termasuk saat "mengeksekusi" approve di
  // bawah) karena deduct_leave_balance tidak mensyaratkan auth.uid() = leave_requests.user_id
  // (tidak seperti trigger jam masuk/pulang) - yang diuji di sini murni perilaku
  // close_leave_year terhadap baris tahun berikutnya yang sudah ter-used lebih dulu.
  await isolated({ caller: admin, isAdmin: true, serviceRole: true, annualLeaveQuota: 12 }, async (tx) => {
    const [lr] = await tx`INSERT INTO leave_requests(user_id, leave_type, start_date, end_date, total_days, status)
      VALUES (${employee}, 'cuti_tahunan', '2027-01-04', '2027-01-08', 5, 'pending') RETURNING id`;
    await tx`UPDATE leave_requests SET status = 'approved' WHERE id = ${lr.id}`;
    const [bal2027Before] = await tx`SELECT used FROM leave_balances WHERE user_id = ${employee} AND year = 2027`;
    expect(bal2027Before.used).toBe(5);

    await tx`SELECT pg_temp.close_leave_year(2026)`; // ensure_leave_balance(2027) harus no-op karena baris sudah ada
    const [bal2027After] = await tx`SELECT used, quota FROM leave_balances WHERE user_id = ${employee} AND year = 2027`;
    expect(bal2027After.used).toBe(5); // tidak berubah
    expect(bal2027After.quota).toBe(12); // tidak ditimpa ulang
  });
});

// --- preview_leave_allocation ---

test("preview_leave_allocation: menampilkan rincian per tahun dan status cukup/tidak", async () => {
  await isolated({ annualLeaveQuota: 12 }, async (tx) => {
    const [row] = await tx`SELECT pg_temp.preview_leave_allocation('2026-12-30', '2027-01-05') AS preview`;
    const breakdown = row.preview.breakdown;
    expect(breakdown.length).toBe(2);
    const y2026 = breakdown.find((b) => b.year === 2026);
    const y2027 = breakdown.find((b) => b.year === 2027);
    expect(y2026.sufficient).toBe(true);
    expect(y2027.sufficient).toBe(true);
  });
});
