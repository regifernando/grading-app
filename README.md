# Ruang Grading (React + TypeScript + Firebase)

## Jalankan secara lokal

```sh
npm install
npm run dev -- --host 127.0.0.1 --port 5187 --strictPort
```

Buka http://127.0.0.1:5187. Jika konfigurasi Firebase belum lengkap, aplikasi berjalan dalam mode lokal dan menyimpan data di browser. Nilai akhir otomatis diperbarui setelah nilai disimpan dengan berpindah dari kolom input.

## Deploy ke GitHub Pages

1. Di repo GitHub, pilih **Settings → Pages → Build and deployment → Source → GitHub Actions**.
2. Di **Settings → Secrets and variables → Actions**, tambahkan `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, dan `VITE_FIREBASE_APP_ID` masing-masing sebagai Repository Secret atau Repository Variable. Masukkan konfigurasi Firebase Web SDK.
3. Push workflow `.github/workflows/deploy-pages.yml` ke `main`. Buka **Actions → Deploy Ruang Grading** untuk melihat status dan tautan aplikasi.

GitHub Pages menerbitkan frontend. Firebase Authentication dan Firestore memakai proyek yang ditentukan saat build. Kredensial administrator Firebase, `FIREBASE_RESET_ADC`, dan berkas `.env.local` tetap dikelola di komputer lokal. Pada paket Firebase Spark, reset password dijalankan dari aplikasi lokal.

## Setup Firebase
1. Di Firebase Console, buka proyek lalu gunakan **Project settings → Your apps** untuk mendaftarkan aplikasi Web.
2. Salin `.env.example` menjadi `.env.local` dan isi empat nilai dari **SDK setup and configuration → Config**.
3. Aktifkan **Authentication → Sign-in method → Email/Password**. Layar masuk aplikasi menerima NIM dan password.
4. Siapkan **Cloud Firestore** pada database `(default)` dan publikasikan isi `firestore.rules` di tab **Rules**.
5. Mulai ulang server. Data lama dari mode lokal tetap berada di browser. Kelas dari akun Google lama masih terikat ke UID akun tersebut.

## Akun Teacher dan Student

- **Teacher** memilih **Registrasi Teacher**, memasukkan NIM, lalu membuat password pribadi minimal 10 karakter. Akun baru memiliki ruang kelas sendiri.
- Saat Teacher mengimpor daftar atau menambahkan mahasiswa dengan NIM valid, aplikasi menyiapkan akun Student otomatis. Saat Teacher masuk, aplikasi menyinkronkan semua mata kuliah aktifnya dan memperbarui password awal untuk akun yang masih memakai password lama buatan sistem. Untuk mengulangi sinkronisasi, buka **Nilai mahasiswa → Akun Student → Sinkronkan semua mata kuliah**.
- **Student** langsung masuk dengan NIM dan password awal `123456`. Pilih **Ubah password** untuk membuat password pribadi dan membuka nilai. Akun yang sudah memakai password pribadi tetap masuk dengan password tersebut.
- Student melihat seluruh mata kuliah yang tertaut ke NIM-nya dalam akun. Kelas berikutnya dari Teacher yang sama tertaut otomatis. Jika NIM yang sama punya akun dari Teacher berbeda, gunakan **Gabungkan kelas** dengan password akun lain sekali. Gunakan akun utama yang sama pada login berikutnya untuk melihat semua kelas tertaut.

### Reset password Student

- Di **Nilai mahasiswa → Akun Student**, pilih **Reset password** pada NIM yang dituju atau **Reset semua password** untuk semua akun yang Anda kelola di mata kuliah aktif. Konfirmasi untuk mengganti password saat ini menjadi `123456`. Student membuat password pribadi lagi setelah masuk. Akun yang tercatat di beberapa kelas direset satu kali.
- Pada paket Spark, jalankan `npm ci --prefix functions`, lalu jalankan Ruang Grading dengan Vite di `127.0.0.1`. Layanan reset lokal memerlukan kredensial administrator proyek melalui `GOOGLE_APPLICATION_CREDENTIALS` pada proses server atau `FIREBASE_RESET_ADC` pada `.env.local`. Gunakan path berkas kredensial di luar folder proyek.
- Untuk reset dari aplikasi yang di-host online, Cloud Functions memerlukan paket Blaze. Administrator proyek dapat menjalankan `firebase deploy --only firestore:rules,functions:resetStudentPasswords --project grading-app-2114e`. Layanan reset memerlukan izin baca dan tulis Firestore dan pengelolaan pengguna Firebase Authentication. Jalankan emulator Auth, Firestore, dan Functions bila memakai `VITE_FIREBASE_EMULATORS=true` untuk pengujian lokal.

## Rumus
Poin kategori = rata-rata (nilai ÷ maks) semua komponen × bobot kategori. Komponen kosong dihitung sebagai 0. Kategori berbobot 40% dengan empat komponen setara akan menampilkan `30/40` jika tiga komponen bernilai penuh dan satu kosong.

Nilai akhir = (jumlah poin kategori ÷ total bobot) × 100 + bonus (maksimal 100). Kehadiran tetap ditampilkan dari 10, dan kontribusinya terhadap nilai akhir mengikuti bobot kategori.
Batas huruf (A, A-, B+, ...) ada di `src/calc.ts`.

Komponen **Rumus absen** menghitung nilai kehadiran dari 10 dengan `ROUNDUP(MAX(0, 10 - jumlah_absen * (10 / 7)), 0)`. Kolom kosong dihitung sebagai 0 absen. Tujuh absen menghasilkan 0/10. Lebih dari tujuh absen menetapkan status akhir **WF** tanpa nilai akhir numerik. Rumus aktif pada komponen Kehadiran di kelas baru. Untuk kelas lama, pilih **Rumus absen** pada komponen Kehadiran di tab **Kategori & bobot** lalu simpan.

## Impor mahasiswa

Pilih **Impor mahasiswa dari Excel** di sidebar atau **Impor Excel** di daftar mahasiswa. Pilih file `.xlsx` dengan kolom **NIM** dan **Nama mahasiswa**. Format **NIM/ No. Reg.** dan **Student Name** juga didukung. NIM diambil dari bagian sebelum garis miring dan nomor registrasi disimpan terpisah.

Periksa pratinjau lalu pilih kelas yang sudah ada atau buat kelas baru dari informasi pada lembar Excel. NIM yang sudah ada di kelas dilewati agar nilai tersimpan tetap utuh. Impor ini menambah daftar kelas. Pembuatan akun login mahasiswa dilakukan melalui alur terpisah.

## Arsip dan hapus kelas

Buka menu **⋯** di samping nama kelas. **Arsipkan** memindahkan kelas ke **Arsip kelas**. **Hapus permanen** menghapus kelas beserta daftar mahasiswa, nilai, dan keanggotaan kelas setelah Teacher mengetik `HAPUS`. Akun Student dan kelasnya yang lain tetap tersedia. Jika proses terputus, buka kelas itu dari **Arsip kelas** dan pilih **Lanjutkan hapus**.

Pada Firebase, publikasikan versi terbaru `firestore.rules` sebelum memakai hapus permanen.

## Struktur data Firestore
courses/{id}: name, ownerId, categories[{id,name,weight,items[{id,name,max}]}]
courses/{id}/students/{id}: name, nim, scores{itemId: angka}, bonus
