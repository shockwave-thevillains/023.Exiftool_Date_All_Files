// Pembuat perintah ExifTool manual yang disesuaikan dengan file yang sedang dibuka.

// Opsi dasar untuk semua perintah baca, agar hasilnya seragam dengan halaman ini:
//   -a  tampilkan tag kembar, -G1 tampilkan nama grup (mis. [PDF]), -s nama tag pendek.
export const BASE = '-a -G1 -s';

// Karakter kontrol (termasuk baris baru) bisa memecah perintah saat ditempel ke terminal.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

/** Buang karakter kontrol; fallback "file" bila hasilnya kosong. */
function sanitize(name) {
  return String(name ?? '').replace(CONTROL, '') || 'file';
}

/** Kutip nama berkas untuk shell. */
export function quoteFile(name) {
  const clean = sanitize(name);
  if (/^[\w.\-]+$/.test(clean)) return clean;
  // Kutip tunggal: tidak ada ekspansi $, `, \, ! di dalamnya (bash/zsh). ' ditulis sebagai '\''.
  if (/[$`\\!"]/.test(clean)) return `'${clean.replace(/'/g, "'\\''")}'`;
  // Kutip ganda untuk spasi dll.; bentuk ini juga berlaku di cmd/PowerShell Windows.
  return `"${clean}"`;
}

/**
 * Argumen berkas untuk perintah ExifTool. Nama yang diawali "-" didahului "--" (akhir opsi),
 * supaya tidak ditafsirkan sebagai opsi ExifTool. Awalan "@" ikut diberi "--" sebagai
 * pengaman: ExifTool 13.68 membaca argfile hanya lewat "-@ FILE", tetapi banyak alat lain
 * memperlakukan "@file" sebagai argfile.
 */
export function fileArg(name) {
  const clean = sanitize(name);
  return `${/^[-@]/.test(clean) ? '-- ' : ''}${quoteFile(clean)}`;
}

/**
 * Mengembalikan daftar seksi: { id, title, blurb, commands: [{ label, cmd, note? }] }.
 * `ctx` = { name, kind } dengan kind dari fileKind().
 */
export function buildCommands({ name, kind, hasGps }) {
  const F = fileArg(name || 'file.jpg');
  const isPhoto = kind === 'image' || kind === 'video';
  const guessExt = (/\.([A-Za-z0-9]+)$/.exec(name || '')?.[1] || 'jpg').toLowerCase();

  const date = isPhoto
    ? [
        { label: 'Tanggal foto diambil', cmd: `exiftool ${BASE} -DateTimeOriginal -OffsetTimeOriginal -CreateDate -ModifyDate ${F}`, note: 'DateTimeOriginal adalah saat shutter ditekan; OffsetTime* berisi zona waktunya.' },
        { label: 'Semua tag tanggal & waktu', cmd: `exiftool ${BASE} -time:all ${F}` },
      ]
    : [
        { label: 'Tanggal dibuat & diubah', cmd: `exiftool ${BASE} -CreateDate -ModifyDate -Creator -Author -Producer ${F}`, note: 'Untuk PDF/Office, CreateDate & ModifyDate ditulis oleh aplikasi pembuatnya.' },
        { label: 'Semua tag tanggal & waktu', cmd: `exiftool ${BASE} -time:all ${F}` },
      ];

  return [
    {
      id: 'date', title: 'Tanggal', blurb: 'Periksa kapan file dibuat atau diambil.',
      commands: [
        ...date,
        { label: 'Tanggal sistem berkas (bukan metadata)', cmd: `exiftool ${BASE} -FileModifyDate -FileCreateDate ${F}`, note: 'Nilai ini berubah saat file disalin/diunduh, jadi kurang dapat diandalkan.' },
      ],
    },
    {
      id: 'device', title: 'Perangkat & aplikasi', blurb: 'Siapa/apa yang membuat file ini.',
      commands: [
        { label: 'Perangkat pemotret', cmd: `exiftool ${BASE} -Make -Model -LensModel -Software -SerialNumber ${F}` },
        { label: 'Penulis & aplikasi (dokumen)', cmd: `exiftool ${BASE} -Author -Creator -LastModifiedBy -Company -Application -Producer -Software ${F}` },
      ],
    },
    {
      id: 'all', title: 'Semua metadata', blurb: 'Tampilkan semuanya, dikelompokkan seperti di tab “Semua tag”.',
      commands: [
        { label: 'Semua tag + nama grup', cmd: `exiftool ${BASE} ${F}`, note: 'Perintah yang setara dengan hasil di halaman ini.' },
        { label: 'Termasuk tag tak dikenal', cmd: `exiftool ${BASE} -u ${F}`, note: '-u menyertakan tag tak dikenal (MakerNotes, dll.).' },
        { label: 'Termasuk data tersembunyi/tertanam', cmd: `exiftool ${BASE} -u -ee3 ${F}`, note: '-ee mengekstrak metadata dari dokumen/video tertanam (mis. frame GPS).' },
      ],
    },
    {
      id: 'gps', title: 'Lokasi (GPS)', blurb: hasGps ? 'File ini membawa koordinat GPS.' : 'Cek apakah ada koordinat tersimpan.',
      commands: [
        { label: 'Semua tag GPS', cmd: `exiftool ${BASE} -gps:all ${F}` },
        { label: 'Koordinat desimal', cmd: `exiftool ${BASE} -n -GPSLatitude -GPSLongitude -GPSAltitude ${F}`, note: '-n memberi angka mentah (lintang negatif = selatan, bujur negatif = barat).' },
        { label: 'Format siap tempel ke peta', cmd: `exiftool ${BASE} -c "%.6f" -GPSPosition ${F}` },
      ],
    },
    {
      id: 'export', title: 'Ekspor & banyak file', blurb: 'Untuk satu folder penuh.',
      commands: [
        { label: 'JSON satu file', cmd: `exiftool ${BASE} -json ${F} > metadata.json`, note: 'Sama dengan isi tab JSON di halaman ini.' },
        { label: 'CSV semua file di folder (rekursif)', cmd: `exiftool ${BASE} -csv -r -DateTimeOriginal -CreateDate -ModifyDate -Make -Model -Author -Software . > hasil.csv` },
        { label: `Hanya file .${guessExt} di folder ini`, cmd: `exiftool ${BASE} -ext ${guessExt} -DateTimeOriginal -CreateDate -r .` },
        { label: 'Tabel ringkas (tab-separated)', cmd: `exiftool ${BASE} -T -FileName -DateTimeOriginal -CreateDate -Model -r .`, note: 'Baris pertama berisi nama grup tiap kolom (efek -G1).' },
      ],
    },
    {
      id: 'edit', title: 'Ubah tanggal & nama', blurb: 'Perintah menulis — selalu simpan cadangan dulu.',
      commands: [
        { label: 'Setel semua tanggal EXIF', cmd: `exiftool "-AllDates=2026:12:16 14:31:34" ${F}`, note: 'Otomatis membuat cadangan *_original.' },
        { label: 'Samakan tanggal berkas dengan tanggal EXIF', cmd: `exiftool "-FileModifyDate<DateTimeOriginal" ${F}` },
        { label: 'Ganti nama berdasarkan tanggal', cmd: `exiftool -d "%Y%m%d_%H%M%S%%-c.%%e" "-FileName<DateTimeOriginal" ${F}`, note: 'Hasil mis. 20261216_143134.jpg' },
      ],
    },
    {
      id: 'clean', title: 'Hapus metadata', blurb: 'Bersihkan sebelum membagikan file.',
      commands: [
        { label: 'Hapus semua metadata', cmd: `exiftool -all= ${F}` },
        { label: 'Hapus lokasi saja', cmd: `exiftool -gps:all= ${F}` },
        { label: 'Tanpa file cadangan', cmd: `exiftool -all= -overwrite_original ${F}`, note: 'Hati-hati: file asli ditimpa.' },
      ],
    },
    {
      id: 'install', title: 'Pasang ExifTool', blurb: 'Satu kali saja.',
      commands: [
        { label: 'macOS (Homebrew)', cmd: 'brew install exiftool' },
        { label: 'Ubuntu / Debian', cmd: 'sudo apt install libimage-exiftool-perl' },
        { label: 'Windows (winget)', cmd: 'winget install OliverBetz.ExifTool', note: 'Atau unduh dari exiftool.org.' },
        { label: 'Cek versi', cmd: 'exiftool -ver' },
      ],
    },
  ];
}

/** Perintah setara dengan yang dijalankan halaman ini. */
export function pageCommand(name) {
  return `exiftool ${BASE} ${fileArg(name || 'file')}`;
}
