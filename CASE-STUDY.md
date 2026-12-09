# Kas RT-ku — case study portofolio

## Ringkasan

Kas RT-ku adalah aplikasi web untuk bendahara RT: mencocokkan iuran transfer dari mutasi BCA, menghitung tunggakan 46 kavling, menyiapkan pengingat WhatsApp, dan menyusun laporan kas bulanan. Aplikasi ini juga disiapkan sebagai portofolio melalui mode demo berisi data fiktif.

## Masalah

Bendahara RT bekerja dengan data yang sensitif dan alur yang berulang setiap bulan:

- mayoritas warga membayar iuran Rp200.000 lewat transfer ke rekening pribadi bendahara;
- satu nominal transfer bisa mewakili satu bulan, beberapa bulan, cicilan, atau pembayaran di muka;
- mutasi bank bercampur dengan transaksi pribadi yang bukan urusan RT;
- bendahara tetap harus tahu siapa yang menunggak, mengingatkan warga, dan melaporkan kas.

Alat yang dipakai harus mengurangi kerja manual tanpa memaksa warga mengubah cara membayar dan tanpa memindahkan seluruh isi mutasi bank pribadi ke server.

## Kendala dan keputusan desain

### Kode unik transfer

Aplikasi memakai kode unik pada nominal transfer: `Rp200.000 × jumlah bulan + (nomor rumah × 10 + huruf)`. Contohnya, kavling 6A untuk satu bulan mentransfer Rp200.061, sedangkan kavling 10 untuk tiga bulan mentransfer Rp600.100.

Keputusan ini memakai kebiasaan yang sudah ada: warga tetap transfer manual, sedangkan aplikasi mendapatkan sinyal kuat untuk mencocokkan transaksi. Baris yang tidak cocok otomatis masih bisa ditinjau bendahara lewat antrean manual.

### Filter privasi di perangkat

CSV mutasi BCA dibaca dan disaring di perangkat bendahara. Transaksi non-iuran dibuang sebelum payload impor dibuat. Payload yang dikirim ke server hanya memuat kandidat iuran dalam bentuk tersanitasi: tanggal, nominal, bulan buku, hash dedupe, alasan kecocokan, kandidat kavling, dan jumlah bulan.

Batas ini dipilih karena rekening iuran adalah rekening pribadi bendahara. Data pribadi yang tidak dibutuhkan RT tidak perlu disimpan untuk menyelesaikan pekerjaan pencocokan iuran.

### Tanpa payment gateway atau scraping

Aplikasi tidak menarik pembayaran online, tidak membaca internet banking, dan tidak memakai WhatsApp Business API. Warga tetap transfer ke rekening yang sama, bendahara tetap mengunduh mutasi, dan pengingat dibuka sebagai pesan WhatsApp yang dicek bendahara sebelum dikirim.

Ruang lingkup itu menjaga aplikasi tetap sesuai pekerjaan utama: mencocokkan, mencatat, mengingatkan, dan melaporkan. Aplikasi juga tidak menyimpan kredensial bank.

### Integritas buku kas

Nominal disimpan sebagai integer sen. Penulisan penting memakai idempotency key, dan koreksi dibuat sebagai reversal supaya perubahan uang meninggalkan jejak. Laporan bulanan dihitung dari ledger yang sama dengan data operasional.

### Mode demo untuk portofolio

Demo tidak memakai data warga nyata. Script `pnpm seed:demo` mengisi SQLite terpisah dengan 46 kavling fiktif, pembayaran, pengeluaran, log pengingat, dan CSV mutasi fiktif yang tanggalnya mengikuti tanggal seed. Database hasil seed membawa flag `demo_mode`; UI menampilkan banner bahwa seluruh data fiktif pada layar login dan setelah login.

Seed sengaja dibuat lewat API aplikasi, bukan SQL mentah, supaya validasi, kode unik, alokasi pembayaran, dan guard yang diuji adalah jalur produksi yang sama.

## Hasil

Bagian ini belum memuat klaim metrik. Baseline menit kerja bendahara dan bukti pemakaian nyata masih menunggu milestone M0 (PERS-888).

Setelah M0 selesai, bagian ini akan membandingkan baseline tersebut dengan pemakaian setelah dua siklus. Bila M0 menunjukkan aplikasi tidak dipakai bendahara aktif, perbandingan akan memakai simulasi dan diberi label eksplisit “simulasi”. Tidak ada angka hasil yang ditulis sebelum bukti itu tersedia.

## Yang bisa dicoba di demo

- Masuk dengan passphrase demo yang tercantum di README.
- Melihat variasi status kavling, pembayaran, tunggakan, dan log pengingat.
- Mengimpor `data/mutasi-bca-demo.csv` yang dibuat `pnpm seed:demo` untuk melihat transaksi non-iuran terbuang oleh filter privasi.
- Membandingkan laporan kas dengan transaksi pengeluaran, pemasukan lain, dan pindah dana yang ada di dataset demo.

## Pertanyaan terbuka

- Deploy demo publik dan biaya hosting masih menunggu keputusan pemilik proyek.
- Bila endpoint ganti passphrase ditambahkan nanti, endpoint itu harus menolak perubahan saat `demo_mode` aktif.
