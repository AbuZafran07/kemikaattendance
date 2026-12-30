-- Migration 0039: jenis pengajuan baru UU 27/2026 (prompt 08 bagian A & B).
-- Dijalankan MANUAL di SQL Editor Lovable Cloud, SENDIRI (satu Run), SEBELUM 0040.
-- Postgres tidak mengizinkan nilai enum baru dipakai di transaksi yang sama dengan
-- penambahannya, jadi file ini dipisah (sama seperti 0031). Idempoten.
--   istirahat_panjang    Istirahat panjang 30 hari kalender per 5 tahun (Ps 118 ayat 2 huruf c)
--   cuti_melahirkan      Cuti melahirkan (Ps 120–124, UU 4/2024 KIA)
--   istirahat_keguguran  Istirahat keguguran (Ps 120–124)
--   istirahat_haid       Istirahat haid hari pertama & kedua (Ps 120–124)
ALTER TYPE public.leave_type ADD VALUE IF NOT EXISTS 'istirahat_panjang';
ALTER TYPE public.leave_type ADD VALUE IF NOT EXISTS 'cuti_melahirkan';
ALTER TYPE public.leave_type ADD VALUE IF NOT EXISTS 'istirahat_keguguran';
ALTER TYPE public.leave_type ADD VALUE IF NOT EXISTS 'istirahat_haid';
