// Penjelasan setiap bagian perintah (bahasa Indonesia) untuk tab "Perintah ExifTool".
import { explainTag } from './tag-help.js';

const OPTIONS = {
  '-a': 'Tampilkan tag kembar. Bila tag bernama sama ada di beberapa grup (mis. CreateDate di EXIF dan XMP), semuanya ditampilkan, bukan hanya satu.',
  '-G1': 'Tampilkan nama grup di depan setiap tag, mis. [ExifIFD] atau [PDF], supaya terlihat dari bagian file mana data itu berasal.',
  '-s': 'Tampilkan nama tag pendek (CreateDate) alih-alih label panjang ("Create Date"). Nama pendek inilah yang dipakai di perintah ExifTool.',
  '-u': 'Sertakan juga tag tak dikenal, mis. data MakerNotes yang belum punya nama resmi.',
  '-ee3': 'Ekstrak metadata dari data tertanam di dalam file, mis. frame GPS di video atau dokumen di dalam dokumen. Angka 3 = sedalam mungkin.',
  '-n': 'Tampilkan nilai mentah (angka) tanpa diubah ke teks yang mudah dibaca. Untuk GPS: lintang/bujur desimal, nilai negatif = selatan/barat.',
  '-json': 'Keluarkan hasil dalam format JSON, mudah diolah program lain.',
  '-csv': 'Keluarkan hasil dalam format CSV (satu baris per file), bisa dibuka di Excel.',
  '-T': 'Keluarkan hasil sebagai tabel dipisah tab, satu baris per file, hanya nilainya saja.',
  '-r': 'Proses juga semua subfolder (rekursif).',
  '-ver': 'Tampilkan versi ExifTool yang terpasang.',
  '-overwrite_original': 'Timpa file asli tanpa membuat cadangan *_original. Perubahan tidak bisa dibatalkan.',
  '--': 'Akhir opsi. Semua yang ada sesudahnya dianggap nama file, walaupun diawali tanda "-".',
  '-all=': 'Hapus semua metadata yang bisa ditulis dari file (EXIF, XMP, IPTC, GPS, dll.). ExifTool menyimpan cadangan file asli sebagai *_original.',
  '-gps:all=': 'Hapus semua tag GPS (lokasi) saja; metadata lain tetap.',
  '-time:all': 'Pilih semua tag di grup "Time", yaitu semua tanggal dan jam yang ada di file.',
  '-gps:all': 'Pilih semua tag di grup GPS (lokasi).',
};

// Opsi yang membutuhkan nilai sesudahnya.
const WITH_ARG = {
  '-ext': (v) => `Hanya proses file berekstensi .${v}.`,
  '-c': (v) => `Format penulisan koordinat GPS. "${v}" = angka desimal${/\.(\d)f/.test(v) ? ` dengan ${/\.(\d)f/.exec(v)[1]} angka di belakang koma` : ''}.`,
  '-d': () => 'Format tanggal untuk keluaran/nama file: %Y = tahun, %m = bulan, %d = hari, %H = jam, %M = menit, %S = detik, %%-c = nomor urut bila nama bentrok, %%e = ekstensi asli.',
};

const PROGRAMS = {
  'brew install exiftool': 'Pasang ExifTool di macOS lewat Homebrew (pengelola paket macOS).',
  'sudo apt install libimage-exiftool-perl': 'Pasang ExifTool di Ubuntu/Debian. "sudo" = jalankan sebagai admin, "apt install" = pasang paket, "libimage-exiftool-perl" = nama paket ExifTool di Debian/Ubuntu.',
  'winget install OliverBetz.ExifTool': 'Pasang ExifTool di Windows lewat winget (pengelola paket bawaan Windows 10/11).',
};

function tokenize(cmd) {
  return [...cmd.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'])*)'|(\S+)/g)].map((m) => ({
    raw: m[0],
    value: m[1] ?? m[2] ?? m[3],
  }));
}

function tagText(name) {
  const t = explainTag('', name);
  return t.specific ? t.text : 'Tag metadata yang ingin ditampilkan.';
}

/** Daftar { part, text } yang menjelaskan setiap bagian perintah. */
export function explainCommand(cmd) {
  if (PROGRAMS[cmd]) return [{ part: cmd, text: PROGRAMS[cmd] }];
  const toks = tokenize(cmd);
  const out = [];
  let endOfOptions = false;
  for (let i = 0; i < toks.length; i++) {
    const { raw, value: v } = toks[i];
    if (i === 0) { out.push({ part: raw, text: 'Program ExifTool. Semua yang mengikuti adalah opsi, tag, lalu nama file.' }); continue; }
    if (raw === '>') {
      const dest = toks[i + 1]?.raw || '';
      out.push({ part: `> ${dest}`, text: `Simpan hasil ke file ${dest} (bukan ditampilkan di layar). Ini fitur terminal, bukan opsi ExifTool.` });
      i++;
      continue;
    }
    if (!endOfOptions && v === '--') { out.push({ part: raw, text: OPTIONS['--'] }); endOfOptions = true; continue; }
    if (!endOfOptions && OPTIONS[v]) { out.push({ part: raw, text: OPTIONS[v] }); continue; }
    if (!endOfOptions && WITH_ARG[v] && toks[i + 1]) {
      const arg = toks[i + 1];
      out.push({ part: `${raw} ${arg.raw}`, text: WITH_ARG[v](arg.value) });
      i++;
      continue;
    }
    if (!endOfOptions && /^-[A-Za-z][\w:]*=/.test(v)) {
      const [tag, ...rest] = v.slice(1).split('=');
      const val = rest.join('=');
      const what = tag === 'AllDates' ? 'DateTimeOriginal, CreateDate, dan ModifyDate sekaligus' : tag;
      out.push({ part: raw, text: `Tulis nilai baru ke ${what}: ${val || '(kosong = hapus)'}. ExifTool menyimpan cadangan file asli sebagai *_original.` });
      continue;
    }
    if (!endOfOptions && /^-[A-Za-z][\w:]*<[\w:]+$/.test(v)) {
      const [dst, src] = v.slice(1).split('<');
      const text = dst === 'FileName'
        ? `Ganti nama file berdasarkan nilai ${src} (format nama diatur oleh -d).`
        : `Salin nilai ${src} ke ${dst}.${dst === 'FileModifyDate' ? ' Hasilnya: tanggal file di komputer disamakan dengan tanggal foto diambil.' : ''}`;
      out.push({ part: raw, text });
      continue;
    }
    if (!endOfOptions && /^-[A-Za-z][\w]*$/.test(v)) {
      const name = v.slice(1);
      out.push({ part: raw, text: `Tampilkan hanya tag ${name}. ${tagText(name)}` });
      continue;
    }
    if (v === '.') { out.push({ part: raw, text: 'Folder saat ini (tempat terminal sedang dibuka).' }); continue; }
    out.push({ part: raw, text: 'Nama file yang dibaca atau diubah. Tanda kutip dipakai bila nama berisi spasi atau karakter khusus.' });
  }
  return out;
}
