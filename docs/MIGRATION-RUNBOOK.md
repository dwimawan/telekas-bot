# Implementasi dan cutover Supabase

## Status terverifikasi — 2 Oktober 2026

- Migration `20261002061153_telekas_transactions.sql` tersimpan di `supabase/migrations/` dan diterapkan melalui MCP pada `erpxtgkbyoroydsioudx`.
- Snapshot awal: `migration-artifacts/snapshot-initial.json`, diambil `2026-10-02T06:14:59.848Z`, berisi metadata, nilai asli/terformat, baris fisik, dan batch UUID. Folder ini diabaikan Git dan file snapshot dibuat dengan izin `0600`.
- Dry-run: **2.156 baris / Rp310.749.641**; pengeluaran **2.154 / Rp310.665.741**, pemasukan **2 / Rp83.900**. Seluruh baris lolos validasi. Rincian per jenis, pencatat, tanggal, kategori, dan sumber dana tersedia pada sidecar `.summary.json`.
- 10 pengujian bot lulus pada **Node 24**: tanggal/nominal, paginasi, retry, webhook secret, batch parsial, kegagalan penyimpanan/notifikasi, siklus 25–24, history, batas tahun, dan kompatibilitas undo Sheets lintas cold start selama persiapan.
- Pengujian SQL langsung di proyek tujuan lulus: kunci unik Telegram, undo milik sendiri, penolakan pengguna/chat lain, kedaluwarsa, pemakaian ulang, dan soft delete. Fixture dibatalkan dalam subtransaction sehingga tidak meninggalkan transaksi uji.
- Production build dashboard lulus. Pengujian HTTP terhadap production server lokal dengan database mock lulus: login, akses bersama, 2.156 transaksi tanpa duplikasi, total, filter, parameter invalid, pembaruan data, soft delete, dan akses anonim.
- REST dengan publishable key ke ketiga tabel menghasilkan **401**; grants PostgreSQL juga menunjukkan tidak ada hak baca `anon`/`authenticated`. Tidak ditemukan nama credential Supabase/service account dalam `.next/static`.
- Advisori hanya memiliki INFO: [RLS tanpa policy publik](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy), sesuai desain backend-only, dan [indeks belum digunakan](https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index), sebelum trafik produksi.

**Keputusan pengguna:** cutover dijadwalkan nanti. **Belum selesai:** server key, impor historis, rekonsiliasi final, deployment, smoke test real end-to-end/UI, serta monitoring production. Jangan mengaktifkan Supabase dengan tabel transaksi kosong. Tidak ada deployment atau perubahan webhook Telegram production selama implementasi ini. Pemeriksaan read-only webhook menunjukkan pending updates `0` dan tidak ada last error tercatat.

## Pembaruan checkpoint — 6 Oktober 2026

- Server key tersedia pada `.env` lokal bot dan dashboard; keberadaan key di environment deployment belum diverifikasi. Jangan menyalin nilainya ke repository.
- Snapshot checkpoint `migration-artifacts/snapshot-2026-10-06.json` diambil pada `2026-10-06T08:14:34.978Z` (WIB, izin file `0600`). Dry-run lolos: **2.181 transaksi / Rp311.641.937**. Sebanyak 2.156 baris snapshot awal tetap identik; 25 baris baru ditambahkan tanpa pergeseran baris lama.
- Seluruh 2.181 baris checkpoint telah diimpor ke Supabase; `import` dan `reconcile` lulus dengan perbandingan tiap field, nilai asli, dan seluruh kelompok. Query MCP mengonfirmasi 2.181 baris, total Rp311.641.937, tanpa soft delete dan tanpa transaksi di luar provenance spreadsheet. Rincian tersedia di `migration-artifacts/snapshot-2026-10-06.json.summary.json`.
- Ini **bukan snapshot final**: penulisan ke Sheets belum dibekukan. Saat cutover tetap ambil snapshot final, dry-run, impor perubahan, dan reconcile; jika baris lama bergeser/berubah, hentikan impor dan investigasi. Jangan menganggap data Supabase sudah lengkap untuk mengaktifkan bot/dashboard production.
- `.env` bot lokal sudah memilih `TRANSACTION_STORE=supabase`, tetapi `TELEGRAM_WEBHOOK_SECRET` masih kosong. Sebelum deploy, siapkan secret webhook yang sama di bot dan registrasi Telegram, serta jalankan urutan freeze/cutover di bawah ini. Belum ada deployment atau perubahan webhook dalam pembaruan ini.

## Konfigurasi server

Pada bot dan dashboard-v2, isi environment lokal dan deployment:

```dotenv
TRANSACTION_STORE=supabase
SUPABASE_URL=https://erpxtgkbyoroydsioudx.supabase.co
SUPABASE_SECRET_KEY=<secret key server-only>
```

`SUPABASE_SECRET_KEY` menerima key `sb_secret_...` atau legacy **service-role** JWT menggunakan nama environment yang sama. Secret modern dikirim sebagai `apikey`; JWT legacy juga menggunakan `Authorization: Bearer`. Publishable/anon key bukan credential backend. Jangan gunakan `NEXT_PUBLIC_` dan jangan commit `.env`.

Tambahan bot:

```dotenv
TELEGRAM_WEBHOOK_SECRET=<secret acak 1-256 karakter A-Z a-z 0-9 _ ->
MIGRATION_PAUSED=false
```

Pertahankan `TELEGRAM_TOKEN`, `ALLOWED_CHAT_IDS`; dashboard tetap menggunakan `JWT_SECRET` dan `CREDENTIALS`. Credentials Google hanya diperlukan saat runtime masih `TRANSACTION_STORE=sheets`, snapshot, atau rollback. Default tanpa flag tetap Sheets agar deployment bertahap memungkinkan. Flag ini bukan mekanisme rollback tanpa rekonsiliasi.

## Konfirmasi identitas

Mapping berikut diperoleh melalui lookup Telegram, **dikonfirmasi pengguna pada sesi implementasi**, dan disimpan di `public.recorder_mappings` pada `2026-10-02T07:12:59.470802Z`:

| Nama historis / akun dashboard | ID Telegram |
| --- | --- |
| adwimawan | <ID Telegram akun 1> |
| soviaa21 | <ID Telegram akun 2> |

Identitas lainnya tidak diberi kepemilikan historis. Untuk penambahan/perubahan mapping, konfirmasi dahulu; jangan mengasumsikan urutan `ALLOWED_CHAT_IDS` atau kecocokan username sebagai bukti identitas.

Untuk mapping tambahan yang sudah dikonfirmasi, gunakan MCP sebagai DML:

```sql
insert into public.recorder_mappings
  (historical_name, dashboard_username, telegram_user_id, confirmed_at)
values
  ('<nama historis>', '<akun dashboard>', '<ID Telegram terkonfirmasi>', now());
```

Riwayat/laporan bot menggabungkan transaksi baru berdasarkan ID Telegram dan transaksi historis berdasarkan mapping terkonfirmasi. Dashboard tetap dapat membaca bersama, dengan default filter akun login. Undo hanya memilih transaksi terakhir yang dimiliki pengguna; konfirmasi diikat pengguna/chat dan berlaku 10 menit. Tombol lama berbasis baris ditolak.

## Snapshot, dry-run, impor, rekonsiliasi

Jalankan dari `telekas-bot` dengan environment Google untuk snapshot dan environment Supabase untuk impor/reconcile:

```bash
node scripts/migrate-transactions.js snapshot migration-artifacts/snapshot-final.json
node scripts/migrate-transactions.js dry-run migration-artifacts/snapshot-final.json
node scripts/migrate-transactions.js import migration-artifacts/snapshot-final.json
node scripts/migrate-transactions.js reconcile migration-artifacts/snapshot-final.json
```

Snapshot menolak overwrite, memeriksa WIB, dan membaca nilai asli dua kali untuk mendeteksi perubahan saat pengambilan. Ini melengkapi penghentian penulisan; bukan pengganti freeze. Tanggal teks menggunakan kontrak `DD/MM/YYYY` bot atau ISO, serial Google menggunakan epoch 1899-12-30, timestamp lokal WIB dikonversi ke UTC. Format tidak didukung/tanggal invalid ditolak dengan nomor baris. Nilai uang harus numerik asli dan aman untuk JavaScript.

Impor mempertahankan seluruh baris, termasuk baris identik, memakai unique spreadsheet/tab/baris, dan menolak sumber lama yang berubah/bergeser. Jika transaksi dihapus dari Sheets sebelum snapshot final, nomor baris bisa bergeser: **jangan memaksa impor lanjutan**. Selidiki perbedaan dan susun migration data tersendiri sebelum aktivasi. Importer tidak menghapus/menimpa data diam-diam.

Rekonsiliasi memeriksa setiap field, timestamp, nilai mentah, jumlah, total, dan seluruh kelompok; database yang kehilangan/mengubah baris menyebabkan exit nonzero. Impor dapat diulang dengan snapshot sama tanpa duplikasi. Snapshot yang dibaca ulang setelah perubahan harus ditinjau kembali.

## Urutan cutover

1. Siapkan environment kedua deployment, mapping terkonfirmasi, dan release teruji. Pastikan Google credentials masih tersedia pada release Sheets.
2. Deploy bot dengan `TRANSACTION_STORE=sheets`, secret webhook, dan `MIGRATION_PAUSED=true`. Respons **503** selama freeze membuat Telegram mempertahankan update untuk retry. Tunggu request Sheets yang sudah berjalan selesai dan hentikan penulisan lain/manual ke spreadsheet. Freeze singkat; pending updates Telegram memiliki batas retensi.
3. Daftarkan webhook dengan secret yang sama: `node scripts/set-webhook.js https://<bot-domain>`. Script mempertahankan pending updates (`drop_pending_updates=false`). Pastikan URL dan antrean pada `check-webhook` benar.
4. Ambil snapshot final, dry-run, impor, dan reconcile. Bandingkan baseline final dan riwayat/laporan terhadap snapshot.
5. Deploy dashboard `TRANSACTION_STORE=supabase`; deploy bot `TRANSACTION_STORE=supabase` dengan pause masih aktif. Verifikasi akses server key melalui transaksi historis dan login dashboard.
6. Buka pause (`MIGRATION_PAUSED=false`) dan pastikan webhook secret tetap cocok. Pantau draining pending updates dan tidak ada duplikasi berdasarkan bot/update/posisi input.
7. Smoke test real: catat satu transaksi dan batch → refresh dashboard/grafik/filter → undo milik sendiri → refresh dashboard/laporan. Uji akun kedua dan penolakan tombol milik pengguna lain. Catat UUID transaksi uji dan hasilnya.
8. Pantau Vercel function logs, error penyimpanan/query, Telegram `getWebhookInfo`, pending count, serta advisori Supabase. Arsipkan snapshot final dan hasil rekonsiliasi di lokasi backup privat.

Penyimpanan Supabase gagal menghasilkan 503 untuk retry; update yang sama menggunakan unique source sehingga transaksi yang sudah tersimpan tidak dicatat ulang meskipun notifikasi gagal. Batch mempertahankan sukses parsial dan melanjutkan retry baris yang belum tersimpan.

## Pengujian ulang

```bash
# telekas-bot, runtime Node 24
npm test
# telekas-dashboard-v2
npm run build
npm run test:migration
```

Test dashboard memakai server production lokal dan mock REST; tidak menyentuh database atau Telegram production. Build wajib dijalankan dahulu. Pemeriksaan visual chart/filter serta smoke test dengan server key asli masih harus dilakukan saat cutover.

## Rollback

1. Pause bot dan tunggu request in-flight selesai. Jangan menerima penulisan Sheets dan Supabase bersamaan.
2. Ekspor seluruh transaksi Supabase sebelum mengubah flag:

   ```bash
   node scripts/migrate-transactions.js export migration-artifacts/supabase-before-rollback.json
   ```

3. Rekonsiliasi terhadap snapshot final. Transaksi baru Telegram aktif (tanpa provenance Sheets) harus disalin tepat satu kali ke sembilan kolom Sheets; transaksi historis yang di-soft-delete harus disesuaikan pada Sheets. Pertahankan ID asal dalam audit terpisah dan timestamp/tanggal WIB. Ekspor juga menyertakan baris deleted untuk rekonsiliasi, jangan append semuanya.
4. Verifikasi jumlah, nominal per kelompok, dan urutan history pada hasil Sheets. Penghapusan baris dapat mengubah posisi fisik; cocokkan dengan snapshot/nilai asli, bukan nomor baris setelah penghapusan saja.
5. Kembalikan kedua aplikasi ke `TRANSACTION_STORE=sheets` setelah hasil rekonsiliasi sesuai. Pertahankan secret webhook, pending updates, dan backup Supabase. Pantau retry agar update yang sudah diproses Supabase tidak masuk Sheets dua kali; pending replay harus direkonsiliasi sebelum resume.

Rollback data belum diotomatisasi karena membutuhkan pencocokan perubahan dan antrean Telegram. Mengganti flag saja dapat menghilangkan atau menduplikasi transaksi dalam tampilan.
