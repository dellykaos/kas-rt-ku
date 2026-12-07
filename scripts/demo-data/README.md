# Data demo Kas RT-ku

Seluruh data di direktori ini fiktif dan hanya untuk mode demo portofolio.

- Passphrase demo: `demo-kasrt`
- Rekening fixture: `1234567890` a.n. `BENDAHARA CONTOH`
- Prefix nomor WA fiktif: `62812000000xx`

Jalankan dari root repo:

```sh
pnpm seed:demo -- --db ./data/demo.db
DB_PATH=./data/demo.db pnpm dev
```

Gunakan `--force` hanya untuk database demo yang boleh dibuang dan di-seed ulang. Script menolak path production `data/kas-rt.db` dan path yang sama dengan `DB_PATH` walaupun `--force` diberikan.
