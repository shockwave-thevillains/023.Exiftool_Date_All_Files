// Kode model HP Android → nama pasar, dari daftar resmi Google Play (vendor/android-devices.json).
// Daftar baru diunduh saat pertama kali ada file dengan kode model yang perlu diterjemahkan.
const DB_URL = new URL('../../vendor/android-devices.json', import.meta.url);

// Merek yang saling berbagi kode/branding (mis. foto Redmi bertag Make "Xiaomi").
const ALIAS_GROUPS = [
  ['xiaomi', 'redmi', 'poco', 'mi'],
  ['oppo', 'realme', 'oneplus'],
  ['vivo', 'iqoo'],
  ['huawei', 'honor'],
  ['infinix', 'tecno', 'itel'],
  ['lge', 'lg'],
  ['hmd', 'hmd global', 'nokia'],
  ['motorola', 'lenovo'],
  ['tct (alcatel)', 'alcatel', 'tcl'],
];

// Merek yang sudah menulis nama pasar langsung di metadata, atau bukan HP Android.
const SKIP_MAKES = /^(apple|canon|nikon|sony|fujifilm|olympus|om digital|panasonic|leica|ricoh|pentax|hasselblad|dji|gopro|microsoft)\b/i;

let dbPromise = null;

function loadDb() {
  if (!dbPromise) {
    dbPromise = fetch(DB_URL)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null); // gagal memuat → tampilkan kode mentah saja
  }
  return dbPromise;
}

function makeKeys(make) {
  const m = make.toLowerCase().trim();
  const first = m.split(/[\s,]+/)[0];
  const keys = new Set([m, first]);
  for (const g of ALIAS_GROUPS) if (g.includes(m) || g.includes(first)) g.forEach((k) => keys.add(k));
  return keys;
}

/** Kode yang mungkin perlu diterjemahkan: mengandung angka dan bukan nama yang sudah jelas. */
function needsLookup(make, model) {
  if (!model || !/\d/.test(model)) return false;
  return !SKIP_MAKES.test(make || '');
}

/**
 * Menyiapkan fungsi pencari untuk satu file. Mengembalikan null bila tidak perlu/tidak tersedia.
 * Fungsi hasilnya: (make, model) → { name } | null
 */
export async function prepareLookup(make, model) {
  if (!needsLookup(make, model)) return null;
  const db = await loadDb();
  if (!db) return null;
  return (mk, md) => {
    const code = (md || '').trim();
    const hit = db.m[code] || db.m[code.toUpperCase()];
    if (!hit) return null;
    const pairs = [];
    for (let i = 0; i < hit.length; i += 2) pairs.push({ brand: db.brands[hit[i]], name: hit[i + 1] });
    if (!mk) return pairs.length === 1 ? pairs[0] : null;
    const keys = makeKeys(mk);
    const match = pairs.find((p) => keys.has(p.brand) || keys.has(p.brand.split(/\s+/)[0]));
    return match || null; // merek tidak cocok → jangan menebak
  };
}
