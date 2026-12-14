# Kas RT-ku

Kas RT-ku adalah aplikasi web (PWA) untuk bendahara RT yang mencatat iuran warga, mencocokkan transfer dari mutasi BCA, menghitung tunggakan, menyiapkan pengingat WhatsApp, dan menyusun laporan kas bulanan.

Aplikasi ini dibuat untuk konteks RT dengan 46 kavling, iuran Rp200.000 per bulan, dan mayoritas pembayaran lewat transfer bank. Datanya disimpan sendiri dalam SQLite; Google Sheet lama tidak lagi menjadi sumber data.

## Masalah yang dipecahkan

Pekerjaan bendahara biasanya tersebar di beberapa tempat: mutasi bank untuk memeriksa transfer, catatan kavling untuk mengetahui siapa yang menunggak, chat WhatsApp untuk mengingatkan warga, dan buku kas untuk melaporkan pemasukan serta pengeluaran. Memindahkan data itu manual setiap bulan rawan salah hitung, terutama saat beberapa warga membayar lebih dari satu bulan, membayar sebagian, atau membayar di muka.

Kas RT-ku menggabungkan alur tersebut dalam satu buku kerja:

- daftar kavling, status hunian, dan bulan mulai penagihan;
- pembayaran transfer atau cash, termasuk cicilan dan pembayaran di muka;
- impor CSV mutasi BCA dengan antrean manual untuk transaksi yang meragukan;
- perhitungan tunggakan per kavling dan draf pengingat WhatsApp;
- buku kas multi-akun dengan kategori pengeluaran, pemasukan lain, koreksi, dan laporan bulanan.

## Keputusan desain

### Kode unik transfer

Warga tetap transfer seperti biasa, tetapi nominal yang diminta membawa kode kavling. Rumusnya:

```text
Rp200.000 × jumlah bulan + (nomor rumah × 10 + huruf)
```

Tanpa huruf bernilai 0, A bernilai 1, B bernilai 2, dan seterusnya. Contoh:

| Kavling | Jumlah bulan | Nominal transfer |
| --- | ---: | ---: |
| 6A | 1 | Rp200.061 |
| 10 | 3 | Rp600.100 |
| 17B | 2 | Rp400.172 |

Kode ini membuat aplikasi dapat mencocokkan banyak transfer tanpa meminta warga memakai layanan pembayaran baru. Nominal yang tidak cocok tetap bisa masuk antrean manual bila berita transfer atau nama pengirim memberi petunjuk.

### Mutasi bank disaring di perangkat

Rekening iuran adalah rekening pribadi bendahara, jadi mutasi bank juga memuat transaksi yang bukan urusan RT. Karena itu CSV mutasi dibaca dan disaring di perangkat bendahara sebelum hasilnya dikirim ke server.

Transaksi yang terbuang tidak dikirim dan tidak disimpan. Payload impor hanya memuat baris kandidat iuran dalam bentuk tersanitasi: tanggal, nominal, bulan buku, hash dedupe, alasan kecocokan, kandidat kavling, dan jumlah bulan. Berita transfer mentah tidak dikirim. Untuk baris manual, aplikasi hanya menyimpan data yang dibutuhkan bendahara untuk menyelesaikan antrean.

### Tanpa payment gateway

Aplikasi ini tidak menarik pembayaran online, tidak membaca internet banking, dan tidak memakai WhatsApp Business API. Warga tetap memakai transfer bank yang sudah mereka kenal; bendahara mengunduh mutasi seperti biasa. Kebutuhan utama yang diselesaikan aplikasi adalah pencocokan, pencatatan, dan pelaporan, bukan penarikan pembayaran. Keputusan ini juga menghindari penyimpanan kredensial bank dan integrasi eksternal yang tidak dibutuhkan RT.

### Data uang dan jejak perubahan

Nominal uang disimpan sebagai integer sen, bukan float. Operasi penulisan penting memakai idempotency key, dan koreksi dilakukan sebagai reversal agar jejak perubahan tetap ada. Rincian perilaku domain ada di tes pada `src/shared` dan `src/server`.

## Menjalankan mode demo

Mode demo memakai database SQLite terpisah berisi 46 kavling fiktif dan transaksi fiktif. Script seed juga membuat CSV mutasi fiktif yang tanggalnya mengikuti tanggal seed. Tidak ada data warga nyata.

Dari root repo:

```sh
pnpm install
pnpm seed:demo -- --db ./data/demo.db
DB_PATH=./data/demo.db pnpm dev
```

Buka alamat yang ditampilkan Vite (biasanya `http://127.0.0.1:5173`) lalu masuk dengan salah satu akun demo:

| Username | Passphrase | Peran |
| --- | --- | --- |
| `bendahara` | `demo-kasrt` | Bendahara |
| `rt.demo` | `demo-rt` | RT |
| `viewer.demo` | `demo-viewer` | Viewer |

Saat database memiliki flag demo, aplikasi menampilkan banner “Mode demo: seluruh data fiktif. Akun demo ada di README.” di layar login dan layar setelah login. Passphrase tidak ditulis di klien; banner hanya mengarahkan pembaca ke README.

Untuk mencoba alur impor, gunakan CSV fiktif yang dibuat oleh seed di `./data/mutasi-bca-demo.csv` (path yang sama juga dicetak oleh perintah `pnpm seed:demo`; untuk `--db` di lokasi lain, CSV ditulis di direktori yang sama dengan database). File itu memakai rekening `1234567890` a.n. `BENDAHARA CONTOH` dan berisi transaksi non-iuran yang seharusnya terbuang oleh filter privasi. Jalankan ulang seed dengan `--force` bila file demo perlu diperbarui mengikuti tanggal hari ini.

Untuk mengosongkan dan mengisi ulang database demo:

```sh
pnpm seed:demo -- --db ./data/demo.db --force
```

`--force` hanya untuk file database demo. Script menolak path production `data/kas-rt.db`, path `/data/kas-rt.db`, target di volume production `/data`, dan path yang sama dengan `DB_PATH` walaupun `--force` diberikan. Tidak ada tombol reset demo di UI.

Flag `demo_mode` sengaja tidak menjadi pengaturan yang bisa diubah lewat API: `GET /settings` tidak membawanya dan `PUT /settings` menolaknya. Endpoint ganti passphrase tersedia di halaman Akun Saya (juga tampil di Pengaturan untuk Bendahara) pada database non-demo dan menolak perubahan saat mode demo aktif.

## Menjalankan dengan Docker

Persiapan sekali dari clone bersih:

```sh
cp .env.example .env
docker compose up -d --build
```

Aplikasi tersedia di `http://127.0.0.1:13000`. Port dipublikasikan hanya di loopback, bukan `0.0.0.0`, supaya tidak terbuka ke jaringan lokal. Data SQLite disimpan di volume Docker bernama `kasrt-data` dan tetap ada saat container dibuat ulang.

Perintah operasional:

```sh
docker compose up -d      # menjalankan
docker compose down       # menghentikan
docker compose logs -f    # melihat log
```

Setelah mengubah `.env`, jalankan ulang `docker compose up -d` supaya container memakai nilai terbaru.

Aplikasi dapat diberi akses tailnet lewat `tailscale serve` bila diperlukan, misalnya dengan meneruskan HTTPS tailnet ke `http://127.0.0.1:13000`. Jangan memakai `tailscale funnel` kecuali pemilik proyek memutuskan sebaliknya: funnel membuka akses ke internet publik, sedangkan aplikasi menyimpan data keuangan dan data warga.

## Pengembangan lokal tanpa Docker

```sh
pnpm install
pnpm dev
```

Server development Vite juga menjalankan API Hono. Secara default database lokal berada di `./data/kas-rt.db`; atur `DB_PATH` untuk memakai file lain.

Verifikasi sebelum mengirim perubahan:

```sh
pnpm test
pnpm typecheck
pnpm build

# browser end-to-end; sekali per mesin: pnpm exec playwright install chromium
pnpm test:e2e
```

## Backup dan restore

Membuat backup:

```sh
./scripts/backup.sh
```

Secara default script membuat arsip `kasrt-backup-<tanggal>.tar.gz` di `$HOME/kasrt-backups`, di mana pun perintah dijalankan. Bila direktori itu belum ada, script membuatnya dengan mode `700`; arsip baru dibuat dengan mode `600`. Untuk volume aplikasi utama, script membekukan service `app` sejenak selama arsip dibuat supaya file SQLite dan WAL tersalin dalam keadaan konsisten, lalu service otomatis dilanjutkan. Volume target harus sudah ada; script menolak nama volume yang tidak ada daripada membuat volume kosong baru.

Lokasi output backup harus berada di luar repo setelah path relatif, `..`, dan symlink di-resolve. Lokasi di dalam repo ditolak sebelum direktori dibuat atau service disentuh. Bila memakai direktori lain yang tetap di luar repo:

```sh
VOLUME_NAME=kasrt-data BACKUP_DIR=/path/backup ./scripts/backup.sh
```

Direktori backup yang sudah ada tidak di-chmod oleh script. Bila mode direktori itu terbuka untuk group/other, script tetap berjalan tetapi mencetak peringatan; periksa dan rapikan permission direktori itu secara manual.

Restore:

```sh
./scripts/restore.sh "$HOME/kasrt-backups/kasrt-backup-<tanggal>.tar.gz"
```

Restore menimpa seluruh isi volume `kasrt-data`, jadi script meminta konfirmasi dengan mengetik `RESTORE`. Sebelum menimpa, script membuat arsip pengaman `kasrt-pre-restore-<tanggal>.tar.gz` berisi data volume yang sedang aktif. Arsip pengaman itu mengikuti aturan lokasi dan permission yang sama: default `$HOME/kasrt-backups`, harus di luar repo, dan mode `600`. File backup input boleh berada di mana saja, termasuk arsip lama di `./backups/`; yang dijaga hanya lokasi output arsip pengaman. Untuk volume aplikasi utama, script menghentikan service `app` selama restore lalu menjalankannya kembali setelah restore berhasil; kalau restore gagal, service dibiarkan berhenti supaya database setengah jadi tidak dipakai.

Untuk menguji restore ke volume lain tanpa menyentuh volume aktif:

```sh
VOLUME_NAME=kasrt-restore-test ./scripts/restore.sh "$HOME/kasrt-backups/kasrt-backup-<tanggal>.tar.gz"
```

Bila masih ada arsip lama di `./backups/` atau di root repo, pindahkan manual sekali ke luar repo, misalnya ke `$HOME/kasrt-backups/`, lalu pastikan permission file tetap privat. Script tidak memindahkan atau menghapus arsip lama secara otomatis.

## Lupa passphrase

Bila bendahara masih ingat passphrase lama, ganti passphrase dari halaman Pengaturan di aplikasi. Jalur itu tidak tersedia pada database mode demo.

Bila passphrase benar-benar lupa, jalankan perintah operator ini dari terminal Mac host di direktori repo:

```sh
./scripts/reset-passphrase.sh
```

Perintah mengubah passphrase user `bendahara` pada database aplikasi utama di volume `kasrt-data` dan menghapus semua sesi login. Helper berjalan di dalam image `app`, jadi image harus sudah dibangun dari versi yang memuat perintah ini (deployment normal memakai `docker compose up -d --build`). Urutannya:

1. Perintah menolak argumen tambahan dan stdin non-TTY, lalu meminta konfirmasi dengan mengetik `RESET`. Input lain membatalkan tanpa backup dan tanpa perubahan.
2. Backup volume dibuat lebih dulu lewat `scripts/backup.sh`. Secara default arsip disimpan di `$HOME/kasrt-backups`, di luar repo; lokasi dapat diganti dengan `BACKUP_DIR=/path/backup`, tetapi path hasil resolve harus tetap di luar repo. Volume target juga harus sudah ada; perintah tidak membuat volume baru.
3. Untuk volume produksi `kasrt-data`, service `app` dihentikan selama reset lalu dijalankan kembali, termasuk bila reset gagal. Bila service gagal dijalankan kembali, perintah keluar dengan status nonzero dan pesan apakah reset database sudah commit.
4. Passphrase baru diketik dua kali pada prompt tersembunyi. Passphrase tidak dibaca dari argumen, variabel lingkungan, atau stdin non-TTY. Aturan panjangnya sama dengan aplikasi: minimal 8 karakter.
5. Perintah menolak database mode demo, database tanpa user, dan database dengan lebih dari satu user.

Untuk menguji perintah terhadap volume disposable tanpa menyentuh data aktif:

```sh
VOLUME_NAME=kasrt-reset-test BACKUP_DIR=/path/backup ./scripts/reset-passphrase.sh
```

Pada volume selain `kasrt-data`, service `app` tidak dihentikan. Perintah ini hanya untuk operator yang memiliki akses terminal ke host Docker; tidak ada endpoint HTTP atau mekanisme reset jarak jauh.

## Case study

Kerangka case study portofolio ada di [`CASE-STUDY.md`](CASE-STUDY.md). Bagian hasil sengaja belum memuat klaim metrik karena baseline pemakaian nyata masih menunggu milestone M0.
