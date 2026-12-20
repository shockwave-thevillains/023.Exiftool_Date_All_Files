# Cek Metadata — pembaca metadata semua jenis file

Web statis (HTML + JS, tanpa backend) untuk membaca **tanggal, perangkat, lokasi, dan seluruh metadata** dari
PDF, Word, Excel, PowerPoint, foto, video, audio, dan ratusan format lain. Tampilannya mengikuti
[exiftool.io/tools/photo-date-taken](https://exiftool.io/tools/photo-date-taken), tetapi menerima file apa saja
dan banyak file sekaligus.

- **ExifTool asli 13.68** (rilis production, 10 Des 2026) dijalankan di browser. Perl berjalan sebagai WebAssembly ([zeroperl](https://github.com/uswriting/zeroperl)), sedangkan script dan modul ExifTool dimuat dari `vendor/exiftool-13.68.zip`. File **tidak diunggah**.
- **DOCX / XLSX / PPTX / ODT / EPUB**: Perl WASM tidak punya `Archive::Zip`, jadi bagian ini dibaca oleh pembaca ZIP/XML kecil (`fflate`) agar `docProps/core.xml`, `app.xml`, `custom.xml`, `meta.xml`, dan `.opf` tetap terbaca.
- Tab: **Tanggal** (kartu tanggal + perangkat, lensa, aplikasi, penulis, dst.), **Privasi** (merah/kuning/hijau), **Semua tag** (cari & filter), **Lokasi**, **Perintah ExifTool** (siap salin, sesuai nama file), **JSON**.
- Ekspor ringkasan semua file ke **CSV**.

## Menjalankan

Harus lewat server web (modul ES + WASM tidak jalan dari `file://`):

```bash
python3 -m http.server 8000
# buka http://localhost:8000
```

Untuk publik: GitHub Pages (Settings → Pages → Deploy from branch → `/ (root)`), Netlify, Vercel, dsb.

## Nama perangkat (HP Android)

Banyak HP Android menulis **kode model**, bukan nama pasar, di metadata foto. Contohnya `SM-S918B` (Samsung), `CPH2591` (OPPO), `RMX3830` (realme), `V2318` (vivo), dan `23129RAA4G` (Redmi). Kode ini diterjemahkan memakai [daftar resmi perangkat Google Play](https://storage.googleapis.com/play_public/supported_devices.csv) yang disimpan di `vendor/android-devices.json` (~1,1 MB, ~250 KB setelah gzip). Daftar baru diunduh saat ada foto yang membutuhkannya.

- Kode dicocokkan bersama tag `Make`, termasuk sub-merek: Xiaomi/Redmi/POCO, OPPO/realme/OnePlus, vivo/iQOO, HUAWEI/HONOR. Kalau mereknya tidak cocok, nama tidak ditebak dan kode mentahnya yang ditampilkan.
- Apple (iPhone) dan Google Pixel sudah menulis nama pasarnya langsung, jadi tidak perlu diterjemahkan.
- HUAWEI keluaran baru tanpa Google Play (mis. `ELS-NX9`) tidak ada di daftar, jadi tetap tampil sebagai kode.

Memperbarui daftar:

```bash
curl -o supported_devices.csv https://storage.googleapis.com/play_public/supported_devices.csv
python3 tools/build-devices.py supported_devices.csv
```

## Kata sandi

Gerbang kata sandi bersifat **sisi klien** (hardcoded di `assets/js/config.js` sebagai hash SHA-256 tanpa salt).
Ini hanya penghalang tampilan ringan, bukan pengamanan sungguhan:

- Gerbang bisa dilewati lewat DevTools, misalnya dengan mengisi `sessionStorage`.
- Hash tanpa salt bisa ditebak offline dengan daftar kata umum.
- Repo ini publik, jadi siapa pun bisa menyalin kode dan menjalankannya sendiri tanpa kata sandi.

Situs ini tidak menyimpan data rahasia, karena file pengguna hanya diproses di browser masing-masing, jadi
risikonya terbatas. Untuk akses yang benar-benar terkunci, pasang autentikasi di sisi server (mis. Cloudflare
Access atau password protection di Netlify/Vercel) dan jadikan repo privat.

Mengganti kata sandi:

```bash
printf '%s' 'KATA_SANDI_BARU' | sha256sum
```

lalu tempel hasilnya ke `PASSWORD_SHA256` di `assets/js/config.js`.

## Keamanan

- **Pemrosesan lokal.** File dibaca di memori browser dan tidak pernah dikirim ke server.
- **Content-Security-Policy** (meta di `index.html`). Halaman hanya boleh memuat skrip, gaya, dan data dari situsnya sendiri (`connect-src 'self'`), dan tidak ada skrip inline. Jadi meski ada celah XSS, data tidak bisa dikirim ke server lain. `'wasm-unsafe-eval'` diperlukan untuk menjalankan WebAssembly. `Referrer-Policy: no-referrer` ikut dipasang.
- **Metadata tidak dipercaya.** Semua nilai metadata dirender sebagai teks (`textContent`), tidak pernah sebagai HTML.
- **Ekspor CSV.** Sel yang diawali `=`, `+`, `-`, `@`, tab, atau CR diberi awalan `'` agar tidak dijalankan sebagai formula di Excel/LibreOffice. Angka murni, misalnya koordinat negatif, dikecualikan.
- **Perintah ExifTool yang disalin:**
  - Karakter kontrol dibuang dari nama file.
  - Nama yang berisi `$`, `` ` ``, `\`, `!`, atau `"` dikutip tunggal.
  - Nama yang diawali `-` didahului `--` (akhir opsi), supaya tidak dibaca sebagai opsi ExifTool.
- **Build yang bisa diulang.**
  - `tools/build-vendor.sh` mem-pin versi paket npm dan menolak tarball ExifTool yang SHA-256-nya tidak cocok.
  - Zip ExifTool dibangun dengan stempel waktu tetap, jadi hasilnya identik byte-per-byte.

## Struktur

```
index.html              halaman (gerbang sandi + aplikasi)
assets/style.css        gaya (soft neo-brutalism: garis tinta, bayangan keras, aksen lime + merah/kuning/hijau)
assets/img/detective.svg ilustrasi detektif (SVG buatan sendiri, beranimasi ringan)
assets/img/detective-scan.svg animasi detektif memeriksa berkas di ban berjalan (sidebar, loop)
assets/js/tag-help.js   penjelasan arti tag metadata (tombol ? di tab Semua tag)
assets/js/cmd-help.js   penjelasan setiap bagian perintah ExifTool (tombol ? di tab Perintah)
assets/fonts/           Geist & Geist Mono (woff2, di-host sendiri; lisensi OFL.txt)
assets/js/app.js        UI
assets/js/engine.js     ExifTool WASM + pembaca ZIP/Office + antrean
assets/js/analyze.js    tanggal, perangkat, lokasi, laporan privasi
assets/js/commands.js   pembuat perintah ExifTool
vendor/                 exiftool.bundle.js (zeroperl + fflate), zeroperl.wasm (Perl, ~25 MB),
                        exiftool-13.68.zip (script + modul ExifTool, ~3 MB)
tools/build-vendor.sh   membangun ulang isi vendor/
```

## Memperbarui ExifTool

1. Unduh `Image-ExifTool-<versi>.tar.gz` dari [exiftool.org](https://exiftool.org) atau [SourceForge](https://sourceforge.net/projects/exiftool/files/), lalu cocokkan checksum-nya.
2. Dari folder tempat tarball itu berada, jalankan:

   ```bash
   /path/ke/repo/tools/build-vendor.sh 13.68
   ```

   Script ini membangun ulang `vendor/exiftool.bundle.js` dan `vendor/zeroperl.wasm`, lalu membuat `vendor/exiftool-<versi>.zip`. Di dalam zip, dua baris penanganan sinyal (`$SIG{INT}`, `$SIG{CONT}`) dihapus karena WebAssembly tidak punya sinyal proses. Folder `Lang/`, `TagNames.pod`, dan `Geolocation.dat` juga tidak ikut, karena tidak dipakai untuk membaca metadata.
3. Ubah `EXIFTOOL_VERSION` di `assets/js/engine.js`, lalu hapus zip versi lama.

Lisensi: ExifTool (Perl Artistic / GPL), zeroperl (Apache-2.0), fflate (MIT), font Geist & Geist Mono (SIL OFL 1.1).
