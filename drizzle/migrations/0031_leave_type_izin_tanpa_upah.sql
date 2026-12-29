-- Migration 0031: jenis pengajuan baru 'izin_tanpa_upah' (prompt 04/07 bagian E).
-- Dijalankan MANUAL di SQL Editor Lovable Cloud, SENDIRI (satu Run), SEBELUM 0032.
-- Postgres tidak mengizinkan nilai enum baru dipakai di transaksi yang sama dengan
-- penambahannya, jadi file ini dipisah. Idempoten.
ALTER TYPE public.leave_type ADD VALUE IF NOT EXISTS 'izin_tanpa_upah';
