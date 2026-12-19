// Konfigurasi gerbang kata sandi (hardcoded, sisi klien).
// Yang disimpan adalah hash SHA-256 dari kata sandi, bukan teksnya.
// Ganti kata sandi:  printf '%s' 'KATA_SANDI_BARU' | sha256sum   lalu tempel hasilnya di bawah.
export const PASSWORD_SHA256 = 'b727d8749b8221a9b1a65990835bbdb1fb4926cec2cf66487128cf9331a87509';
export const SESSION_KEY = 'metacek.unlocked';
