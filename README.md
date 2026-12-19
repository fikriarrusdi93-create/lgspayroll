# LGS GRAFIS — Aplikasi PWA Payroll, Absensi Selfie GPS & Rekap Orderan (Supabase Edition)

Aplikasi Progressive Web App (PWA) untuk perusahaan percetakan & live streamer toko online **LGS GRAFIS** (Divisi **Percetakan** serta 2 Studio Live Media Sosial: **LGS GRAFIS** dan **NAYLLA ID**), terintegrasi dengan **Supabase (Auth, Postgres Database, RLS, Storage, & Auto-Checkout Server)**.

---

## Ringkasan Aturan Bisnis yang Diimplementasikan

1. **Login Email & Password + Opsi "Simpan Login"**
   - Autentikasi menggunakan **Supabase Auth** (`signInWithPassword`).
   - Centang **Simpan Login**: sesi disimpan persisten di `localStorage` (tetap login meski aplikasi PWA/browser ditutup).
   - Tidak dicentang: sesi hanya disimpan di `sessionStorage` (otomatis logout saat browser ditutup).
   - Tersedia juga tombol **Coba Mode Demo Lokal** bila ingin uji coba cepat sebelum mengisi kredensial Supabase.

2. **Absensi Selfie Kamera Langsung + Kunci Lokasi GPS Anti-Gagal**
   - **Geolocation 2-Tahap** (`js/geo.js`): GPS presisi tinggi dulu, lalu otomatis fallback ke lokasi jaringan Wi-Fi/BTS bila sinyal dalam ruangan lemah.
   - **Kamera Langsung Tanpa Upload** (`js/camera.js`): WebRTC `getUserMedia` + watermark permanen (Nama, Divisi, Waktu Real-Time, Koordinat GPS & jarak) → diunggah ke private bucket Supabase Storage `attendance-selfies`.
   - **Jadwal Pulang Percetakan**: Masuk `07:30`, Absen Pulang dibuka **15:00 s/d maksimal 17:00**. Jika sampai lewat `17:00` tidak absen pulang, sistem otomatis mencatat **Absen Pulang Otomatis** dengan bobot kerja **½ Hari (`0.5`)**.
   - **Jadwal Live Media Sosial (LGS GRAFIS & NAYLLA ID)**: 3 Shift @ 6 jam, toleransi maksimal **2 jam** setelah jam selesai shift (lewat batas → otomatis **½ Hari**), wajib input **Omset Shopee & TikTok** saat absen pulang.

3. **Tarif Lembur, Pinjaman Otomatis, Bonus Owner & Rekap Orderan Yasin**
   - Semua tarif lembur (**Hard Cover/pcs**, **Soft Cover/pcs**, **Percetakan/jam**, **Live/jam**) diatur Admin di menu **Pengaturan Admin**.
   - Pinjaman karyawan aktif otomatis dipotongkan ke akumulasi Gaji.
   - Rekap Orderan Yasin (3 jenis Yasin & 9 status desain) + **Export Excel (.xls)** 1 klik.

---

## Panduan Setup Supabase (5 Menit Langsung Online)

### Langkah 1: Buat Project Supabase
1. Buka [supabase.com](https://supabase.com) → buat project baru (pilih region **Singapore** agar cepat dari Indonesia).
2. Di Dashboard Supabase, buka **SQL Editor → New Query**.
3. Copy-paste seluruh isi file **`supabase/schema.sql`** lalu klik **Run**.
   - Skrip ini otomatis membuat: 7 tabel, indeks optimal, seluruh **Row Level Security (RLS)**, private bucket Storage **`attendance-selfies`**, trigger auto-link akun karyawan, dan fungsi **`public.run_auto_checkout()`**.
4. *(Opsional disarankan)* Aktifkan ekstensi **`pg_cron`** di menu **Database → Extensions**, lalu jalankan bagian `cron.schedule` di bagian paling bawah `supabase/schema.sql` agar Auto-Checkout berjalan otomatis tiap 15 menit di server meski semua HP/laptop ditutup.
5. *(Opsional untuk login instan tanpa verifikasi email)* Di **Authentication → Providers → Email**, Anda dapat mematikan **Confirm email** jika ingin akun karyawan langsung bisa login setelah dibuat.

### Langkah 2: Hubungkan Aplikasi ke Supabase
1. Di Dashboard Supabase, buka **Project Settings → API** (atau **Connect**).
2. Salin **Project URL** (`https://xxxx.supabase.co`) dan **Publishable / Anon Key** *(JANGAN gunakan `service_role` / secret key!)*.
3. Anda bisa memasukkannya dengan salah satu dari 2 cara:
   - **Cara Permanen (untuk deploy ke semua HP karyawan)**: isi `url` dan `publishableKey` di file **`js/config.js`**.
   - **Cara Cepat (per perangkat)**: klik tombol **⚙️ Atur Supabase** di layar Login aplikasi lalu klik **Simpan Koneksi**.

### Langkah 3: Buat Akun Admin / Owner & Karyawan
1. Buka layar Login → pilih tab **Aktivasi / Daftar Akun** → daftar dengan email & password Owner.
   - **Pendaftar pertama otomatis menjadi `ADMIN` / Owner!**
2. Setelah masuk sebagai Admin, buka **Master Karyawan** → input data 8 karyawan beserta **Email Login** masing-masing.
3. Minta masing-masing karyawan membuka aplikasi → klik **Aktivasi / Daftar Akun** dengan **email yang sama** & password pilihannya → akun otomatis terhubung ke data karyawan tersebut!

---

## Cara Menjalankan Lokal / Deploy HTTPS (Wajib untuk GPS & Kamera)

- **Lokal**: jalankan `npx serve .` (buka `http://localhost:3000`) atau `python -m http.server 8080` atau VS Code **Live Server**.
- **Deploy Gratis HTTPS untuk HP Karyawan**: upload folder proyek ini ke **Vercel**, **Netlify**, atau **Cloudflare Pages** (otomatis HTTPS sehingga GPS, Kamera Selfie, dan tombol **Install Aplikasi PWA** langsung aktif di Android & iOS).
