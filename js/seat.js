// The seat in a room: its lock is public, the secret that opens it is not. Pure and sync, because
// crypto.subtle is async and missing on plain http.

// First 32 bits of the fractional parts of the roots of the first 64 primes, as in FIPS 180-4.
const primes = []
for (let n = 2; primes.length < 64; n++) if (primes.every(p => n % p)) primes.push(n)
const bits = x => (x - Math.floor(x)) * 2 ** 32 | 0
const K = primes.map(p => bits(Math.cbrt(p)))
const START = primes.slice(0, 8).map(p => bits(Math.sqrt(p)))
const turn = (x, n) => x >>> n | x << 32 - n

function sha256(bytes) {
  const data = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64), dv = new DataView(data.buffer)
  data.set(bytes)
  data[bytes.length] = 0x80
  dv.setUint32(data.length - 8, bytes.length / 2 ** 29)
  dv.setUint32(data.length - 4, bytes.length * 8)
  const sum = [...START], w = new Int32Array(64)
  for (let at = 0; at < data.length; at += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) { w[i] = dv.getInt32(at + i * 4); continue }
      const a = w[i - 15], b = w[i - 2]
      w[i] = w[i - 16] + (turn(a, 7) ^ turn(a, 18) ^ a >>> 3) + w[i - 7] + (turn(b, 17) ^ turn(b, 19) ^ b >>> 10)
    }
    let [a, b, c, d, e, f, g, h] = sum
    for (let i = 0; i < 64; i++) {
      const t = h + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + (e & f ^ ~e & g) + K[i] + w[i] | 0
      const u = (turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + (a & b ^ a & c ^ b & c) | 0
      h = g; g = f; f = e; e = d + t | 0; d = c; c = b; b = a; a = t + u | 0
    }
    ;[a, b, c, d, e, f, g, h].forEach((v, i) => { sum[i] = sum[i] + v | 0 })
  }
  const out = new DataView(new ArrayBuffer(32))
  sum.forEach((v, i) => out.setInt32(i * 4, v))
  return new Uint8Array(out.buffer)
}

export const lock = secret => btoa(String.fromCharCode(...sha256(new TextEncoder().encode(secret)).subarray(0, 16)))
  .replaceAll('+', '-').replaceAll('/', '_').slice(0, 22)

export const isLock = v => typeof v === 'string' && /^[\w-]{22}$/.test(v)

// A player's id in the voice chat, made in voice.js. Short, because eight of them ride in every View.
export const isVoice = v => typeof v === 'string' && /^[a-z2-7]{12}$/.test(v)
