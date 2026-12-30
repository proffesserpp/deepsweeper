// After-race recap: everyone's progress as a small chart, and the coach card for the mine that got you.
// The sampling is pure (no DOM). The drawing uses createElementNS and textContent only, and every colour
// is a token class from recap.css, except a flag's own colour, which is its identity.
import { FLAGS, flagImage } from './flags.js';

const NS = 'http://www.w3.org/2000/svg';
const MAX_RUNNERS = 16, MAX_PTS = 1200, MAX_BOOMS = 60;   // shortcut: caps per race, ~20 min at one point a second
const X0 = 40, Y0 = 10;                                  // chart units are CSS px: the chart is drawn for its own width
// the entrance, in ms: my line draws itself from LEAD for DRAW; marks land as its head passes them
const LEAD = 150, DRAW = 800, EASE = 'cubic-bezier(.33, 1, .68, 1)';   // ease-out cubic, so passing() can invert it
const passing = p => LEAD + DRAW * (1 - Math.cbrt(1 - Math.min(1, Math.max(0, p))));
const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
let uid = 0;                                             // gradient and clip ids, one set per chart drawn

const finite = v => typeof v === 'number' && Number.isFinite(v);
const flagOf = id => FLAGS.find(f => f.id === id) || FLAGS[0];
const clock = ms => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function el(tag, attrs = {}, cls) {
  const node = document.createElementNS(NS, tag);
  for (const k in attrs) if (attrs[k] != null) node.setAttribute(k, String(attrs[k]));
  if (cls) node.setAttribute('class', cls);
  return node;
}

// Keeps the badges in order and at least `gap` apart, inside [lo, hi].
function spread(ys, lo, hi, gap) {
  const out = ys.slice();
  for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i], i ? out[i - 1] + gap : lo);
  if (out.length && out[out.length - 1] > hi) {
    out[out.length - 1] = hi;
    for (let i = out.length - 2; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] - gap);
  }
  return out;
}

export function createRecap() {
  let n = null, lastT = -1, tMax = 0, runners = new Map(), watch = null;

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

  // Time across, percent up. Lines in each flag's colour, mine strongest with a soft fill, badges at the right.
  function chart(container, { roster = [], me = null } = {}) {
    const byId = new Map();
    for (const m of Array.isArray(roster) ? roster : []) if (m && typeof m === 'object') byId.set(m.id, m);
    const span = Math.max(10000, tMax);

    const lines = [];
    for (const [id, rec] of runners) {
      const m = byId.get(id);
      if (!m || !rec.pts.length) continue;
      const last = rec.pts[rec.pts.length - 1][1];
      // copies: the recap starts over with the next race, this chart must not
      lines.push({ rec: { pts: rec.pts.slice(), booms: rec.booms.slice(), clear: rec.clear, gone: rec.gone }, name: String(m.name || 'Player'), flag: flagOf(m.flag).id, color: flagOf(m.flag).color, mine: id === me, last });
    }
    lines.sort((a, b) => a.mine - b.mine);           // mine last, so it is drawn on top
    // the axis starts a second before anybody opened anything: the flat wait before it says nothing
    const rise = Math.min(...lines.map(l => l.rec.pts.find(p => p[1] > 0)?.[0] ?? Infinity));
    const t0 = Number.isFinite(rise) ? Math.max(0, Math.min(rise - 1000, span - 5000)) : 0;

    // One sentence for screen readers: who led, and how the player of this screen did.
    const first = lines.filter(l => l.rec.clear).sort((a, b) => a.rec.clear[0] - b.rec.clear[0])[0];
    const winner = first || [...lines].sort((a, b) => b.last - a.last)[0];
    const mineLine = lines.find(l => l.mine);
    const label = !winner ? 'Race chart: no progress yet.'
      : `Race chart: ${winner.name} ${winner.rec.clear ? `cleared first at ${clock(winner.rec.clear[0])}` : `led at ${Math.round(winner.last)}%`}${mineLine ? `, and you had ${mineLine.rec.booms.length} ${mineLine.rec.booms.length === 1 ? 'boom' : 'booms'} and ended at ${Math.round(mineLine.last)}%` : ''}.`;

    const svg = el('svg', { class: 'rc-chart', role: 'img', 'aria-label': label });
    const id = `rc${++uid}`;
    let drawn = 0;
    const born = performance.now();

    // A redraw during the entrance (the replay narrows the column right after) carries on where it was.
    function draw(width) {
      const since = performance.now() - born, enter = since < LEAD + DRAW + 300 && !calm();
      const W = Math.round(Math.min(640, Math.max(160, width || 300)));
      // a 360 px phone has no height to spare; a race without a boom has no lesson, so style.css lets the chart fill its place (min-height)
      const H = Math.round(Math.max(Math.min(180, Math.max(W < 340 ? 118 : 132, W * 0.32)), parseFloat(getComputedStyle(container).minHeight) || 0));
      drawn = W;
      for (const [k, v] of Object.entries({ viewBox: `0 0 ${W} ${H}`, width: W, height: H })) svg.setAttribute(k, v);
      const size = Math.max(6, Math.min(14, Math.floor((H - 4) / Math.max(1, lines.length)) - 3));  // badge
      const BX = W - size - 2, X1 = BX - 9, Y1 = H - 20;
      const X = t => X0 + (Math.max(0, t - t0) / (span - t0)) * (X1 - X0);
      const Y = p => Y1 - (p / 100) * (Y1 - Y0);
      svg.replaceChildren();
      svg.classList.toggle('rc-in', enter);
      const wipeAt = x => passing((x - X0 + 6) / (X1 - X0 + 12));   // when the drawing edge reaches x
      const after = (node, ms) => { if (enter) node.style.animationDelay = `${Math.round(ms - since)}ms`; return node; };

      const tick = (x, y, anchor, text) => { const t = el('text', { x, y, 'text-anchor': anchor }, 'rc-tick'); t.textContent = text; svg.append(t); };
      for (const p of [100, 50]) svg.append(el('line', { x1: X0, x2: X1, y1: Y(p), y2: Y(p) }, 'rc-grid'));
      svg.append(el('line', { x1: X0, x2: X1, y1: Y1, y2: Y1 }, 'rc-axis'));
      for (const p of [100, 50, 0]) tick(X0 - 6, Y(p) + 4.5, 'end', `${p}%`);
      tick(X0, H - 2, 'start', clock(t0));
      tick(X1, H - 2, 'end', clock(span));

      const defs = el('defs');
      const clip = el('clipPath', { id: `${id}c` });
      const wipe = el('rect', { x: X0 - 6, y: 0, width: X1 - X0 + 12, height: H }, 'rc-wipe');
      clip.append(wipe);
      defs.append(clip);
      svg.append(defs);
      const plot = el('g', { 'clip-path': `url(#${id}c)` });
      svg.append(plot);

      const points = l => {
        const pts = l.rec.pts.map(([t, p]) => `${X(t).toFixed(1)},${Y(p).toFixed(1)}`);
        pts.push(`${X1},${Y(l.last).toFixed(1)}`);     // held to the right edge
        return pts.join(' ');
      };
      const mineL = lines.find(l => l.mine);
      if (mineL) {
        const fade = el('linearGradient', { id: `${id}f`, x1: 0, y1: Y0, x2: 0, y2: Y1, gradientUnits: 'userSpaceOnUse' });
        fade.append(el('stop', { offset: 0, 'stop-color': mineL.color, 'stop-opacity': 0.34 }), el('stop', { offset: 1, 'stop-color': mineL.color, 'stop-opacity': 0.04 }));
        defs.append(fade);
        plot.append(el('polygon', { points: `${X(mineL.rec.pts[0][0]).toFixed(1)},${Y1} ${points(mineL)} ${X1},${Y1}`, fill: `url(#${id}f)` }, 'rc-area'));
      }
      if (first) plot.append(after(el('line', { x1: X(first.rec.clear[0]).toFixed(1), x2: X(first.rec.clear[0]).toFixed(1), y1: Y0, y2: Y1 }, 'rc-finish'), wipeAt(X(first.rec.clear[0]))));

      // A dark edge under each line keeps two that cross tellable; mine goes on top of everything.
      for (const l of lines) {
        plot.append(el('polyline', { points: points(l), 'stroke-width': l.mine ? 5.5 : 3.4 }, 'rc-halo'));
        plot.append(el('polyline', {
          points: points(l), stroke: l.color,
          'stroke-width': l.mine ? 3 : 1.4, opacity: l.mine ? 1 : 0.7,
          'stroke-dasharray': l.rec.gone ? '3 3' : null,
        }, 'rc-line'));
      }
      // Booms: a burst on my line, a small dot on the others'. Clears: a ringed dot at the top.
      for (const l of lines) {
        for (const [t, p] of l.rec.booms) {
          if (!l.mine) { plot.append(after(el('circle', { cx: X(t).toFixed(1), cy: Y(p).toFixed(1), r: 2.2 }, 'rc-boom rc-quiet rc-pop'), wipeAt(X(t)))); continue; }
          const star = Array.from({ length: 14 }, (_, k) => {
            const r = k % 2 ? 2.6 : 5.6, a = (k / 14) * 2 * Math.PI - Math.PI / 2;
            return `${(X(t) + r * Math.cos(a)).toFixed(1)},${(Y(p) + r * Math.sin(a)).toFixed(1)}`;
          });
          plot.append(after(el('polygon', { points: star.join(' ') }, 'rc-boom rc-pop'), wipeAt(X(t))));
        }
        if (l.rec.clear) plot.append(after(el('circle', { cx: X(l.rec.clear[0]).toFixed(1), cy: Y(100).toFixed(1), r: l === first ? 4.5 : 3 }, 'rc-clear rc-pop'), wipeAt(X(l.rec.clear[0]))));
      }

      // Badges: sorted by height, pushed apart, with a leader back to the line's end.
      const ends = [...lines].sort((a, b) => Y(a.last) - Y(b.last));
      const ys = spread(ends.map(l => Y(l.last)), size / 2 + 2, H - size / 2 - 2, size + 3);
      const badges = after(el('g', {}, 'rc-badges'), LEAD + DRAW - 200);
      svg.append(badges);
      ends.forEach((l, k) => {
        const cy = ys[k], ey = Y(l.last);
        badges.append(el('line', { x1: X1, y1: ey.toFixed(1), x2: BX, y2: cy.toFixed(1), stroke: l.color }, 'rc-lead'));
        if (l.mine) badges.append(el('rect', { x: BX - 1.5, y: (cy - size / 2 - 1.5).toFixed(1), width: size + 3, height: size + 3, rx: size * 0.3 }, 'rc-badge-ring'));
        badges.append(el('image', { href: flagImage(l.flag, 42), x: BX, y: (cy - size / 2).toFixed(1), width: size, height: size }));
      });

      if (!enter || !wipe.animate) return;
      const timing = { duration: DRAW, delay: LEAD - since, easing: EASE, fill: 'backwards' };
      wipe.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], timing);
      if (!mineL) return;
      // the bright head: rides my line at the drawing edge, gone once it has arrived
      const head = el('g', { opacity: 0 }, 'rc-head');        // opacity 0 is its rest, so it leaves nothing behind
      head.append(el('circle', { r: 8, fill: mineL.color, opacity: 0.4 }), el('circle', { r: 3.4 }, 'rc-head-core'));
      svg.append(head);
      const at = (x, y) => ({ offset: Math.min(1, (x - X0 + 6) / (X1 - X0 + 12)), transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)` });
      const path = mineL.rec.pts.map(([t, p]) => at(X(t), Y(p))), end = at(X1, Y(mineL.last));
      head.setAttribute('transform', `translate(${X1} ${Y(mineL.last).toFixed(1)})`);   // where it waits once the ride is over
      head.animate([{ ...path[0], offset: 0 }, ...path, end, { ...end, offset: 1 }], timing);
      head.animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: DRAW + 200, delay: LEAD - since });
    }

    watch?.disconnect();
    watch = null;
    container.replaceChildren(svg);                // in the page first, so its width can be measured
    draw(container.clientWidth);
    if (typeof ResizeObserver === 'function') {
      watch = new ResizeObserver(() => {
        const w = container.clientWidth;
        if (w && Math.abs(Math.min(640, Math.max(160, w)) - drawn) > 2) draw(w);
      });
      watch.observe(container);
    }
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
  const c = r === 2 ? 27 : 19;                              // 5 x 27 and 7 x 19: both about 134 px, digits 13 px or more
  const x0 = Math.min(Math.max(0, mx - (cols >> 1)), w - cols);
  const y0 = Math.min(Math.max(0, my - (rows >> 1)), h - rows);
  const cells = new Set(explain.cells || []), tiles = new Set(explain.tiles || []);

  const svg = el('svg', { viewBox: `0 0 ${cols * c} ${rows * c}`, width: cols * c, height: rows * c, class: r === 2 ? 'rc-board' : 'rc-board rc-wide', 'aria-hidden': 'true' });
  const marks = [];                                         // drawn last, over every tile
  // the proof builds up: the numbers ring, then the mine shows, then the safe tile lights
  const step = (node, ms) => { node.style.animationDelay = `${ms}ms`; marks.push(node); };
  let rung = 0;
  for (let v = 0; v < rows; v++) for (let u = 0; u < cols; u++) {
    const t = (y0 + v) * w + x0 + u, x = u * c + 1, y = v * c + 1, s = c - 2, cx = x + s / 2, cy = y + s / 2;
    const mine = t === i, down = !!field.open[t] || mine;
    const safe = explain.kind === 'guess' && t === explain.tile;
    // what the proof does not talk about steps back, so the proof is seen first
    const tile = el('g', {}, mine || safe || t === explain.tile || cells.has(t) || tiles.has(t) ? 'rc-part' : 'rc-far');
    svg.append(tile);
    tile.append(el('rect', { x, y, width: s, height: s, rx: 3 }, down ? (mine ? 'rc-down rc-hit' : 'rc-down') : 'rc-up'));
    if (down) tile.append(el('rect', { x: x + 1, y, width: s - 2, height: 2 }, 'rc-shade'));
    else {
      tile.append(el('path', { d: `M${x + 1} ${y + s - 2}V${y + 1}H${x + s - 2}` }, 'rc-lit'));
      tile.append(el('path', { d: `M${x + 2} ${y + s - 1}H${x + s - 1}V${y + 2}` }, 'rc-shadow'));
      if (field.flags[t]) {
        tile.append(el('line', { x1: cx - s * 0.14, y1: cy + s * 0.3, x2: cx - s * 0.14, y2: cy - s * 0.3 }, 'rc-pole'));
        tile.append(el('polygon', { points: `${cx - s * 0.14},${cy - s * 0.3} ${cx + s * 0.22},${cy - s * 0.14} ${cx - s * 0.14},${cy + s * 0.02}` }, 'rc-pennant'));
        if (!(mines && mines[t])) {
          tile.append(el('line', { x1: x + 4, y1: y + 4, x2: x + s - 4, y2: y + s - 4 }, 'rc-cross'));
          tile.append(el('line', { x1: x + s - 4, y1: y + 4, x2: x + 4, y2: y + s - 4 }, 'rc-cross'));
        }
      }
    }
    if (mine) {
      const bomb = el('g', {}, 'rc-mark');
      for (const [dx, dy] of [[1, 0], [0, 1], [.7, .7], [.7, -.7]]) { // horns first, so the ball sits on them
        bomb.append(el('line', { x1: cx - dx * s * 0.4, y1: cy - dy * s * 0.4, x2: cx + dx * s * 0.4, y2: cy + dy * s * 0.4 }, 'rc-spike'));
      }
      bomb.append(el('circle', { cx, cy, r: s * 0.28 }, 'rc-mine'));
      bomb.append(el('circle', { cx: cx - s * 0.09, cy: cy - s * 0.09, r: s * 0.07 }, 'rc-glint'));
      bomb.append(el('rect', { x, y, width: s, height: s, rx: 3 }, 'rc-wreck'));
      step(bomb, 560);
    } else if (down && nums && nums[t] > 0) {
      const text = el('text', { x: cx, y: cy }, `rc-num rc-n${nums[t]}`);
      text.textContent = String(nums[t]);
      tile.append(text);
    }
    if (cells.has(t) && down) step(el('circle', { cx, cy, r: s * 0.47 }, 'rc-mark rc-ring'), 260 + Math.min(rung++, 5) * 40);
    if (tiles.has(t) && !down) tile.append(el('rect', { x: x + 3, y: y + 3, width: s - 6, height: s - 6, rx: 2 }, 'rc-dash'));
    if (safe) step(el('rect', { x, y, width: s, height: s, rx: 3 }, 'rc-mark rc-safe'), 860);
  }
  svg.append(...marks);
  return svg;
}
