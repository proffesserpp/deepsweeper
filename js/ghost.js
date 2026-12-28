// A ghost: one daily run as a URL-safe string, `day.ms.body` (day and ms in base 36, body in base64url).
// Body bytes: flag, tries, name length, name, then one (time step, cell) per open of the last attempt.
// The board itself is not in there: day -> seed -> makeBoard. The text of a stranger is never trusted.
import { SIZES, makeBoard, createField, act, packOpen, progress } from './board.js';
import { createLog, dateOf } from './log.js';
import { FLAGS } from './flags.js';

const SIZE = 'medium', CELLS = SIZES[SIZE].w * SIZES[SIZE].h;
const LONE = 255;          // before a cell: opens only that cell (a flag stopped the spread in the real run)
const STEP = 100;          // times are kept in tenths of a second, rounded up
const MAX_TEXT = 1400;     // the longest real run is well under this
const SHAPE = /^([1-9a-z][0-9a-z]{0,3})\.([1-9a-z][0-9a-z]{0,5})\.([\w-]+)$/;

// Like race.js, and without the invisible characters that turn text around.
function cleanName(v) {
  let out = '';
  for (const c of String(v ?? '').slice(0, 200).trim()) {
    if (/[\p{Cc}\p{Cs}\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(c)) continue;
    if (out.length + c.length > 12) break;
    out += c;
  }
  return out.trim() || 'Player';
}

const seedOfDate = (date) => createLog().daily(date).seed;

export function createTape(seed) {
  let k = 0, board = null, field = null, taps = [];

  // Opens i on the tape's own board, but only if that opens nothing outside `want`.
  function tap(i, t, want) {
    const trial = { ...field, open: field.open.slice() };
    const cells = act(board, trial, 'open', i)[0]?.cells;
    if (!cells?.every((c) => want.has(c.i))) return;
    field = trial;
    taps.push({ t, i, lone: false });
  }

  return {
    open(attempt, cells, ms) {
      if (attempt < k) return;
      if (attempt > k) {
        k = attempt;
        board = makeBoard(SIZE, seed, k);
        field = createField(board);
        taps = [];
      }
      const t = Math.max(taps.at(-1)?.t ?? 0, Math.ceil(ms / STEP) || 0);
      const want = new Set(cells.map((c) => c.i));
      // zeros first: one tap opens a whole patch
      for (const i of want) if (!field.open[i] && !board.nums[i]) tap(i, t, want);
      for (const i of want) {
        if (field.open[i] || board.mines[i]) continue;
        if (board.nums[i]) tap(i, t, want);
        else { field.open[i] = 1; field.left--; taps.push({ t, i, lone: true }); }
      }
    },

    text({ day, name, flag, ms } = {}) {
      if (!field || field.left || !Number.isInteger(day) || day < 1 || !(ms >= 0)) return null;
      const total = Math.max(1, Math.round(ms)), last = Math.ceil(total / STEP);
      const bytes = [];
      const num = (n) => { for (; n > 127; n >>>= 7) bytes.push((n & 127) | 128); bytes.push(n); };
      const who = new TextEncoder().encode(cleanName(name));
      bytes.push(Math.max(0, FLAGS.findIndex((f) => f.id === flag)));
      num(k);
      bytes.push(who.length, ...who);
      let before = 0;
      for (const { t, i, lone } of taps) {
        const at = Math.min(t, last);
        num(at - before);
        before = at;
        if (lone) bytes.push(LONE);
        bytes.push(i);
      }
      const body = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
      const out = `${day.toString(36)}.${total.toString(36)}.${body}`;
      return SHAPE.test(out) && out.length <= MAX_TEXT ? out : null;
    },
  };
}

export function readGhost(text) {
  try {
    return parse(text);
  } catch {
    return null;
  }
}

function parse(text) {
  if (typeof text !== 'string' || text.length > MAX_TEXT) return null;
  const m = SHAPE.exec(text);
  if (!m) return null;
  const day = parseInt(m[1], 36), total = parseInt(m[2], 36), date = dateOf(day);
  if (!date) return null;
  const raw = atob(m[3].replaceAll('-', '+').replaceAll('_', '/')); // throws on a bad length

  let p = 0;
  const byte = () => { if (p >= raw.length) throw 0; return raw.charCodeAt(p++); };
  const num = () => {
    for (let n = 0, shift = 0; shift < 28; shift += 7) {
      const b = byte();
      n |= (b & 127) << shift;
      if (b < 128) return n;
    }
    throw 0;
  };

  const flag = (FLAGS[byte()] ?? FLAGS[0]).id, tries = num();
  const length = byte();
  if (!tries || length > 36) return null;
  const name = cleanName(new TextDecoder().decode(Uint8Array.from({ length }, byte)));
  // every token is read before the board is built, so junk costs next to nothing
  const taps = [], last = Math.ceil(total / STEP);
  for (let t = 0; p < raw.length;) {
    t += num();
    let i = byte();
    const lone = i === LONE;
    if (lone) i = byte();
    if (i >= CELLS || t > last || taps.length >= CELLS) return null;
    taps.push({ t, i, lone });
  }
  if (!taps.length) return null;

  const seed = seedOfDate(date), board = makeBoard(SIZE, seed, tries), field = createField(board);
  const shot = () => ({ open: packOpen(field.open), pct: Math.floor(progress(board, field.open) * 100) });
  const start = shot(), shots = [];
  for (const { i, lone } of taps) {
    if (board.mines[i] || field.open[i]) return null;
    if (lone) { field.open[i] = 1; field.left--; } else act(board, field, 'open', i);
    shots.push(shot());
  }
  if (field.left) return null;

  let earlier = null; // the start of the attempt before the winning one, built when first asked for
  function at(ms) {
    if (ms >= total) return { k: tries, ...shots.at(-1), ms: total };
    let lo = 0, hi = taps.length; // how many taps have happened by now
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (taps[mid].t * STEP <= ms) lo = mid + 1;
      else hi = mid;
    }
    if (lo) return { k: tries, ...shots[lo - 1], ms: 0 };
    // Only the winning attempt is on the tape: until its first open the ghost is one attempt behind.
    if (tries === 1 || ms >= taps[0].t * STEP) return { k: tries, ...start, ms: 0 };
    earlier ??= packOpen(createField(makeBoard(SIZE, seed, tries - 1)).open);
    return { k: tries - 1, open: earlier, pct: 0, ms: 0 };
  }

  return { day, name, flag, ms: total, tries, at };
}
