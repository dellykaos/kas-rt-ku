## Menjalankan dengan Docker

Persiapan sekali dari clone bersih:

```sh
cp .env.example .env
docker compose up -d --build
```

Aplikasi tersedia di `http://127.0.0.1:13000`. Port sengaja dipublikasikan hanya di loopback, bukan `0.0.0.0`, supaya tidak terbuka ke jaringan lokal. Data SQLite disimpan di volume Docker bernama `kasrt-data` dan tetap ada saat container dibuat ulang.

Perintah operasional:

```sh
# menjalankan
docker compose up -d

# menghentikan
docker compose down

# melihat log
docker compose logs -f
```

Setelah mengubah `.env`, jalankan ulang `docker compose up -d` supaya container memakai nilai terbaru.

## Backup

```sh
./scripts/backup.sh
```

Script membuat arsip `kasrt-backup-<tanggal>.tar.gz` di direktori kerja. Untuk volume aplikasi utama, script membekukan service `app` sejenak selama arsip dibuat supaya file SQLite dan WAL tersalin dalam keadaan konsisten, lalu service otomatis dilanjutkan. Untuk memakai volume atau direktori lain:

```sh
VOLUME_NAME=kasrt-data BACKUP_DIR=/path/backup ./scripts/backup.sh
```

## Restore

```sh
./scripts/restore.sh ./kasrt-backup-<tanggal>.tar.gz
```

Restore menimpa seluruh isi volume `kasrt-data`, jadi script selalu meminta konfirmasi dengan mengetik `RESTORE`. Sebelum menimpa, script membuat arsip pengaman `kasrt-pre-restore-<tanggal>.tar.gz` berisi data volume yang sedang aktif. Untuk volume aplikasi utama, script menghentikan service `app` selama restore lalu menjalankannya kembali setelah restore berhasil; kalau restore gagal, service dibiarkan berhenti supaya database setengah jadi tidak dipakai. Batalkan dengan mengetik apa pun selain `RESTORE` atau menekan Enter.

Untuk menguji restore ke volume lain tanpa menyentuh volume aktif:

```sh
VOLUME_NAME=kasrt-restore-test ./scripts/restore.sh ./kasrt-backup-<tanggal>.tar.gz
```

Setelah restore ke volume aktif, jalankan ulang aplikasi:

```sh
docker compose up -d
```

## Pengembangan lokal tanpa Docker

```sh
pnpm install
pnpm dev
```

Verifikasi sebelum perubahan dikirim:

```sh
pnpm test
pnpm typecheck
pnpm build
```
