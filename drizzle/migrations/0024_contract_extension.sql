-- Migration 0024 (semula 0027 di PR #8): Perpanjang kontrak PKWT / angkat jadi karyawan tetap.
-- Dijalankan MANUAL di Supabase SQL Editor (bukan otomatis).
--
-- * public.extend_employee_contract  : satu-satunya jalur ubah nomor/tanggal kontrak dari UI.
--   Trigger trg_log_contract_change yang sudah ada mencatat contract_history; RPC ini lalu
--   mengisi kolom notes pada baris riwayat yang baru dibuat di transaksi yang sama.
-- * public.suggest_contract_number   : usulan nomor PKWT/<urut>/HRD/<bulan romawi>/<tahun>.
--
-- Reminder H-30/H-7: contract-reminder-scheduler men-dedup berdasarkan
-- (employee_id, contract_end_date, reminder_type) (index idx_reminder_unique), jadi tanggal
-- berakhir baru otomatis mendapat reminder baru. Log lama tidak perlu dihapus.
--
-- Hitung bulan PKWT harus sama dengan src/lib/contractExtension.ts (countPkwtMonths):
--   d = p_end_date + 1 hari
--   bulan = (thn_d - thn_masuk) * 12 + (bln_d - bln_masuk) + (hari_d > hari_masuk ? 1 : 0)

CREATE OR REPLACE FUNCTION public.extend_employee_contract(
  p_employee_id uuid,
  p_mode text,
  p_contract_number text,
  p_start_date date,
  p_end_date date,
  p_notes text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v_number text := NULLIF(btrim(COALESCE(p_contract_number, '')), '');
  v_basis date;
  v_after date;
  v_total_months integer;
  v_mode_label text;
  v_history_id uuid;
BEGIN
  IF v_uid IS NULL
     OR NOT (public.has_role(v_uid, 'admin'::public.app_role) OR public.has_role(v_uid, 'hr'::public.app_role)) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK: hanya admin/HR yang boleh mengubah kontrak';
  END IF;

  IF p_mode IS NULL OR p_mode NOT IN ('extend', 'permanent') THEN
    RAISE EXCEPTION 'MODE_TIDAK_VALID: %', COALESCE(p_mode, 'null');
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = p_employee_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'KARYAWAN_TIDAK_DITEMUKAN';
  END IF;

  IF p_mode = 'extend' THEN
    IF v_number IS NULL OR p_start_date IS NULL OR p_end_date IS NULL THEN
      RAISE EXCEPTION 'DATA_KONTRAK_TIDAK_LENGKAP';
    END IF;
    IF p_end_date <= p_start_date THEN
      RAISE EXCEPTION 'TANGGAL_AKHIR_TIDAK_VALID';
    END IF;
    IF COALESCE(v_profile.contract_type, '') = 'permanent' THEN
      RAISE EXCEPTION 'SUDAH_KARYAWAN_TETAP';
    END IF;
    IF v_profile.contract_end_date IS NOT NULL
       AND p_start_date <> v_profile.contract_end_date + 1 THEN
      RAISE EXCEPTION 'TANGGAL_MULAI_TIDAK_SAMBUNG: harus %', (v_profile.contract_end_date + 1);
    END IF;

    v_basis := COALESCE(v_profile.join_date, p_start_date);
    v_after := p_end_date + 1;
    v_total_months := (EXTRACT(YEAR FROM v_after)::int - EXTRACT(YEAR FROM v_basis)::int) * 12
                    + (EXTRACT(MONTH FROM v_after)::int - EXTRACT(MONTH FROM v_basis)::int)
                    + CASE WHEN EXTRACT(DAY FROM v_after) > EXTRACT(DAY FROM v_basis) THEN 1 ELSE 0 END;
    v_total_months := GREATEST(v_total_months, 0);

    IF v_total_months > 60 THEN
      RAISE EXCEPTION 'PKWT_MELEBIHI_5_TAHUN';
    END IF;

    UPDATE public.profiles
       SET contract_type = 'contract',
           contract_number = v_number,
           contract_start_date = p_start_date,
           contract_end_date = p_end_date
     WHERE id = p_employee_id;

    v_mode_label := 'Perpanjang PKWT';
  ELSE
    IF p_start_date IS NULL THEN
      RAISE EXCEPTION 'DATA_KONTRAK_TIDAK_LENGKAP';
    END IF;
    IF COALESCE(v_profile.contract_type, '') = 'permanent' THEN
      RAISE EXCEPTION 'SUDAH_KARYAWAN_TETAP';
    END IF;

    UPDATE public.profiles
       SET contract_type = 'permanent',
           contract_number = COALESCE(v_number, contract_number),
           contract_start_date = p_start_date,
           contract_end_date = NULL
     WHERE id = p_employee_id;

    v_total_months := NULL;
    v_mode_label := 'Angkat karyawan tetap';
  END IF;

  -- Baris riwayat yang baru saja dibuat trigger trg_log_contract_change (transaksi yang sama).
  SELECT id INTO v_history_id
    FROM public.contract_history
   WHERE employee_id = p_employee_id
     AND created_by IS NOT DISTINCT FROM v_uid
     AND created_at = now()
   ORDER BY created_at DESC
   LIMIT 1;

  IF v_history_id IS NOT NULL THEN
    UPDATE public.contract_history
       SET notes = '[' || v_mode_label || ']' || COALESCE(' ' || NULLIF(btrim(p_notes), ''), '')
     WHERE id = v_history_id;
  END IF;

  RETURN jsonb_build_object(
    'employee_id', p_employee_id,
    'mode', p_mode,
    'contract_number', CASE WHEN p_mode = 'extend' THEN v_number ELSE COALESCE(v_number, v_profile.contract_number) END,
    'start_date', p_start_date,
    'end_date', CASE WHEN p_mode = 'extend' THEN p_end_date ELSE NULL END,
    'total_pkwt_months', v_total_months
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.extend_employee_contract(uuid, text, text, date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.extend_employee_contract(uuid, text, text, date, date, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.suggest_contract_number(p_date date)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_date date := COALESCE(p_date, CURRENT_DATE);
  v_year text := EXTRACT(YEAR FROM v_date)::int::text;
  v_roman text[] := ARRAY['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'];
  v_pattern text;
  v_count integer;
BEGIN
  IF v_uid IS NULL
     OR NOT (public.has_role(v_uid, 'admin'::public.app_role) OR public.has_role(v_uid, 'hr'::public.app_role)) THEN
    RAISE EXCEPTION 'AKSES_DITOLAK: hanya admin/HR';
  END IF;

  v_pattern := 'PKWT/%/' || v_year;

  SELECT
    (SELECT count(*) FROM public.contract_history WHERE contract_number LIKE v_pattern)
  + (SELECT count(*) FROM public.profiles WHERE contract_number LIKE v_pattern)
    INTO v_count;

  RETURN 'PKWT/' || lpad((v_count + 1)::text, 3, '0') || '/HRD/'
      || v_roman[EXTRACT(MONTH FROM v_date)::int] || '/' || v_year;
END;
$function$;

REVOKE ALL ON FUNCTION public.suggest_contract_number(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suggest_contract_number(date) TO authenticated;
