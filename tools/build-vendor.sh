#!/usr/bin/env bash
# Membangun ulang isi vendor/: bundel JS (zeroperl + fflate), zeroperl.wasm, dan zip ExifTool.
# Pemakaian:  tools/build-vendor.sh 13.68
#   - Unduh Image-ExifTool-<versi>.tar.gz dari https://exiftool.org atau SourceForge,
#     cocokkan checksum-nya, lalu taruh di folder kerja saat menjalankan script ini.
#   - Setelah selesai, ubah EXIFTOOL_VERSION di assets/js/engine.js ke versi yang sama.
set -euo pipefail
VER="${1:?versi ExifTool, mis. 13.68}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARBALL="$PWD/Image-ExifTool-$VER.tar.gz"
[ -f "$TARBALL" ] || { echo "Tidak ada $TARBALL"; exit 1; }
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

cd "$WORK"
npm init -y >/dev/null
npm i --silent @6over3/zeroperl-ts@1.0.10 fflate esbuild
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
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    z.writestr('exiftool', script.encode('latin-1'))
    for base, _, files in os.walk(src_dir + 'lib'):
        for f in sorted(files):
            p = os.path.join(base, f)
            rel = p[len(src_dir):]
            if not skip.search('/' + rel):
                z.write(p, rel)
print('ditulis', out, os.path.getsize(out), 'byte')
PY
