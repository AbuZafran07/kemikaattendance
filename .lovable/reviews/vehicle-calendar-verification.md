# Pemulihan dan kalender kendaraan

## Hasil
- Sumber fitur cadangan kendaraan, disiplin, laporan BPJS, rekonsiliasi resign, pemisahan JHT/JP, dan fitur karyawan dipulihkan dari versi cadangan tanpa mengganti cabang.
- Kalender kendaraan grid Senin–Minggu, rentang inklusif, prioritas merah atas kuning, tanggal WIB, detail pemakai, form bersama, dan pembaruan kalender setelah pengajuan tersedia.
- Home memiliki tab Kalender/Mobil. Kalender perusahaan lama tetap utuh; tab Mobil memuat mobil saat dibuka dan menampilkan titik kegiatan/libur/cuti/dinas.
- Halaman GA tetap menggunakan layout dashboard sehingga sidebar tidak tertutup.
- Error pemuatan/aksi kendaraan ditampilkan. Error check-in baru menggunakan pemetaan bersama, termasuk respons error berbentuk objek.

## Verifikasi
- 27 tes kendaraan dan 45 tes payroll/settings/BPJS: 72 lulus.
- Seluruh 231 tes lama/pembaruan: 214 lulus, 17 gagal pada harness SQL absensi/cuti lama; bukan bukti seluruh fitur absensi/cuti sudah bebas regresi. Tidak mengubah aturan absensi/cuti untuk memaksa tes lulus.
- Usulan SQL diuji dua kali secara idempoten di PostgreSQL lokal PGlite, bukan produksi. DO regression mencakup H+0/H+1/H+2, checkout saat terblokir, status menunggu konfirmasi, pengembalian lewat vehicle_return asli, waiver GA/employee/alasan, bypass admin/HR/service_role, anon, target HR dan deduplikasi. Semua lolos; nol fixture tertinggal.
- Pembaruan riwayat: 19 tes riwayat dan 27 tes kendaraan (46 total) lulus di PostgreSQL lokal PGlite. Tes dan fixture sekarang tersimpan dalam proyek agar dapat dijalankan ulang. Termasuk vehicle_return asli, pembebasan GA, RLS baca/tulis, penghapusan booking tanpa menghapus riwayat, batas aktivasi/pickup, idempotensi, seluruh jenis pelanggaran alpha, dan recheck cuti/dinas yang ditolak HR.
- Sesi pengguna nyata: Home dan tab Mobil membaca armada dan booking aktual; GA menampilkan sidebar bersama. Tidak membuat/mengubah peminjaman pengguna.
- Alur pengajuan diuji dengan respons jaringan terisolasi: klik tersedia, tanggal terisi, validasi 5 karakter, detail terpakai, submit, sel menjadi kuning tanpa navigasi. Belum diuji membuat pengajuan nyata sebagai karyawan.
- Layar 360x800, 816x729, 1280x900 tidak melebar; tidak ada runtime error; pemeriksaan aplikasi berhasil.

## Bagian tertunda
1. SQL pemblokiran **sudah diterapkan ke produksi** pada 9 Des 2026 sebagai `drizzle/migrations/0003_vehicle_overdue_attendance_block.sql` (isi sama dengan usulan, tanpa `BEGIN;`/`COMMIT;`). Berkas tes SQL tetap hanya untuk uji lokal dan tidak dijalankan di produksi.
2. Pengguna sudah menyetujui penyimpanan riwayat hari terblokir. Usulan kini mencatat hari per booking secara idempoten melalui trigger perubahan/penghapusan booking dan pemanggilan pengingat yang sudah ada, bukan di transaksi check-in yang ditolak. Fungsi pengecualian historis membaca riwayat dan tetap true setelah return/waiver; status blokir saat ini tetap false setelah return/waiver. Karyawan hanya boleh membaca miliknya, GA/admin/HR dapat membaca riwayat; karyawan tidak boleh menulis/mengubah/menghapusnya. Tidak mengarang hari sebelum aktivasi aturan atau sebelum pickup.
   Semua penulis `attendance_violations` produksi ditemukan melalui RPC `create_attendance_violation`. Usulan menambahkan satu guard khusus jenis pelanggaran alpha di RPC tersebut, sehingga mesin harian maupun recheck cuti/dinas HR menggunakan perlindungan yang sama tanpa mengubah keterlambatan, ambang SP, data pelanggaran lama, atau perhitungan tunjangan. Tidak menambahkan cron dan tidak mengubah `vehicle_pickup`/`vehicle_return`.
3. `send_vehicle_reminders` lama memaksa semua target employee. Usulan menambahkan perubahan minimal agar jenis HR baru benar-benar target hr. Kandidat pengingat lama juga memakai kolom `user_id` tanpa alias dalam fungsi RETURNS TABLE; usulan memberi alias agar tidak ambigu, tanpa mengubah kriterianya.
4. Tunjangan kehadiran tidak diubah: hari tanpa catatan lengkap check-in/check-out tidak menerima tunjangan harian, termasuk hari terblokir bila aturan diaktifkan nanti.
5. Riwayat migrasi lokal hasil rollback tidak selaras dengan seluruh SQL yang sudah terpasang. Pemulihan file migrasi non-journal ditolak platform; tidak menerapkan ulang migrasi lama dan tidak menulis tipe terkelola secara manual. Sinkronisasi journal/tipe harus memakai alat database terkelola sebelum penerapan berikutnya.
