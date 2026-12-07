-- Saldo cuti per tahun: sisa hangus 31 Des, cuti bertanggal tahun berikutnya memakai
-- jatah tahun tersebut (ditentukan oleh TANGGAL CUTI, bukan tanggal pengajuan/persetujuan).
-- profiles.remaining_leave/annual_leave_quota TETAP ADA sebagai cermin tahun berjalan,
-- supaya layar lama yang membacanya tidak perlu diubah.

-- A1. Satu baris per karyawan per tahun.
CREATE TABLE IF NOT EXISTS public.leave_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  year integer NOT NULL,
  quota integer NOT NULL DEFAULT 0,
  used integer NOT NULL DEFAULT 0,
  adjustment integer NOT NULL DEFAULT 0,
  expired boolean NOT NULL DEFAULT false,
  expired_remaining integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, year)
);
ALTER TABLE public.leave_balances ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Employees view own leave_balances" ON public.leave_balances;
CREATE POLICY "Employees view own leave_balances" ON public.leave_balances FOR SELECT TO authenticated
  USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Admin HR view all leave_balances" ON public.leave_balances;
CREATE POLICY "Admin HR view all leave_balances" ON public.leave_balances FOR SELECT TO authenticated
  USING (public.is_discipline_admin());
DROP POLICY IF EXISTS "Admin HR update leave_balances" ON public.leave_balances;
CREATE POLICY "Admin HR update leave_balances" ON public.leave_balances FOR UPDATE TO authenticated
  USING (public.is_discipline_admin()) WITH CHECK (public.is_discipline_admin());
-- Tidak ada INSERT/DELETE langsung untuk siapa pun; semua lewat fungsi SECURITY DEFINER di bawah.

-- A2. Alokasi hari per tahun untuk tiap pengajuan yang melintasi pergantian tahun.
CREATE TABLE IF NOT EXISTS public.leave_request_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  leave_request_id uuid NOT NULL REFERENCES public.leave_requests(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  year integer NOT NULL,
  days integer NOT NULL CHECK (days >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (leave_request_id, year)
);
ALTER TABLE public.leave_request_allocations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Employees view own leave_request_allocations" ON public.leave_request_allocations;
CREATE POLICY "Employees view own leave_request_allocations" ON public.leave_request_allocations FOR SELECT TO authenticated
  USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Admin HR view all leave_request_allocations" ON public.leave_request_allocations;
CREATE POLICY "Admin HR view all leave_request_allocations" ON public.leave_request_allocations FOR SELECT TO authenticated
  USING (public.is_discipline_admin());

-- Notifikasi pengingat hangus: kolom event_key baru untuk mencegah duplikat (pola yang
-- sama dipakai pengingat lain di aplikasi ini), dan tambahkan 'leave_expiry_reminder' ke
-- daftar notif_type yang diizinkan tanpa menebak nama constraint lama.
ALTER TABLE public.attendance_notifications ADD COLUMN IF NOT EXISTS event_key text;
CREATE UNIQUE INDEX IF NOT EXISTS attendance_notifications_event_key_key ON public.attendance_notifications(event_key) WHERE event_key IS NOT NULL;
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'attendance_notifications' AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%notif_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.attendance_notifications DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.attendance_notifications ADD CONSTRAINT attendance_notifications_notif_type_check CHECK (notif_type IN (
  'late_reason_pending','monthly_violation_progress','sp1_issued','sp2_issued',
  'lock_warning','account_locked','account_unlocked','rolling_3month_warning','unlock_letter_submitted',
  'unlock_letter_approved','unlock_letter_rejected','warning_corrected','late_reason_approved',
  'late_reason_rejected','late_reason_reminder','violation_recorded',
  'leave_expiry_reminder'
));

-- Helper murni: membagi rentang tanggal cuti per tahun kalender, memakai ATURAN HARI
-- YANG SAMA dengan calculateWorkingDays() di LeaveRequest.tsx (lewati Sabtu/Minggu dan
-- tanggal di system_settings.overtime_policy.holidays), supaya jumlah days per tahun
-- selalu sama dengan total_days yang sudah disimpan untuk pengajuan non-lintas-tahun,
-- dan menjumlah tepat ke total_days untuk pengajuan lintas tahun.
CREATE OR REPLACE FUNCTION public.split_leave_days_by_year(p_start date, p_end date)
RETURNS TABLE(year integer, days integer) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE holidays jsonb; d date; dow integer; counts jsonb := '{}'::jsonb; k text;
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR p_end < p_start THEN
    RETURN;
  END IF;
  SELECT COALESCE(value->'holidays', '[]'::jsonb) INTO holidays FROM public.system_settings WHERE key = 'overtime_policy';
  d := p_start;
  WHILE d <= p_end LOOP
    dow := extract(dow FROM d)::integer;
    IF dow <> 0 AND dow <> 6 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(holidays, '[]'::jsonb)) h WHERE h->>'date' = d::text) THEN
      k := extract(year FROM d)::text;
      counts := jsonb_set(counts, ARRAY[k], to_jsonb(COALESCE((counts->>k)::integer, 0) + 1));
    END IF;
    d := d + 1;
  END LOOP;
  RETURN QUERY SELECT (t.key)::integer, (t.value)::integer FROM jsonb_each_text(counts) AS t(key, value) ORDER BY 1;
END; $$;
REVOKE ALL ON FUNCTION public.split_leave_days_by_year(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.split_leave_days_by_year(date, date) TO authenticated, service_role;

-- A3. Membuat baris leave_balances kalau belum ada. Idempotent. Kuota mengikuti
-- profiles.annual_leave_quota, atau default kebijakan (system_settings.leave_policy,
-- fallback 12, SAMA dengan defaultQuota di Dashboard.tsx), HANYA jika karyawan sudah
-- memenuhi masa kerja minimum (12 bulan, rumus days/30.44 SAMA dengan Dashboard.tsx)
-- pada 1 Januari tahun tersebut; kalau belum, quota = 0.
CREATE OR REPLACE FUNCTION public.ensure_leave_balance(p_user_id uuid, p_year integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE prof record; policy jsonb; default_quota integer; tenure_months numeric; quota_val integer;
BEGIN
  IF EXISTS (SELECT 1 FROM public.leave_balances WHERE user_id = p_user_id AND year = p_year) THEN
    RETURN;
  END IF;
  SELECT join_date, annual_leave_quota INTO prof FROM public.profiles WHERE id = p_user_id;
  SELECT value INTO policy FROM public.system_settings WHERE key = 'leave_policy';
  default_quota := COALESCE((policy->>'annual_leave_quota')::integer, 12);
  IF prof.join_date IS NULL THEN
    quota_val := 0;
  ELSE
    tenure_months := ((p_year || '-01-01')::date - prof.join_date) / 30.44;
    IF tenure_months >= 12 THEN
      quota_val := COALESCE(NULLIF(prof.annual_leave_quota, 0), default_quota);
    ELSE
      quota_val := 0;
    END IF;
  END IF;
  INSERT INTO public.leave_balances(user_id, year, quota, used, adjustment)
  VALUES (p_user_id, p_year, quota_val, 0, 0)
  ON CONFLICT (user_id, year) DO NOTHING;
END; $$;
REVOKE ALL ON FUNCTION public.ensure_leave_balance(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_leave_balance(uuid, integer) TO authenticated, service_role;

-- A6. profiles.remaining_leave/annual_leave_quota = cermin tahun berjalan (WIB).
-- Dipanggil setelah setiap perubahan leave_balances. Memakai GUC sesi
-- kemika.syncing_profile_leave supaya trigger penangkap-edit-manual di bawah tidak
-- salah mengira tulisan sinkronisasi ini sebagai edit manual baru (mencegah double-count).
CREATE OR REPLACE FUNCTION public.sync_profile_leave(p_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE y integer; bal record;
BEGIN
  y := extract(year FROM (now() AT TIME ZONE 'Asia/Jakarta'))::integer;
  PERFORM public.ensure_leave_balance(p_user_id, y);
  SELECT quota, adjustment, used INTO bal FROM public.leave_balances WHERE user_id = p_user_id AND year = y;
  IF bal IS NULL THEN RETURN; END IF;
  PERFORM set_config('kemika.syncing_profile_leave', 'true', true);
  UPDATE public.profiles SET annual_leave_quota = bal.quota, remaining_leave = (bal.quota + bal.adjustment - bal.used)
  WHERE id = p_user_id;
  PERFORM set_config('kemika.syncing_profile_leave', 'false', true);
END; $$;
REVOKE ALL ON FUNCTION public.sync_profile_leave(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_profile_leave(uuid) TO service_role;

-- Koreksi manual saldo oleh admin (dipakai tombol koreksi di halaman data karyawan).
-- Wajib alasan, tercatat di approval_audit_logs yang sudah ada.
CREATE OR REPLACE FUNCTION public.adjust_leave_balance(p_user_id uuid, p_year integer, p_delta integer, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid(); before_val record;
BEGIN
  IF actor IS NULL OR NOT public.has_role(actor, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Administrator required';
  END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'Alasan koreksi wajib diisi';
  END IF;
  IF length(p_reason) > 1000 THEN RAISE EXCEPTION 'Alasan maksimal 1000 karakter'; END IF;
  PERFORM public.ensure_leave_balance(p_user_id, p_year);
  SELECT quota, adjustment, used, expired INTO before_val FROM public.leave_balances WHERE user_id = p_user_id AND year = p_year;
  IF before_val.expired THEN RAISE EXCEPTION 'Tahun % sudah ditutup dan tidak bisa dikoreksi dari sini', p_year; END IF;
  UPDATE public.leave_balances SET adjustment = adjustment + p_delta, updated_at = now()
  WHERE user_id = p_user_id AND year = p_year;
  INSERT INTO public.approval_audit_logs(request_type, request_id, action_type, performed_by, target_user_id, details, notes)
  VALUES ('leave_balance_adjustment', gen_random_uuid(), 'adjust', actor, p_user_id,
    jsonb_build_object('year', p_year, 'delta', p_delta,
      'adjustment_before', before_val.adjustment, 'adjustment_after', before_val.adjustment + p_delta),
    regexp_replace(p_reason, E'[\\x00-\\x1F\\x7F]', '', 'g'));
  PERFORM public.sync_profile_leave(p_user_id);
END; $$;
REVOKE ALL ON FUNCTION public.adjust_leave_balance(uuid, integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_leave_balance(uuid, integer, integer, text) TO authenticated;

-- D. Penutupan tahun otomatis. Idempotent (aman dijalankan dua kali). Dipanggil oleh
-- cron (service_role) dan oleh tombol manual admin (lihat GRANT di bawah).
CREATE OR REPLACE FUNCTION public.close_leave_year(p_year integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record;
BEGIN
  IF auth.role() <> 'service_role' AND NOT (auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::public.app_role)) THEN
    RAISE EXCEPTION 'Administrator atau service_role diperlukan';
  END IF;

  UPDATE public.leave_balances
  SET expired = true, expired_remaining = GREATEST(quota + adjustment - used, 0), updated_at = now()
  WHERE year = p_year AND NOT expired;

  FOR r IN SELECT id FROM public.profiles WHERE status = 'Active' LOOP
    PERFORM public.ensure_leave_balance(r.id, p_year + 1);
    PERFORM public.sync_profile_leave(r.id);
  END LOOP;
END; $$;
REVOKE ALL ON FUNCTION public.close_leave_year(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_leave_year(integer) TO authenticated, service_role;

-- A6 (lanjutan). Tangkap edit manual langsung ke profiles.remaining_leave/
-- annual_leave_quota (mis. BulkUpdateEmployeesDialog) dan ubah jadi adjustment/quota di
-- leave_balances tahun berjalan, bukan menimpa nilai mentah tanpa jejak. Saat
-- annual_leave_quota ikut berubah pada UPDATE yang sama, perubahan itu diperlakukan
-- sebagai pengaturan quota murni (remaining_leave lalu dihitung ulang secara alami dari
-- quota baru) — ini menghindari penghitungan ganda saat Dashboard.tsx mengaktifkan cuti
-- karyawan baru dengan menyetel kedua kolom sekaligus ke nilai yang sama.
CREATE OR REPLACE FUNCTION public.capture_manual_leave_balance_edit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE y integer;
BEGIN
  IF current_setting('kemika.syncing_profile_leave', true) = 'true' THEN
    RETURN NEW;
  END IF;
  y := extract(year FROM (now() AT TIME ZONE 'Asia/Jakarta'))::integer;
  PERFORM public.ensure_leave_balance(NEW.id, y);
  IF NEW.annual_leave_quota IS DISTINCT FROM OLD.annual_leave_quota THEN
    UPDATE public.leave_balances SET quota = COALESCE(NEW.annual_leave_quota, 0), updated_at = now()
    WHERE user_id = NEW.id AND year = y;
  ELSIF NEW.remaining_leave IS DISTINCT FROM OLD.remaining_leave THEN
    UPDATE public.leave_balances
    SET adjustment = adjustment + (COALESCE(NEW.remaining_leave, 0) - COALESCE(OLD.remaining_leave, 0)), updated_at = now()
    WHERE user_id = NEW.id AND year = y;
  END IF;
  PERFORM set_config('kemika.syncing_profile_leave', 'true', true);
  SELECT quota, (quota + adjustment - used) INTO NEW.annual_leave_quota, NEW.remaining_leave
  FROM public.leave_balances WHERE user_id = NEW.id AND year = y;
  PERFORM set_config('kemika.syncing_profile_leave', 'false', true);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW; -- pencatatan saldo tidak pernah menggagalkan update profil lain
END; $$;
REVOKE ALL ON FUNCTION public.capture_manual_leave_balance_edit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_capture_manual_leave_balance_edit ON public.profiles;
CREATE TRIGGER trg_capture_manual_leave_balance_edit
BEFORE UPDATE ON public.profiles
FOR EACH ROW
WHEN (NEW.annual_leave_quota IS DISTINCT FROM OLD.annual_leave_quota OR NEW.remaining_leave IS DISTINCT FROM OLD.remaining_leave)
EXECUTE FUNCTION public.capture_manual_leave_balance_edit();

-- A4. Ganti trigger pemotongan: syarat sama (pending->approved, cuti_tahunan), tapi kini
-- membagi hari per tahun, menolak jika saldo tahun manapun yang terdampak tidak cukup
-- atau tahunnya sudah expired, lalu menyinkronkan profiles.remaining_leave.
CREATE OR REPLACE FUNCTION public.deduct_leave_balance()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record; is_expired boolean; avail integer;
BEGIN
  IF NEW.status = 'approved' AND OLD.status = 'pending' AND NEW.leave_type = 'cuti_tahunan' THEN
    FOR r IN SELECT * FROM public.split_leave_days_by_year(NEW.start_date, NEW.end_date) LOOP
      PERFORM public.ensure_leave_balance(NEW.user_id, r.year);
      SELECT expired, (quota + adjustment - used) INTO is_expired, avail
      FROM public.leave_balances WHERE user_id = NEW.user_id AND year = r.year;
      IF is_expired THEN
        RAISE EXCEPTION 'SALDO_CUTI_TAHUN_SUDAH_TUTUP_%', r.year;
      END IF;
      IF avail < r.days THEN
        RAISE EXCEPTION 'SALDO_CUTI_TIDAK_CUKUP_%_SISA_%', r.year, avail;
      END IF;
      INSERT INTO public.leave_request_allocations(leave_request_id, user_id, year, days)
      VALUES (NEW.id, NEW.user_id, r.year, r.days)
      ON CONFLICT (leave_request_id, year) DO UPDATE SET days = EXCLUDED.days;
      UPDATE public.leave_balances SET used = used + r.days, updated_at = now()
      WHERE user_id = NEW.user_id AND year = r.year;
    END LOOP;
    PERFORM public.sync_profile_leave(NEW.user_id);
  END IF;
  RETURN NEW;
END;
$$;

-- A5. Pengembalian saldo kalau approved -> rejected (koreksi HR, jalur ini belum ada di
-- UI sekarang - lihat laporan) atau baris approved dihapus langsung.
CREATE OR REPLACE FUNCTION public.refund_leave_balance_on_cancel()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record; old_row public.leave_requests;
BEGIN
  old_row := OLD;
  IF old_row.status = 'approved' AND old_row.leave_type = 'cuti_tahunan'
     AND (TG_OP = 'DELETE' OR NEW.status = 'rejected') THEN
    FOR r IN SELECT * FROM public.leave_request_allocations WHERE leave_request_id = old_row.id LOOP
      UPDATE public.leave_balances SET used = GREATEST(0, used - r.days), updated_at = now()
      WHERE user_id = r.user_id AND year = r.year;
    END LOOP;
    DELETE FROM public.leave_request_allocations WHERE leave_request_id = old_row.id;
    PERFORM public.sync_profile_leave(old_row.user_id);
  END IF;
  RETURN COALESCE(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
  RETURN COALESCE(NEW, OLD);
END; $$;
REVOKE ALL ON FUNCTION public.refund_leave_balance_on_cancel() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_refund_leave_on_reject_or_delete ON public.leave_requests;
CREATE TRIGGER trg_refund_leave_on_reject_or_delete
AFTER UPDATE OF status OR DELETE ON public.leave_requests
FOR EACH ROW EXECUTE FUNCTION public.refund_leave_balance_on_cancel();

-- Tolak pengajuan BARU (masih pending) bertanggal di tahun yang sudah ditutup, supaya
-- tidak perlu menunggu sampai tahap persetujuan untuk tahu itu ditolak.
CREATE OR REPLACE FUNCTION public.block_leave_request_expired_year()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record;
BEGIN
  IF NEW.leave_type = 'cuti_tahunan' THEN
    FOR r IN SELECT * FROM public.split_leave_days_by_year(NEW.start_date, NEW.end_date) LOOP
      IF EXISTS (SELECT 1 FROM public.leave_balances WHERE user_id = NEW.user_id AND year = r.year AND expired) THEN
        RAISE EXCEPTION 'SALDO_CUTI_TAHUN_SUDAH_TUTUP_%', r.year;
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.block_leave_request_expired_year() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_block_leave_request_expired_year ON public.leave_requests;
CREATE TRIGGER trg_block_leave_request_expired_year
BEFORE INSERT ON public.leave_requests
FOR EACH ROW EXECUTE FUNCTION public.block_leave_request_expired_year();

-- B1. Pratinjau saldo per tahun untuk form pengajuan, dipanggil client SEBELUM submit.
CREATE OR REPLACE FUNCTION public.preview_leave_allocation(p_start date, p_end date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid(); r record; results jsonb := '[]'::jsonb; avail integer; is_expired boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  FOR r IN SELECT * FROM public.split_leave_days_by_year(p_start, p_end) ORDER BY year LOOP
    PERFORM public.ensure_leave_balance(actor, r.year);
    SELECT (quota + adjustment - used), expired INTO avail, is_expired
    FROM public.leave_balances WHERE user_id = actor AND year = r.year;
    results := results || jsonb_build_object(
      'year', r.year, 'days', r.days, 'available', COALESCE(avail, 0), 'expired', COALESCE(is_expired, false),
      'sufficient', (NOT COALESCE(is_expired, false)) AND COALESCE(avail, 0) >= r.days
    );
  END LOOP;
  RETURN jsonb_build_object('breakdown', results);
END; $$;
REVOKE ALL ON FUNCTION public.preview_leave_allocation(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_leave_allocation(date, date) TO authenticated;

-- C. Pengingat sebelum hangus, dipanggil dari cron harian yang sudah ada (lihat laporan).
-- Hanya benar-benar mengirim pada tanggal 1 & 15 Desember WIB; aman dipanggil di hari
-- lain (langsung return 0) sehingga bisa ditumpangkan ke cron harian tanpa jadwal baru.
CREATE OR REPLACE FUNCTION public.send_leave_expiry_reminders()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE wib_now timestamp; y integer; r record; total integer := 0;
BEGIN
  IF auth.role() <> 'service_role' AND auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  wib_now := now() AT TIME ZONE 'Asia/Jakarta';
  IF extract(month FROM wib_now)::integer <> 12 OR extract(day FROM wib_now)::integer NOT IN (1, 15) THEN
    RETURN 0;
  END IF;
  y := extract(year FROM wib_now)::integer;
  FOR r IN
    SELECT lb.user_id, (lb.quota + lb.adjustment - lb.used) AS remaining
    FROM public.leave_balances lb
    JOIN public.profiles p ON p.id = lb.user_id AND p.status = 'Active'
    WHERE lb.year = y AND NOT lb.expired AND (lb.quota + lb.adjustment - lb.used) > 0
  LOOP
    INSERT INTO public.attendance_notifications(user_id, notif_type, title, message, target_role, event_key)
    VALUES (
      r.user_id, 'leave_expiry_reminder', 'Sisa Cuti Akan Hangus',
      format('Sisa cuti Anda %s hari akan hangus pada 31 Desember %s.', r.remaining, y),
      'employee',
      format('leave_expiry_%s_%s_%s', r.user_id, y, extract(day FROM wib_now)::integer)
    )
    ON CONFLICT (event_key) WHERE event_key IS NOT NULL DO NOTHING;
    total := total + 1;
  END LOOP;
  RETURN total;
END; $$;
REVOKE ALL ON FUNCTION public.send_leave_expiry_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_leave_expiry_reminders() TO service_role;

-- A7. Backfill awal (tidak mengubah remaining_leave/annual_leave_quota siapa pun).
DO $$
DECLARE p record; cur_year integer; used_val integer; adj_val integer;
BEGIN
  cur_year := extract(year FROM (now() AT TIME ZONE 'Asia/Jakarta'))::integer;
  FOR p IN SELECT id, annual_leave_quota, remaining_leave FROM public.profiles
           WHERE annual_leave_quota IS NOT NULL OR remaining_leave IS NOT NULL LOOP
    used_val := GREATEST(COALESCE(p.annual_leave_quota, 0) - COALESCE(p.remaining_leave, 0), 0);
    adj_val := 0;
    IF COALESCE(p.remaining_leave, 0) > COALESCE(p.annual_leave_quota, 0) THEN
      adj_val := p.remaining_leave - p.annual_leave_quota;
      used_val := 0;
    END IF;
    INSERT INTO public.leave_balances(user_id, year, quota, used, adjustment)
    VALUES (p.id, cur_year, COALESCE(p.annual_leave_quota, 0), used_val, adj_val)
    ON CONFLICT (user_id, year) DO NOTHING;
  END LOOP;

  -- Catat (tanpa memotong saldo lagi) alokasi per tahun untuk pengajuan cuti_tahunan
  -- approved yang sudah ada, supaya riwayat konsisten dengan skema baru.
  INSERT INTO public.leave_request_allocations (leave_request_id, user_id, year, days)
  SELECT lr.id, lr.user_id, s.year, s.days
  FROM public.leave_requests lr
  CROSS JOIN LATERAL public.split_leave_days_by_year(lr.start_date, lr.end_date) s
  WHERE lr.leave_type = 'cuti_tahunan' AND lr.status = 'approved'
  ON CONFLICT (leave_request_id, year) DO NOTHING;
END $$;

NOTIFY pgrst, 'reload schema';
