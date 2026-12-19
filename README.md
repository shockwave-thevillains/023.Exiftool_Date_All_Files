# Cek Metadata — pembaca metadata semua jenis file

Web statis (HTML + JS, tanpa backend) untuk membaca **tanggal, perangkat, lokasi, dan seluruh metadata** dari
PDF, Word, Excel, PowerPoint, foto, video, audio, dan ratusan format lain. Tampilannya mengikuti
[exiftool.io/tools/photo-date-taken](https://exiftool.io/tools/photo-date-taken), tetapi menerima file apa saja
dan banyak file sekaligus.

- **ExifTool asli (13.42)** dijalankan di browser lewat WebAssembly ([`@uswriting/exiftool`](https://github.com/uswriting/exiftool) / zeroperl). File **tidak diunggah**.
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
vendor/                 exiftool.bundle.js (ExifTool WASM + fflate) dan zeroperl.wasm (~25 MB)
```

Membangun ulang `vendor/exiftool.bundle.js` (opsional):

```bash
npm i @uswriting/exiftool@1.0.9 fflate esbuild
echo "export { parseMetadata, dispose } from '@uswriting/exiftool'; export { unzipSync, strFromU8 } from 'fflate';" > entry.js
npx esbuild entry.js --bundle --format=esm --minify --target=es2022 --external:node:* --outfile=vendor/exiftool.bundle.js
cp node_modules/@6over3/zeroperl-ts/dist/esm/zeroperl.wasm vendor/zeroperl.wasm
```

Lisensi: ExifTool (Perl Artistic / GPL), `@uswriting/exiftool` & zeroperl (Apache-2.0), fflate (MIT).
