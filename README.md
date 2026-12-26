# Chatbot Telegram MagangHub Monev

Chatbot Telegram berbasis **Node.js (ESM) + grammY** yang dirancang untuk di-deploy di **Vercel** (Fluid Compute + Vercel Schedules) dengan penyimpanan **Upstash Redis** dan **Google Gemini AI**.

Bot ini membantu peserta magang (baik **non-IT** maupun **IT**) untuk:
- **Reminder otomatis mengikuti jadwal kerja & zona waktu peserta**: mengecek status absen lewat API Monev setiap hari pukul **15:45–16:00 waktu lokal** (mengikuti konfigurasi `TIMEZONE` / `vercel.json`), lalu otomatis melewati hari **jadwal libur posisi** (`is_scheduled_off_day`, seperti Sabtu–Minggu, Kamis–Minggu, atau jadwal shift lainnya), hari libur nasional (`is_holiday`), dan hari yang sudah terisi.
- **Menyusun laporan harian high-level dengan AI**: otomatis menghasilkan 3 field wajib Monev (`activity_log`, `lesson_learned`, `obstacles`) dengan panjang masing-masing **minimal 100 karakter**.
  - **Mode Non-IT / Tanpa Git** (`GIT_PROVIDER=none`): cukup kirim catatan singkat kegiatan harian (misal `/absen bantu rapat evaluasi dan rekap berkas`), AI akan menyusun draft laporannya.
  - **Mode IT / Dengan Git** (`github`, `gitlab`, atau `both`): otomatis membaca commit hari ini sesuai `TIMEZONE` dari repo yang sudah di-push untuk dirangkum, dan otomatis meminta catatan manual jika hari itu tidak ada commit.
- **Konfirmasi sebelum kirim**: selalu menampilkan preview 3 field + jumlah karakter dan tombol inline (`Kirim Absen`, `Revisi AI`, `Tulis Ulang / Input Manual`, `Batal`).
- **Statistik & Kesiapan Uang Saku**: dashboard progres magang total, rekap kehadiran & kuota izin 3 hari per periode (`/stats`), serta rasio hari dibayar dan daftar blocker/tanggal pending mentor (`/uangsaku`).
- **Manajemen sesi aman**: menangani rotasi `monev_refresh_token` secara otomatis di Upstash Redis dengan *distributed lock* agar sesi tetap aktif hingga 30 hari.

Dokumentasi teknis endpoint API Monev tersedia di [docs/maganghub-monev-api.md](docs/maganghub-monev-api.md).

---

## Struktur Proyek

```text
chatbot-tele/
├── api/
│   ├── webhook.js          # Endpoint webhook Telegram (Vercel Function)
│   └── reminder.js         # Private scheduled function (Vercel Schedules)
├── src/
│   ├── config.js           # Loader & parser environment variables
│   ├── utils/              # Helper bersama tanggal/zona waktu IANA & format Rupiah
│   ├── store/              # Store factory + driver (Upstash Redis, file lokal, in-memory)
│   ├── monev/              # Klien auth/refresh, wrapper endpoint, validator, & kalkulasi periode
│   ├── git/                # Pembaca commit GitHub & GitLab API (shared adapter, opsional)
│   ├── ai/                 # Skema/prompt terisolasi & generator laporan Google Gemini
│   └── bot/                # Router grammY (errorBoundary), keyboards, formatters/, & flows/
├── scripts/
│   ├── dev-polling.mjs     # Runner lokal (long-polling) untuk uji coba di laptop
│   ├── set-webhook.mjs     # CLI set/info/delete webhook Telegram
│   └── test-refresh.mjs    # Skrip uji rotasi refresh token Monev
├── test/                   # Unit test (node:test) & helper mock di test/helpers/
├── docs/                   # Dokumentasi hasil inspeksi API Monev
├── vercel.json             # Konfigurasi Vercel Schedules (default timezone: Asia/Jakarta)
└── .env.example            # Template environment variables
```

---

## 1. Persiapan Kredensial

Sebelum menjalankan bot, siapkan kredensial berikut:

### A. Telegram Bot Token & Chat ID (Wajib)
1. Buka Telegram, cari **`@BotFather`** (centang biru), lalu kirim `/newbot`.
2. Ikuti instruksi nama & username bot (harus diakhiri `bot`), lalu salin **Bot Token** → `TELEGRAM_BOT_TOKEN`.
3. Dapatkan **Chat ID** pribadi Anda (misal lewat `@userinfobot` atau jalankan bot lokal dulu lalu kirim `/start` — bot akan menampilkan ID Anda) → `TELEGRAM_ALLOWED_CHAT_ID`.
   > Hanya `TELEGRAM_ALLOWED_CHAT_ID` ini yang dapat mengakses bot demi keamanan akun Anda.

### B. Cookie `monev_refresh_token` MagangHub Monev (Wajib)
1. Buka jendela **Incognito / Private** di Chrome agar sesi bot terpisah dari sesi browser harian Anda.
2. Login ke `https://monev.maganghub.kemnaker.go.id` lewat SIAPKerja ID.
3. Buka **DevTools (`F12`) → tab Application → Cookies → `https://monev-api.maganghub.kemnaker.go.id`**.
4. Klik baris **`monev_refresh_token`**, lalu salin nilainya pada panel **Cookie Value** → `MONEV_REFRESH_TOKEN`.
5. **Tutup jendela Incognito tanpa menekan tombol Logout** (menekan Logout akan mencabut token).

> [!IMPORTANT]
> Jangan memakai sesi login yang sama di browser dan bot secara bersamaan, karena `monev_refresh_token` **berotasi** setiap kali refresh. Token berlaku ±30 hari; jika habis, Anda cukup memperbaruinya langsung dari chat Telegram lewat perintah `/settoken`.

### C. Google Gemini API Key (Wajib)
1. Buka [Google AI Studio](https://aistudio.google.com/apikey) dan buat API Key (tersedia Free Tier).
2. Simpan sebagai `GEMINI_API_KEY`.

### D. Upstash Redis (Wajib untuk Deploy Vercel)
- Gratis permanen di Vercel Marketplace (Free Tier: 500.000 command/bulan, 250 MB storage, tanpa kartu kredit).
- Diperlukan karena filesystem Vercel tidak permanen, sedangkan `monev_refresh_token` berubah setiap kali refresh dan bot perlu menyimpan draft percakapan antar-pesan.
- Env var yang dibutuhkan: `KV_REST_API_URL` dan `KV_REST_API_TOKEN` *(otomatis dibuat oleh integrasi Upstash Vercel; `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` juga didukung)*.

### E. GitHub / GitLab Token (Opsional — khusus peserta IT)
- **Peserta non-IT**: cukup set `GIT_PROVIDER=none` dan kosongkan variabel Git.
- **Peserta IT — GitHub (`GIT_PROVIDER=github` atau `both`)**:
  - **`GITHUB_REPOS`**: Formatnya `owner/repo` (tanpa `https://github.com/` dan tanpa `.git`). Jika lebih dari satu repo, pisahkan dengan koma (misal: `fauzan/web-absen,tim-magang/backend-api`).
  - **`GITHUB_TOKEN`**: Wajib diisi jika repo bersifat **private** (dan tetap disarankan untuk repo public agar limit API lebih longgar). Cara buat di GitHub (paling aman, read-only):
    1. Buka GitHub → **Settings** (pojok kanan atas foto profil) → **Developer settings** (paling bawah sidebar kiri) → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
    2. **Repository access**: pilih *Only select repositories* (pilih repo magang Anda) atau *All repositories*.
    3. **Permissions → Repository permissions → `Contents`**: pilih **Read-only**.
    4. Klik **Generate token**, lalu salin hasilnya (`github_pat_...`) ke `GITHUB_TOKEN`.
    > *Catatan:* Jika repo milik organisasi/perusahaan yang membatasi fine-grained token, Anda bisa memakai **Tokens (classic)** dengan centang scope **`repo`** saja.
  - **`GIT_AUTHOR`** *(opsional)*: Isi username GitHub atau email commit Anda (pisahkan dengan koma jika lebih dari satu) agar commit rekan tim tidak ikut terambil.
- **Peserta IT — GitLab (`GIT_PROVIDER=gitlab` atau `both`)**:
  - Buat Personal Access Token (`read_api` / `read_repository`), isi `GITLAB_TOKEN` dan `GITLAB_PROJECTS=group/project1` (atau numeric project ID).
- **Privasi kode**: Bot **hanya membaca pesan commit dan nama file berubah**, tidak pernah mengirim isi kode atau diff ke AI.

---

## 2. Daftar Environment Variables

Salin [.env.example](.env.example) menjadi `.env` untuk penggunaan lokal, atau masukkan ke **Vercel → Project Settings → Environment Variables**.

| Variabel | Wajib | Keterangan |
|---|---|---|
| `TIMEZONE` | Opsional | Zona waktu IANA peserta: `Asia/Jakarta` (WIB, default), `Asia/Makassar` (WITA), atau `Asia/Jayapura` (WIT) |
| `TELEGRAM_BOT_TOKEN` | Ya | Token bot dari `@BotFather` |
| `TELEGRAM_ALLOWED_CHAT_ID` | Ya | Numeric Chat ID pemilik bot |
| `TELEGRAM_WEBHOOK_SECRET` | Prod | String acak min. 16 karakter untuk validasi header webhook Telegram |
| `TELEGRAM_WEBHOOK_URL` | CLI | URL production webhook (`https://<domain>.vercel.app/api/webhook`) |
| `KV_REST_API_URL` | Prod | URL REST Upstash Redis (otomatis terisi oleh Vercel Marketplace; fallback: `UPSTASH_REDIS_REST_URL`) |
| `KV_REST_API_TOKEN` | Prod | Token REST Upstash Redis (otomatis terisi oleh Vercel Marketplace; fallback: `UPSTASH_REDIS_REST_TOKEN`) |
| `MONEV_API_BASE` | Ya | Default: `https://monev-api.maganghub.kemnaker.go.id/api/v1` |
| `MONEV_ORIGIN` | Ya | Default: `https://monev.maganghub.kemnaker.go.id` |
| `MONEV_REFRESH_TOKEN` | Awal | Nilai awal cookie `monev_refresh_token` (disimpan ke Redis saat pertama kali refresh) |
| `GEMINI_API_KEY` | Ya | API key Google AI Studio |
| `GEMINI_MODEL` | Opsional | Default: `gemini-3.5-flash-lite` |
| `GIT_PROVIDER` | Opsional | `none` (default non-IT), `github`, `gitlab`, atau `both` |
| `GITHUB_TOKEN` / `GITHUB_REPOS` | Jika GitHub | Token PAT & daftar `owner/repo` dipisah koma |
| `GITLAB_TOKEN` / `GITLAB_PROJECTS` | Jika GitLab | Token PAT & daftar `group/project` (atau ID) dipisah koma |
| `GITLAB_BASE_URL` | Opsional | Default: `https://gitlab.com` (bisa diganti untuk self-hosted GitLab) |
| `GIT_AUTHOR` | Opsional | Filter username/email author (dipisah koma) agar commit orang lain tidak ikut diringkas |
| `ABSEN_LATITUDE` / `ABSEN_LONGITUDE` | Wajib (saat `DRY_RUN=false`) | Koordinat lokasi kerja aktual saat absen (web Monev mewajibkan geolokasi). Bisa diambil dengan klik kanan titik lokasi kerja di Google Maps |
| `UANG_SAKU_RATE` | Opsional | Tarif bulanan UMP/UMK lokasi penempatan (angka bulat, mis. `5729876`) untuk estimasi uang saku; bisa juga diatur lewat `/setgaji` |
| `DRY_RUN` | Opsional | `true` = simulasi penuh tanpa mengirim POST absen nyata ke server Monev |

---

## 3. Menjalankan & Uji Coba Lokal

Prasyarat: **Node.js `>= 22`**.

1. Install dependensi:
   ```bash
   npm install
   ```
2. Salin `.env.example` ke `.env` lalu isi variabel yang dibutuhkan. **Biarkan `DRY_RUN=true`** saat pertama kali mencoba.
3. Jalankan unit test untuk memastikan semua modul sehat:
   ```bash
   npm test
   ```
4. *(Opsional)* Uji apakah `MONEV_REFRESH_TOKEN` valid (hati-hati: ini merotasi token di `.env`):
   ```bash
   npm run monev:test-refresh
   ```
5. Jalankan bot lokal dengan long-polling:
   ```bash
   npm run dev
   ```
6. Buka Telegram, cari bot Anda, lalu coba kirim `/start`, `/status`, `/absen`, atau `/manual`.

> Catatan: jika `KV_REST_API_URL` / `UPSTASH_REDIS_REST_URL` belum diisi saat lokal, `npm run dev` otomatis memakai store file lokal (`.dev-session.json`) agar token hasil rotasi dan draft tetap tersimpan antar-restart.

---

## 4. Deploy ke Vercel (Hobby Plan)

1. Push repository ini ke GitHub atau GitLab, lalu import di [Vercel Dashboard](https://vercel.com/).
2. Pasang **Upstash Redis** dari tab **Storage → Marketplace → Upstash Redis** (pilih Free Tier) dan hubungkan ke project ini. Variabel `KV_REST_API_URL` dan `KV_REST_API_TOKEN` akan terpasang otomatis.
3. Isi Environment Variables lainnya di **Settings → Environment Variables** (mulai dengan `DRY_RUN=true`).
4. Deploy ke production (otomatis dari push branch utama atau lewat CLI `vercel deploy --prod`).
5. Pastikan endpoint healthcheck merespons `{"ok":true}` saat membuka:
   ```text
   https://<domain-anda>.vercel.app/api/webhook
   ```
6. Daftarkan webhook Telegram dari terminal lokal (isi `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, dan `TELEGRAM_WEBHOOK_URL` di `.env` lokal):
   ```bash
   npm run webhook:set
   npm run webhook:info
   ```
7. **Reminder Terjadwal (Vercel Schedules)**:
   - Konfigurasi di [vercel.json](vercel.json) otomatis membuat jadwal `daily-absen-reminder` setiap hari pukul **15:45** sesuai `timezone` di `vercel.json` (default `Asia/Jakarta`). Jika Anda berada di zona waktu lain (mis. `Asia/Makassar` untuk WITA atau `Asia/Jayapura` untuk WIT), sesuaikan nilai `"timezone"` di [vercel.json](vercel.json) dan `TIMEZONE` di env vars.
   - Karena jadwal libur posisi tiap peserta berbeda-beda (mis. Sabtu–Minggu, Kamis–Minggu, dll.), fungsi reminder berjalan setiap hari lalu mengecek `GET /users/me/home` — jika `is_scheduled_off_day` atau `is_holiday` bernilai `true`, reminder **otomatis dilewati**.
   - Karena paket Hobby memiliki *jitter* 15 menit, reminder pada hari kerja akan terkirim antara **15:45–16:00 waktu setempat** (sesuai `timezone` pada `vercel.json`).
   - Endpoint `api/reminder` adalah *private function* (`schedule/v1beta`), tidak dapat diakses publik.
   - Uji manual dari Dashboard Vercel (**Schedules → Run Schedule**) atau via CLI:
     ```bash
     vercel schedules invoke daily-absen-reminder
     ```
8. Setelah uji coba `DRY_RUN=true` sukses dan Anda siap melakukan absen nyata di hari kerja, ubah `DRY_RUN=false` di Vercel lalu redeploy.

---

## 5. Cara Penggunaan di Telegram

### Daftar Perintah

| Perintah | Fungsi |
|---|---|
| `/start` atau `/help` | Menampilkan panduan singkat perintah |
| `/status` | Cek status hari ini (`/users/me/home`), peringatan absen, & laporan yang perlu revisi mentor |
| `/stats [periode]` | Dashboard statistik periode aktif (atau periode tertentu): progres bar magang, rekap hadir/izin (`X/3`), laporan, & tanggal menunggu approval mentor |
| `/uangsaku [periode]` | Rincian hari dibayar + estimasi Rupiah (jika tarif diset) atau simulasi periode berjalan & daftar blocker/pending mentor |
| `/setgaji <nominal>` | Mengatur tarif bulanan UMP/UMK (mis. `/setgaji 5729876` atau `/setgaji reset`) untuk hitungan otomatis `/uangsaku` & `/stats` |
| `/absen` | Memulai alur absen: cek commit (jika Git aktif), atau langsung minta catatan kegiatan (non-IT / 0 commit) |
| `/absen <catatan>` | Shortcut langsung menyusun draft AI dari catatan Anda (mis. `/absen bantu rapat evaluasi dan rekap data`) |
| `/manual` | Memaksa mode catatan manual (melewati pengecekan Git) |
| `/izin <alasan>` | Mengajukan izin tidak hadir (`ON_LEAVE`) dengan preview & konfirmasi |
| `/settoken [cookie]` | Memperbarui `monev_refresh_token` saat sesi habis (bisa langsung `/settoken <cookie>`, atau kirim `/settoken` dulu lalu balas dengan tokennya; bot otomatis menghapus pesan token) |
| `/batal` | Membatalkan draft laporan yang sedang berjalan |

### Contoh Alur Sehari-hari

1. **Pukul 15:45–16:00 waktu setempat (setiap hari kerja sesuai jadwal posisi)**: Jika Anda belum absen dan hari itu bukan hari libur nasional maupun jadwal libur posisi (`off_days`), bot mengirim reminder dengan tombol **📝 Buat Laporan Sekarang**.
2. **Pembuatan Draft**:
   - **Jika pakai Git & ada commit hari itu**: Bot merangkum commit Anda menjadi 3 field high-level (`activity_log`, `lesson_learned`, `obstacles`).
   - **Jika non-IT atau belum ada commit**: Bot meminta Anda membalas 1–2 kalimat tentang kegiatan hari ini (misal: *"koordinasi data peserta dan bantu rapat evaluasi mingguan"*), lalu AI menyusun 3 field lengkap (masing-masing ≥ 100 karakter).
3. **Lokasi Dinamis / WFH (mis. hari Jumat)**:
   - Anda bisa langsung mengirim pin **Location** (ikon 📎 → Location) di chat bot kapan saja sebelum `/absen`, **atau** menekan tombol **📍 Ganti Lokasi (WFH)** saat preview draft muncul.
   - Jika tidak mengirim Location, bot otomatis memakai koordinat default kantor (`ABSEN_LATITUDE`/`ABSEN_LONGITUDE`).
4. **Preview & Aksi Tombol Inline**:
   - **✅ Kirim Absen**: Mengecek ulang status agar tidak dobel, lalu mengirim absen + laporan ke Monev.
   - **✏️ Revisi AI**: Meminta instruksi tambahan (misal: *"tambahkan bahwa ada kendala koneksi saat koordinasi"*) lalu memperbarui draft.
   - **📍 Ganti Lokasi (WFH) / 🔄 Lokasi Default**: Mengganti koordinat hari ini lewat Share Location Telegram atau kembali ke koordinat default.
   - **📝 Tulis Ulang Catatan / Input Manual**: Mengganti bahan catatan dari awal.
   - **❌ Batal**: Menghapus draft tanpa mengirim apa pun.

---

## 6. Script NPM Tersedia

| Perintah | Kegunaan |
|---|---|
| `npm run dev` | Menjalankan bot lokal (long-polling) |
| `npm test` | Menjalankan seluruh unit test (`node --test`) |
| `npm run webhook:set` | Mendaftarkan webhook Telegram ke URL Vercel |
| `npm run webhook:info` | Melihat status webhook Telegram aktif |
| `npm run webhook:delete` | Menghapus webhook Telegram (perlu jika pindah ke long-polling) |
| `npm run monev:test-refresh` | Menguji `POST /auth/refresh` memakai `.env` lokal |

---

## 7. Keamanan & Troubleshooting

- **Jangan pernah commit `.env`** (sudah masuk `.gitignore`).
- **Token kedaluwarsa (`Sesi Monev berakhir`)**: Login ulang di Chrome Incognito, salin cookie `monev_refresh_token`, lalu kirim `/settoken <nilai_cookie>` di chat bot.
- **Webhook tidak merespons setelah `npm run dev`**: `npm run dev` menghapus webhook agar bisa memakai long-polling. Setelah selesai testing lokal, jalankan lagi `npm run webhook:set` supaya bot production di Vercel aktif kembali.
- **Catatan verifikasi endpoint tulis**: Endpoint `POST /attendances/with-daily-log` dan `POST /attendances` (`ON_LEAVE`) direkonstruksi dari bundle frontend Monev. Disarankan memantau pengiriman nyata pertama (hari kerja) dengan `DRY_RUN=false` dan mengecek hasilnya melalui `/status` atau web Monev.
