-- Migration 0033: aturan sakit PP 2027 (prompt 04/07 bagian F).
-- Dijalankan MANUAL di SQL Editor Lovable Cloud SETELAH 0032. Idempoten.
--
-- Parameter berversi (0027), tidak di-hard-code:
--   leave.sick_without_letter_max_days  maks hari kerja berturut-turut per pengajuan tanpa surat (2)
--   leave.sick_without_letter_times     maks pengajuan tanpa surat per tahun (3)
-- Bila parameter belum berlaku pada tanggal mulai sakit (≤ 2026), aturan lama tetap dipakai.
--
-- sick_letter:
--   with_letter     surat dokter/telemedicine terlampir; tidak dibatasi jumlah hari.
--   letter_pending  surat menyusul, paling lambat 1 hari kerja setelah masuk kembali
--                   (sick_letter_due). Belum bisa disetujui sebelum surat diunggah.
--   without_letter  maks 2 hari kerja, maks 3 kali per tahun; saat disetujui memotong saldo cuti
--                   tahunan, sisanya (cuti habis/belum timbul) menjadi izin tanpa upah (unpaid_days),
--                   bukan mangkir. Lebih dari 2 hari tanpa surat tidak bisa diajukan/disetujui.

ALTER TABLE public.leave_requests ADD COLUMN IF NOT EXISTS sick_letter text;
ALTER TABLE public.leave_requests ADD COLUMN IF NOT EXISTS sick_letter_due date;
ALTER TABLE public.leave_requests ADD COLUMN IF NOT EXISTS unpaid_days integer NOT NULL DEFAULT 0;
ALTER TABLE public.leave_requests DROP CONSTRAINT IF EXISTS leave_requests_sick_letter_check;
ALTER TABLE public.leave_requests ADD CONSTRAINT leave_requests_sick_letter_check CHECK (
  (sick_letter IS NULL OR (leave_type = 'sakit' AND sick_letter IN ('with_letter', 'letter_pending', 'without_letter')))
  AND unpaid_days >= 0
);
COMMENT ON COLUMN public.leave_requests.sick_letter IS 'Sakit PP 2027: with_letter | letter_pending | without_letter. NULL = aturan lama / jenis lain.';
COMMENT ON COLUMN public.leave_requests.unpaid_days IS 'Hari kerja terakhir pengajuan yang tidak dibayar (sakit tanpa surat di luar saldo cuti).';

-- Hari kerja ke-n setelah p_date (Senin–Jumat di luar overtime_policy.holidays).
CREATE OR REPLACE FUNCTION public.add_working_days(p_date date, p_n integer)
RETURNS date
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE holidays jsonb; d date := p_date; left_n integer := p_n; dow integer;
BEGIN
  SELECT COALESCE(value->'holidays', '[]'::jsonb) INTO holidays FROM public.system_settings WHERE key = 'overtime_policy';
  WHILE left_n > 0 LOOP
    d := d + 1;
    dow := extract(dow FROM d)::integer;
    IF dow <> 0 AND dow <> 6 AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE(holidays, '[]'::jsonb)) h WHERE h->>'date' = d::text) THEN
      left_n := left_n - 1;
    END IF;
  END LOOP;
  RETURN d;
END;
$$;
REVOKE ALL ON FUNCTION public.add_working_days(date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_working_days(date, integer) TO authenticated;

-- Error: SURAT_DOKTER_WAJIB_DIPILIH, SURAT_DOKTER_WAJIB_DILAMPIRKAN, SAKIT_TANPA_SURAT_MAKS_<n>_HARI,
--        SAKIT_TANPA_SURAT_MAKS_<n>_KALI, SURAT_DOKTER_BELUM_ADA, SAKIT_TANPA_SURAT_HARUS_DIAJUKAN
CREATE OR REPLACE FUNCTION public.validate_sick_leave_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  is_staff boolean;
  v_max_days integer; v_times integer; v_days integer; v_count integer;
  r record; is_expired boolean; avail integer; take integer; v_unpaid integer := 0;
  approving boolean;
BEGIN
  IF NEW.leave_type IS DISTINCT FROM 'sakit'::public.leave_type OR NEW.status = 'rejected' THEN
    RETURN NEW;
  END IF;
  v_max_days := (public.policy_param_internal('leave.sick_without_letter_max_days', NEW.start_date) #>> '{}')::integer;
  v_times    := (public.policy_param_internal('leave.sick_without_letter_times', NEW.start_date) #>> '{}')::integer;
  IF v_max_days IS NULL OR v_times IS NULL THEN
    RETURN NEW; -- sebelum PP 2027: aturan lama
  END IF;
  is_staff := actor IS NULL OR public.has_role(actor, 'admin'::public.app_role) OR public.has_role(actor, 'hr'::public.app_role);

  IF NEW.sick_letter IS NULL THEN
    IF NOT is_staff THEN RAISE EXCEPTION 'SURAT_DOKTER_WAJIB_DIPILIH'; END IF;
    NEW.sick_letter := 'with_letter'; -- dibuat langsung oleh HR/admin
  END IF;
  IF NEW.sick_letter = 'with_letter' AND NEW.attachment_url IS NULL AND NOT is_staff THEN
    RAISE EXCEPTION 'SURAT_DOKTER_WAJIB_DILAMPIRKAN';
  END IF;
  -- Surat menyusul yang sudah diunggah menjadi with_letter.
  IF NEW.sick_letter = 'letter_pending' AND NEW.attachment_url IS NOT NULL THEN
    NEW.sick_letter := 'with_letter';
  END IF;
  IF NEW.sick_letter = 'letter_pending' THEN
    NEW.sick_letter_due := public.add_working_days(NEW.end_date, 2); -- hari masuk kembali + 1 hari kerja
  ELSE
    NEW.sick_letter_due := NULL;
  END IF;

  approving := NEW.status = 'approved' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'approved');

  IF NEW.sick_letter = 'letter_pending' AND approving THEN
    RAISE EXCEPTION 'SURAT_DOKTER_BELUM_ADA';
  END IF;

  IF NEW.sick_letter = 'without_letter' THEN
    SELECT COALESCE(sum(days), 0)::integer INTO v_days FROM public.split_leave_days_by_year(NEW.start_date, NEW.end_date);
    IF v_days > v_max_days THEN
      RAISE EXCEPTION 'SAKIT_TANPA_SURAT_MAKS_%_HARI', v_max_days;
    END IF;
    IF TG_OP = 'INSERT' OR approving OR NEW.sick_letter IS DISTINCT FROM OLD.sick_letter THEN
      SELECT count(*) INTO v_count FROM public.leave_requests l
       WHERE l.user_id = NEW.user_id AND l.leave_type = 'sakit'::public.leave_type
         AND l.sick_letter = 'without_letter' AND l.status IN ('pending', 'approved') AND l.id <> NEW.id
         AND extract(year FROM l.start_date) = extract(year FROM NEW.start_date);
      IF v_count >= v_times THEN
        RAISE EXCEPTION 'SAKIT_TANPA_SURAT_MAKS_%_KALI', v_times;
      END IF;
    END IF;
    IF approving THEN
      IF TG_OP = 'INSERT' THEN RAISE EXCEPTION 'SAKIT_TANPA_SURAT_HARUS_DIAJUKAN'; END IF;
      -- Potong saldo cuti tahunan per tahun; yang tidak tertampung menjadi izin tanpa upah.
      FOR r IN SELECT * FROM public.split_leave_days_by_year(NEW.start_date, NEW.end_date) ORDER BY year LOOP
        PERFORM public.ensure_leave_balance(NEW.user_id, r.year);
        SELECT expired, GREATEST(quota + adjustment - used, 0) INTO is_expired, avail
          FROM public.leave_balances WHERE user_id = NEW.user_id AND year = r.year FOR UPDATE;
        take := CASE WHEN COALESCE(is_expired, true) THEN 0 ELSE LEAST(COALESCE(avail, 0), r.days) END;
        IF take > 0 THEN
          INSERT INTO public.leave_request_allocations(leave_request_id, user_id, year, days)
          VALUES (NEW.id, NEW.user_id, r.year, take)
          ON CONFLICT (leave_request_id, year) DO UPDATE SET days = EXCLUDED.days;
          UPDATE public.leave_balances SET used = used + take, updated_at = now()
           WHERE user_id = NEW.user_id AND year = r.year;
        END IF;
        v_unpaid := v_unpaid + (r.days - take);
      END LOOP;
      NEW.unpaid_days := v_unpaid;
      PERFORM public.sync_profile_leave(NEW.user_id);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_sick_leave_request() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_sick_leave_request ON public.leave_requests;
CREATE TRIGGER trg_validate_sick_leave_request
BEFORE INSERT OR UPDATE ON public.leave_requests
FOR EACH ROW EXECUTE FUNCTION public.validate_sick_leave_request();

-- Pengembalian saldo saat approved → rejected / dihapus: sama dengan 0019, kini juga untuk sakit
-- tanpa surat yang memotong cuti tahunan (alokasinya tercatat di leave_request_allocations).
CREATE OR REPLACE FUNCTION public.refund_leave_balance_on_cancel()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record; old_row public.leave_requests;
BEGIN
  old_row := OLD;
  IF old_row.status = 'approved' AND old_row.leave_type IN ('cuti_tahunan', 'sakit')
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

-- Karyawan mengunggah surat dokter yang menyusul (path di bucket leave-attachments/<uid>/...).
-- Error: AKSES_DITOLAK, BUKAN_MENUNGGU_SURAT, BATAS_UNGGAH_LEWAT, LAMPIRAN_TIDAK_DITEMUKAN
CREATE OR REPLACE FUNCTION public.attach_sick_letter(p_request_id uuid, p_path text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE actor uuid := auth.uid(); req record;
BEGIN
  SELECT user_id, sick_letter, sick_letter_due, status INTO req FROM public.leave_requests WHERE id = p_request_id FOR UPDATE;
  IF actor IS NULL OR req.user_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'AKSES_DITOLAK'; END IF;
  IF req.sick_letter IS DISTINCT FROM 'letter_pending' OR req.status <> 'pending' THEN RAISE EXCEPTION 'BUKAN_MENUNGGU_SURAT'; END IF;
  IF (now() AT TIME ZONE 'Asia/Jakarta')::date > req.sick_letter_due THEN RAISE EXCEPTION 'BATAS_UNGGAH_LEWAT'; END IF;
  IF p_path IS NULL OR left(p_path, length(actor::text) + 1) <> actor::text || '/'
     OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'leave-attachments' AND o.name = p_path) THEN
    RAISE EXCEPTION 'LAMPIRAN_TIDAK_DITEMUKAN';
  END IF;
  UPDATE public.leave_requests SET attachment_url = p_path, updated_at = now() WHERE id = p_request_id;
END;
$$;
REVOKE ALL ON FUNCTION public.attach_sick_letter(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.attach_sick_letter(uuid, text) TO authenticated;

-- HR: surat menyusul tidak datang → diproses sebagai sakit tanpa surat (batas hari/kali tetap berlaku;
-- bila tidak memenuhi, pengajuan harus ditolak dan harinya dihitung mangkir).
CREATE OR REPLACE FUNCTION public.mark_sick_leave_without_letter(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE actor uuid := auth.uid(); req record;
BEGIN
  IF actor IS NULL OR NOT (public.has_role(actor, 'admin'::public.app_role) OR public.has_role(actor, 'hr'::public.app_role)) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK';
  END IF;
  SELECT sick_letter, status INTO req FROM public.leave_requests WHERE id = p_request_id FOR UPDATE;
  IF req.sick_letter IS DISTINCT FROM 'letter_pending' OR req.status <> 'pending' THEN RAISE EXCEPTION 'BUKAN_MENUNGGU_SURAT'; END IF;
  UPDATE public.leave_requests SET sick_letter = 'without_letter', updated_at = now() WHERE id = p_request_id;
  INSERT INTO public.approval_audit_logs(request_type, request_id, action_type, performed_by, target_user_id, details, notes)
  SELECT 'leave', id, 'sick_letter_missing', actor, user_id, jsonb_build_object('sick_letter', 'without_letter'),
         'Surat dokter tidak diunggah sampai batas waktu'
    FROM public.leave_requests WHERE id = p_request_id;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_sick_leave_without_letter(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_sick_leave_without_letter(uuid) TO authenticated;

-- Sisa "sakit tanpa surat" pemanggil untuk form pengajuan.
CREATE OR REPLACE FUNCTION public.get_sick_leave_status(p_year integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  v_date date := GREATEST(make_date(p_year, 1, 1), (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_max_days integer; v_times integer; v_used integer;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'AKSES_DITOLAK'; END IF;
  v_max_days := (public.policy_param_internal('leave.sick_without_letter_max_days', v_date) #>> '{}')::integer;
  v_times    := (public.policy_param_internal('leave.sick_without_letter_times', v_date) #>> '{}')::integer;
  IF v_max_days IS NULL OR v_times IS NULL THEN RETURN jsonb_build_object('active', false); END IF;
  SELECT count(*) INTO v_used FROM public.leave_requests
   WHERE user_id = actor AND leave_type = 'sakit'::public.leave_type AND sick_letter = 'without_letter'
     AND status IN ('pending', 'approved') AND extract(year FROM start_date) = p_year;
  RETURN jsonb_build_object('active', true, 'max_days', v_max_days, 'max_times', v_times, 'used_times', v_used);
END;
$$;
REVOKE ALL ON FUNCTION public.get_sick_leave_status(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sick_leave_status(integer) TO authenticated;
