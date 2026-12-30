// The winning run, replayed. The recorder keeps what each player opened from the Views (10 a second);
// playRun draws it small and flat in the look of the race cards. Colours come from tokens.css.
import { SIZES, makeBoard, unpackOpen } from './board.js';
import { FLAGS } from './flags.js';

export const MAX_RUNNERS = 16, MAX_FRAMES = 300;   // shortcut: two races at most, 16 runners, 300 opens each, the newest kept when full
const MAX_MS = 36e5, FLASH = 420, RING = 26;       // a tile that just opened glows for FLASH ms; RING ms per step of the wave
const FALL = 170, PLANT = 240, CARD = 3;           // the stone of an opened tile falls; a flag is planted; seconds of run in the card
const finite = v => typeof v === 'number' && Number.isFinite(v);

export function createRecorder() {
  let race = null;   // the race being sampled
  let shown = null;  // the finished race, until the next one reaches 'go'

  function reset() { race = null; shown = null; }

  // Called for every View. Junk is ignored, never thrown.
  function sample(view) {
    const r = view?.race;
    if (!r || typeof r !== 'object' || !Array.isArray(r.runners)) return;
    if (!Object.hasOwn(SIZES, view.size) || !Number.isInteger(r.n) || !Number.isInteger(r.seed) || r.seed < 0 || r.seed >= 2 ** 32) return;
    if (!race || r.n !== race.n) {
      if (race && race.runners.size) shown = race;
      race = { n: r.n, size: view.size, seed: r.seed, runners: new Map() };
    }
    if (r.phase === 'go') shown = null;
    const go = r.phase === 'go' && finite(r.t) && r.t >= 0;

    for (const m of r.runners) {
      if (!m || typeof m !== 'object' || typeof m.id !== 'string') continue;
      let rec = race.runners.get(m.id);
      if (!rec) {
        if (race.runners.size >= MAX_RUNNERS) continue;
        rec = { k: 0, ms: 0, frames: [] };
        race.runners.set(m.id, rec);
      }
      if (!Number.isInteger(m.k) || m.k < 1 || m.k < rec.k) continue;   // a new attempt starts over, an old one never comes back
      if (m.k > rec.k) { rec.k = m.k; rec.frames = []; rec.ms = 0; }
      if (finite(m.ms) && m.ms > 0 && m.ms <= MAX_MS) rec.ms = m.ms;
      const flag = Array.isArray(view.roster) ? view.roster.find(p => p?.id === m.id)?.flag : null;
      if (typeof flag === 'string') rec.flag = flag;   // whose colour the replay wears

      const last = rec.frames[rec.frames.length - 1];
      if (go && typeof m.open === 'string' && m.open && (!last || (last.open !== m.open && r.t >= last.t))) {
        const f = { t: r.t, open: m.open.slice(0, 100) };
        if (rec.frames.length < MAX_FRAMES) rec.frames.push(f);
        else rec.frames[MAX_FRAMES - 1] = f;   // full: keep the newest state, so the end of the run is always there
      }
    }
  }

  // The run of a player who cleared: the board of their clearing attempt and when each open happened.
  // The race being played is looked at first, then the finished one.
  function run(id) {
    if (typeof id !== 'string') return null;
    for (const src of [race, shown]) {
      const rec = src?.runners.get(id);
      if (rec && rec.ms > 0 && rec.frames.length) {
        return { size: src.size, seed: src.seed, k: rec.k, ms: rec.ms, ...(rec.flag && { flag: rec.flag }), frames: rec.frames.map(f => ({ t: f.t, open: f.open })) };
      }
    }
    return null;
  }

  return { sample, run, reset };
}

// When each tile of the run opened (Infinity for never), counted from the attempt's first frame (it can start
// well after go, after a boom), and the time of the last frame. Pure, no DOM.
export function timeline(run) {
  if (!run || !Object.hasOwn(SIZES, run.size) || !Array.isArray(run.frames)) return null;
  const board = makeBoard(run.size, run.seed, run.k), total = board.w * board.h;
  const at = new Float64Array(total).fill(Infinity);
  let base = null, end = 0;
  for (const f of run.frames) {
    const open = unpackOpen(f.open, board);
    if (!open || !finite(f.t)) continue;
    base ??= f.t;
    const t = f.t - base;
    for (let i = 0; i < total; i++) if (open[i] && at[i] === Infinity) at[i] = t;
    end = Math.max(end, t);
  }
  return { board, at, end };
}

const active = new WeakMap();   // canvas -> its running replay, so a second play stops the first
const back = p => 1 + 2.1 * (p - 1) ** 3 + 1.1 * (p - 1) ** 2;   // overshoots about 6 % once
const ease = p => 1 - (1 - p) ** 3, unease = q => 1 - Math.cbrt(1 - q);

// When each tile lights on screen (ms of playback): tiles that opened together run outwards from their middle.
// rank is the tile's place in the run (0 first opening, 1 last one), tip the tile that finished it.
function schedule({ board: { w, mines }, at, end }, D) {
  const lit = new Float64Array(at.length).fill(Infinity), batches = new Map();
  at.forEach((t, i) => {
    if (mines[i]) return;
    const when = Math.min(t, end);              // the run cleared, so a safe tile no frame caught opened at the end
    if (!batches.has(when)) batches.set(when, []);
    batches.get(when).push(i);
  });
  const rank = new Float32Array(at.length);
  let last = 0, tip = -1, n = 0;
  const path = [];                              // where the runner stood, and when
  // by time, not by arrival: the tiles no frame caught share the end
  for (const [when, tiles] of [...batches].sort((a, b) => a[0] - b[0])) {
    const mid = f => tiles.reduce((s, i) => s + f(i), 0) / tiles.length;
    const mx = mid(i => i % w), my = mid(i => Math.floor(i / w));
    const far = tiles.map(i => Math.hypot(i % w - mx, Math.floor(i / w) - my)), near = Math.min(...far);
    tip = tiles[far.indexOf(near)];
    tiles.forEach((i, k) => {
      rank[i] = batches.size > 1 ? n / (batches.size - 1) : 1;
      lit[i] = (end > 0 ? unease(when / end) * D : 0) + (far[k] - near) * RING;
      last = Math.max(last, lit[i]);
    });
    path.push([lit[tip], tip]);
    n++;
  }
  return { lit, last, rank, tip, path };
}

// Draws the run on the canvas: it fills the canvas width, the height follows the board. The opens take at most
// `seconds` (sped up when the run is longer, real time when shorter), then the winner's flags go up on the mines.
// In the card it starts when its turn in the story comes (replay-go, replay.css) and takes CARD seconds at most.
// The last frame stays: the path (early tiles dark, late ones light), the flags, the last tile pale. still: the finished board at once.
export function playRun(canvas, run, { seconds = 4, still = false } = {}) {
  active.get(canvas)?.stop();
  const tl = timeline(run);
  if (!tl) return { stop() {} };
  const { board, end } = tl, { w, h, mines } = board;
  const css = getComputedStyle(document.documentElement), token = n => css.getPropertyValue(n).trim();
  const shut = token('--stroke'), open = token('--deep'), light = token('--text'), dark = token('--abyss');
  const intro = still ? null : canvas.getAnimations?.().find(a => a.animationName === 'replay-go');
  if (intro) seconds = Math.min(seconds, CARD);
  const accent = FLAGS.find(f => f.id === run.flag)?.color ?? token('--clear');
  canvas.style.setProperty('--rp-accent', accent);

  const dpr = globalThis.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || 200, cell = cssW / w, cssH = cell * h;
  Object.assign(canvas.style, { height: '', aspectRatio: `${w} / ${h}` });   // keeps its shape when the card changes size
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const g = canvas.getContext('2d');
  g.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);   // drawing in tiles from here on
  const gap = Math.max(0.05, 0.5 / cell), side = 1 - 2 * gap;

  const D = Math.min(seconds * 1000, end);
  const { lit, last, rank, tip, path } = schedule(tl, D);
  const raise = i => last + FLASH * 0.4 + (i % w + Math.floor(i / w)) * 14;   // the flags, from the upper left
  const SWEEP = 600, done = last + FLASH * 0.4 + (w + h) * 14 + PLANT;   // then one band of light crosses the finished board
  const total = done + SWEEP;

  const fill = (x, y, color, alpha = 1, sw = side, sh = side) => {
    g.globalAlpha = alpha; g.fillStyle = color; g.fillRect(x, y, sw, sh); g.globalAlpha = 1;
  };
  function draw(now) {
    g.fillStyle = dark;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < w * h; i++) {
      const col = i % w, x = col + gap, y = (i - col) / w + gap;
      const row = (i - col) / w;
      // the closing band of light, from the upper left
      const shine = Math.max(0, 1 - Math.abs((now - done) / SWEEP * (w + h + 8) - 4 - col - row) / 4);
      if (lit[i] <= now) {
        const since = now - lit[i], glow = Math.max(0, 1 - since / FLASH), p = rank[i];
        const knock = since >= FALL && since < FALL + 90 ? 0.09 : 0;   // the floor gives once as the stone hits it
        fill(x, y, open);
        fill(x, y + knock, accent, Math.min(1, 0.14 + 0.78 * p + 0.7 * glow * glow + 0.3 * shine));
        fill(x, y + knock, light, Math.max(0, p - 0.6) * 0.6);   // the end of the run is lightest, whatever the colour
        if (since < FALL) {                             // the stone lets go, drops and tips away, solid all the way
          const q = (since / FALL) ** 2, sw = side * (1 - 0.8 * q);
          fill(x + (side - sw) / 2 + ((col + row) % 2 ? 0.2 : -0.2) * q, y + (side - sw) / 2 + 0.45 * q, shut, 1, sw, sw * (1 - 0.3 * q));
          fill(x + (side - sw) / 2 + ((col + row) % 2 ? 0.2 : -0.2) * q, y + (side - sw) / 2 + 0.45 * q, light, 0.3, sw, 0.1);
        }
        continue;
      }
      const up = mines[i] ? Math.min(1, Math.max(0, (now - raise(i)) / PLANT)) : 0;
      const dip = up > 0.4 && up < 0.7 ? 0.1 : 0, ty = y + dip;   // the tile takes the blow
      fill(x, ty, shut);                              // stone, lit from the upper left
      fill(x, ty, light, 0.2, side, 0.1);
      fill(x, ty, light, 0.1, 0.1, side);
      fill(x, ty + side - 0.12, dark, 0.45, side, 0.12);
      if (shine > 0) fill(x, ty, light, 0.25 * shine);
      if (up > 0) {
        const q = Math.min(1, up / 0.4), cloth = up < 0.4 ? 0.3 : 0.3 + 0.7 * back((up - 0.4) / 0.6);
        const cx = col + 0.5, cy = row + 0.5 + dip - 0.7 * (1 - q * q);
        fill(cx - 0.32, cy - 0.4, light, 1, 0.14, 0.82);
        g.fillStyle = accent;                         // big enough to read as a flag on a 6 px tile
        g.beginPath(); g.moveTo(cx - 0.18, cy - 0.42); g.lineTo(cx - 0.18 + 0.62 * cloth, cy - 0.14); g.lineTo(cx - 0.18, cy + 0.16); g.fill();
      }
    }
    runner(now);
  }
  // The runner: a pale tile with a dark dot, clear at 6 px in every flag colour. It runs ahead of the path it wakes
  // and drops onto the last tile, where it stays.
  function runner(now) {
    let k = path.length - 1;
    while (k >= 0 && path[k][0] > now) k--;
    if (k < 0 || tip < 0) return;
    const [t, i] = path[k], from = path[k - 1]?.[1] ?? i;
    const ends = k === path.length - 1;
    const q = Math.min(1, (now - t) / (ends ? 260 : 90));
    let x = i % w, y = Math.floor(i / w), sx = 1, sy = 1;
    if (!ends) { x += (from % w - x) * (1 - ease(q)); y += (Math.floor(from / w) - y) * (1 - ease(q)); }
    else if (q < 0.6) { const fall = 1 - (q / 0.6) ** 2; y -= 1.6 * fall; sx = sy = 1 + 0.5 * fall; }
    else if (q < 0.85) { sx = 1.35; sy = 0.7; }        // it lands, and gives once
    const cx = x + 0.5, cy = y + 0.5;
    fill(cx - side * sx / 2, cy + side / 2 - side * sy, light, 1, side * sx, side * sy);
    g.fillStyle = dark;
    g.beginPath(); g.arc(cx, cy + side / 2 - side * sy / 2, 0.22, 0, 7); g.fill();
  }

  const DONE = 1e12;                               // finite: a mine's time is Infinity and must stay after it
  if (still || !(D > 0)) { draw(DONE); return { stop() {} }; }

  let raf = 0, t0 = 0, over = false;
  const stop = () => {
    over = true;
    cancelAnimationFrame(raf);
    draw(DONE);
    if (active.get(canvas)?.stop === stop) active.delete(canvas);
  };
  const frame = now => {
    const t = Math.max(0, now - t0);
    if (t < total) { draw(t); raf = requestAnimationFrame(frame); }
    else { draw(DONE); active.delete(canvas); }   // the end: the finished board, settled
  };
  const start = () => {
    if (over) return;
    t0 = performance.now();
    raf = requestAnimationFrame(frame);
  };
  draw(intro ? -1 : 0);                            // before its turn: a closed board, no runner yet
  active.set(canvas, { stop });
  if (intro) intro.finished.then(start, () => over || draw(DONE));   // taken away before its turn (a phone turned round): the finished run
  else start();
  return { stop };
}
