// The winning run, replayed. The recorder keeps what each player opened from the Views (10 a second);
// playRun draws it small and flat in the look of the race cards. Colours come from tokens.css.
import { SIZES, makeBoard, unpackOpen } from './board.js';

export const MAX_RUNNERS = 16, MAX_FRAMES = 300;   // shortcut: two races at most, 16 runners, 300 opens each, the newest kept when full
const MAX_MS = 36e5, FLASH = 320;                  // a tile that just opened flashes for FLASH ms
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
        return { size: src.size, seed: src.seed, k: rec.k, ms: rec.ms, frames: rec.frames.map(f => ({ t: f.t, open: f.open })) };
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
const ease = p => 1 - (1 - p) ** 3;

// Draws the run on the canvas: it fills the canvas width, the height follows the board. Runs at most `seconds`
// long (sped up when it is longer, real time when shorter). The last frame stays. still: the finished board at once.
export function playRun(canvas, run, { seconds = 4, still = false } = {}) {
  active.get(canvas)?.stop();
  const tl = timeline(run);
  if (!tl) return { stop() {} };
  const { board, at, end } = tl, { w, h, nums } = board;
  const css = getComputedStyle(document.documentElement), token = n => css.getPropertyValue(n).trim();
  const shut = token('--stroke'), open = token('--pressed'), flash = token('--clear'), font = token('--font-body');
  const digits = [1, 2, 3, 4, 5, 6, 7, 8].map(n => token(`--n${n}`));

  const dpr = globalThis.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || 200, cell = cssW / w, cssH = cell * h;
  canvas.style.height = `${cssH}px`;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const g = canvas.getContext('2d');
  g.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);   // drawing in tiles from here on
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `700 0.62px ${font}`;
  const showNums = cell >= 12, gap = 0.1;

  // tau: ms into the run. DONE: the finished board (mines stay shut; they never open, so they are Infinity).
  const DONE = Number.MAX_VALUE;
  function draw(tau) {
    g.clearRect(0, 0, w, h);
    for (let i = 0; i < w * h; i++) {
      const x = i % w, y = (i - x) / w;
      g.fillStyle = shut;
      g.fillRect(x + gap, y + gap, 1 - 2 * gap, 1 - 2 * gap);
      if (!(at[i] <= tau)) continue;
      g.fillStyle = open;
      g.fillRect(x + gap, y + gap, 1 - 2 * gap, 1 - 2 * gap);
      const age = tau - at[i];
      if (age < FLASH) {
        g.globalAlpha = 0.9 * (1 - age / FLASH);
        g.fillStyle = flash;
        g.fillRect(x + gap, y + gap, 1 - 2 * gap, 1 - 2 * gap);
        g.globalAlpha = 1;
      }
      if (showNums && nums[i] > 0) {
        g.fillStyle = digits[nums[i] - 1];
        g.fillText(String(nums[i]), x + 0.5, y + 0.54);
      }
    }
  }

  const D = Math.min(seconds * 1000, end);
  if (still || !(D > 0)) { draw(DONE); return { stop() {} }; }

  let raf = 0;
  const t0 = performance.now();
  const stop = () => {
    cancelAnimationFrame(raf);
    draw(DONE);
    if (active.get(canvas)?.stop === stop) active.delete(canvas);
  };
  const frame = now => {
    const p = Math.min(1, Math.max(0, (now - t0) / D));
    if (p < 1) { draw(ease(p) * end); raf = requestAnimationFrame(frame); }
    else { draw(DONE); active.delete(canvas); }   // the end: the finished board, no flash
  };
  draw(0);
  raf = requestAnimationFrame(frame);
  active.set(canvas, { stop });
  return { stop };
}
