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

Gerbang kata sandi bersifat **sisi klien** (hardcoded di `assets/js/config.js` sebagai hash SHA-256).
Ini cukup sebagai penghalang ringan, tetapi bukan pengamanan sungguhan: siapa pun yang membuka kode sumber
bisa melewatinya, dan 10 digit angka mudah ditebak lewat brute force. Untuk perlindungan nyata, pasang
autentikasi di sisi server (mis. Cloudflare Access, Netlify/Vercel password protection).

Mengganti kata sandi:

```bash
printf '%s' 'KATA_SANDI_BARU' | sha256sum
```

lalu tempel hasilnya ke `PASSWORD_SHA256` di `assets/js/config.js`.

## Struktur

```
index.html              halaman (gerbang sandi + aplikasi)
assets/style.css        gaya (putih minimalis; merah/kuning/hijau)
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

Lisensi: ExifTool (Perl Artistic / GPL), zeroperl (Apache-2.0), fflate (MIT).
