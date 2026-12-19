// Analisis hasil ExifTool: tanggal, perangkat, lokasi, ringkasan, dan laporan privasi.

export const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

// ---------------------------------------------------------------- tag
const stringify = (v) => {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(stringify).join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

/** Objek JSON ExifTool ("Group:Tag" → nilai) → daftar tag terurut. */
export function normalizeTags(json) {
  const out = [];
  for (const [key, raw] of Object.entries(json || {})) {
    const i = key.indexOf(':');
    if (i <= 0) continue;
    out.push({
      key,
      group: key.slice(0, i),
      name: key.slice(i + 1).replace(/ \(\d+\)$/, ''),
      value: stringify(raw),
      raw,
    });
  }
  return out;
}

/** Pencari tag: spec "Group:Name" atau "Name"; mengembalikan tag pertama yang terisi menurut urutan spec. */
export function makeFinder(tags) {
  return (specs) => {
    for (const s of [].concat(specs)) {
      const [g, n] = s.includes(':') ? s.split(':') : [null, s];
      const t = tags.find((x) => x.name === n && (!g || x.group === g) && x.value !== '');
      if (t) return t;
    }
    return null;
  };
}

// ---------------------------------------------------------------- tanggal
const pad = (n) => String(n).padStart(2, '0');

/** Parse tanggal gaya ExifTool/ISO. Mengembalikan null untuk nilai kosong/nol/tidak valid. */
export function parseDate(s) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:[.,](\d+))?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(s.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map(Number);
  if (!y || !mo || !d || mo > 12 || d > 31 || h > 24 || mi > 59 || se > 60) return null;
  let offset = m[8] || null;
  if (offset === 'Z') offset = '+00:00';
  else if (offset && /^[+-]\d{4}$/.test(offset)) offset = `${offset.slice(0, 3)}:${offset.slice(3)}`;
  return { y, mo, d, h, mi, s: se, frac: m[7] || '', offset };
}

export function formatDate(p, { withOffset = true } = {}) {
  if (!p) return '';
  const base = `${p.d} ${MONTHS[p.mo - 1]} ${p.y}, ${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}${p.frac ? '.' + p.frac.slice(0, 3) : ''}`;
  return withOffset && p.offset ? `${base} (UTC${p.offset})` : base;
}

const GROUP_LABEL = (g) => {
  if (/^(ExifIFD|IFD0|IFD1|GPS|InteropIFD|SubIFD)$/.test(g)) return 'metadata EXIF';
  if (g.startsWith('XMP')) return 'metadata XMP';
  if (g === 'PDF') return 'dokumen PDF';
  if (g === 'QuickTime' || g === 'Keys' || g === 'UserData' || g === 'ItemList') return 'metadata QuickTime/MP4';
  if (g === 'OOXML-Core') return 'properti dokumen Office (docProps/core.xml)';
  if (g === 'ODF-Meta') return 'metadata dokumen ODF (meta.xml)';
  if (g === 'EPUB-OPF') return 'paket EPUB (OPF)';
  if (g === 'IPTC') return 'metadata IPTC';
  if (g === 'PNG') return 'teks PNG';
  if (g === 'System') return 'sistem berkas';
  return g;
};

const DATE_RULES = [
  { specs: ['ExifIFD:DateTimeOriginal', 'DateTimeOriginal'], kind: 'taken', offset: ['ExifIFD:OffsetTimeOriginal', 'OffsetTimeOriginal', 'Composite:SubSecDateTimeOriginal'] },
  { specs: ['Keys:CreationDate', 'QuickTime:CreationDate', 'CreationDate'], kind: 'taken' },
  { specs: ['XMP-exif:DateTimeOriginal', 'XMP-photoshop:DateCreated'], kind: 'taken' },
  { specs: ['ExifIFD:CreateDate'], kind: 'taken', offset: ['ExifIFD:OffsetTimeDigitized', 'OffsetTimeDigitized'] },
  { specs: ['QuickTime:CreateDate', 'QuickTime:MediaCreateDate', 'QuickTime:TrackCreateDate'], kind: 'created', utc: true },
  { specs: ['IPTC:DateCreated'], kind: 'taken' },
  { specs: ['PDF:CreateDate', 'XMP-xmp:CreateDate'], kind: 'created' },
  { specs: ['OOXML-Core:CreateDate', 'ODF-Meta:CreateDate', 'EPUB-OPF:Date'], kind: 'created' },
  { specs: ['PNG:CreationTime'], kind: 'created' },
  { specs: ['CreateDate', 'DateCreated', 'DateTimeCreated', 'CreationTime', 'MediaCreateDate'], kind: 'created' },
];

const MODIFY_SPECS = ['PDF:ModifyDate', 'OOXML-Core:ModifyDate', 'ODF-Meta:ModifyDate', 'EPUB-OPF:ModifyDate', 'IFD0:ModifyDate', 'XMP-xmp:ModifyDate', 'QuickTime:ModifyDate', 'ModifyDate', 'DateTime'];

function findDate(find, specs) {
  for (const s of [].concat(specs)) {
    const t = find(s);
    const p = t && parseDate(t.value);
    if (p) return { tag: t, parsed: p };
  }
  return null;
}

function pickMainDate(find, systemTag) {
  for (const rule of DATE_RULES) {
    const hit = findDate(find, rule.specs);
    if (!hit) continue;
    const parsed = { ...hit.parsed };
    let assumedUtc = false;
    if (!parsed.offset) {
      for (const os of rule.offset || []) {
        const t = find(os);
        if (!t) continue;
        const m = /([+-]\d{2}:\d{2}|Z)$/.exec(t.value.trim());
        if (m) { parsed.offset = m[1] === 'Z' ? '+00:00' : m[1]; break; }
      }
      if (!parsed.offset && rule.utc) { parsed.offset = '+00:00'; assumedUtc = true; }
    }
    return { kind: rule.kind, tag: hit.tag, parsed, assumedUtc, source: 'metadata' };
  }
  const sys = systemTag && parseDate(systemTag.value);
  if (sys) return { kind: 'system', tag: systemTag, parsed: sys, assumedUtc: false, source: 'system' };
  return null;
}

/** Semua jejak waktu yang bisa di-parse, untuk bagian "Tanggal lain". */
function collectDates(tags) {
  const seen = new Set();
  const out = [];
  for (const t of tags) {
    if (t.group === 'ExifTool' || t.group === 'Zip') continue;
    const p = parseDate(t.value);
    if (!p) continue;
    const id = `${t.name}|${t.value}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ tag: t, parsed: p, text: formatDate(p) });
  }
  return out.slice(0, 16);
}

// ---------------------------------------------------------------- perangkat
// Kode model Samsung → nama pasar (awalan 7 karakter, mis. "SM-S918").
const SAMSUNG = {
  'SM-S938': 'Galaxy S25 Ultra', 'SM-S936': 'Galaxy S25+', 'SM-S931': 'Galaxy S25',
  'SM-S928': 'Galaxy S24 Ultra', 'SM-S926': 'Galaxy S24+', 'SM-S921': 'Galaxy S24',
  'SM-S918': 'Galaxy S23 Ultra', 'SM-S916': 'Galaxy S23+', 'SM-S911': 'Galaxy S23',
  'SM-S908': 'Galaxy S22 Ultra', 'SM-S906': 'Galaxy S22+', 'SM-S901': 'Galaxy S22',
  'SM-G998': 'Galaxy S21 Ultra', 'SM-G996': 'Galaxy S21+', 'SM-G991': 'Galaxy S21',
  'SM-G988': 'Galaxy S20 Ultra', 'SM-G986': 'Galaxy S20+', 'SM-G985': 'Galaxy S20+', 'SM-G981': 'Galaxy S20', 'SM-G980': 'Galaxy S20',
  'SM-G975': 'Galaxy S10+', 'SM-G973': 'Galaxy S10', 'SM-G970': 'Galaxy S10e',
  'SM-A566': 'Galaxy A56', 'SM-A556': 'Galaxy A55', 'SM-A546': 'Galaxy A54', 'SM-A536': 'Galaxy A53', 'SM-A526': 'Galaxy A52', 'SM-A346': 'Galaxy A34',
  'SM-F956': 'Galaxy Z Fold6', 'SM-F741': 'Galaxy Z Flip6', 'SM-F946': 'Galaxy Z Fold5', 'SM-F731': 'Galaxy Z Flip5',
  'SM-F936': 'Galaxy Z Fold4', 'SM-F721': 'Galaxy Z Flip4',
};

const titleCase = (s) => (s === s.toLowerCase() ? s.replace(/\b[a-z]/g, (c) => c.toUpperCase()) : s);

function describeDevice(find) {
  const make = find(['IFD0:Make', 'Make', 'Keys:Make', 'QuickTime:Make', 'XMP-tiff:Make']);
  const model = find(['IFD0:Model', 'Model', 'Keys:Model', 'QuickTime:Model', 'XMP-tiff:Model', 'UserData:Model', 'ItemList:Model']);
  if (!make && !model) return null;
  const mk = make ? titleCase(make.value.replace(/\s+(CORPORATION|CORP\.?|CO\.?,? ?LTD\.?|INC\.?)$/i, '').trim()) : '';
  let md = model ? model.value.trim() : '';
  let name = md;
  let code = '';
  const sm = /^SM-[A-Z]\d{3}/i.exec(md);
  if (sm && SAMSUNG[sm[0].toUpperCase()]) {
    name = `${mk || 'Samsung'} ${SAMSUNG[sm[0].toUpperCase()]}`;
    code = md;
  } else if (mk && !md.toLowerCase().includes(mk.toLowerCase().split(' ')[0])) {
    name = `${mk} ${md}`.trim();
  } else if (!md) {
    name = mk;
  }
  return { make: mk, model: md, name, code, tags: [make, model].filter(Boolean) };
}

// ---------------------------------------------------------------- lokasi
function dmsToDecimal(s) {
  if (typeof s !== 'string') return null;
  const m = /(-?\d+(?:\.\d+)?)\s*deg\s*(\d+(?:\.\d+)?)'\s*(\d+(?:\.\d+)?)"?\s*([NSEW])?/i.exec(s);
  if (m) {
    let v = Math.abs(Number(m[1])) + Number(m[2]) / 60 + Number(m[3]) / 3600;
    if (Number(m[1]) < 0 || /[SW]/i.test(m[4] || '')) v = -v;
    return v;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function findGps(find) {
  const lat = find(['Composite:GPSLatitude', 'GPS:GPSLatitude', 'GPSLatitude']);
  const lon = find(['Composite:GPSLongitude', 'GPS:GPSLongitude', 'GPSLongitude']);
  if (!lat || !lon) return null;
  const la = dmsToDecimal(lat.value);
  const lo = dmsToDecimal(lon.value);
  if (la == null || lo == null || (la === 0 && lo === 0) || Math.abs(la) > 90 || Math.abs(lo) > 180) return null;
  const alt = find(['Composite:GPSAltitude', 'GPS:GPSAltitude']);
  const direction = find(['GPS:GPSImgDirection']);
  const utc = find(['Composite:GPSDateTime', 'GPS:GPSDateStamp']);
  return {
    lat: la, lon: lo,
    latText: la.toFixed(6), lonText: lo.toFixed(6),
    dms: `${lat.value}, ${lon.value}`,
    alt: alt?.value || '',
    direction: direction?.value || '',
    utc: utc?.value || '',
    tags: [lat, lon],
    google: `https://www.google.com/maps?q=${la.toFixed(6)},${lo.toFixed(6)}`,
    osm: `https://www.openstreetmap.org/?mlat=${la.toFixed(6)}&mlon=${lo.toFixed(6)}#map=17/${la.toFixed(6)}/${lo.toFixed(6)}`,
  };
}

// ---------------------------------------------------------------- jenis file
const IMG_TYPES = /^(JPEG|PNG|GIF|WEBP|HEIC|HEIF|AVIF|TIFF|BMP|PSD|SVG|ICO|JP2|JXL|DNG|CR2|CR3|NEF|ARW|ORF|RW2|RAF|SRW|PEF)$/i;

export function fileKind(name, find) {
  const type = (find('FileType')?.value || '').toUpperCase();
  const mime = find('MIMEType')?.value || '';
  const ext = (/\.([A-Za-z0-9]+)$/.exec(name)?.[1] || '').toLowerCase();
  const label = type && type !== 'ZIP' ? type : (ext || 'FILE').toUpperCase();
  let kind = 'other';
  if (mime.startsWith('image/') || IMG_TYPES.test(type)) kind = 'image';
  else if (mime.startsWith('video/')) kind = 'video';
  else if (mime.startsWith('audio/')) kind = 'audio';
  else if (type === 'PDF' || ext === 'pdf') kind = 'pdf';
  else if (/^(DOCX?|DOCM|DOTX|ODT|RTF)$/i.test(type) || /^(docx?|odt|rtf)$/.test(ext)) kind = 'word';
  else if (/^(XLSX?|XLSM|XLTX|ODS|CSV)$/i.test(type) || /^(xlsx?|ods|csv)$/.test(ext)) kind = 'excel';
  else if (/^(PPTX?|PPTM|POTX|ODP)$/i.test(type) || /^(pptx?|odp)$/.test(ext)) kind = 'slides';
  else if (type === 'EPUB') kind = 'ebook';
  return { kind, label: label.length > 5 ? label.slice(0, 5) : label, type: type || ext.toUpperCase(), mime };
}

// ---------------------------------------------------------------- privasi
const SERIAL = /SerialNumber$/i;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const WIN_USER = /[A-Za-z]:\\Users\\([^\\]+)\\/;
const UNIX_USER = /\/(?:Users|home)\/([^/\s]+)\//;

function buildPrivacy({ tags, find, gps, device, zipFlags }) {
  const items = [];
  const push = (level, title, detail, keys = []) => items.push({ level, title, detail, keys });

  if (gps) push('red', 'Koordinat lokasi tersimpan', `${gps.latText}, ${gps.lonText}${gps.alt ? ` · ketinggian ${gps.alt}` : ''}. Siapa pun yang memegang file ini bisa membuka lokasinya di peta.`, gps.tags.map((t) => t.key));

  const serials = tags.filter((t) => SERIAL.test(t.name) && t.value && t.group !== 'ExifTool');
  if (serials.length) push('red', 'Nomor seri perangkat', `Dapat dipakai untuk mengaitkan file dengan satu perangkat tertentu: ${[...new Set(serials.map((t) => t.value))].join(', ')}.`, serials.map((t) => t.key));

  const people = [
    ['Penulis', find(['PDF:Author', 'OOXML-Core:Creator', 'ODF-Meta:InitialCreator', 'EPUB-OPF:Creator', 'XMP-dc:Creator', 'IFD0:Artist', 'Artist', 'Author'])],
    ['Terakhir diubah oleh', find(['OOXML-Core:LastModifiedBy', 'ODF-Meta:LastModifiedBy'])],
    ['Pemilik kamera', find(['OwnerName', 'CameraOwnerName', 'ExifIFD:CameraOwnerName'])],
    ['Perusahaan', find(['OOXML-App:Company'])],
    ['Manajer', find(['OOXML-App:Manager'])],
    ['Hak cipta', find(['IFD0:Copyright', 'Copyright', 'XMP-dc:Rights'])],
  ].filter(([, t]) => t);
  for (const [label, t] of people) push('red', `${label}: nama tercantum`, `“${t.value}” tertulis di dalam file.`, [t.key]);

  const leaks = tags.filter((t) => t.group !== 'ExifTool' && t.group !== 'System' && t.value.length < 600 && (EMAIL.test(t.value) || WIN_USER.test(t.value) || UNIX_USER.test(t.value)));
  const shown = new Set(people.map(([, t]) => t.key));
  for (const t of leaks) {
    if (shown.has(t.key)) continue;
    const isMail = EMAIL.test(t.value);
    push('red', isMail ? 'Alamat email di metadata' : 'Nama akun/folder komputer di metadata', `${t.name}: ${t.value}`, [t.key]);
  }

  if (device) push('yellow', 'Merek & model perangkat', `${device.name}${device.code ? ` (${device.code})` : ''} dapat diidentifikasi dari file ini.`, device.tags.map((t) => t.key));

  const sw = find(['IFD0:Software', 'Software', 'XMP-xmp:CreatorTool', 'PDF:Creator', 'OOXML-App:Application', 'ODF-Meta:Generator', 'PDF:Producer']);
  if (sw) push('yellow', 'Aplikasi/versi perangkat lunak', `${sw.value} — membuka petunjuk tentang OS atau aplikasi yang dipakai.`, [sw.key]);

  const lens = find(['ExifIFD:LensModel', 'LensModel', 'LensID']);
  if (lens && !device?.name.includes(lens.value)) push('yellow', 'Model lensa', lens.value, [lens.key]);

  const main = findDate(find, ['ExifIFD:DateTimeOriginal', 'PDF:CreateDate', 'OOXML-Core:CreateDate', 'ODF-Meta:CreateDate', 'QuickTime:CreateDate', 'XMP-xmp:CreateDate', 'CreateDate']);
  if (main) push('yellow', 'Tanggal & jam pembuatan', `Menunjukkan kapan file dibuat (${formatDate(main.parsed)}).`, [main.tag.key]);

  const hist = tags.filter((t) => /^(History|HistoryAction|DerivedFrom|DocumentID|InstanceID|OriginalDocumentID)/.test(t.name) && t.group.startsWith('XMP'));
  if (hist.length) push('yellow', 'Jejak riwayat suntingan (XMP)', 'File membawa ID dokumen / riwayat edit yang bisa menghubungkan beberapa salinan.', hist.slice(0, 6).map((t) => t.key));

  const thumb = tags.find((t) => /^(ThumbnailImage|PreviewImage|ThumbnailTIFF)$/.test(t.name));
  if (thumb || zipFlags?.thumbnail) push('yellow', 'Gambar pratinjau tertanam', 'Thumbnail di dalam file kadang masih menampilkan versi asli sebelum dipotong/diburamkan.', thumb ? [thumb.key] : []);

  if (zipFlags?.comments) push('yellow', 'Komentar dokumen', 'Dokumen berisi komentar/anotasi yang mungkin tidak terlihat saat dibaca biasa.');
  if (zipFlags?.macros) push('red', 'Makro (VBA) tertanam', 'File berisi vbaProject.bin. Jangan aktifkan makro jika sumbernya tidak dikenal.');
  if (zipFlags?.embeddings) push('yellow', 'Objek tertanam', 'Dokumen membawa file/objek lain di dalamnya.');
  if (zipFlags?.customXml) push('yellow', 'Data XML kustom', 'Terdapat customXml yang bisa memuat data internal organisasi.');

  const tpl = find(['OOXML-App:Template']);
  if (tpl && /[\\/]/.test(tpl.value)) push('yellow', 'Jalur template', tpl.value, [tpl.key]);

  const level = items.some((i) => i.level === 'red') ? 'red' : items.length ? 'yellow' : 'green';
  return { level, items, redKeys: new Set(items.filter((i) => i.level === 'red').flatMap((i) => i.keys)) };
}

// ---------------------------------------------------------------- ringkasan
const fmtList = (xs) => xs.filter(Boolean).join(' · ');

function cameraLine(find) {
  const f = find(['ExifIFD:FNumber', 'FNumber']);
  const e = find(['ExifIFD:ExposureTime', 'ExposureTime']);
  const iso = find(['ExifIFD:ISO', 'ISO']);
  const fl = find(['ExifIFD:FocalLength', 'FocalLength']);
  return fmtList([
    f && `f/${f.value}`,
    e && `${e.value} dtk`,
    iso && `ISO ${iso.value}`,
    fl && fl.value.replace(/\.0 mm/, ' mm'),
  ]);
}

export function analyze(name, tags, zip) {
  const find = makeFinder(tags);
  const sysTag = find('System:FileModifyDate');
  const main = pickMainDate(find, sysTag);
  const device = describeDevice(find);
  const gps = findGps(find);
  const kind = fileKind(name, find);

  const modifyHit = findDate(find, MODIFY_SPECS);
  const lastSaved = modifyHit
    ? { parsed: modifyHit.parsed, tag: modifyHit.tag }
    : null;

  const rows = [];
  const add = (label, value, extra = {}) => { if (value) rows.push({ label, value, ...extra }); };

  if (lastSaved) add('Terakhir disimpan', formatDate(lastSaved.parsed), { source: lastSaved.tag });
  if (device) add('Perangkat', device.name, { sub: device.code || '', source: device.tags[0] });
  const lens = find(['ExifIFD:LensModel', 'LensModel', 'LensID', 'Lens']);
  if (lens) add('Lensa', lens.value, { source: lens });
  add('Pengaturan kamera', cameraLine(find));

  const sw = find(['IFD0:Software', 'Software', 'XMP-xmp:CreatorTool', 'PDF:Creator', 'OOXML-App:Application', 'ODF-Meta:Generator', 'Application']);
  if (sw) {
    const av = find('OOXML-App:AppVersion');
    const withVer = av && !sw.value.includes(av.value) ? `${sw.value} ${av.value}` : sw.value;
    add(kind.kind === 'image' || kind.kind === 'video' ? 'Perangkat lunak' : 'Dibuat dengan', withVer, { source: sw });
  }
  const prod = find(['PDF:Producer', 'XMP-pdf:Producer']);
  if (prod && prod.value !== sw?.value) add('Pembuat PDF (producer)', prod.value, { source: prod });

  const author = find(['PDF:Author', 'OOXML-Core:Creator', 'ODF-Meta:InitialCreator', 'EPUB-OPF:Creator', 'XMP-dc:Creator', 'IFD0:Artist', 'Artist', 'Author']);
  if (author) add('Penulis', author.value, { source: author });
  const lmb = find(['OOXML-Core:LastModifiedBy', 'ODF-Meta:LastModifiedBy']);
  if (lmb) add('Terakhir diubah oleh', lmb.value, { source: lmb });
  const company = find(['OOXML-App:Company']);
  if (company) add('Perusahaan', company.value, { source: company });

  const title = find(['PDF:Title', 'OOXML-Core:Title', 'ODF-Meta:Title', 'EPUB-OPF:Title', 'XMP-dc:Title', 'IFD0:ImageDescription', 'Title']);
  if (title) add('Judul', title.value, { source: title });
  const subj = find(['PDF:Subject', 'OOXML-Core:Subject', 'ODF-Meta:Subject']);
  if (subj && subj.value !== 'unspecified') add('Subjek', subj.value, { source: subj });
  const kw = find(['PDF:Keywords', 'OOXML-Core:Keywords', 'ODF-Meta:Keywords', 'IPTC:Keywords', 'XMP-dc:Subject']);
  if (kw) add('Kata kunci', kw.value, { source: kw });

  const size = find(['Composite:ImageSize', 'File:ImageSize']);
  if (size) add('Dimensi', size.value.replace('x', ' × ') + (find('Composite:Megapixels') ? ` (${find('Composite:Megapixels').value} MP)` : ''), { source: size });
  const dur = find(['Composite:Duration', 'QuickTime:Duration', 'Duration']);
  if (dur) add('Durasi', dur.value, { source: dur });
  const pages = find(['PDF:PageCount', 'OOXML-App:Pages', 'ODF-Meta:PageCount']);
  if (pages) add('Halaman', pages.value, { source: pages });
  const slides = find(['OOXML-App:Slides']);
  if (slides) add('Slide', slides.value, { source: slides });
  const words = find(['OOXML-App:Words', 'ODF-Meta:WordCount']);
  if (words) add('Jumlah kata', words.value, { source: words });
  const ver = find(['PDF:PDFVersion']);
  if (ver) add('Versi PDF', ver.value, { source: ver });
  if (gps) add('Lokasi', `${gps.latText}, ${gps.lonText}`, { source: gps.tags[0], tone: 'red', goto: 'location' });
  const serial = tags.find((t) => SERIAL.test(t.name) && t.value && t.group !== 'ExifTool');
  if (serial) add('Nomor seri', serial.value, { source: serial, tone: 'red' });

  const fileTypeText = fmtList([kind.type, kind.mime]);
  add('Format', fileTypeText);

  const privacy = buildPrivacy({ tags, find, gps, device, zipFlags: zip?.flags });
  const warnings = [];
  for (const k of ['ExifTool:Warning', 'ExifTool:Error']) {
    for (const t of tags.filter((x) => x.key === k || x.key.startsWith(`${k} `))) warnings.push({ level: k.endsWith('Error') ? 'red' : 'yellow', text: t.value });
  }

  return { main, lastSaved, device, gps, kind, rows, privacy, warnings, otherDates: collectDates(tags), groupLabel: GROUP_LABEL };
}

// ---------------------------------------------------------------- teks siap-salin
export function summaryText(name, a) {
  const lines = [`Berkas: ${name}`];
  if (a.main) {
    const label = a.main.kind === 'taken' ? 'Diambil' : a.main.kind === 'created' ? 'Dibuat' : 'Waktu modifikasi sistem';
    lines.push(`${label}: ${formatDate(a.main.parsed)} (${a.main.tag.key})`);
  } else lines.push('Tanggal: tidak ditemukan di metadata');
  for (const r of a.rows) if (r.label !== 'Format') lines.push(`${r.label}: ${r.value}${r.sub ? ` (${r.sub})` : ''}`);
  return lines.join('\n');
}
