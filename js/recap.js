// After-race recap: everyone's progress as a small chart, and the coach card for the mine that got you.
// The sampling is pure (no DOM). The drawing uses createElementNS and textContent only, and every colour
// is a token class from recap.css, except a flag's own colour, which is its identity.
import { FLAGS, flagImage } from './flags.js';

const NS = 'http://www.w3.org/2000/svg';
const MAX_RUNNERS = 16, MAX_PTS = 1200, MAX_BOOMS = 60;   // shortcut: caps per race, ~20 min at one point a second
const W = 300, H = 130, X0 = 22, X1 = 270, Y0 = 8, Y1 = 118;
const BADGE = 12, BADGE_X = 276, GAP = 13;               // badges: 12 px, 13 px apart, in a column right of the plot

const finite = v => typeof v === 'number' && Number.isFinite(v);
const flagOf = id => FLAGS.find(f => f.id === id) || FLAGS[0];
const clock = ms => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function el(tag, attrs = {}, cls) {
  const node = document.createElementNS(NS, tag);
  for (const k in attrs) if (attrs[k] != null) node.setAttribute(k, String(attrs[k]));
  if (cls) node.setAttribute('class', cls);
  return node;
}

// Keeps the badges in order and at least GAP apart, inside [lo, hi].
function spread(ys, lo, hi) {
  const out = ys.slice();
  for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i], i ? out[i - 1] + GAP : lo);
  if (out.length && out[out.length - 1] > hi) {
    out[out.length - 1] = hi;
    for (let i = out.length - 2; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] - GAP);
  }
  return out;
}

export function createRecap() {
  let n = null, lastT = -1, tMax = 0, runners = new Map();

  function reset() { n = null; lastT = -1; tMax = 0; runners = new Map(); }

  // Called about 10 times a second. Keeps one point per runner per second, plus every boom and clear.
  function sample(view) {
    const r = view && view.race;
    if (!r || typeof r !== 'object' || !Array.isArray(r.runners)) return;
    if (r.n !== n) { reset(); n = r.n; }
    if (r.phase !== 'go') return;                       // in countdown and over, t counts down, not up
    const t = r.t;
    if (!finite(t) || t < 0 || t < lastT) return;
    lastT = t;
    tMax = Math.max(tMax, t);
    for (const m of r.runners) {
      if (!m || typeof m !== 'object' || (typeof m.id !== 'string' && typeof m.id !== 'number')) continue;
      if (!finite(m.pct)) continue;
      let rec = runners.get(m.id);
      if (!rec) {
        if (runners.size >= MAX_RUNNERS) continue;
        rec = { pts: [], booms: [], clear: null, k: null, gone: false };
        runners.set(m.id, rec);
      }
      const pct = Math.min(100, Math.max(0, m.pct));
      rec.gone = m.gone === true;
      const boom = Number.isInteger(m.k) && rec.k !== null && m.k > rec.k;   // a rise in k is a boom
      if (Number.isInteger(m.k) && m.k >= 0) rec.k = Math.max(rec.k ?? 0, m.k);
      const clearNow = !rec.clear && finite(m.ms) && m.ms > 0;
      if (clearNow) rec.clear = [t, 100];
      if (boom && rec.booms.length < MAX_BOOMS) rec.booms.push([t, pct]);
      const last = rec.pts[rec.pts.length - 1];
      if ((boom || clearNow || !last || t - last[0] >= 1000) && rec.pts.length < MAX_PTS) {
        rec.pts.push([t, clearNow ? 100 : pct]);
      }
    }
  }

  // Plain copy of what was kept, for tests and the dev page.
  function snapshot() {
    return {
      tMax,
      runners: [...runners].map(([id, r]) => ({
        id, gone: r.gone, k: r.k,
        pts: r.pts.map(p => p.slice()), booms: r.booms.map(p => p.slice()), clear: r.clear && r.clear.slice(),
      })),
    };
  }

  // Time across, percent up. Lines in each flag's colour, mine thickest and on top, badges at the right.
  function chart(container, { roster = [], me = null } = {}) {
    const byId = new Map();
    for (const m of Array.isArray(roster) ? roster : []) if (m && typeof m === 'object') byId.set(m.id, m);
    const span = Math.max(10000, tMax);
    const X = t => X0 + (t / span) * (X1 - X0);
    const Y = p => Y1 - (p / 100) * (Y1 - Y0);

    const lines = [];
    for (const [id, rec] of runners) {
      const m = byId.get(id);
      if (!m || !rec.pts.length) continue;
      const last = rec.pts[rec.pts.length - 1][1];
      lines.push({ id, rec, name: String(m.name || 'Player'), flag: flagOf(m.flag).id, color: flagOf(m.flag).color, mine: id === me, last });
    }
    lines.sort((a, b) => a.mine - b.mine);           // mine last, so it is drawn on top

    // One sentence for screen readers: who led, and how the player of this screen did.
    const winner = lines.filter(l => l.rec.clear).sort((a, b) => a.rec.clear[0] - b.rec.clear[0])[0]
      || [...lines].sort((a, b) => b.last - a.last)[0];
    const mineLine = lines.find(l => l.mine);
    const label = !winner ? 'Race chart: no progress yet.'
      : `Race chart: ${winner.name} ${winner.rec.clear ? `cleared first at ${clock(winner.rec.clear[0])}` : `led at ${Math.round(winner.last)}%`}${mineLine ? `, and you had ${mineLine.rec.booms.length} ${mineLine.rec.booms.length === 1 ? 'boom' : 'booms'} and ended at ${Math.round(mineLine.last)}%` : ''}.`;

    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'rc-chart', role: 'img', 'aria-label': label });
    svg.append(el('line', { x1: X0, x2: X1, y1: Y(50), y2: Y(50) }, 'rc-grid'));
    svg.append(el('line', { x1: X0, x2: X1, y1: Y1, y2: Y1 }, 'rc-axis'));
    const tick = (x, y, anchor, text) => { const t = el('text', { x, y, 'text-anchor': anchor }, 'rc-tick'); t.textContent = text; svg.append(t); };
    tick(X0 - 4, Y0 + 3, 'end', '100%');
    tick(X0 - 4, Y1 + 3, 'end', '0%');
    tick(X0, H - 2, 'start', '0:00');
    tick(X1, H - 2, 'end', clock(span));

    // Halos first (a dark edge keeps two lines that cross tellable), then the lines.
    const path = l => {
      const pts = l.rec.pts.map(([t, p]) => `${X(t).toFixed(1)},${Y(p).toFixed(1)}`);
      pts.push(`${X1},${Y(l.last).toFixed(1)}`);     // held to the right edge
      return pts.join(' ');
    };
    for (const l of lines) svg.append(el('polyline', { points: path(l), 'stroke-width': l.mine ? 4.6 : 3.2 }, 'rc-halo'));
    for (const l of lines) {
      svg.append(el('polyline', {
        points: path(l), stroke: l.color,
        'stroke-width': l.mine ? 2.6 : 1.2, opacity: l.mine ? 1 : 0.85,
        'stroke-dasharray': l.rec.gone ? '3 2' : null,
      }, 'rc-line'));
    }
    for (const l of lines) {
      for (const [t, p] of l.rec.booms) svg.append(el('circle', { cx: X(t).toFixed(1), cy: Y(p).toFixed(1), r: l.mine ? 2.8 : 2.2 }, 'rc-boom'));
      if (l.rec.clear) svg.append(el('circle', { cx: X(l.rec.clear[0]).toFixed(1), cy: Y(100).toFixed(1), r: 2.2 }, 'rc-clear'));
    }

    // Badges: sorted by height, pushed apart, with a leader back to the line's end when moved.
    const ends = [...lines].sort((a, b) => Y(a.last) - Y(b.last));
    const ys = spread(ends.map(l => Y(l.last)), BADGE / 2 + 1, H - BADGE / 2 - 1);
    ends.forEach((l, k) => {
      const cy = ys[k], ey = Y(l.last);
      if (Math.abs(cy - ey) > 1) svg.append(el('line', { x1: X1, y1: ey.toFixed(1), x2: BADGE_X, y2: cy.toFixed(1), stroke: l.color }, 'rc-lead'));
      if (l.mine) svg.append(el('rect', { x: BADGE_X - 1.5, y: (cy - BADGE / 2 - 1.5).toFixed(1), width: BADGE + 3, height: BADGE + 3, rx: 3 }, 'rc-badge-ring'));
      svg.append(el('image', { href: flagImage(l.flag, 24), x: BADGE_X, y: (cy - BADGE / 2).toFixed(1), width: BADGE, height: BADGE }));
    });

    container.replaceChildren(svg);
  }

  return { reset, sample, chart, snapshot };
}

// The mine that got you. Tiles around it (5 x 5, or 7 x 7 when the proof reaches further), proof numbers
// ringed, the mine in --mine, a wrong flag crossed out, and for a guess the safe tile in --clear.
export function coachCard(container, { board, field, i, explain, line } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'rc-coach';
  const svg = drawCoach(board, field, i, explain);
  if (svg) wrap.append(svg);
  const p = document.createElement('p');
  p.className = 'rc-coach-line';
  p.textContent = typeof line === 'string' ? line : '';
  wrap.append(p);
  container.replaceChildren(wrap);
}

function drawCoach(board, field, i, explain) {
  if (!board || !field || !explain || !Number.isInteger(i)) return null;
  const { w, h, mines, nums } = board, total = w * h;
  if (!(w > 0 && h > 0) || i < 0 || i >= total || !field.open || !field.flags) return null;
  const pos = t => [t % w, Math.floor(t / w)];
  const involved = [explain.tile, ...(explain.cells || []), ...(explain.tiles || [])]
    .filter(t => Number.isInteger(t) && t >= 0 && t < total);
  const reachFrom = c => { const [cx, cy] = pos(c); return Math.max(0, ...involved.map(t => { const [x, y] = pos(t); return Math.max(Math.abs(x - cx), Math.abs(y - cy)); })); };
  // a sure move far from the mine: show the move and its proof, that is what there is to learn
  const mid = reachFrom(i) > 3 && Number.isInteger(explain.tile) ? explain.tile : i;
  const [mx, my] = pos(mid), reach = reachFrom(mid);
  const r = reach > 2 ? 3 : 2;
  const cols = Math.min(2 * r + 1, w), rows = Math.min(2 * r + 1, h);
  const c = r === 2 ? 22 : 16;                              // 5 x 22 and 7 x 16 both fit in 112 px
  const x0 = Math.min(Math.max(0, mx - (cols >> 1)), w - cols);
  const y0 = Math.min(Math.max(0, my - (rows >> 1)), h - rows);
  const cells = new Set(explain.cells || []), tiles = new Set(explain.tiles || []);

  const svg = el('svg', { viewBox: `0 0 ${cols * c} ${rows * c}`, width: cols * c, height: rows * c, class: 'rc-board', 'aria-hidden': 'true' });
  for (let v = 0; v < rows; v++) for (let u = 0; u < cols; u++) {
    const t = (y0 + v) * w + x0 + u, x = u * c + 1, y = v * c + 1, s = c - 2, cx = x + s / 2, cy = y + s / 2;
    const mine = t === i, down = !!field.open[t] || mine;
    if (down) {
      svg.append(el('rect', { x, y, width: s, height: s, rx: 2 }, 'rc-down'));
      svg.append(el('rect', { x, y, width: s, height: 2 }, 'rc-shade'));
    } else {
      svg.append(el('rect', { x, y, width: s, height: s, rx: 2 }, 'rc-up'));
      svg.append(el('rect', { x: x + 1, y: y + 1, width: s - 2, height: 1.5 }, 'rc-lit'));
      if (field.flags[t]) {
        svg.append(el('line', { x1: cx - s * 0.14, y1: cy + s * 0.3, x2: cx - s * 0.14, y2: cy - s * 0.3 }, 'rc-pole'));
        svg.append(el('polygon', { points: `${cx - s * 0.14},${cy - s * 0.3} ${cx + s * 0.22},${cy - s * 0.14} ${cx - s * 0.14},${cy + s * 0.02}` }, 'rc-pennant'));
        if (!(mines && mines[t])) {
          svg.append(el('line', { x1: x + 3, y1: y + 3, x2: x + s - 3, y2: y + s - 3 }, 'rc-cross'));
          svg.append(el('line', { x1: x + s - 3, y1: y + 3, x2: x + 3, y2: y + s - 3 }, 'rc-cross'));
        }
      }
    }
    if (mine) {
      for (const [dx, dy] of [[1, 0], [0, 1], [.7, .7], [.7, -.7]]) { // horns first, so the ball sits on them
        svg.append(el('line', { x1: cx - dx * s * 0.4, y1: cy - dy * s * 0.4, x2: cx + dx * s * 0.4, y2: cy + dy * s * 0.4 }, 'rc-spike'));
      }
      svg.append(el('circle', { cx, cy, r: s * 0.28 }, 'rc-mine'));
    } else if (down && nums && nums[t] > 0) {
      const text = el('text', { x: cx, y: cy }, `rc-num rc-n${nums[t]}`);
      text.textContent = String(nums[t]);
      svg.append(text);
    }
    if (cells.has(t) && down) svg.append(el('circle', { cx, cy, r: s * 0.46 }, 'rc-ring'));
    if (tiles.has(t) && !down) svg.append(el('rect', { x: x + 3, y: y + 3, width: s - 6, height: s - 6, rx: 2 }, 'rc-dash'));
    if (explain.kind === 'guess' && t === explain.tile) svg.append(el('rect', { x: x + 1, y: y + 1, width: s - 2, height: s - 2, rx: 2 }, 'rc-safe'));
  }
  return svg;
}
