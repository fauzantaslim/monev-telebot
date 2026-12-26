# Dokumentasi API MagangHub Monev

Disusun dari inspeksi **read-only** (DevTools network + bundle JS frontend) pada
`https://monev.maganghub.kemnaker.go.id` dengan sesi login peserta magang (Sabtu, 26 Des 2026, hari libur posisi).
Tujuan: bahan integrasi chatbot Telegram (reminder absen, absen via Telegram, laporan harian yang disusun AI).

> [!WARNING]
> API ini **tidak resmi / tidak terdokumentasi publik**. Isi berasal dari pengamatan traffic dan pembacaan kode frontend,
> dan dapat berubah tanpa pemberitahuan.

## Legenda

| Tanda | Arti |
|---|---|
| ✅ | Request/response teramati langsung di network |
| 🔶 | Direkonstruksi dari kode JS frontend, **belum teramati sebagai request nyata** |
| ❓ | Tidak diketahui |

---

## 1. Informasi dasar

| Item | Nilai |
|---|---|
| Frontend | `https://monev.maganghub.kemnaker.go.id` |
| Base URL API | `https://monev-api.maganghub.kemnaker.go.id/api/v1` |
| Format | JSON |
| CORS | Cross-origin, `credentials: include` |
| Timeout klien | 20 detik (UI menampilkan notice setelah 10 detik) |
| Cache | `cache-control: no-store` |
| Zona waktu | Record dalam `+07:00`; `/system/time` dalam UTC |
| CSP | `connect-src 'self' https://*.kemnaker.go.id` |

### Header request

| Header | Nilai |
|---|---|
| `Authorization` | `Bearer <access_token>` |
| `X-Frontend-Build-ID` | `<git-sha>-production` (dikirim frontend; wajib atau tidak: ❓) |
| `Content-Type` | `application/json` (untuk POST/PUT) |

### Header response berguna

`x-request-id`, `x-trace-id` (ditampilkan frontend sebagai `reference_id` saat error), `X-Authentication-Required: true` (saat 401, memicu refresh).

---

## 2. Autentikasi

Login memakai **SSO SIAPKerja** (redirect). Frontend memegang access token **di memori** (Vue ref), bukan localStorage,
dan menyinkronkannya antar-tab via `BroadcastChannel("monev-auth")`.

| Endpoint | Method | Fungsi | Status |
|---|---|---|---|
| `/auth/login` | GET | Memulai SSO. Response `201` `text/plain` berisi URL authorize `account.kemnaker.go.id`. Set-Cookie `monev_oauth_state` (HttpOnly, Secure, SameSite=Lax, Max-Age 600) | ✅ |
| `/auth/login/callback?code=&state=` | GET | Menukar `code` dengan token. Response `201` JSON `{ "access_token", "user_id", "name" }`. Set-Cookie `monev_refresh_token` (lihat 2.1) | ✅ |
| `/auth/refresh` | POST | Tanpa body; cookie `monev_refresh_token` dikirim otomatis. Respons `{ "access_token": "<jwt>" }` | 🔶 (dari kode, tidak dipicu saat login) |
| `/auth/logout` | POST | Logout. **Jangan dipanggil** (mengakhiri sesi) | 🔶 |

- **Access token**: JWT RS512, `ttl` 21600 detik (6 jam). Klaim: `client`, `user`, `ttl`, `sub`, `aud`, `fingerprint`.
- **Refresh token**: cookie `monev_refresh_token` (JWT RS512, klaim sama, `ttl` 2592000 detik / 30 hari). Atribut: `Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`.
- `sub` dan `fingerprint` berubah per sesi login (diterbitkan server); `user` dan `client` tetap. Tidak ada header fingerprint yang dikirim klien.
- Klien me-refresh jika `exp` access token < 60 detik, atau sekali setelah 401 dengan `X-Authentication-Required: true`.
  Ada lock di localStorage `monev-auth-refresh-lock` (15 detik) agar tab tidak refresh bersamaan.
- Cookie lain pada request API: `cf_clearance` (Cloudflare), `acw_tc` (WAF Alibaba, HttpOnly, 30 menit).
- Pesan error auth: "Sesi Anda telah berakhir. Silakan masuk kembali." (refresh gagal), "Layanan akun SIAPKerja sedang tidak tersedia." (503).

### 2.1 Alur login SSO (✅ teramati)

| # | Request | Status | Catatan |
|---|---|---|---|
| 1 | `GET monev-api/.../auth/login` | 201 | Mengembalikan URL authorize; Set-Cookie `monev_oauth_state` |
| 2 | `GET account.kemnaker.go.id/auth?client_id=<uuid>&redirect_uri=https://monev.maganghub.kemnaker.go.id/sso/callback&response_type=code&scope=basic+email&state=<43 char>` | 302 | Ke `/auth/login`; Set-Cookie `kemnaker_ri_session` |
| 3 | `GET account.kemnaker.go.id/auth/login` | 200 | Halaman login (Laravel SPA + token CSRF) |
| 4 | `POST account.kemnaker.go.id/auth/login` | 200 | Submit kredensial (lihat di bawah) |
| 5-6 | `GET account.kemnaker.go.id/auth?...` | 307 / 302 | Redirect ke `monev.../sso/callback?code=<~340 char>&state=<sama>`; sesi `kemnaker_ri_session` dirotasi |
| 7 | `GET monev.../sso/callback?code=&state=` | 200 | Halaman SPA |
| 8 | `GET monev-api/.../auth/login/callback?code=&state=` | 201 | Didahului preflight OPTIONS 204. Menghasilkan access token + cookie refresh; `monev_oauth_state` dihapus |
| 9 | `GET /users/me` | 200 | Mendarat di `/dashboard` |

**Step 4: `POST https://account.kemnaker.go.id/auth/login`**

```http
Content-Type: application/json;charset=UTF-8
Accept: application/json, text/plain, */*
X-Requested-With: XMLHttpRequest
X-CSRF-TOKEN: <token dari halaman login>
Origin: https://account.kemnaker.go.id
Referer: https://account.kemnaker.go.id/auth/login

{ "username": "<email atau nomor HP>", "password": "<password>" }
```

- Cookie yang ikut terkirim: sesi Laravel, `cf_clearance`, cookie WAF Alibaba (`acw_tc`, `ssxmod_itna`, `ssxmod_itna2`).
- Response 200 JSON; Cloudflare di depan; `x-ratelimit-limit: 90`. Endpoint authorize: limit 250.
- Set-Cookie: `kemnaker_ri_session` (Secure, HttpOnly, Max-Age sangat panjang) dan `remember_web_<hash>` (Secure, HttpOnly, Max-Age ±5 tahun; remember-me Laravel yang dipasang walau tidak dicentang).
- **Tidak ada CAPTCHA, OTP, 2FA, atau device check** pada login ini. Perlindungan: Cloudflare, WAF Alibaba, rate limit, CSRF token, parameter OAuth `state`.
- Body error login (password salah, akun terkunci, dsb.) ❓ belum teramati.

### Implikasi untuk bot

Ada dua opsi, keduanya belum diuji dari luar browser:

1. **Refresh token (disarankan).** Ambil `monev_refresh_token` dari browser sekali, lalu bot memakai `POST /auth/refresh`
   untuk mendapat access token (berlaku 30 hari, lalu perlu login ulang manual). Apakah token berotasi pada tiap refresh ❓
   (jika ya, simpan token terbaru dari `Set-Cookie`).
2. **Login otomatis penuh** (alur 2.1 dari skrip): perlu mengambil halaman login, token CSRF dan cookie akun, `POST /auth/login`,
   mengikuti redirect, lalu menukar `code`. Ini memakai kredensial email/password di server bot (risiko lebih tinggi),
   dan `cf_clearance` terikat ke user agent dan IP browser, sehingga **kemungkinan diblokir Cloudflare** dari server/script.
   Perlu diuji; jika diblokir, opsi 1 atau browser headless adalah alternatifnya.

Proteksi Cloudflare/WAF dan klaim `fingerprint` dapat menolak request dari luar browser. ❓ perlu diuji.

> [!CAUTION]
> Refresh token dan access token setara password akun. Simpan di secret store/environment variable, jangan di-commit,
> jangan masuk log, dan jangan dikirim ke LLM.

---

## 3. Ringkasan endpoint

| # | Method | Path | Fungsi | Status |
|---|---|---|---|---|
| 1 | GET | `/users/me` | Profil peserta | ✅ |
| 2 | GET | `/users/me/home` | **Status hari ini** (libur/sudah absen) | ✅ |
| 3 | GET | `/attendances` | Daftar absen per rentang tanggal | ✅ |
| 4 | GET | `/daily-logs` | Laporan harian per bulan | ✅ |
| 5 | GET | `/holidays` | Hari libur & force majeure | ✅ |
| 6 | GET | `/system/time` | Waktu server (UTC) | ✅ |
| 7 | GET | `/surveys` | Survei (flag `blocks_attendance`) | ✅ |
| 8 | GET | `/participant-absence-warnings/me` | Peringatan ketidakhadiran | ✅ |
| 9 | GET | `/users/announcements` | Pengumuman | ✅ |
| 10 | POST | `/attendances/with-daily-log` | **Absen Hadir + laporan harian** | 🔶 |
| 11 | POST | `/attendances` | Izin (`ON_LEAVE`) | 🔶 |
| 12 | PUT | `/daily-logs/{id}` | Ubah/kirim ulang laporan (draft/revisi) | 🔶 |
| 13 | PUT | `/attendances/{id}/with-daily-log` | Update gabungan (ada di client, tak terlihat dipakai) | 🔶 |
| 14 | GET | `/attendances/review-policy`, `/attendances/{id}`, `/daily-logs/{id}` | Lainnya | 🔶 |
| 15 | GET/POST | `/notifications/vapid-public-key`, `/notifications/push-subscriptions` | Web push (tidak relevan untuk bot) | ✅ |
| 16 | GET | `/participants/{id}/periods/{period_start}/curriculum` | Kurikulum & fokus pembelajaran per periode | ✅ |
| 17 | GET | `/monthly-reports` | Evaluasi bulanan (nilai 8 aspek, kurikulum, feedback mentor) | ✅ |
| 18 | GET | `/payment/claims` | Klaim uang saku & rincian hari dibayar per periode | ✅ |
| 19 | GET | `/payment/claims/{claim_id}` | Detail klaim + `calculation_snapshot` per tanggal | ✅ |
| 20 | GET | `/payment/claims/readiness` | Kesiapan pencairan uang saku + daftar blocker/pending dates | ✅ |
| 21 | GET | `/resignations/current` | Status pengajuan pengunduran diri (`data: null` jika belum ada) | ✅ |

---

## 4. Konsep penting

### 4.1 Absen dan laporan adalah satu aksi

**Tidak ada check-in/check-out terpisah.** Hadir dicatat bersamaan dengan pengiriman laporan harian
(`POST /attendances/with-daily-log`). UI: "Kehadiran akan tercatat bersamaan."

### 4.2 Periode

Periode 16 → 15 bulan berikutnya, dihitung dari `internship_start_date`. `/daily-logs` dipanggil per bulan yang disentuh periode.
Beranda memakai `start_date=<awal magang>`, `end_date=<hari ini>`, `limit=500` untuk `/attendances`.

### 4.3 Status hari ini (`/users/me/home`)

Frontend menentukan state kartu "Hari Ini":

| Kondisi | State | Teks UI |
|---|---|---|
| `is_scheduled_off_day` atau `is_holiday` | `off-day` | "Hari ini adalah hari libur" |
| `has_attendance = true` | `filled` | "Laporan hari ini sudah diisi" |
| lainnya | `empty` | "Laporan hari ini belum diisi" |
| survei `blocks_attendance` | blocked | "Laporan hari ini menunggu survei akhir program" |
| magang nonaktif | inactive | "Pengisian laporan dinonaktifkan" |
| magang belum mulai | not started | "Program magang belum dimulai" |
| panggilan gagal | `error` | "Status laporan belum dapat dimuat" |

### 4.4 Enum

| Entitas | Nilai |
|---|---|
| Attendance `status` | `PRESENT`, `ON_LEAVE`, `ABSENT`, `DAYOFF` |
| Attendance `approval_status` | `SUBMITTED` (teramati); lainnya ❓ |
| Daily log `state` | `DRAFT`, `COMPLETED`, `NEEDS_REVISION`, `REVISION_SUBMITTED`, `APPROVED`, `REJECTED`, `SUBMITTED` |
| Holiday `scope` | `NATIONAL`, `PROVINCE`, `REGENCY` |
| Holiday `type` | `NATIONAL`, `REGIONAL`, `FORCE_MAJEURE` |
| Announcement `type` | `INFO`, `WARNING` |

### 4.5 Aturan bisnis yang terlihat di UI

- Izin hingga **3 hari per periode dibayar**; izin ke-4 dst tidak dibayar tetapi tidak dihitung untuk peringatan/pemberhentian.
- Magang **dinonaktifkan** jika tidak hadir **5 hari berturut-turut** atau **10 hari dalam 1 periode**
  (`/participant-absence-warnings/me`, rule `CONSECUTIVE_ABSENCE` / `MONTHLY_ABSENCE`).
- Libur difilter berdasarkan `internship_location_province_code` / `regency_code`; scope/type tertinggi menang per tanggal.
- Siapa yang boleh mengisi suatu hari: peserta aktif, tanggal bukan `off_days`. Laporan `NEEDS_REVISION` selalu boleh diedit.
  Hari ini: boleh jika belum ada absen/libur, atau laporan masih `DRAFT`. **Hari lampau tanpa record tidak bisa diisi.**
- Survei akhir program dengan `blocks_attendance = true` memblokir absen dan laporan.

---

## 5. Endpoint baca (✅)

### 5.1 `GET /users/me`

`data.id` = `participant_id` untuk endpoint lain.

```json
{
  "data": {
    "id": "<uuid>",
    "program_participant_id": "<uuid>",
    "email": "<email>",
    "phone_number": "<string>",
    "name": "<string>",
    "photo_url": "<url|null>",
    "user_type": "Peserta",
    "mentor_name": "<string>",
    "mentor_email": "<email>",
    "mentor_phone_number": "<string>",
    "job_role": "<string>",
    "off_days": ["SATURDAY", "SUNDAY"],
    "participant_status": { "active_internship": true },
    "internship_company_id": "<uuid>",
    "internship_company": "<string>",
    "internship_company_address": "<string>",
    "internship_company_regency_name": "<string>",
    "internship_location_regency_code": "3175",
    "internship_location_regency_name": "<string>",
    "internship_location_province_code": "31",
    "internship_location_province_name": "<string>",
    "internship_location_latitude": -6.1214609,
    "internship_location_longitude": 106.7741133,
    "internship_start_date": "2026-11-16T00:00:00+07:00",
    "internship_end_date": "2027-05-15T23:59:59+07:00",
    "internship_batch_name": "3A",
    "internship_batch_id": "<uuid>"
  }
}
```

(Nilai adalah placeholder; data pribadi tidak disalin.)

### 5.2 `GET /users/me/home`

Endpoint kunci untuk reminder: satu panggilan menjawab "perlu absen hari ini?".

```json
{
  "data": {
    "date": "2026-12-26",
    "active_internship": true,
    "is_holiday": false,
    "is_scheduled_off_day": true,
    "has_attendance": false
  }
}
```

Reminder perlu dikirim jika: `active_internship && !is_holiday && !is_scheduled_off_day && !has_attendance`.

### 5.3 `GET /attendances`

| Query | Wajib | Contoh |
|---|---|---|
| `participant_id` | ya | uuid |
| `start_date` | ya | `2026-12-16` |
| `end_date` | ya | `2027-01-15` |
| `limit` | tidak | `500` |

```json
{
  "data": [
    {
      "id": 123456,
      "participant_id": "<uuid>",
      "date": "2026-12-23",
      "status": "PRESENT",
      "approval_status": "SUBMITTED",
      "latitude": -6.12,
      "longitude": 106.77,
      "created_at": "2026-12-23T08:00:00+07:00",
      "updated_at": "2026-12-23T08:00:00+07:00"
    }
  ],
  "page": 0,
  "page_size": 0,
  "total": 6
}
```

### 5.4 `GET /daily-logs`

| Query | Wajib | Contoh |
|---|---|---|
| `participant_id` | ya | uuid |
| `date` | ya | `2026-12-01` (tanggal 1 bulan yang diminta) |
| `limit` | tidak | `100` |

```json
{
  "data": [
    {
      "id": 18752545,
      "created_at": "<ISO>",
      "updated_at": "<ISO>",
      "participant_id": "<uuid>",
      "date": "2026-12-23",
      "activity_log": "<string>",
      "lesson_learned": "<string>",
      "obstacles": "<string>",
      "state": "SUBMITTED"
    }
  ]
}
```

Jika `APPROVED`: tambahan `reviewer_id`, `reviewed_at`. Urutan `date` menurun.

| Field | Label UI |
|---|---|
| `activity_log` | Uraian Aktivitas |
| `lesson_learned` | Pembelajaran yang Diperoleh |
| `obstacles` | Kendala yang Dialami |

### 5.5 `GET /holidays`

Query: `page`, `limit` (UI memakai `limit=100`, iterasi `page=1,2,...`).

Item: `id`, `created_at`, `updated_at`, `declaration_id`, `date`, `name`, `type`, `scope`, `province_code`, `regency_code`,
`justification`, `attachment_file_id`, `created_by`, `updated_by`, `deleted_by`.
Banyak baris force majeure per tanggal (per `regency_code`); filter sesuai lokasi magang.
Bila memakai `/users/me/home`, bot tidak perlu memproses ini sendiri.

### 5.6 `GET /system/time`

```json
{ "data": { "datetime": "2026-12-26T04:06:40.780254111Z", "timezone": "UTC" } }
```

Konversi ke WIB (+7). Gunakan sebagai sumber "hari ini", bukan jam server bot.

### 5.7 `GET /surveys`

```json
{
  "data": [{
    "id": "<uuid>", "type": "PARTICIPANT_END_OF_PROGRAM", "schedule_id": "<uuid>",
    "schedule_label": "Batch 3A · Angkatan 2 · Tahun 2026", "state": "NOT_OPEN",
    "can_submit": false, "opens_at": "2027-04-16T00:00:00+07:00", "submitted_at": null,
    "version_id": "3", "blocks_attendance": false, "is_current": true
  }]
}
```

Jika ada item dengan `blocks_attendance: true`, bot harus memberi tahu pengguna dan tidak mencoba absen.

### 5.8 `GET /participant-absence-warnings/me`

`{"data": []}` bila aman. Item berisi `rule` (`CONSECUTIVE_ABSENCE` | `MONTHLY_ABSENCE`), `period_start`, `period_end`, `absent_days`.
Berguna untuk menyisipkan peringatan ke reminder.

### 5.9 `GET /users/announcements`

Query `page`, `limit`. Item: `id`, `created_at`, `updated_at`, `title`, `content`, `type` (`INFO`|`WARNING`),
`target_audience[]`, `target_batch[]`, `enabled`, `created_by`, `updated_by`, `deleted_by`.

### 5.10 `GET /participants/{participant_id}/periods/{period_start}/curriculum`

Kurikulum dan fokus pembelajaran mentor untuk periode tertentu (`period_start` berformat `YYYY-MM-DD`, mis. `2026-12-16`).

```json
{
  "data": {
    "period": { "id": "2026-12-16", "start_date": "2026-12-16", "end_date": "2027-01-15", "month_number": 2 },
    "curriculum": {
      "source": "MAGANGHUB",
      "materials": [{
        "id": "<uuid>", "subject": "<string>", "type": "theory | practice",
        "duration_days_min": 3, "duration_days_max": 5, "description": "<string>",
        "month": 2, "sequence": 1
      }]
    },
    "learning_focus": "<object|string|null>",
    "monthly_report_state": "COMPLETED | null"
  }
}
```

### 5.11 `GET /monthly-reports`

Query: `participant_id=<uuid>`. Satu panggilan memuat evaluasi bulanan **seluruh periode**.

Item `data[]`:
- `id`, `participant_id`, `mentor_id`, `year_month`, `start_date`, `end_date`, `state` (`COMPLETED`), `completed_at`.
- 8 nilai aspek (`EXCELLENT` / `GOOD` / dst.): `attendance_discipline_grade`, `attitude_grade`, `communication_grade`, `initiative_responsibility_grade`, `adaptability_grade`, `technical_knowledge_grade`, `productivity_grade`, `teamwork_grade`.
- `curriculum_assessments[]`: `curriculum_item_id`, `grade`, `subject`, `description`, `type`, `sequence`.
- `mentor_feedback`: komentar mentor.

### 5.12 `GET /payment/claims`

Query: `period_start=<YYYY-MM-DD>`. Mengembalikan `data: []` jika periode belum diajukan (memicu endpoint readiness 5.14), atau ringkasan klaim uang saku:
- `id`, `participant_id`, `schedule_id`, `period_start`, `period_end`, `result` (`PAYMENT_DUE`), `submitted_by`, `submitted_at`.
- Rekap hari: `total_working_days`, `payable_days`, `present_days`, `paid_leave_days`, `unpaid_leave_days`, `absent_days`, `rejected_days`, `missing_days`, `ineligible_days`.
- Sub-objek: `participant`, `placement` (termasuk `effective_off_days`), `bank_account` (data sensitif; **jangan tampilkan nomor rekening di log/chat**).
- *Catatan*: Tidak ada nominal Rupiah di payload untuk akun `Peserta` (di frontend `UiStipendClaimDetail`, field `amount` hanya ditampilkan untuk `user_type === "ppk"` dan tidak ada endpoint UMP/UMK di API Monev). Hanya rasio hari dibayar dan aturan pembulatan `FLOOR_TO_RUPIAH` yang tersedia.

### 5.13 `GET /payment/claims/{claim_id}`

Sama seperti item `/payment/claims`, ditambah `calculation_snapshot`:
- `attendance`: daftar tanggal per kategori (`present_dates`, `paid_leave_dates`, `unpaid_leave_dates`, `absent_dates`, `rejected_dates`, `missing_dates`).
- `canonical_working_dates`, `eligible_working_dates`, `ineligible_working_dates`, `rounding` (`FLOOR_TO_RUPIAH`).
- `working_day_calendar`: `applied_holidays`, `position_off_day_dates`.

### 5.14 `GET /payment/claims/readiness`

Query: `participant_id=<uuid>&schedule_id=<uuid>&period_start=<YYYY-MM-DD>` (`schedule_id` bisa diambil dari `GET /surveys` → `data[0].schedule_id`).

```json
{
  "data": {
    "ready": false,
    "period_start": "2026-12-16",
    "period_end": "2027-01-15",
    "submission_window": { "opens_at": "<ISO>", "closes_at": "<ISO>", "is_open": false, "time_zone": "WIB" },
    "requirements": { "bank_account": true, "internship_agreement": true },
    "blockers": [
      { "code": "ATTENDANCE_PENDING_APPROVAL", "message": "<string>", "dates": ["2026-12-16"] }
    ],
    "final_survey": { "required": false, "participant_answered": false, "mentor_answered": false }
  }
}
```

Blocker `code` yang teramati: `SUBMISSION_WINDOW_CLOSED`, `ATTENDANCE_PENDING_APPROVAL` (berisi array `dates` spesifik yang menunggu mentor), `MONTHLY_REPORT_INCOMPLETE`.

---

## 6. Endpoint tulis (🔶 dari kode frontend)

> [!IMPORTANT]
> Bagian ini **belum teramati sebagai request nyata**. Nama field berasal dari kode JS; bentuk response sukses/error belum diketahui.
> Konfirmasi dengan menangkap satu absen nyata di hari kerja (lihat bagian 9).

### 6.1 Absen Hadir + laporan harian

```http
POST /api/v1/attendances/with-daily-log
Authorization: Bearer <access_token>
Content-Type: application/json

{
  "date": "2026-12-28",
  "status": "PRESENT",
  "activity_log": "<min 100 karakter>",
  "lesson_learned": "<min 100 karakter>",
  "obstacles": "<min 100 karakter>",
  "latitude": -6.1214609,
  "longitude": 106.7741133
}
```

- `latitude`/`longitude` opsional di kode: ditambahkan jika `navigator.geolocation` berhasil
  (UI menampilkan "Lokasi diperlukan: Silahkan izinkan akses lokasi."). Apakah backend **mewajibkan/memvalidasi radius** ❓.
- Toast sukses di UI: "Kehadiran dan laporan harian berhasil dikirim."

### 6.2 Izin

```http
POST /api/v1/attendances

{ "status": "ON_LEAVE", "leave_reason": "<string>", "date": "2026-12-28", "participant_id": "<uuid>" }
```

Toast: "Kehadiran berhasil dikirim." Di UI, status ini bernama "Tidak Hadir Dengan Keterangan". Aturan panjang `leave_reason`: ❓.

### 6.3 Edit / kirim ulang laporan

```http
PUT /api/v1/daily-logs/{log_id}

{ ...field log yang ada, "activity_log": "...", "lesson_learned": "...", "obstacles": "...", "date": "...",
  "state": "SUBMITTED" }
```

`state` menjadi `REVISION_SUBMITTED` bila log sebelumnya `NEEDS_REVISION`. Toast: "Laporan harian berhasil diperbarui." / "Perbaikan laporan harian berhasil dikirim."

### 6.4 Validasi form (dari kode)

| Field | Aturan |
|---|---|
| `activity_log`, `lesson_learned`, `obstacles` | **Minimal 100 karakter** masing-masing ("Minimal 100 karakter") |
| `leave_reason` | Tampil jika izin; aturan ❓ |
| Checkbox konfirmasi | Wajib dicentang di UI (teks belum terbaca); apakah ada padanan di API ❓ |

AI di bot **harus menghasilkan tiap field ≥ 100 karakter** (sebaiknya 150–400), kalau tidak, backend kemungkinan menolak.

### 6.5 Perilaku klien yang relevan

- Pada error jaringan saat mengirim, klien mengambil ulang data; jika record sudah ada, dianggap sukses. Bot sebaiknya meniru
  pola ini (cek `GET /users/me/home` → `has_attendance` setelah timeout, sebelum retry) agar tidak dobel.
- Laporan `NEEDS_REVISION` memunculkan banner "Uraian aktivitas perlu diperbaiki". Bot bisa mendeteksinya dari `/daily-logs` (`state`).

---

## 7. Alur chatbot Telegram

```mermaid
flowchart TD
    A["Scheduler (mis. 15:00 WIB, Sen-Jum)"] --> B["POST /auth/refresh"]
    B --> C["GET /users/me/home"]
    C -->|"libur / off day / sudah absen / nonaktif"| X["Selesai, tidak kirim reminder"]
    C -->|"perlu absen"| D["GET /surveys: blocks_attendance?"]
    D -->|"true"| Y["Beri tahu user: isi survei dulu"]
    D -->|"false"| E["Kirim reminder Telegram"]
    E --> F["User: /absen"]
    F --> G{"Ada commit hari ini?"}
    G -->|"ya"| H["AI ringkas commit jadi 3 field"]
    G -->|"tidak"| I["Minta input user (mis. rapat evaluasi)"]
    I --> J["AI susun 3 field (>= 100 karakter)"]
    H --> K["Preview ke user + tombol Kirim / Revisi"]
    J --> K
    K -->|"Kirim"| L["POST /attendances/with-daily-log"]
    L --> M["GET /users/me/home: verifikasi has_attendance"]
```

### Pemetaan data

| Kebutuhan bot | Sumber |
|---|---|
| Token | `POST /auth/refresh` |
| ID peserta, mentor, lokasi | `GET /users/me` |
| Perlu absen hari ini? | `GET /users/me/home` |
| "Hari ini" (WIB) | `GET /system/time` atau `home.date` |
| Blokir survei | `GET /surveys` |
| Peringatan absen | `GET /participant-absence-warnings/me` |
| Laporan perlu revisi | `GET /daily-logs` (`state = NEEDS_REVISION`) |
| Kirim absen+laporan | `POST /attendances/with-daily-log` |

### Rekomendasi

- **Konfirmasi manusia** sebelum POST: laporan dinilai mentor dan memengaruhi pembayaran/status magang.
- **Idempoten**: cek `has_attendance` sebelum dan sesudah POST.
- Hanya kirim **pesan commit + daftar nama file** ke LLM, bukan kode lengkap atau token.
- Batasi bot ke satu `chat_id` Telegram.
- Koordinat: gunakan lokasi yang sebenarnya sesuai ketentuan program. Jangan memalsukan lokasi.

---

## 8. Penanganan error

| Kode | Arti | Catatan |
|---|---|---|
| 200 / 201 | Sukses | |
| 401 + `X-Authentication-Required: true` | Access token kedaluwarsa | Refresh lalu ulangi sekali |
| 503 pada refresh | SIAPKerja tidak tersedia | "Layanan akun SIAPKerja sedang tidak tersedia." |
| Refresh gagal | Sesi habis | "Sesi Anda telah berakhir." Perlu login manual ulang |
| 401 pada `POST /auth/refresh` (`AUTHORIZATION_ERROR` / `SSO_AUTHORIZATION_FAILED`) | Refresh token tidak ada / sudah dicabut | ✅ teramati dari luar browser (lihat bawah) |

Bentuk body error yang teramati (✅):

```json
{ "code": 401, "error_code": "AUTHORIZATION_ERROR", "status": "error",
  "message": "Sesi masuk tidak tersedia atau tidak valid. Silakan masuk kembali." }
```

```json
{ "code": 401, "error_code": "SSO_AUTHORIZATION_FAILED", "status": "error",
  "message": "Proses masuk tidak dapat diselesaikan. Silakan mulai ulang proses masuk." }
```

Saat refresh token tidak ada/tidak valid, server juga mengirim `Set-Cookie: monev_refresh_token=; Max-Age=0` (menghapus cookie).

### Hasil uji akses dari luar browser (curl, tanpa cookie/token)

`POST /api/v1/auth/refresh` dengan hanya header `Origin` dan `Accept` dari terminal biasa:

- Respons **401 JSON dari aplikasi**, bukan halaman tantangan/blok. Tidak ada header Cloudflare, tidak ada `cf_clearance`
  yang diminta. Host **API** (`monev-api`) tampaknya hanya di belakang WAF Alibaba (`acw_tc`, dikirim via Set-Cookie
  biasa, tidak memblokir request ini). Cloudflare terlihat di host **akun** (`account.kemnaker.go.id`), bukan di API.
- Artinya `cf_clearance` **kemungkinan tidak diperlukan** untuk memanggil API dengan refresh token.
- Pengujian tanpa kredensial hanya satu request; tidak ada rate limit atau pemblokiran teramati.

### Hasil uji refresh dengan token asli dari Node.js (✅ terverifikasi, 2 kali berturut-turut)

`POST /auth/refresh` dari skrip Node (`fetch`, tanpa browser, tanpa `cf_clearance`), hanya dengan header
`Origin: https://monev.maganghub.kemnaker.go.id`, `Accept: application/json`, dan `Cookie: monev_refresh_token=<token>`:

| Hal | Hasil |
|---|---|
| Status | **200** (tidak diblokir Cloudflare/WAF; tanpa `cf_clearance`) |
| Body | `{ "access_token": "<jwt>", "user_id": "<uuid>", "name": "<string>" }` |
| Access token | JWT RS512, klaim `client, user, ttl, sub, aud, fingerprint`, `ttl = 21600` (6 jam). **Tanpa klaim `exp`**: umur dikelola server/`ttl`, jadi jangan menghitung kedaluwarsa dari `exp` |
| `Set-Cookie` | `monev_refresh_token` baru + `acw_tc` |
| **Rotasi** | **Ya. Refresh token berotasi setiap refresh.** Token lama sebaiknya dianggap tidak berlaku |
| Fingerprint | Tidak mengikat ke browser/IP/UA secara terlihat (berhasil dari proses Node di luar browser) |

> [!IMPORTANT]
> Karena token berotasi, bot **wajib menyimpan `monev_refresh_token` baru dari `Set-Cookie` setiap kali refresh**
> (tulis atomik ke penyimpanan persisten), dan **hanya satu proses** yang boleh me-refresh pada satu waktu
> (gunakan lock). Jangan menjalankan sesi yang sama di browser dan bot bersamaan; refresh di salah satunya
> kemungkinan membuat token milik yang lain tidak valid. Jika token terlanjur tidak valid, perlu login manual ulang.
> Perilaku bila token lama dipakai ulang (reuse detection) belum diuji.

Skrip uji: `scripts/test-refresh.mjs` (membaca/menulis `.env`, tidak pernah mencetak token).

Struktur body error validasi (4xx), kode error bisnis (libur, di luar jam, lokasi), dan rate limit: ❓. Simpan `x-request-id`/`x-trace-id` untuk debugging.

---

## 9. Yang masih perlu diverifikasi

1. **Request/response nyata** `POST /attendances/with-daily-log`: tangkap saat Anda absen di hari kerja berikutnya
   (DevTools → Network → centang *Preserve log* → Copy as cURL, mask token). Sertakan response sukses dan error validasi.
2. `POST /auth/refresh`: apakah refresh token berotasi, dan apakah request dari luar browser lolos Cloudflare/`fingerprint`.
3. Apakah lokasi divalidasi server (radius dari `internship_location_*`) dan jam batas absen.
4. Body error untuk validasi (< 100 karakter, hari libur, survei memblokir, sudah absen).
5. Nilai enum lain (`approval_status`, ditolak, dll).
6. Ketentuan program magang tentang absen/lapor lewat aplikasi pihak ketiga.
