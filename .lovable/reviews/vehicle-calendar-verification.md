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
- Sesi pengguna nyata: Home dan tab Mobil membaca armada dan booking aktual; GA menampilkan sidebar bersama. Tidak membuat/mengubah peminjaman pengguna.
- Alur pengajuan diuji dengan respons jaringan terisolasi: klik tersedia, tanggal terisi, validasi 5 karakter, detail terpakai, submit, sel menjadi kuning tanpa navigasi. Belum diuji membuat pengajuan nyata sebagai karyawan.
- Layar 360x800, 816x729, 1280x900 tidak melebar; tidak ada runtime error; pemeriksaan aplikasi berhasil.

## Bagian tertunda
1. SQL pemblokiran **tidak diterapkan ke produksi**. File usulan `vehicle-overdue-attendance-block.proposed.sql` dan tes SQL terpisah disimpan sebagai bahan review, bukan migrasi aktif.
2. Riwayat hari terblokir membutuhkan persetujuan pengguna: fungsi yang hanya melihat status booking saat ini kembali false begitu returned/waived. Memakainya untuk tanggal lama dapat kembali menghasilkan pelanggaran setelah pengembalian. Pengecualian kedisiplinan historis tidak aman tanpa riwayat; mesin harian dan jalur rejection/recheck tidak diubah.
3. `send_vehicle_reminders` lama memaksa semua target employee. Usulan menambahkan perubahan minimal agar jenis HR baru benar-benar target hr. Kandidat pengingat lama juga memakai kolom `user_id` tanpa alias dalam fungsi RETURNS TABLE; usulan memberi alias agar tidak ambigu, tanpa mengubah kriterianya.
4. Tunjangan kehadiran tidak diubah: hari tanpa catatan lengkap check-in/check-out tidak menerima tunjangan harian, termasuk hari terblokir bila aturan diaktifkan nanti.
5. Riwayat migrasi lokal hasil rollback tidak selaras dengan seluruh SQL yang sudah terpasang. Pemulihan file migrasi non-journal ditolak platform; tidak menerapkan ulang migrasi lama dan tidak menulis tipe terkelola secara manual. Sinkronisasi journal/tipe harus memakai alat database terkelola sebelum penerapan berikutnya.
