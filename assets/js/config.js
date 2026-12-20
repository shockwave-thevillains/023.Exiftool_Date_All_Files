// Konfigurasi gerbang kata sandi (hardcoded, sisi klien).
// Yang disimpan adalah hash SHA-256 dari kata sandi, bukan teksnya.
// Ganti kata sandi:  printf '%s' 'KATA_SANDI_BARU' | sha256sum   lalu tempel hasilnya di bawah.
export const PASSWORD_SHA256 = 'ba3c9afb67a41c7f3a0aeb8758460c873a342fb4291e136106aaa44eb35473b1';
export const SESSION_KEY = 'metacek.unlocked';
