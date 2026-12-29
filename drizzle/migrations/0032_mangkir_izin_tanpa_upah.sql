-- Migration 0032: potongan mangkir & izin tanpa upah (prompt 04/07 bagian E).
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0031 (Run terpisah). Idempoten.
--
-- Angka kebijakan dibaca dari parameter berversi (0027), tidak di-hard-code:
--   leave.unpaid_leave_quota_days  kuota izin tanpa upah per tahun (hari kerja)
--   divisor.daily_wage             upah harian = upah tetap ÷ pembagi (21)
--   divisor.hourly_wage            upah per jam = upah tetap ÷ pembagi (173)
-- Izin per jam dihitung terhadap kuota hari dengan kesetaraan upah:
--   1 jam = (divisor.daily_wage ÷ divisor.hourly_wage) hari  → 1 hari = 173/21 ≈ 8,24 jam.
--
-- Perhitungan mangkir sendiri dilakukan saat generate payroll (src/lib/absence.ts), karena
-- membutuhkan absensi, pengajuan yang disetujui, hari libur, dan masa kerja per periode.
-- Kolom payroll di bawah menyimpan hasilnya agar slip & laporan tidak menghitung ulang.

-- =========================================================================
-- 1. Pembaca parameter untuk trigger (tanpa cek akses)
-- =========================================================================
-- policy_param() menolak karyawan untuk parameter non-publik (divisor.*), padahal trigger
-- pengajuan berjalan dengan auth.uid() karyawan. Fungsi ini hanya untuk fungsi internal.
CREATE OR REPLACE FUNCTION public.policy_param_internal(p_key text, p_date date)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT value FROM public.policy_parameters
   WHERE key = p_key AND effective_from <= p_date AND (effective_until IS NULL OR effective_until >= p_date)
   ORDER BY effective_from DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.policy_param_internal(text, date) FROM PUBLIC, anon, authenticated;

-- =========================================================================
-- 2. Izin tanpa upah: per hari atau per jam
-- =========================================================================
ALTER TABLE public.leave_requests ADD COLUMN IF NOT EXISTS unpaid_hours numeric;
ALTER TABLE public.leave_requests DROP CONSTRAINT IF EXISTS leave_requests_unpaid_hours_check;
ALTER TABLE public.leave_requests ADD CONSTRAINT leave_requests_unpaid_hours_check
  CHECK (unpaid_hours IS NULL OR (unpaid_hours > 0 AND leave_type = 'izin_tanpa_upah'));
COMMENT ON COLUMN public.leave_requests.unpaid_hours IS
  'Izin tanpa upah per jam (satu tanggal). NULL = per hari (total_days hari kerja).';

-- Hari kerja dihitung server (Senin–Jumat di luar libur nasional & cuti bersama), kuota
-- tahunan dicek saat diajukan dan saat disetujui. Error:
--   IZIN_TANPA_UPAH_BELUM_BERLAKU, IZIN_TANPA_UPAH_LINTAS_TAHUN, IZIN_PER_JAM_SATU_HARI,
--   JAM_IZIN_MELEBIHI_SEHARI, BUKAN_HARI_KERJA, KUOTA_IZIN_TANPA_UPAH_HABIS_SISA_<n>
CREATE OR REPLACE FUNCTION public.validate_unpaid_leave_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_quota numeric; v_daily numeric; v_hourly numeric; v_hours_per_day numeric;
  v_days integer; v_this numeric; v_used numeric;
BEGIN
  IF NEW.leave_type IS DISTINCT FROM 'izin_tanpa_upah'::public.leave_type OR NEW.status = 'rejected' THEN
    RETURN NEW;
  END IF;

  v_quota  := (public.policy_param_internal('leave.unpaid_leave_quota_days', NEW.start_date) #>> '{}')::numeric;
  v_daily  := (public.policy_param_internal('divisor.daily_wage', NEW.start_date) #>> '{}')::numeric;
  v_hourly := (public.policy_param_internal('divisor.hourly_wage', NEW.start_date) #>> '{}')::numeric;
  IF v_quota IS NULL OR v_daily IS NULL OR v_hourly IS NULL OR v_daily <= 0 OR v_hourly <= 0 THEN
    RAISE EXCEPTION 'IZIN_TANPA_UPAH_BELUM_BERLAKU';
  END IF;
  IF extract(year FROM NEW.start_date) <> extract(year FROM NEW.end_date) THEN
    RAISE EXCEPTION 'IZIN_TANPA_UPAH_LINTAS_TAHUN';
  END IF;
  v_hours_per_day := v_hourly / v_daily;

  SELECT COALESCE(sum(days), 0)::integer INTO v_days FROM public.split_leave_days_by_year(NEW.start_date, NEW.end_date);
  IF v_days = 0 THEN
    RAISE EXCEPTION 'BUKAN_HARI_KERJA';
  END IF;

  IF NEW.unpaid_hours IS NOT NULL THEN
    IF NEW.start_date <> NEW.end_date THEN RAISE EXCEPTION 'IZIN_PER_JAM_SATU_HARI'; END IF;
    IF NEW.unpaid_hours >= v_hours_per_day THEN RAISE EXCEPTION 'JAM_IZIN_MELEBIHI_SEHARI'; END IF;
    NEW.total_days := 0;
    v_this := NEW.unpaid_hours / v_hours_per_day;
  ELSE
    NEW.total_days := v_days;
    v_this := v_days;
  END IF;

  IF TG_OP = 'INSERT'
     OR (NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved')
     OR NEW.start_date IS DISTINCT FROM OLD.start_date OR NEW.end_date IS DISTINCT FROM OLD.end_date
     OR NEW.unpaid_hours IS DISTINCT FROM OLD.unpaid_hours THEN
    SELECT COALESCE(sum(l.total_days + COALESCE(l.unpaid_hours, 0) / v_hours_per_day), 0) INTO v_used
      FROM public.leave_requests l
     WHERE l.user_id = NEW.user_id
       AND l.leave_type = 'izin_tanpa_upah'::public.leave_type
       AND l.status IN ('pending', 'approved')
       AND l.id <> NEW.id
       AND extract(year FROM l.start_date) = extract(year FROM NEW.start_date);
    IF v_used + v_this > v_quota + 0.0001 THEN
      RAISE EXCEPTION 'KUOTA_IZIN_TANPA_UPAH_HABIS_SISA_%', round(GREATEST(v_quota - v_used, 0), 2);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_unpaid_leave_request() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_unpaid_leave_request ON public.leave_requests;
CREATE TRIGGER trg_validate_unpaid_leave_request
BEFORE INSERT OR UPDATE ON public.leave_requests
FOR EACH ROW EXECUTE FUNCTION public.validate_unpaid_leave_request();

-- Status kuota izin tanpa upah milik pemanggil untuk form pengajuan (karyawan tidak boleh
-- membaca divisor.* secara langsung). Parameter dibaca pada max(1 Jan p_year, hari ini WIB).
CREATE OR REPLACE FUNCTION public.get_unpaid_leave_status(p_year integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  v_date date := GREATEST(make_date(p_year, 1, 1), (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_quota numeric; v_daily numeric; v_hourly numeric; v_hpd numeric; v_used numeric;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'AKSES_DITOLAK'; END IF;
  v_quota  := (public.policy_param_internal('leave.unpaid_leave_quota_days', v_date) #>> '{}')::numeric;
  v_daily  := (public.policy_param_internal('divisor.daily_wage', v_date) #>> '{}')::numeric;
  v_hourly := (public.policy_param_internal('divisor.hourly_wage', v_date) #>> '{}')::numeric;
  IF v_quota IS NULL OR COALESCE(v_daily, 0) <= 0 OR COALESCE(v_hourly, 0) <= 0 THEN
    RETURN jsonb_build_object('active', false);
  END IF;
  v_hpd := v_hourly / v_daily;
  SELECT COALESCE(sum(total_days + COALESCE(unpaid_hours, 0) / v_hpd), 0) INTO v_used
    FROM public.leave_requests
   WHERE user_id = actor AND leave_type = 'izin_tanpa_upah'::public.leave_type
     AND status IN ('pending', 'approved') AND extract(year FROM start_date) = p_year;
  RETURN jsonb_build_object('active', true, 'quota_days', v_quota, 'used_days', round(v_used, 2),
    'remaining_days', round(GREATEST(v_quota - v_used, 0), 2), 'hours_per_day', round(v_hpd, 2));
END;
$$;
REVOKE ALL ON FUNCTION public.get_unpaid_leave_status(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unpaid_leave_status(integer) TO authenticated;

-- =========================================================================
-- 3. Kolom payroll (0 untuk semua baris lama → payroll 2026 tidak berubah)
-- =========================================================================
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS hari_mangkir integer NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS potongan_mangkir numeric NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS hari_izin_tanpa_upah integer NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS jam_izin_tanpa_upah numeric NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS potongan_izin_tanpa_upah numeric NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS hari_koreksi_mangkir integer NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS koreksi_mangkir numeric NOT NULL DEFAULT 0;
ALTER TABLE public.payroll ADD COLUMN IF NOT EXISTS koreksi_mangkir_periode text;

ALTER TABLE public.payroll DROP CONSTRAINT IF EXISTS payroll_unpaid_wage_check;
ALTER TABLE public.payroll ADD CONSTRAINT payroll_unpaid_wage_check CHECK (
  hari_mangkir >= 0 AND potongan_mangkir >= 0 AND hari_izin_tanpa_upah >= 0
  AND jam_izin_tanpa_upah >= 0 AND potongan_izin_tanpa_upah >= 0
);

COMMENT ON COLUMN public.payroll.potongan_mangkir IS
  'Upah tidak dibayar karena mangkir = round(hari × upah tetap penuh ÷ divisor.daily_wage). Mengurangi bruto, bukan dasar BPJS.';
COMMENT ON COLUMN public.payroll.potongan_izin_tanpa_upah IS
  'Upah tidak dibayar karena izin tanpa upah (hari ÷ divisor.daily_wage, jam ÷ divisor.hourly_wage) dan sakit tanpa surat di luar saldo cuti.';
COMMENT ON COLUMN public.payroll.koreksi_mangkir IS
  'Koreksi mangkir periode sebelumnya yang sudah final (positif = potongan tambahan, negatif = pengembalian).';
