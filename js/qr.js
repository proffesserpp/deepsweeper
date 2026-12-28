// QR code for the room link. qr(text) -> { size, dark(x, y) }, or null over 78 bytes.
// Byte mode, always level M: all 78 bytes fit version 5 (84 bytes) or lower, so L is never needed.

// per version 1..5: data codewords, ecc codewords per block, blocks
const SPEC = [[16, 10, 1], [28, 16, 1], [44, 26, 1], [64, 18, 2], [86, 24, 2]];

// GF(256) multiply, polynomial 0x11d
function mul(a, b) {
  let r = 0;
  for (let i = 7; i >= 0; i--) r = (r << 1) ^ ((r >> 7) * 0x11d) ^ (((b >> i) & 1) * a);
  return r;
}

// Reed-Solomon remainder of data for n ecc codewords
function ecc(data, n) {
  const gen = Array(n).fill(0);
  gen[n - 1] = 1;
  for (let i = 0, root = 1; i < n; i++, root = mul(root, 2)) {
    for (let j = 0; j < n; j++) gen[j] = mul(gen[j], root) ^ (gen[j + 1] || 0);
  }
  const rem = Array(n).fill(0);
  for (const byte of data) {
    const f = byte ^ rem.shift();
    rem.push(0);
    gen.forEach((g, i) => { rem[i] ^= mul(g, f); });
  }
  return rem;
}

function codewords(bytes, [len, n, blocks]) {
  let bits = '0100' + bytes.length.toString(2).padStart(8, '0');
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  bits += '0000'; // terminator, always fits and leaves us on a byte boundary
  const data = bits.match(/.{8}/g).map((s) => parseInt(s, 2));
  for (let pad = 0xec; data.length < len; pad ^= 0xec ^ 0x11) data.push(pad);
  const size = len / blocks;
  const parts = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size));
  const interleave = (list) => list[0].flatMap((_, i) => list.map((p) => p[i]));
  return [...interleave(parts), ...interleave(parts.map((p) => ecc(p, n)))];
}

const MASKS = [
  (x, y) => (x + y) % 2,
  (x, y) => y % 2,
  (x) => x % 3,
  (x, y) => (x + y) % 3,
  (x, y) => ((y >> 1) + Math.floor(x / 3)) % 2,
  (x, y) => ((x * y) % 2) + ((x * y) % 3),
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2,
];

function penalty(g) {
  const n = g.length;
  let score = 0, dark = 0;
  const lines = [...g.map((r) => r.join('')), ...g.map((_, x) => g.map((r) => r[x]).join(''))];
  for (const line of lines) {
    for (const [run] of line.matchAll(/0{5,}|1{5,}/g)) score += run.length - 2;
    // finder look-alikes, with the quiet zone counting as light
    score += 40 * (`0000${line}0000`.match(/(?=00001011101|10111010000)/g) || []).length;
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const v = g[y][x];
      dark += v;
      if (x && y && g[y - 1][x] === v && g[y][x - 1] === v && g[y - 1][x - 1] === v) score += 3;
    }
  }
  return score + 10 * Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5);
}

export function qr(text) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 78) return null;
  // 12 header and terminator bits make 2 bytes over the text
  const v = SPEC.findIndex(([len]) => bytes.length + 2 <= len) + 1;
  const size = 17 + 4 * v;
  const grid = Array.from({ length: size }, () => Array(size).fill(0));
  const fixed = grid.map((r) => r.map(() => false));
  const set = (x, y, d) => { grid[y][x] = d ? 1 : 0; fixed[y][x] = true; };

  for (let i = 0; i < size; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  // finders with their light separators (ring 4)
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && y >= 0 && x < size && y < size) set(x, y, d !== 2 && d !== 4);
      }
    }
  }
  if (v > 1) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) set(size - 7 + dx, size - 7 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
  const format = (mask) => {
    let rem = mask; // level M is 00, so the 5 data bits are just the mask
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    const bits = ((mask << 10) | rem) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const b = (bits >> i) & 1;
      if (i < 8) { set(8, i < 6 ? i : i + 1, b); set(size - 1 - i, 8, b); }
      else { set(i === 8 ? 7 : 14 - i, 8, b); set(8, size - 15 + i, b); }
    }
    set(8, size - 8, 1);
  };
  format(0); // reserve the cells before the data goes in

  const data = codewords(bytes, SPEC[v - 1]);
  let k = 0;
  // two-module columns from the right, zigzag, skipping the timing column
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    const up = ((right + 1) & 2) === 0;
    for (let i = 0; i < size; i++) {
      const y = up ? size - 1 - i : i;
      for (const x of [right, right - 1]) {
        if (fixed[y][x]) continue;
        grid[y][x] = (data[k >> 3] >> (7 - (k & 7))) & 1; // past the end reads 0: remainder bits
        k++;
      }
    }
  }

  const flip = (m) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[m](x, y) === 0) grid[y][x] ^= 1;
    }
  };
  let best = 0, low = Infinity;
  for (let m = 0; m < 8; m++) {
    format(m);
    flip(m);
    const s = penalty(grid);
    if (s < low) { low = s; best = m; }
    flip(m);
  }
  format(best);
  flip(best);
  return { size, dark: (x, y) => grid[y]?.[x] === 1 };
}
