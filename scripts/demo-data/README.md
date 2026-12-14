# Data demo Kas RT-ku

Seluruh data di direktori ini fiktif dan hanya untuk mode demo portofolio.

- Akun demo: `bendahara` / `demo-kasrt`, `rt.demo` / `demo-rt`, `viewer.demo` / `demo-viewer`
- Rekening CSV mutasi fiktif: `1234567890` a.n. `BENDAHARA CONTOH`
- Prefix nomor WA fiktif: `62812000000xx`

Jalankan dari root repo:

```sh
pnpm seed:demo -- --db ./data/demo.db
DB_PATH=./data/demo.db pnpm dev
```

Seed menulis CSV mutasi fiktif ke `./data/mutasi-bca-demo.csv` (atau direktori yang sama dengan `--db`). File ini tidak disimpan di repo karena tanggalnya dibangkitkan mengikuti tanggal seed; gunakan file itu untuk mencoba alur impor.

Gunakan `--force` hanya untuk database demo yang boleh dibuang dan di-seed ulang. Script menolak path production `data/kas-rt.db`, target di volume production `/data`, dan path yang sama dengan `DB_PATH` walaupun `--force` diberikan.
