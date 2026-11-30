# Rencana Migrasi Google Sheets ke Supabase

Tanggal penyusunan: 2 Oktober 2026.

Status (6 Oktober 2026): implementasi kode bot/dashboard, schema remote, importer, pengujian otomatis, production build, dan pemetaan identitas terkonfirmasi selesai. Server key sudah tersedia di `.env` lokal kedua aplikasi; snapshot checkpoint 2.181 transaksi telah diimpor dan direkonsiliasi. Pengguna memilih menjadwalkan cutover nanti. Snapshot final setelah freeze, impor delta/rekonsiliasi final, konfigurasi deployment/webhook secret, deployment, dan cutover masih tertunda. Runtime production belum dialihkan. Lihat [runbook implementasi](MIGRATION-RUNBOOK.md).

## 1. Tujuan dan cakupan

Migrasikan penyimpanan transaksi dari Google Sheets ke Supabase untuk:

- `telekas-bot`: pencatatan Telegram, laporan, riwayat, dan undo.
- `telekas-dashboard-v2`: pembacaan transaksi, filter, dan visualisasi.

Proyek tujuan:

| Konfigurasi | Nilai |
| --- | --- |
| Nama proyek | Telekas Project |
| Project ref | `erpxtgkbyoroydsioudx` |
| Region | `ap-southeast-1` (Singapore) |
| API URL | `https://erpxtgkbyoroydsioudx.supabase.co` |

Gunakan MCP Supabase untuk inspeksi, penerapan migration, rekonsiliasi, dan pemeriksaan advisori. MCP merupakan alat pengembangan; aplikasi mengakses Supabase melalui koneksi backend saat runtime.

## 2. Keputusan yang telah dikonfirmasi

1. Gunakan proyek Supabase **Telekas Project** yang tersedia melalui MCP.
2. Impor **seluruh transaksi historis** dari spreadsheet.
3. Migrasikan **bot dan dashboard-v2**.
4. Pertahankan login dashboard dan **akses bersama**: semua akun dashboard yang terdaftar boleh melihat seluruh transaksi serta menggunakan filter pencatat.
5. `/undo` hanya boleh membatalkan **transaksi terakhir milik pengguna sendiri**.

## 3. Hasil pemeriksaan awal

Pemeriksaan dilakukan secara read-only terhadap kode, Supabase, dan spreadsheet.

| Komponen | Temuan |
| --- | --- |
| Supabase | Schema `public` kosong; belum ada migration; pemeriksaan advisori keamanan tidak menemukan temuan |
| Spreadsheet | Satu tab `Transaksi`, dengan struktur sembilan kolom sesuai implementasi bot |
| Data historis | **2.156 transaksi**: 2.154 pengeluaran dan 2 pemasukan |
| Total nominal | **Rp310.749.641**, penjumlahan nominal seluruh transaksi, bukan saldo bersih |
| Nominal | Semua nilai asli berupa angka bulat yang valid |
| Pencatat | `adwimawan` dan `soviaa21`, sesuai nama akun dashboard |
| Kelengkapan | Tidak ditemukan transaksi tanpa tanggal, pencatat, atau timestamp |
| Tanggal | Campuran teks, angka serial Google Sheets, dan teks yang berisi angka serial |
| Zona waktu spreadsheet | `Asia/Jakarta` |
| Locale spreadsheet | `en_US` |
| Konfigurasi Supabase | Belum tersedia pada environment lokal kedua aplikasi |

Angka di atas merupakan baseline saat pemeriksaan. Ambil ulang baseline pada snapshot final jika pencatatan masih berlangsung.

### 3.1. Struktur spreadsheet saat ini

| Kolom | Header | Properti bot | Properti dashboard-v2 |
| --- | --- | --- | --- |
| A | Tanggal Transaksi | `tanggalTransaksi` | `tanggal` |
| B | Jenis | `jenis` | `jenis` |
| C | Nominal | `nominal` | `nominal` |
| D | Kategori | `kategori` | `kategori` |
| E | Keterangan | `keterangan` | `keterangan` |
| F | Source | `sof` | `source` |
| G | Sumber Data | `sumberData` | `sumberData` |
| H | Created By | `createdBy` | `createdBy` |
| I | Timestamp | `timestamp` | `timestamp` |

Kolom F adalah sumber dana; kolom G adalah sumber input data. Pertahankan perbedaan ini pada schema baru.

### 3.2. Temuan teknis penting

- Bot menggunakan JavaScript/CommonJS, native `fetch`, dan webhook Vercel. Manifest meminta Node `24.x`.
- Dashboard-v2 menggunakan Next.js 14.2.35 dan App Router. Transaksi dibaca melalui API server-side; tidak ada operasi tulis transaksi dari dashboard.
- Undo bot saat ini memakai nomor baris spreadsheet dan mengambil transaksi terakhir secara global.
- Identitas pencatat bot saat ini berasal dari username atau first name Telegram, bukan ID pengguna yang stabil.
- Beberapa perbandingan tanggal laporan bot menggunakan string `DD/MM/YYYY`, sehingga dapat salah pada batas bulan/tahun.
- Parser nominal pada pembaca Sheets bot dan dashboard berbeda. Impor harus menggunakan nilai numerik asli; jangan mengimpor melalui hasil normalisasi salah satu pembaca tersebut.
- Dashboard saat ini membaca semua transaksi sebelum filter dan agregasi. Data sudah melebihi 1.000 baris, sehingga paginasi API Supabase wajib ditangani.
- Dokumentasi lama yang menyebut tujuh kolom tidak sesuai dengan implementasi sembilan kolom saat ini.

## 4. Tahapan implementasi

### Tahap 1 — Membuat schema melalui MCP Supabase

Siapkan migration SQL yang disimpan di repository, kemudian terapkan melalui MCP setelah menginspeksi ulang keadaan schema.

Struktur inti yang direncanakan:

#### `transactions`

- UUID sebagai identitas transaksi permanen.
- Tanggal transaksi bertipe PostgreSQL `date`.
- Jenis transaksi dan nominal rupiah berupa bilangan bulat, dengan batas presisi yang aman untuk JavaScript.
- Kategori, keterangan, sumber dana, dan sumber input data.
- Nama pencatat historis serta identitas pencatat yang stabil.
- ID pengguna, chat, message, update Telegram, dan posisi baris input batch untuk transaksi baru.
- Timestamp pencatatan bertipe `timestamptz`, terpisah dari waktu impor.
- Urutan pencatatan untuk mempertahankan perilaku riwayat.
- `deleted_at` untuk soft delete.
- Provenance impor: spreadsheet, tab, nomor baris asli, batch impor, dan nilai asli sembilan kolom.

#### Pemetaan pencatat

Hubungkan akun dashboard, nama pencatat historis, dan ID Telegram yang stabil. Konfirmasi pemetaan sebelum memberikan kepemilikan atas transaksi historis; kecocokan nama akun belum membuktikan identitas Telegram.

#### Konfirmasi undo

Ikat konfirmasi ke UUID transaksi, pengguna, chat, masa berlaku, dan status penggunaan. Konfirmasi hanya boleh digunakan satu kali.

Tambahkan:

- Indeks pencatat/tanggal dan urutan pencatatan.
- Kunci unik asal transaksi Telegram, termasuk identitas bot, update ID, dan posisi baris input, agar retry tidak menggandakan transaksi.
- Kunci unik asal spreadsheet/baris agar pengulangan impor tidak menggandakan data.
- RLS dan pembatasan akses publik. Semua akses transaksi dilakukan melalui backend yang menjalankan otorisasi aplikasi.

Pertahankan kategori dan sumber dana historis tanpa memaksakan daftar nilai baru yang dapat menolak data lama.

### Tahap 2 — Membuat importer dan merekonsiliasi data

Importer membaca nilai asli spreadsheet, bukan hasil normalisasi bot atau dashboard.

Urutan kerja:

1. Ambil snapshot lengkap beserta metadata spreadsheet, nomor baris fisik, nilai asli, dan representasi terformat yang diperlukan untuk audit.
2. Konversi tanggal teks, serial numerik Google Sheets, dan teks berisi serial menggunakan zona waktu `Asia/Jakarta`.
3. Validasi tanggal kalender, nominal, dan timestamp. Jangan menebak format tanggal ambigu hanya dari locale atau tampilan.
4. Pertahankan nilai asli dan catat baris bermasalah beserta alasannya untuk ditinjau; jangan menggantinya diam-diam dengan nol atau tanggal default.
5. Jalankan dry-run dan tinjau hasil validasi sebelum impor.
6. Impor menggunakan identitas sumber yang unik agar aman diulang.
7. Bandingkan jumlah transaksi dan total nominal per jenis, pencatat, tanggal, kategori, dan sumber dana.
8. Periksa urutan riwayat serta contoh laporan sebelum dan sesudah impor.

Baseline awal: **2.156 transaksi / Rp310.749.641**. Snapshot final menjadi acuan cutover.

Pertahankan transaksi identik yang memang berada pada baris berbeda. Jangan melakukan deduplikasi berdasarkan tanggal, deskripsi, dan nominal saja. Transaksi yang sudah dihapus dari spreadsheet tidak dapat dipulihkan dari tab aktif tanpa arsip atau backup.

### Tahap 3 — Mengganti penyimpanan bot

Alihkan akses persistence di `telekas-bot/lib/handlers.js` dari Sheets ke repository Supabase. Bersihkan import Sheets yang tidak lagi digunakan pada `lib/reports.js`.

Perubahan perilaku dan kontrak:

- Propagasikan ID pengguna/chat/message/update Telegram ke handler dan repository.
- Pertahankan respons per baris pada input multiline serta hasil parsial yang sudah menjadi perilaku bot.
- Cegah transaksi ganda saat update dikirim ulang. Kegagalan pengiriman notifikasi tidak boleh menghasilkan pencatatan ulang.
- Gunakan ID Telegram yang stabil untuk transaksi baru; akses riwayat lama melalui pemetaan pencatat yang dikonfirmasi.
- `/undo` memilih transaksi terakhir milik pengguna sendiri, lalu melakukan soft delete dengan pemeriksaan kepemilikan dan konfirmasi satu kali.
- Tolak tombol undo lama berbasis nomor baris dan minta pengguna menjalankan `/undo` kembali.
- Gunakan perbandingan tanggal yang benar untuk laporan, termasuk minggu yang melintasi bulan/tahun.
- Pertahankan siklus bulanan bot **tanggal 25–24** serta statistik pengeluaran dan urutan riwayat yang ada.
- Verifikasi secret webhook Telegram sebelum memproses update.
- Tangani kegagalan penyimpanan agar retry dapat terjadi tanpa duplikasi; jangan mengakui keberhasilan pencatatan sebelum data tersimpan.
- Gunakan pesan kesalahan yang aman bagi pengguna tanpa mengekspos detail credential atau respons internal database.

### Tahap 4 — Mengganti sumber data dashboard-v2

Pertahankan UI, login, dan akses bersama. Tambahkan repository Supabase server-side, lalu ubah `telekas-dashboard-v2/app/api/transactions/route.js` untuk menggunakan repository tersebut.

Ganti ketergantungan runtime pada:

- `telekas-dashboard-v2/lib/sheets.js`.
- `telekas-dashboard-v2/lib/googleAuth.js`.

Repository mengembalikan kontrak data yang telah digunakan UI:

```text
id, tanggal, jenis, nominal, kategori, keterangan,
source, sumberData, createdBy, timestamp
```

Persyaratan query:

- Validasi parameter dan terapkan filter tanggal/pencatat di database.
- Ambil seluruh halaman hasil yang dibutuhkan grafik dan total; jangan berhenti pada halaman pertama.
- Gunakan urutan deterministik dengan tie-breaker ID.
- Abaikan transaksi yang sudah di-soft-delete.
- Konversi nominal secara konsisten sebelum agregasi di JavaScript.
- Hindari interpretasi tanggal transaksi berdasarkan zona waktu browser.
- Mulai dengan query transaksi tanpa cache dan respons API privat/no-store agar refresh mencerminkan perubahan bot.
- Perbarui pilihan filter bersama data saat refresh.
- Pertahankan pengecualian `/api/*` dari cache service worker.

### Tahap 5 — Konfigurasi, dokumentasi, dan verifikasi

Tambahkan environment server-side untuk kedua aplikasi:

```text
SUPABASE_URL=https://erpxtgkbyoroydsioudx.supabase.co
SUPABASE_SECRET_KEY=<server-only secret>
```

Jika menggunakan legacy service-role key, tetapkan nama konfigurasi yang konsisten dan dokumentasikan pilihan tersebut. Jangan menambahkan prefix `NEXT_PUBLIC_` pada credential istimewa.

Publishable key tersedia melalui MCP, tetapi bukan credential yang digunakan untuk operasi backend istimewa. Secret key perlu disediakan melalui environment lokal/deployment dan tidak disimpan di repository atau dokumen ini.

Pertahankan autentikasi dashboard yang ada. JWT dashboard saat ini bukan JWT Supabase Auth, sehingga kebijakan berbasis `auth.uid()` tidak otomatis mengenali akun tersebut. Backend harus tetap memverifikasi sesi sebelum mengakses data melalui credential istimewa.

Perbarui `.env.example`, README, dokumentasi setup/testing, dan script webhook yang terkait. Registrasi webhook saat cutover harus mempertahankan pending updates.

Verifikasi yang diperlukan:

- Rekonsiliasi seluruh data historis, termasuk tanggal campuran dan total nominal.
- Pencatatan tunggal, input batch, retry update, serta penanganan kegagalan penyimpanan/notifikasi.
- Undo milik sendiri, konfirmasi berulang/kedaluwarsa, dan penolakan penghapusan transaksi milik pengguna lain.
- Laporan lintas bulan/tahun, siklus 25–24, dan urutan history.
- Kelengkapan query/agregasi dengan lebih dari 1.000 transaksi.
- Login dashboard, akses bersama, filter, grafik, serta refresh setelah pencatatan dan undo.
- Penolakan akses anonim/publishable-key yang tidak diberi hak dan tidak adanya secret dalam bundle browser.
- Pemeriksaan bot pada runtime yang sesuai dan production build dashboard.
- Pemeriksaan advisori keamanan/performa Supabase setelah perubahan schema.

### Tahap 6 — Cutover terkoordinasi

Setelah verifikasi lulus:

1. Hentikan sementara penulisan ke spreadsheet untuk memperoleh snapshot final yang konsisten.
2. Ambil snapshot final, perbarui baseline, dan impor perubahan terakhir.
3. Jalankan rekonsiliasi final.
4. Alihkan bot dan dashboard-v2 ke Supabase secara terkoordinasi.
5. Jalankan smoke test: pencatatan → tampil di dashboard → undo → perubahan terlihat pada laporan/dashboard.
6. Pantau kesalahan webhook, penyimpanan, query, dan duplikasi transaksi.
7. Simpan snapshot spreadsheet untuk audit dan rollback.

Jika rollback diperlukan, ekspor dan rekonsiliasi transaksi yang hanya ada di Supabase sebelum mengembalikan sumber data ke Sheets. Mengganti konfigurasi saja dapat membuat transaksi baru hilang dari tampilan atau terduplikasi.

## 5. Checklist penyelesaian

- [x] Server key lokal dan pemetaan pencatat siap; environment deployment belum diverifikasi.
- [x] Migration SQL tersimpan dan diterapkan melalui MCP.
- [x] RLS, grants, indeks, serta kunci unik diverifikasi.
- [x] Dry-run importer ditinjau (snapshot awal, bukan snapshot final).
- [x] Data historis dari snapshot checkpoint 6 Oktober diimpor dan direkonsiliasi; delta snapshot final belum diimpor.
- [x] Jalur Supabase bot diimplementasikan; aktivasi production menunggu cutover.
- [x] Undo Supabase berbasis UUID, kepemilikan, chat, TTL, dan konfirmasi satu kali.
- [x] Jalur Supabase dashboard-v2 diimplementasikan dengan paginasi keyset lengkap.
- [ ] Pemeriksaan, build, dan smoke test lulus.
- [ ] Dokumentasi serta environment deployment diperbarui.
- [ ] Snapshot final, cutover, dan monitoring selesai.
- [x] Snapshot awal dan checkpoint sumber serta prosedur rollback tersedia; snapshot final belum diambil.

## 6. Referensi

- [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase API Keys](https://supabase.com/docs/guides/api/api-keys)
- [Supabase Local Development](https://supabase.com/docs/guides/local-development)
