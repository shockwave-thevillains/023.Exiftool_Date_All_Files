// Engine: menjalankan ExifTool asli (WebAssembly) di browser + pelengkap pembaca ZIP/Office.
// Semua pemrosesan terjadi di perangkat pengguna; tidak ada file yang dikirim ke server.
//
// Perl berjalan di zeroperl.wasm. Script & modul ExifTool versi terbaru dimuat dari
// vendor/exiftool-<versi>.zip ke /exiftool dan /lib di sistem berkas virtual. Script ExifTool
// menaruh /lib paling depan di @INC, jadi modul ini dipakai alih-alih salinan lama bawaan WASM.
import { MemoryFileSystem, ZeroPerl, unzipSync, strFromU8 } from '../../vendor/exiftool.bundle.js';

export const EXIFTOOL_VERSION = '13.68';
const WASM_URL = new URL('../../vendor/zeroperl.wasm', import.meta.url);
const EXIFTOOL_ZIP_URL = new URL(`../../vendor/exiftool-${EXIFTOOL_VERSION}.zip`, import.meta.url);
const EXIFTOOL_ARGS = ['-json', '-G1', '-a', '-s'];

// ---------------------------------------------------------------- WASM loader
let wasmBytes = null;
let progressCb = () => {};

/** fetch kustom: memberi progres unduhan & menyimpan WASM di memori agar re-init tidak mengunduh ulang. */
async function wasmFetch() {
  if (wasmBytes) return new Response(wasmBytes, { headers: { 'content-type': 'application/wasm' } });
  const res = await fetch(WASM_URL);
  if (!res.ok) throw new Error(`Gagal memuat zeroperl.wasm (HTTP ${res.status})`);
  const encoded = res.headers.get('content-encoding');
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    progressCb({ loaded, fraction: !encoded && total ? Math.min(1, loaded / total) : null });
  }
  const buf = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  wasmBytes = buf;
  return new Response(wasmBytes, { headers: { 'content-type': 'application/wasm' } });
}

async function loadExifToolFiles() {
  const res = await fetch(EXIFTOOL_ZIP_URL);
  if (!res.ok) throw new Error(`Gagal memuat modul ExifTool (HTTP ${res.status})`);
  return unzipSync(new Uint8Array(await res.arrayBuffer()));
}

// ---------------------------------------------------------------- interpreter Perl
let perl = null;
let mfs = null;
let out = '';
let err = '';
let outDec = new TextDecoder();
let errDec = new TextDecoder();
const chunk = (dec, d) => (typeof d === 'string' ? d : dec.decode(d, { stream: true }));

/** Menjalankan script ExifTool dengan argumen tertentu. Harus dipanggil berurutan (lewat antrean). */
async function runExifTool(args) {
  out = ''; err = '';
  outDec = new TextDecoder(); errDec = new TextDecoder();
  await perl.reset();
  const r = await perl.runFile('/exiftool', args);
  perl.flush();
  out += outDec.decode();
  err += errDec.decode();
  return {
    ok: r.success && r.exitCode === 0,
    out,
    err: err.trim(),
    error: r.success ? '' : (perl.getLastError() || ''),
  };
}

let readyPromise = null;
/** Memuat Perl (WASM) + ExifTool dan memanaskannya. Aman dipanggil berulang. */
export function init(onProgress) {
  if (onProgress) progressCb = onProgress;
  if (!readyPromise) {
    readyPromise = (async () => {
      // Unduh WASM (dengan progres) dan modul ExifTool secara paralel.
      const [files] = await Promise.all([loadExifToolFiles(), wasmFetch()]);
      mfs = new MemoryFileSystem({ '/': '' });
      for (const [name, data] of Object.entries(files)) {
        if (!name.endsWith('/')) mfs.addFile(`/${name}`, data);
      }
      perl = await ZeroPerl.create({
        fileSystem: mfs,
        stdout: (d) => { out += chunk(outDec, d); },
        stderr: (d) => { err += chunk(errDec, d); },
        fetch: wasmFetch,
      });
      const v = await runExifTool(['-ver']);
      return { version: v.out.trim() || EXIFTOOL_VERSION };
    })().catch((e) => { readyPromise = null; perl = null; mfs = null; throw e; });
  }
  return readyPromise;
}

// ---------------------------------------------------------------- antrean
// Instans ExifTool WASM bersifat tunggal (stdout dibagi) → proses harus berurutan.
let chain = Promise.resolve();
function enqueue(task) {
  const run = chain.then(task, task);
  chain = run.catch(() => {});
  return run;
}

// ---------------------------------------------------------------- util
const pad = (n, l = 2) => String(n).padStart(l, '0');

/** Waktu lokal → format ExifTool "YYYY:MM:DD HH:MM:SS+HH:MM". */
export function toExifLocal(ms) {
  const d = new Date(ms);
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${d.getFullYear()}:${pad(d.getMonth() + 1)}:${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

function extOf(name) {
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(name);
  return m ? m[1].toLowerCase() : '';
}

/** "2026-11-02T09:15:00Z" → "2026:11:02 09:15:00+00:00" (gaya ExifTool). */
function isoToExif(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec((s || '').trim());
  if (!m) return s;
  let tz = m[8] || '';
  if (tz === 'Z') tz = '+00:00';
  else if (/^[+-]\d{4}$/.test(tz)) tz = tz.slice(0, 3) + ':' + tz.slice(3);
  return `${m[1]}:${m[2]}:${m[3]} ${m[4]}:${m[5]}:${m[6]}${m[7] || ''}${tz}`;
}

// ---------------------------------------------------------------- ZIP / OOXML / ODF / EPUB
// Perl WASM tidak punya Archive::Zip, jadi ExifTool hanya melihat "ZIP". Bagian ini membaca
// docProps/core.xml, app.xml, custom.xml (Office), meta.xml (ODF), dan *.opf (EPUB) lewat JavaScript.
const ZIP_WANTED = /^(docprops\/(core|app|custom)\.xml|meta\.xml|mimetype|.*\.opf)$/i;
const OOXML_MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const ODF_MIME = {
  'application/vnd.oasis.opendocument.text': ['ODT', 'odt'],
  'application/vnd.oasis.opendocument.spreadsheet': ['ODS', 'ods'],
  'application/vnd.oasis.opendocument.presentation': ['ODP', 'odp'],
  'application/vnd.oasis.opendocument.graphics': ['ODG', 'odg'],
  'application/epub+zip': ['EPUB', 'epub'],
};

function parseXml(u8) {
  const doc = new DOMParser().parseFromString(strFromU8(u8), 'application/xml');
  return doc.getElementsByTagName('parsererror').length ? null : doc;
}
const all = (doc, local) => [...doc.getElementsByTagName('*')].filter((e) => e.localName === local);
const text = (doc, local) => all(doc, local)[0]?.textContent?.trim() || '';

async function readZipDocument(file) {
  if (file.size > 400 * 1024 * 1024) return null; // hindari memuat file raksasa ke memori
  let files;
  const names = [];
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    files = unzipSync(buf, {
      filter: (f) => { names.push(f.name); return ZIP_WANTED.test(f.name) && f.originalSize < 8_000_000; },
    });
  } catch {
    return null; // bukan ZIP valid / terenkripsi
  }
  const get = (re) => { const k = Object.keys(files).find((n) => re.test(n)); return k ? files[k] : null; };
  const has = (re) => names.some((n) => re.test(n));
  const tags = {};
  const set = (group, name, value) => { if (value !== '' && value != null) tags[`${group}:${name}`] = value; };
  const ext = extOf(file.name);

  let fileType = null, mime = null, fileExt = null, kind = null;
  const mimetypeFile = get(/^mimetype$/i);
  if (mimetypeFile) {
    const m = strFromU8(mimetypeFile).trim();
    if (ODF_MIME[m]) { [fileType, fileExt] = ODF_MIME[m]; mime = m; kind = m === 'application/epub+zip' ? 'epub' : 'odf'; }
  }
  if (!kind) {
    if (has(/^word\//i) && has(/^\[Content_Types\]\.xml$/i)) { fileType = 'DOCX'; fileExt = 'docx'; kind = 'ooxml'; }
    else if (has(/^xl\//i) && has(/^\[Content_Types\]\.xml$/i)) { fileType = 'XLSX'; fileExt = 'xlsx'; kind = 'ooxml'; }
    else if (has(/^ppt\//i) && has(/^\[Content_Types\]\.xml$/i)) { fileType = 'PPTX'; fileExt = 'pptx'; kind = 'ooxml'; }
    if (kind) mime = OOXML_MIME[fileExt];
  }
  if (kind === 'ooxml' && ['docm', 'xlsm', 'pptm', 'dotx', 'xltx', 'potx'].includes(ext)) {
    fileType = ext.toUpperCase(); fileExt = ext;
  }

  // --- OOXML ---
  const core = get(/^docprops\/core\.xml$/i);
  if (core) {
    const d = parseXml(core);
    if (d) {
      const G = 'OOXML-Core';
      set(G, 'Title', text(d, 'title'));
      set(G, 'Subject', text(d, 'subject'));
      set(G, 'Creator', text(d, 'creator'));
      set(G, 'Keywords', text(d, 'keywords'));
      set(G, 'Description', text(d, 'description'));
      set(G, 'LastModifiedBy', text(d, 'lastModifiedBy'));
      set(G, 'RevisionNumber', text(d, 'revision'));
      set(G, 'Category', text(d, 'category'));
      set(G, 'ContentStatus', text(d, 'contentStatus'));
      set(G, 'Language', text(d, 'language'));
      set(G, 'CreateDate', isoToExif(text(d, 'created')));
      set(G, 'ModifyDate', isoToExif(text(d, 'modified')));
      set(G, 'LastPrinted', isoToExif(text(d, 'lastPrinted')));
    }
  }
  const app = get(/^docprops\/app\.xml$/i);
  if (app) {
    const d = parseXml(app);
    if (d) {
      const G = 'OOXML-App';
      for (const [tag, local] of [
        ['Application', 'Application'], ['AppVersion', 'AppVersion'], ['Company', 'Company'], ['Manager', 'Manager'],
        ['Template', 'Template'], ['TotalEditTime', 'TotalTime'], ['Pages', 'Pages'], ['Words', 'Words'],
        ['Characters', 'Characters'], ['CharactersWithSpaces', 'CharactersWithSpaces'], ['Lines', 'Lines'],
        ['Paragraphs', 'Paragraphs'], ['Slides', 'Slides'], ['Notes', 'Notes'], ['HiddenSlides', 'HiddenSlides'],
        ['PresentationFormat', 'PresentationFormat'], ['DocSecurity', 'DocSecurity'],
      ]) set(G, tag, text(d, local));
    }
  }
  const custom = get(/^docprops\/custom\.xml$/i);
  if (custom) {
    const d = parseXml(custom);
    if (d) for (const p of all(d, 'property')) {
      const name = p.getAttribute('name');
      const val = p.firstElementChild?.textContent?.trim();
      if (name && val) set('OOXML-Custom', name.replace(/\s+/g, '_'), val);
    }
  }

  // --- ODF (LibreOffice / OpenOffice) ---
  const meta = get(/^meta\.xml$/i);
  if (meta) {
    const d = parseXml(meta);
    if (d) {
      const G = 'ODF-Meta';
      set(G, 'Generator', text(d, 'generator'));
      set(G, 'Title', text(d, 'title'));
      set(G, 'Description', text(d, 'description'));
      set(G, 'Subject', text(d, 'subject'));
      set(G, 'Keywords', all(d, 'keyword').map((e) => e.textContent.trim()).join(', '));
      set(G, 'InitialCreator', text(d, 'initial-creator'));
      set(G, 'LastModifiedBy', text(d, 'creator'));
      set(G, 'CreateDate', isoToExif(text(d, 'creation-date')));
      set(G, 'ModifyDate', isoToExif(text(d, 'date')));
      set(G, 'EditingCycles', text(d, 'editing-cycles'));
      set(G, 'EditingDuration', text(d, 'editing-duration'));
      const stat = all(d, 'document-statistic')[0];
      if (stat) for (const a of stat.attributes) set(G, a.localName.replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase()), a.value);
      for (const u of all(d, 'user-defined')) set('ODF-Custom', (u.getAttribute('meta:name') || 'Custom').replace(/\s+/g, '_'), u.textContent.trim());
    }
  }

  // --- EPUB ---
  const opf = get(/\.opf$/i);
  if (opf) {
    const d = parseXml(opf);
    if (d) {
      const G = 'EPUB-OPF';
      set(G, 'Title', text(d, 'title'));
      set(G, 'Creator', all(d, 'creator').map((e) => e.textContent.trim()).join(', '));
      set(G, 'Publisher', text(d, 'publisher'));
      set(G, 'Language', text(d, 'language'));
      set(G, 'Identifier', text(d, 'identifier'));
      set(G, 'Description', text(d, 'description'));
      set(G, 'Date', isoToExif(text(d, 'date')));
      const mod = all(d, 'meta').find((m) => m.getAttribute('property') === 'dcterms:modified');
      set(G, 'ModifyDate', isoToExif(mod?.textContent?.trim() || ''));
    }
  }

  const flags = {
    comments: has(/^word\/comments/i) || has(/^xl\/comments/i) || has(/^ppt\/comments/i),
    macros: has(/vbaProject\.bin$/i),
    thumbnail: has(/^docProps\/thumbnail\./i),
    embeddings: has(/\/embeddings\//i),
    customXml: has(/^customXml\//i),
  };
  set('Zip', 'Entries', names.length);

  return { fileType, fileExt, mime, tags, flags, found: Object.keys(tags).length > 1 || !!fileType };
}

// ---------------------------------------------------------------- baca file
/**
 * Membaca metadata dari satu File. Mengembalikan { json (objek "Group:Tag" → nilai), zip, error }.
 * json sudah dibersihkan dari nilai sistem yang tidak bermakna di WASM (izin, direktori, dst.).
 */
export function readFile(file) {
  return enqueue(async () => {
    await init();
    const ext = extOf(file.name);
    // Nama aman (tanpa spasi/karakter khusus); ekstensi dipertahankan untuk deteksi jenis file.
    const inPath = ext ? `/input.${ext}` : '/input';
    mfs.addFile(inPath, file); // File adalah Blob: dibaca bertahap, tidak disalin seluruhnya
    let r;
    try {
      r = await runExifTool([...EXIFTOOL_ARGS, inPath]);
    } finally {
      try { mfs.removeFile(inPath); } catch { /* abaikan */ }
    }
    if (!r.out.trim()) {
      return { json: null, error: r.error || r.err || 'ExifTool gagal membaca file ini.' };
    }
    let json;
    try { json = JSON.parse(r.out)[0]; } catch { return { json: null, error: 'Output ExifTool tidak dapat dibaca.' }; }
    delete json.SourceFile;
    if (r.err && !json['ExifTool:Warning']) json['ExifTool:Warning'] = r.err;

    // Nilai sistem di WASM tidak bermakna → ganti dengan data asli dari browser.
    for (const k of ['System:Directory', 'System:FileAccessDate', 'System:FileInodeChangeDate', 'System:FilePermissions']) delete json[k];
    json['System:FileName'] = file.name;
    if (file.lastModified) json['System:FileModifyDate'] = toExifLocal(file.lastModified);

    // Pelengkap untuk kontainer ZIP (DOCX, XLSX, PPTX, ODT, EPUB, ...)
    let zip = null;
    const warn = json['ExifTool:Warning'];
    const zipWarn = typeof warn === 'string' && /Archive::Zip/i.test(warn);
    if (json['File:FileType'] === 'ZIP' || zipWarn) {
      zip = await readZipDocument(file);
      if (zip) {
        for (const k of Object.keys(json)) if (k.startsWith('ZIP:')) delete json[k];
        if (zipWarn) delete json['ExifTool:Warning'];
        if (zip.fileType) {
          json['File:FileType'] = zip.fileType;
          json['File:FileTypeExtension'] = zip.fileExt;
          json['File:MIMEType'] = zip.mime;
        }
        Object.assign(json, zip.tags);
      }
    }
    return { json, zip, error: null };
  });
}
