// Konfigurasi gerbang kata sandi (hardcoded, sisi klien).
// Yang disimpan adalah hash SHA-256 dari kata sandi, bukan teksnya.
// Ganti kata sandi:  printf '%s' 'KATA_SANDI_BARU' | sha256sum   lalu tempel hasilnya di bawah.
export const PASSWORD_SHA256 = '6600395b10923e647f094e28f3d3018fa11bb8556d6785bffde0d20d788c93da';
export const SESSION_KEY = 'metacek.unlocked';
