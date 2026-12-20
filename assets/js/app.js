import { PASSWORD_SHA256, SESSION_KEY } from './config.js';
import { sha256Hex } from './sha256.js';
import { el, icon, fmtBytes, copyText, download } from './dom.js';
import * as engine from './engine.js';
import { prepareLookup } from './devices.js';
import { normalizeTags, analyze, formatDate, summaryText } from './analyze.js';
import { buildCommands, pageCommand, fileArg } from './commands.js';
import { explainTag } from './tag-help.js';
import { explainCommand } from './cmd-help.js';

const $ = (s, r = document) => r.querySelector(s);

// ================================================================ state
const state = {
  files: [],
  selected: null,
  tab: 'summary',
  q: '',
  group: '',
};
let seq = 0;
let queue = Promise.resolve();

// ================================================================ gerbang kata sandi
function setupLock() {
  const form = $('#lock-form');
  const input = $('#lock-input');
  const err = $('#lock-error');
  const card = $('.lock-card');
  const eye = $('#lock-eye');

  if (location.protocol === 'file:') $('#proto-warning').hidden = false;

  eye.replaceChildren(icon('eye', 18));
  eye.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    eye.replaceChildren(icon(show ? 'eyeoff' : 'eye', 18));
    eye.setAttribute('aria-label', show ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi');
    input.focus();
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (sha256Hex(input.value.trim()) === PASSWORD_SHA256) {
      sessionStorage.setItem(SESSION_KEY, PASSWORD_SHA256);
      unlock();
    } else {
      err.hidden = false;
      input.classList.add('invalid');
      card.classList.remove('shake');
      void card.offsetWidth; // restart animasi
      card.classList.add('shake');
      input.select();
    }
  });
  input.addEventListener('input', () => { err.hidden = true; input.classList.remove('invalid'); });
  input.focus();
}

function isUnlocked() {
  try { return sessionStorage.getItem(SESSION_KEY) === PASSWORD_SHA256; } catch { return false; }
}

function lockAgain() {
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* abaikan */ }
  clearAll();
  $('#app').hidden = true;
  $('#lock').hidden = false;
  $('#lock-input').value = '';
  $('#lock-input').focus();
}

function unlock() {
  $('#lock').hidden = true;
  $('#app').hidden = false;
  setupApp();
}

// ================================================================ engine
function setEngine(status, text) {
  const chip = $('#engine-chip');
  chip.dataset.state = status;
  $('#engine-text', chip).textContent = text;
}

let booted = false;
async function bootEngine() {
  if (booted) return;
  booted = true;
  setEngine('loading', 'Memuat ExifTool…');
  try {
    const { version } = await engine.init(({ loaded, fraction }) => {
      const mb = (loaded / 1048576).toFixed(0);
      setEngine('loading', fraction != null ? `Memuat ExifTool ${Math.round(fraction * 100)}%` : `Memuat ExifTool… ${mb} MB`);
    });
    setEngine('ready', `ExifTool ${version} siap · diproses lokal`);
  } catch (e) {
    booted = false;
    setEngine('error', 'ExifTool gagal dimuat');
    const box = $('#engine-error');
    box.hidden = false;
    $('span', box).textContent = `Tidak dapat memuat ExifTool (${e.message}). Pastikan halaman dibuka lewat server web (bukan file://) lalu muat ulang.`;
  }
}

// ================================================================ file masuk
const THUMB_OK = /^image\/(jpeg|png|gif|webp|avif|bmp)$/;

function addFiles(list) {
  const incoming = [...list].filter((f) => f && f.name);
  if (!incoming.length) return;
  const fresh = incoming.map((file) => ({
    id: ++seq,
    file,
    name: file.name,
    size: file.size,
    status: 'queued',
    error: '',
    thumb: THUMB_OK.test(file.type) && file.size < 80 * 1048576 ? URL.createObjectURL(file) : '',
    json: null,
    tags: [],
    analysis: null,
  }));
  state.files.push(...fresh);
  if (state.selected == null) state.selected = fresh[0].id;
  render();
  for (const entry of fresh) queue = queue.then(() => processEntry(entry));
}

async function processEntry(entry) {
  if (!state.files.includes(entry)) return; // sudah dihapus
  entry.status = 'reading';
  renderList();
  try {
    await bootEngine();
    const res = await engine.readFile(entry.file);
    if (res.error) {
      entry.status = 'error';
      entry.error = res.error;
    } else {
      entry.json = res.json;
      entry.tags = normalizeTags(res.json);
      const make = res.json['IFD0:Make'] || res.json['Keys:Make'] || res.json['QuickTime:Make'] || '';
      const model = res.json['IFD0:Model'] || res.json['Keys:Model'] || res.json['QuickTime:Model'] || '';
      const lookupDevice = await prepareLookup(String(make), String(model));
      entry.analysis = analyze(entry.name, entry.tags, res.zip, { lookupDevice });
      entry.status = 'done';
    }
  } catch (e) {
    entry.status = 'error';
    entry.error = e?.message || String(e);
  }
  renderList();
  if (state.selected === entry.id) renderResult();
}

function removeEntry(id) {
  const i = state.files.findIndex((f) => f.id === id);
  if (i < 0) return;
  const [gone] = state.files.splice(i, 1);
  if (gone.thumb) URL.revokeObjectURL(gone.thumb);
  if (state.selected === id) state.selected = (state.files[i] || state.files[i - 1] || {}).id ?? null;
  render();
}

function clearAll() {
  for (const f of state.files) if (f.thumb) URL.revokeObjectURL(f.thumb);
  state.files = [];
  state.selected = null;
  state.q = '';
  state.group = '';
  state.tab = 'summary';
  if ($('#app') && !$('#app').hidden) render();
}

// ================================================================ ekspor
// Cegah CSV/formula injection: sel yang diawali = + - @ (juga setelah spasi di depan), tab,
// CR, atau LF bisa dijalankan sebagai formula oleh Excel/LibreOffice. Sel seperti itu diberi
// awalan ' (angka murni dikecualikan).
const FORMULA_START = /^(?:[\t\r\n]|\s*[=+\-@])/;
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?$/;
function csvCell(v) {
  let s = String(v ?? '');
  if (FORMULA_START.test(s) && !PLAIN_NUMBER.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportCsv() {
  const head = ['berkas', 'jenis', 'ukuran_byte', 'tipe_tanggal', 'tanggal', 'sumber_tanggal', 'perangkat', 'perangkat_lunak', 'penulis', 'terakhir_disimpan', 'latitude', 'longitude', 'tingkat_privasi'];
  const lines = [head.join(',')];
  for (const f of state.files) {
    const a = f.analysis;
    const row = (label) => a?.rows.find((r) => r.label === label)?.value || '';
    lines.push([
      f.name, a?.kind.type || '', f.size,
      a?.main ? { taken: 'diambil', created: 'dibuat', system: 'sistem' }[a.main.kind] : '',
      a?.main ? formatDate(a.main.parsed) : '',
      a?.main?.tag.key || '',
      a?.device?.name || '', row('Dibuat dengan'), row('Penulis'), row('Terakhir disimpan'),
      a?.gps?.latText || '', a?.gps?.lonText || '', a?.privacy.level || '',
    ].map(csvCell).join(','));
  }
  download('cek-metadata-hasil.csv', 'text/csv;charset=utf-8', '\ufeff' + lines.join('\r\n'));
}

// ================================================================ render utama
function selectedEntry() { return state.files.find((f) => f.id === state.selected) || null; }

function render() {
  const has = state.files.length > 0;
  $('#hero').hidden = has;
  $('#workspace').hidden = !has;
  if (has) { renderList(); renderResult(); }
}

const KIND_NAMES = { image: 'Foto', video: 'Video', audio: 'Audio', pdf: 'PDF', word: 'Dokumen', excel: 'Spreadsheet', slides: 'Presentasi', ebook: 'E-book', other: 'Berkas' };

function badgeFor(entry) {
  const a = entry.analysis;
  const ext = (/\.([A-Za-z0-9]+)$/.exec(entry.name)?.[1] || 'file').toUpperCase().slice(0, 5);
  return el('span', { class: 'fbadge', dataset: { kind: a?.kind.kind || 'other' } }, a?.kind.label || ext);
}

function renderList() {
  const list = $('#file-list');
  $('#file-count').textContent = state.files.length;
  list.replaceChildren(
    ...state.files.map((f) => {
      const a = f.analysis;
      let meta;
      if (f.status === 'queued') meta = 'Antre…';
      else if (f.status === 'reading') meta = 'Membaca…';
      else if (f.status === 'error') meta = 'Gagal dibaca';
      else meta = `${KIND_NAMES[a.kind.kind]} · ${fmtBytes(f.size)}`;
      const level = a?.privacy.level;
      return el('li', null,
        el('button', {
          class: 'file-item' + (f.id === state.selected ? ' active' : ''),
          'aria-current': f.id === state.selected ? 'true' : null,
          onClick: () => { state.selected = f.id; state.q = ''; state.group = ''; renderList(); renderResult(); },
        },
        badgeFor(f),
        el('span', { class: 'fi-text' },
          el('span', { class: 'fi-name', title: f.name }, f.name),
          el('span', { class: 'fi-meta' + (f.status === 'error' ? ' is-error' : '') }, meta)),
        f.status === 'reading' ? el('span', { class: 'spinner', 'aria-label': 'Membaca' }) : null,
        level ? el('span', { class: 'pdot', dataset: { level }, title: { red: 'Privasi: ada data pribadi', yellow: 'Privasi: ada petunjuk perangkat/aplikasi', green: 'Privasi: bersih' }[level] }) : null),
        el('button', { class: 'fi-remove icon-btn', 'aria-label': `Hapus ${f.name}`, title: 'Hapus dari daftar', onClick: () => removeEntry(f.id) }, icon('x', 14)));
    }),
  );
}

// ================================================================ hasil
const TABS = [
  ['summary', 'Tanggal'],
  ['privacy', 'Privasi'],
  ['tags', 'Semua tag'],
  ['location', 'Lokasi'],
  ['commands', 'Perintah ExifTool'],
  ['json', 'JSON'],
];

function copyBtn(label, getText, { cls = 'btn', ico = true } = {}) {
  const b = el('button', { class: cls, type: 'button' }, ico ? icon('copy', 15) : null, el('span', null, label));
  b.addEventListener('click', async () => {
    const ok = await copyText(typeof getText === 'function' ? getText() : getText);
    const span = $('span', b);
    const old = span.textContent;
    span.textContent = ok ? 'Tersalin ✓' : 'Gagal menyalin';
    b.classList.toggle('is-done', ok);
    setTimeout(() => { span.textContent = old; b.classList.remove('is-done'); }, 1600);
  });
  return b;
}

function renderResult() {
  const root = $('#result');
  const f = selectedEntry();
  if (!f) { root.replaceChildren(); return; }
  const a = f.analysis;

  const thumb = f.thumb
    ? el('img', { class: 'rh-thumb', src: f.thumb, alt: '', onError: (e) => e.target.replaceWith(badgeFor(f)) })
    : badgeFor(f);

  const head = el('div', { class: 'result-head' },
    el('div', { class: 'rh-id' }, thumb,
      el('div', { class: 'rh-text' },
        el('h2', { title: f.name }, f.name),
        el('p', null, a ? `${a.kind.type || 'Berkas'} · ${fmtBytes(f.size)}` : fmtBytes(f.size)))),
    el('div', { class: 'rh-actions' },
      a ? copyBtn('Salin ringkasan', () => summaryText(f.name, a)) : null,
      a ? el('button', { class: 'btn', type: 'button', onClick: () => download(`${f.name}.metadata.json`, 'application/json', JSON.stringify(f.json, null, 2)) }, icon('download', 15), el('span', null, 'JSON')) : null));

  if (f.status === 'queued' || f.status === 'reading') {
    root.replaceChildren(head, el('div', { class: 'card pending' }, el('span', { class: 'spinner lg' }), el('div', null, el('strong', null, f.status === 'queued' ? 'Menunggu giliran…' : 'Membaca metadata…'), el('p', null, 'ExifTool berjalan di browser Anda; file tidak dikirim ke mana pun.'))));
    return;
  }
  if (f.status === 'error') {
    root.replaceChildren(head, el('div', { class: 'card tone-red callout' }, icon('alert', 20), el('div', null, el('strong', null, 'File ini tidak dapat dibaca'), el('p', null, f.error))));
    return;
  }

  const tabs = el('div', { class: 'tabs', role: 'tablist' },
    TABS.map(([id, label]) => {
      const extra = id === 'tags' ? el('span', { class: 'pill' }, f.tags.length)
        : id === 'privacy' ? el('span', { class: 'pdot', dataset: { level: a.privacy.level } })
        : id === 'location' && a.gps ? el('span', { class: 'pdot', dataset: { level: 'red' } }) : null;
      return el('button', {
        class: 'tab' + (state.tab === id ? ' active' : ''), role: 'tab', 'aria-selected': state.tab === id ? 'true' : 'false',
        onClick: () => { state.tab = id; renderResult(); },
      }, label, extra);
    }));

  const panels = { summary: summaryPanel, privacy: privacyPanel, tags: tagsPanel, location: locationPanel, commands: commandsPanel, json: jsonPanel };
  root.replaceChildren(head, tabs, el('div', { class: 'panel', role: 'tabpanel' }, panels[state.tab](f)));
  if (state.tab === 'tags') $('#tag-q')?.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- tab: ringkasan
const HERO = {
  taken: { label: 'Tanggal Foto/Video Diambil', blurb: 'Kamera atau ponsel menulis tanggal ini saat foto/video direkam. Nilainya tetap sama ketika file disalin, diunduh, atau diganti nama.' },
  created: { label: 'Tanggal Data Dibuat', blurb: 'Tanggal ini ditulis oleh aplikasi yang membuat file, bukan oleh sistem operasi. Nilainya tetap sama ketika file disalin atau diganti nama.' },
};

function heroCard(f) {
  const a = f.analysis;
  const m = a.main;
  if (!m) {
    return el('section', { class: 'hero-card tone-yellow' },
      el('span', { class: 'eyebrow' }, 'Tanggal Tidak Ditemukan'),
      el('h3', null, 'Tidak ada tanggal di metadata'),
      el('p', null, 'File ini tidak membawa tanggal pembuatan. Jenis file tertentu (mis. teks, CSV, atau gambar hasil ekspor/tangkapan layar) memang tidak menyimpannya.'));
  }
  if (m.kind === 'system') {
    return el('section', { class: 'hero-card tone-yellow' },
      el('span', { class: 'eyebrow' }, 'Waktu Modifikasi di Perangkat'),
      el('h3', null, formatDate(m.parsed)),
      el('p', null, 'Tidak ada tanggal di dalam metadata. Satu-satunya petunjuk adalah waktu modifikasi berkas di perangkat Anda — nilai ini berubah saat file disalin, diunduh, atau disimpan ulang, jadi jangan dianggap sebagai tanggal pembuatan.'));
  }
  const notes = [
    el('p', null, 'Tersimpan sebagai ', el('code', null, m.tag.name), ' di ', a.groupLabel(m.tag.group), '.'),
  ];
  if (m.assumedUtc) notes.push(el('p', { class: 'muted' }, 'Video QuickTime/MP4 menyimpan waktu dalam UTC, jadi jam lokal tempat direkam bisa berbeda.'));
  else if (!m.parsed.offset) notes.push(el('p', { class: 'muted' }, 'Perangkat tidak menyimpan selisih zona waktu, sehingga jam di atas adalah jam yang ditunjukkan perangkat saat itu, di zona waktu apa pun yang sedang dipakai.'));
  notes.push(el('p', { class: 'muted' }, HERO[m.kind].blurb));
  return el('section', { class: 'hero-card tone-green' },
    el('span', { class: 'eyebrow' }, HERO[m.kind].label),
    el('h3', null, formatDate(m.parsed)),
    ...notes);
}

function summaryPanel(f) {
  const a = f.analysis;
  const nodes = [heroCard(f)];

  const rows = a.rows.filter((r) => r.label);
  nodes.push(el('div', { class: 'card kv' },
    rows.map((r) => el('div', { class: 'kv-row' },
      el('div', { class: 'kv-k' }, r.label),
      el('div', { class: 'kv-v' + (r.tone ? ` tone-${r.tone}` : '') },
        r.tone ? el('span', { class: 'pdot', dataset: { level: r.tone } }) : null,
        el('span', null, r.value),
        r.sub ? el('span', { class: 'kv-sub' }, r.sub) : null,
        r.goto ? el('button', { class: 'link', type: 'button', onClick: () => { state.tab = r.goto; renderResult(); } }, 'lihat peta →') : null)))));

  nodes.push(el('div', { class: 'actions' },
    copyBtn('Salin jawaban', () => summaryText(f.name, a)),
    el('button', { class: 'btn', type: 'button', onClick: () => { state.tab = 'tags'; renderResult(); } }, 'Lihat semua tag'),
    el('button', { class: 'btn', type: 'button', onClick: () => { state.tab = 'privacy'; renderResult(); } }, 'Laporan privasi')));

  for (const w of a.warnings) {
    nodes.push(el('div', { class: `callout tone-${w.level}` }, icon(w.level === 'red' ? 'alert' : 'info', 18), el('div', null, el('strong', null, 'Catatan dari ExifTool'), el('p', null, w.text))));
  }

  if (a.otherDates.length > 1) {
    nodes.push(el('details', { class: 'card dates' },
      el('summary', null, 'Semua jejak waktu di file ini ', el('span', { class: 'pill' }, a.otherDates.length)),
      el('div', { class: 'tbl' }, a.otherDates.map((d) => el('div', { class: 'tbl-row' }, el('code', null, d.tag.key), el('span', null, d.text))))));
  }

  nodes.push(el('p', { class: 'fineprint' }, icon('info', 14), 'Metadata mudah diubah dengan alat seperti ExifTool. Anggap tanggal ini sebagai petunjuk, bukan bukti mutlak.'));
  return nodes;
}

// ---------------------------------------------------------------- tab: privasi
const LEVEL_TEXT = {
  red: ['Ada data pribadi yang tertanam', 'File ini membawa informasi yang bisa mengidentifikasi orang atau tempat. Bersihkan sebelum dibagikan.'],
  yellow: ['Ada petunjuk tentang perangkat/aplikasi', 'Tidak ada lokasi atau nama orang, tetapi file mengungkap perangkat, aplikasi, atau waktu pembuatan.'],
  green: ['Tidak ada data pribadi yang menonjol', 'Tidak ditemukan lokasi, nomor seri, nama penulis, atau jejak perangkat di file ini.'],
};

function privacyPanel(f) {
  const p = f.analysis.privacy;
  const [title, sub] = LEVEL_TEXT[p.level];
  const counts = { red: 0, yellow: 0 };
  p.items.forEach((i) => counts[i.level]++);
  return [
    el('section', { class: `hero-card compact tone-${p.level === 'green' ? 'green' : p.level}` },
      el('span', { class: 'eyebrow' }, 'Laporan Privasi'),
      el('h3', null, title),
      el('p', null, sub),
      p.items.length ? el('div', { class: 'chips' },
        counts.red ? el('span', { class: 'chip', dataset: { level: 'red' } }, `${counts.red} berisiko`) : null,
        counts.yellow ? el('span', { class: 'chip', dataset: { level: 'yellow' } }, `${counts.yellow} perlu diperhatikan`) : null) : null),
    p.items.length
      ? el('div', { class: 'card findings' }, p.items.map((i) => el('div', { class: 'finding' },
        el('span', { class: 'pdot lg', dataset: { level: i.level } }),
        el('div', null,
          el('strong', null, i.title),
          el('p', null, i.detail),
          i.keys.length ? el('div', { class: 'tagrefs' }, i.keys.slice(0, 6).map((k) => el('code', null, k))) : null))))
      : null,
    el('div', { class: 'card callout-soft' },
      el('div', null, el('strong', null, 'Ingin membersihkannya?'), el('p', null, 'Hapus semua metadata dengan ExifTool sebelum membagikan file.')),
      copyBtn('Salin perintah', () => `exiftool -all= ${fileArg(f.name)}`)),
  ];
}

// ---------------------------------------------------------------- tombol bantuan "?"
let helpSeq = 0;
/** Tombol "?" yang membuka/menutup panel penjelasan. */
function helpToggle(label, panel, cls = 'q-btn') {
  const id = `help-${++helpSeq}`;
  panel.id = id;
  panel.hidden = true;
  const b = el('button', { class: cls, type: 'button', 'aria-expanded': 'false', 'aria-controls': id, 'aria-label': label, title: label }, '?');
  b.addEventListener('click', () => {
    const open = panel.hidden;
    panel.hidden = !open;
    b.setAttribute('aria-expanded', String(open));
    b.classList.toggle('is-open', open);
  });
  return b;
}

// ---------------------------------------------------------------- tab: semua tag
const TRUNC = 360;

function tagsPanel(f) {
  const groups = new Map();
  for (const t of f.tags) groups.set(t.group, (groups.get(t.group) || 0) + 1);
  const red = f.analysis.privacy.redKeys;

  const q = el('input', { id: 'tag-q', class: 'input', type: 'search', placeholder: 'Cari tag atau nilai…', value: state.q, autocomplete: 'off', 'aria-label': 'Cari tag' });
  const sel = el('select', { class: 'input', 'aria-label': 'Filter grup' },
    el('option', { value: '' }, `Semua grup (${groups.size})`),
    [...groups].map(([g, n]) => el('option', { value: g, selected: g === state.group }, `${g} (${n})`)));
  const count = el('span', { class: 'muted' });
  const body = el('div', { class: 'tag-list' });

  const draw = () => {
    const needle = state.q.trim().toLowerCase();
    const rows = f.tags.filter((t) => (!state.group || t.group === state.group)
      && (!needle || `${t.group}:${t.name} ${t.value}`.toLowerCase().includes(needle)));
    count.textContent = `${rows.length} dari ${f.tags.length} tag`;
    body.replaceChildren(...(rows.length ? rows.map((t) => {
      const long = t.value.length > TRUNC;
      const val = el('div', { class: 'tg-v' }, long ? t.value.slice(0, TRUNC) + '…' : (t.value || '—'));
      const info = explainTag(t.group, t.name);
      const help = el('div', { class: 'tg-help' },
        el('p', null, el('strong', null, t.name), ' — ', info.text),
        el('p', { class: 'tg-help-src' }, 'Grup ', el('code', null, t.group), ': ', info.group, '.'),
        info.specific ? null : el('p', { class: 'tg-help-src' }, 'Penjelasan umum; belum ada penjelasan khusus untuk tag ini.'));
      const row = el('div', { class: 'tg-row' },
        el('div', { class: 'tg-k' }, red.has(t.key) ? el('span', { class: 'pdot', dataset: { level: 'red' }, title: 'Data sensitif' }) : null, el('span', { class: 'tg-name' }, t.name), helpToggle(`Apa arti ${t.name}?`, help), el('span', { class: 'tg-g' }, t.group)),
        val, help);
      if (long) {
        let open = false;
        const toggle = el('button', { class: 'link', type: 'button' }, 'tampilkan semua');
        toggle.addEventListener('click', () => { open = !open; val.textContent = open ? t.value : t.value.slice(0, TRUNC) + '…'; toggle.textContent = open ? 'ringkas' : 'tampilkan semua'; val.append(' ', toggle); });
        val.append(' ', toggle);
      }
      return row;
    }) : [el('div', { class: 'empty' }, 'Tidak ada tag yang cocok.')]));
  };
  q.addEventListener('input', () => { state.q = q.value; draw(); });
  sel.addEventListener('change', () => { state.group = sel.value; draw(); });
  draw();

  const tsv = () => f.tags.map((t) => `${t.group}\t${t.name}\t${t.value.replace(/\s+/g, ' ')}`).join('\n');
  return [
    el('div', { class: 'toolbar' }, el('div', { class: 'search' }, icon('search', 16), q), sel, copyBtn('Salin TSV', tsv, { ico: false })),
    el('div', { class: 'toolbar-sub' }, count),
    el('div', { class: 'card tags' }, body),
  ];
}

// ---------------------------------------------------------------- tab: lokasi
function locationPanel(f) {
  const g = f.analysis.gps;
  if (!g) {
    return el('section', { class: 'hero-card tone-green compact' },
      el('span', { class: 'eyebrow' }, 'Data Lokasi'),
      el('h3', null, 'Tidak ada koordinat GPS'),
      el('p', null, 'File ini tidak menyimpan lokasi. Foto dari ponsel dengan “Tag lokasi” aktif biasanya menyimpannya.'));
  }
  const coord = `${g.latText}, ${g.lonText}`;
  const extra = [['Format derajat', g.dms], g.alt && ['Ketinggian', g.alt], g.direction && ['Arah kamera', `${g.direction}°`], g.utc && ['Waktu GPS (UTC)', g.utc]].filter(Boolean);
  return [
    el('section', { class: 'hero-card tone-red' },
      el('span', { class: 'eyebrow' }, 'Koordinat Lokasi Tersimpan'),
      el('h3', null, coord),
      el('p', null, 'Titik ini menunjukkan di mana file dibuat. Tidak ada peta yang dimuat dari internet — hanya tautan yang Anda klik sendiri.')),
    el('div', { class: 'card kv' }, extra.map(([k, v]) => el('div', { class: 'kv-row' }, el('div', { class: 'kv-k' }, k), el('div', { class: 'kv-v' }, v)))),
    el('div', { class: 'actions' },
      el('a', { class: 'btn btn-dark', href: g.google, target: '_blank', rel: 'noopener noreferrer' }, icon('pin', 15), el('span', null, 'Buka di Google Maps')),
      el('a', { class: 'btn', href: g.osm, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 15), el('span', null, 'OpenStreetMap')),
      copyBtn('Salin koordinat', coord)),
  ];
}

// ---------------------------------------------------------------- tab: perintah
function tokenize(cmd) {
  const out = [];
  const re = /("(?:[^"\\]|\\.)*"|'[^']*'|\S+)(\s*)/g;
  let m, i = 0;
  while ((m = re.exec(cmd))) {
    const tok = m[1];
    let cls = '';
    if (i === 0 && tok === 'exiftool') cls = 't-bin';
    else if (/^["']?-/.test(tok)) cls = 't-flag';
    else if (/^["'].*["']$/.test(tok) || /\.[A-Za-z0-9]{2,5}$/.test(tok)) cls = 't-str';
    else if (/^[<>]$/.test(tok)) cls = 't-op';
    out.push(el('span', { class: cls }, tok), m[2]);
    i++;
  }
  return out;
}

function codeBlock(label, cmd, note) {
  const help = el('dl', { class: 'code-help' },
    explainCommand(cmd).map((p) => el('div', { class: 'code-help-row' }, el('dt', null, el('code', null, p.part)), el('dd', null, p.text))));
  return el('div', { class: 'code' },
    el('div', { class: 'code-head' }, el('span', null, label),
      el('div', { class: 'code-actions' }, helpToggle(`Jelaskan perintah: ${label}`, help, 'q-btn q-dark'), copyBtn('Salin', cmd, { cls: 'btn-ghost', ico: false }))),
    el('pre', null, el('code', null, tokenize(cmd))),
    help,
    note ? el('div', { class: 'code-note' }, note) : null);
}

function commandsPanel(f) {
  const a = f.analysis;
  const sections = buildCommands({ name: f.name, kind: a.kind.kind, hasGps: !!a.gps });
  return [
    el('section', { class: 'hero-card tone-yellow compact' },
      el('span', { class: 'eyebrow' }, 'Perintah ExifTool'),
      el('h3', null, 'Perintah yang setara dengan halaman ini'),
      el('p', null, 'Halaman ini menjalankan ExifTool asli (versi WebAssembly). Salin perintah berikut untuk hasil yang sama di komputer Anda.'),
      el('p', { class: 'muted' }, 'Semua perintah baca memakai opsi dasar yang sama: ', el('code', null, '-a'), ' tampilkan tag kembar, ', el('code', null, '-G1'), ' tampilkan nama grup (mis. [PDF]), ', el('code', null, '-s'), ' nama tag pendek. Urutan opsi tidak berpengaruh.'),
      codeBlock('Semua metadata', pageCommand(f.name))),
    ...sections.map((s) => el('section', { class: 'cmd-section' },
      el('h4', null, s.title, el('span', null, s.blurb)),
      s.commands.map((c) => codeBlock(c.label, c.cmd, c.note)))),
  ];
}

// ---------------------------------------------------------------- tab: json
function jsonPanel(f) {
  const text = JSON.stringify(f.json, null, 2);
  return [
    el('div', { class: 'toolbar' }, el('span', { class: 'muted grow' }, `${f.tags.length} tag · keluaran mentah ExifTool (-a -G1 -s -json)`),
      copyBtn('Salin JSON', text), el('button', { class: 'btn', type: 'button', onClick: () => download(`${f.name}.metadata.json`, 'application/json', text) }, icon('download', 15), el('span', null, 'Unduh'))),
    el('div', { class: 'code' }, el('pre', { class: 'json' }, el('code', null, text))),
  ];
}

// ================================================================ pasang aplikasi
let appReady = false;
function setupApp() {
  if (!appReady) {
    appReady = true;
    const input = $('#file-input');
    const pick = () => input.click();
    for (const b of document.querySelectorAll('[data-action="pick"]')) b.addEventListener('click', pick);
    input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });
    $('[data-action="clear"]').addEventListener('click', clearAll);
    $('[data-action="csv"]').addEventListener('click', exportCsv);
    $('[data-action="lock"]').addEventListener('click', lockAgain);
    $('.engine-retry').addEventListener('click', () => { $('#engine-error').hidden = true; bootEngine(); });

    // drag & drop di seluruh halaman
    let depth = 0;
    const overlay = $('#drop-overlay');
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    window.addEventListener('dragenter', (e) => { if (!hasFiles(e) || $('#app').hidden) return; e.preventDefault(); depth++; overlay.hidden = false; });
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) overlay.hidden = true; });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0; overlay.hidden = true;
      if (!$('#app').hidden) addFiles(e.dataTransfer.files);
    });

    $('#dropzone').replaceChildren(
      el('div', { class: 'dz-icon' }, icon('upload', 26)),
      el('h2', null, 'Tarik & lepas file di sini'),
      el('p', null, 'atau'),
      el('button', { class: 'btn btn-dark btn-lg', type: 'button', onClick: pick }, 'Pilih file'),
      el('div', { class: 'dz-types' }, ['PDF', 'Word', 'Excel', 'PowerPoint', 'Foto', 'Video', 'Audio', 'dan ratusan format lain'].map((t) => el('span', null, t))));
  }
  bootEngine();
  render();
}

// ================================================================ start
setupLock();
if (isUnlocked()) unlock();
