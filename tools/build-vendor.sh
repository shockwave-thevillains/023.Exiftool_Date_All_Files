#!/usr/bin/env bash
# Membangun ulang isi vendor/: bundel JS (zeroperl + fflate), zeroperl.wasm, dan zip ExifTool.
# Pemakaian:  tools/build-vendor.sh 13.68
#   - Unduh Image-ExifTool-<versi>.tar.gz dari https://exiftool.org atau SourceForge dan taruh
#     di folder kerja saat menjalankan script ini.
#   - SHA-256 tarball dicek otomatis. Untuk versi yang belum tercatat di KNOWN_SHA256 di bawah,
#     ambil nilainya dari https://exiftool.org/checksums.txt lalu jalankan:
#         EXIFTOOL_SHA256=<nilai> tools/build-vendor.sh <versi>
#   - Setelah selesai, ubah EXIFTOOL_VERSION di assets/js/engine.js ke versi yang sama.
set -euo pipefail
VER="${1:?versi ExifTool, mis. 13.68}"
[[ "$VER" =~ ^[0-9]+(\.[0-9]+)+$ ]] || { echo "Versi tidak valid: '$VER' (contoh: 13.68)"; exit 1; }
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARBALL="$PWD/Image-ExifTool-$VER.tar.gz"
[ -f "$TARBALL" ] || { echo "Tidak ada $TARBALL"; exit 1; }

# Versi paket npm di-pin agar hasil build bisa diulang persis.
ZEROPERL_VER=1.0.10
FFLATE_VER=0.8.4
ESBUILD_VER=0.28.2

# SHA-256 tarball ExifTool yang sudah diverifikasi.
declare -A KNOWN_SHA256=(
  [13.68]=5924f8d1c12f1ac2327eaa0fc59516506d3ae14fdaf5e691b025a0946c2453ef
)
EXPECTED="${EXIFTOOL_SHA256:-${KNOWN_SHA256[$VER]:-}}"
EXPECTED="${EXPECTED,,}"   # sha256sum menulis heksadesimal huruf kecil
[ -n "$EXPECTED" ] || { echo "SHA-256 untuk ExifTool $VER belum diketahui. Set EXIFTOOL_SHA256 (lihat https://exiftool.org/checksums.txt)."; exit 1; }
ACTUAL="$(sha256sum "$TARBALL" | cut -d' ' -f1)"
if [ "$ACTUAL" != "$EXPECTED" ]; then
  echo "SHA-256 TIDAK COCOK untuk $TARBALL"; echo "  diharapkan: $EXPECTED"; echo "  didapat   : $ACTUAL"; exit 1
fi
echo "SHA-256 tarball cocok: $ACTUAL"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

cd "$WORK"
npm init -y >/dev/null
npm i --silent --save-exact "@6over3/zeroperl-ts@$ZEROPERL_VER" "fflate@$FFLATE_VER" "esbuild@$ESBUILD_VER"
printf "export { MemoryFileSystem, ZeroPerl } from '@6over3/zeroperl-ts';\nexport { unzipSync, strFromU8 } from 'fflate';\n" > entry.js
npx esbuild entry.js --bundle --format=esm --minify --target=es2022 --external:node:* --outfile="$ROOT/vendor/exiftool.bundle.js"
cp node_modules/@6over3/zeroperl-ts/dist/esm/zeroperl.wasm "$ROOT/vendor/zeroperl.wasm"

tar xzf "$TARBALL"
python3 - "$VER" "$ROOT" <<'PY'
import os, re, sys, zipfile
ver, root = sys.argv[1], sys.argv[2]
src_dir = f'Image-ExifTool-{ver}/'
script = open(src_dir + 'exiftool', encoding='latin-1').read()
# WebAssembly tidak punya sinyal proses; baris ini memicu "No such signal" di stderr.
script, n = re.subn(r"^\$SIG\{(INT|CONT)\}\s*=.*\n", '', script, flags=re.M)
assert n == 2, f'pola $SIG tidak ditemukan ({n})'
skip = re.compile(r'(/Lang/|TagNames\.pod$|Geolocation\.dat$)')  # tidak dipakai untuk membaca
out = f'{root}/vendor/exiftool-{ver}.zip'
def add(z, name, data):
    # Stempel waktu tetap agar zip identik byte-per-byte setiap kali dibangun.
    info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o644 << 16
    z.writestr(info, data, compresslevel=9)

with zipfile.ZipFile(out, 'w') as z:
    add(z, 'exiftool', script.encode('latin-1'))
    for base, dirs, files in os.walk(src_dir + 'lib'):
        dirs.sort()
        for f in sorted(files):
            p = os.path.join(base, f)
            rel = p[len(src_dir):]
            if not skip.search('/' + rel):
                add(z, rel, open(p, 'rb').read())
print('ditulis', out, os.path.getsize(out), 'byte')
PY
