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

Buka alamat yang ditampilkan Vite (biasanya `http://127.0.0.1:5173`) lalu masuk dengan passphrase demo:

```text
demo-kasrt
```

Saat database memiliki flag demo, aplikasi menampilkan banner “Mode demo: seluruh data fiktif. Passphrase demo ada di README.” di layar login dan layar setelah login. Passphrase tidak ditulis di klien; banner hanya mengarahkan pembaca ke README.

Untuk mencoba alur impor, gunakan CSV fiktif yang dibuat oleh seed di `./data/mutasi-bca-demo.csv` (path yang sama juga dicetak oleh perintah `pnpm seed:demo`; untuk `--db` di lokasi lain, CSV ditulis di direktori yang sama dengan database). File itu memakai rekening `1234567890` a.n. `BENDAHARA CONTOH` dan berisi transaksi non-iuran yang seharusnya terbuang oleh filter privasi. Jalankan ulang seed dengan `--force` bila file demo perlu diperbarui mengikuti tanggal hari ini.

Untuk mengosongkan dan mengisi ulang database demo:

```sh
pnpm seed:demo -- --db ./data/demo.db --force
```

`--force` hanya untuk file database demo. Script menolak path production `data/kas-rt.db`, path `/data/kas-rt.db`, target di volume production `/data`, dan path yang sama dengan `DB_PATH` walaupun `--force` diberikan. Tidak ada tombol reset demo di UI.

Flag `demo_mode` sengaja tidak menjadi pengaturan yang bisa diubah lewat API: `GET /settings` tidak membawanya dan `PUT /settings` menolaknya. Saat ini aplikasi tidak memiliki endpoint ganti passphrase; bila endpoint itu ditambahkan nanti, endpoint tersebut harus menolak perubahan saat mode demo aktif.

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

Script membuat arsip `kasrt-backup-<tanggal>.tar.gz` di direktori kerja. Untuk volume aplikasi utama, script membekukan service `app` sejenak selama arsip dibuat supaya file SQLite dan WAL tersalin dalam keadaan konsisten, lalu service otomatis dilanjutkan. Untuk memakai volume atau direktori lain:

```sh
VOLUME_NAME=kasrt-data BACKUP_DIR=/path/backup ./scripts/backup.sh
```

Restore:

```sh
./scripts/restore.sh ./kasrt-backup-<tanggal>.tar.gz
```

Restore menimpa seluruh isi volume `kasrt-data`, jadi script meminta konfirmasi dengan mengetik `RESTORE`. Sebelum menimpa, script membuat arsip pengaman `kasrt-pre-restore-<tanggal>.tar.gz` berisi data volume yang sedang aktif. Untuk volume aplikasi utama, script menghentikan service `app` selama restore lalu menjalankannya kembali setelah restore berhasil; kalau restore gagal, service dibiarkan berhenti supaya database setengah jadi tidak dipakai.

Untuk menguji restore ke volume lain tanpa menyentuh volume aktif:

```sh
VOLUME_NAME=kasrt-restore-test ./scripts/restore.sh ./kasrt-backup-<tanggal>.tar.gz
```

## Case study

Kerangka case study portofolio ada di [`CASE-STUDY.md`](CASE-STUDY.md). Bagian hasil sengaja belum memuat klaim metrik karena baseline pemakaian nyata masih menunggu milestone M0.
