#!/usr/bin/env python3
"""Membangun vendor/android-devices.json dari daftar resmi Google Play.

Sumber: https://storage.googleapis.com/play_public/supported_devices.csv
(UTF-16, kolom: Retail Branding, Marketing Name, Device, Model)

Pemakaian:
    curl -o supported_devices.csv https://storage.googleapis.com/play_public/supported_devices.csv
    python3 tools/build-devices.py supported_devices.csv

Format keluaran:
    {"source": ..., "generated": ..., "brands": ["samsung", ...],
     "m": {"SM-S918B": [0, "Samsung Galaxy S23 Ultra"], "KODE": [i1, "nama1", i2, "nama2"], ...}}
Nilai "m" adalah pasangan (indeks merek, nama tampilan). Satu kode bisa dipakai beberapa merek;
aplikasi memilih pasangan yang cocok dengan tag Make di file.
"""
import csv, datetime, io, json, os, sys

SRC_URL = 'https://storage.googleapis.com/play_public/supported_devices.csv'
NICE = {  # ejaan merek yang lebih umum dipakai
    'oppo': 'OPPO', 'vivo': 'vivo', 'lge': 'LG', 'tct (alcatel)': 'Alcatel', 'huawei': 'HUAWEI',
    'honor': 'HONOR', 'realme': 'realme', 'iqoo': 'iQOO', 'poco': 'POCO', 'hmd global': 'Nokia',
    'oneplus': 'OnePlus', 'zte': 'ZTE', 'htc': 'HTC', 'tecno': 'TECNO', 'itel': 'itel',
}

def main(path):
    raw = open(path, 'rb').read()
    text = raw.decode('utf-16') if raw[:2] in (b'\xff\xfe', b'\xfe\xff') else raw.decode('utf-8-sig')
    rows = list(csv.DictReader(io.StringIO(text)))
    need = {'Retail Branding', 'Marketing Name', 'Device', 'Model'}
    if not rows or not need.issubset(rows[0].keys()):
        sys.exit(f'Format CSV tidak dikenali; kolom yang dibutuhkan: {sorted(need)}')
    if len(rows) < 10000:
        sys.exit(f'Hanya {len(rows)} baris; daftar Google Play biasanya >50.000. Unduhan mungkin tidak lengkap.')
    brand_words = {r['Retail Branding'].strip().lower() for r in rows if r['Retail Branding'].strip()}
    brand_words |= {'redmi', 'poco', 'realme', 'oneplus', 'honor', 'iqoo'}

    brands, bidx, m = [], {}, {}
    for r in rows:
        brand = r['Retail Branding'].strip()
        name = r['Marketing Name'].strip()
        model = r['Model'].strip()
        if not (brand and name and model) or name.lower() == model.lower():
            continue  # tidak menambah informasi
        key = brand.lower()
        nice = NICE.get(key, brand)
        first = name.split()[0].lower()
        display = name if (first in brand_words or name.lower().startswith(nice.lower())) else f'{nice} {name}'
        if key not in bidx:
            bidx[key] = len(brands)
            brands.append(key)
        entry = m.setdefault(model, [])
        pair = (bidx[key], display)
        if pair not in zip(entry[0::2], entry[1::2]):
            entry.extend(pair)

    out = {
        'source': SRC_URL,
        'generated': datetime.date.today().isoformat(),
        'brands': brands,
        'm': m,
    }
    dest = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'vendor', 'android-devices.json')
    with open(dest, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    print(f'{len(m)} kode model, {len(brands)} merek -> {os.path.normpath(dest)} ({os.path.getsize(dest)} byte)')

if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'supported_devices.csv')
