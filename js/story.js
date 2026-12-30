// First-run "how to play": four short scenes that play on their own.
// Each scene is a tiny board that acts out one rule. One clock per scene drives the progress bars;
// hold sets is-paused on the root, which freezes the CSS animations with them.
import { flagImage } from './flags.js';

const SCENE_MS = 4000;
const HOLD_MS = 180; // a press longer than this is a hold (pause), not a tap

const SCENES = [
  { art: 'count', title: 'The number counts the mines touching it.', line: 'A 2 means exactly 2 of the tiles touching it hide mines.' },
  { art: 'flag', title: 'Flag it (hold, or right-\u2060click), then open the rest.', line: 'Once a number has all its mines flagged, the other tiles next to it are safe.' },
  { art: 'hit', title: 'Hit a mine and you start over on a new board.', line: 'Your board blows apart. The race keeps going.' },
  { art: 'race', title: 'The fastest clear wins the race.', line: 'First to 3 wins the match.' },
];
const LAST = SCENES.length - 1;

const el = (tag, cls, ...kids) => {
  const n = document.createElement(tag);
  n.className = cls;
  n.append(...kids);
  return n;
};

// Neighbour indexes of cell i on a w x h board.
function around(w, h, i) {
  const x = i % w;
  const y = Math.floor(i / w);
  const out = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h) out.push(ny * w + nx);
    }
  }
  return out;
}

// Numbers are counted from the mines drawn, so every digit on screen is right.
const numbers = (w, h, mines) =>
  Array.from({ length: w * h }, (_, i) => around(w, h, i).filter((j) => mines.includes(j)).length);

// The area a real board opens first: flood from the first zero, as the game does.
function openPatch(w, h, mines) {
  const n = numbers(w, h, mines);
  const first = n.findIndex((v, i) => v === 0 && !mines.includes(i));
  const seen = new Set([first]);
  const todo = [first];
  while (todo.length) {
    const i = todo.pop();
    if (n[i] !== 0) continue;
    for (const j of around(w, h, i)) {
      if (!seen.has(j) && !mines.includes(j)) {
        seen.add(j);
        todo.push(j);
      }
    }
  }
  return seen;
}

// The mine of the 3D board seen from above (same proportions as mineGeometry, x100), so colours come from CSS.
const MINE = `<svg viewBox="-42 -42 84 84">${[0, 45, 90, 135, 180, 225, 270, 315]
  .map((a) => {
    const tip = a % 90 ? 36 : 40;
    return `<g transform="rotate(${a})"><path class="m-horn" d="M20 -6.5L${tip - 8} -5.5V5.5L20 6.5Z"/><path class="m-tip" d="M${tip - 8.5} -6.4L${tip} -4.6V4.6L${tip - 8.5} 6.4Z"/></g>`;
  })
  .join('')}<circle class="m-body" r="25"/><circle class="m-lit" cx="-4" cy="-4" r="18"/><circle class="m-horn" r="11"/><circle class="m-tip" r="6"/><ellipse class="m-glint" cx="-13" cy="-12" rx="5.5" ry="4" transform="rotate(-40 -13 -12)"/></svg>`;

function mine() {
  const m = el('i', 'story-mine');
  m.innerHTML = MINE; // constant markup, nothing from outside
  return m;
}

// The player's own flag, as picked in the menu.
function flag() {
  let id = null;
  try { id = localStorage.getItem('sweep-flag'); } catch { /* sandboxed: the first flag */ }
  const cloth = el('span', 'story-cloth');
  cloth.style.backgroundImage = `url(${flagImage(id, 96)})`;
  return el('i', 'story-flag', cloth);
}

// One tile: a sunk ledge with a thick lid on top. Opening lifts the lid; the number and mine pop out.
// With reduce motion the final state is built directly, so the static scene is the finished picture.
function cell(reduce, o = {}) {
  const t = el('div', 'story-tile');
  const reveal = o.reveal && !reduce;
  // The classes always describe the finished picture; animations only play the way into it (fill: backwards).
  if (o.open || o.reveal) t.classList.add('is-open');
  if (o.brk) t.classList.add('is-gone');
  if (reveal) t.classList.add('story-reveal');
  if (o.lit && !reduce) t.classList.add('story-lit');
  if (o.popNum && !reduce) t.classList.add('story-pop-num');
  t.style.setProperty('--d', `${o.d ?? 0}ms`);
  t.append(el('span', 'story-lid'));
  if (o.n) t.append(el('b', `story-num story-n${o.n}`, String(o.n)));
  if (o.mine) t.append(mine());
  if (o.burst && !reduce) {
    const burst = el('i', 'story-burst');
    burst.style.setProperty('--d', `${o.burst}ms`); // goes off as the board does, not as the lid opens
    t.append(burst);
  }
  if (o.wave !== undefined) {
    t.style.setProperty('--wv', `${o.wave}ms`);
    const wave = el('i', 'story-wave');
    wave.style.setProperty('--d', `${o.wave}ms`);
    t.append(wave);
  }
  if (o.done) t.classList.add('story-done');
  if (o.press !== undefined && !reduce) {
    const ring = el('i', 'story-press');
    ring.style.setProperty('--d', `${o.press}ms`);
    t.append(ring);
  }
  if (o.flag) {
    const f = flag();
    if (!reduce) {
      f.classList.add('story-plant');
      t.classList.add('story-flagged');
    }
    f.style.setProperty('--d', `${o.fd ?? 0}ms`);
    t.append(f);
  }
  if (o.brk && !reduce) {
    t.classList.add('story-break');
    t.style.setProperty('--bd', `${o.bd ?? 0}ms`);
    t.style.setProperty('--dx', String(o.brk.dx));
    t.style.setProperty('--dy', String(o.brk.dy));
    t.style.setProperty('--rot', `${o.brk.rot}deg`);
  }
  return t;
}

function board(cols, cells, cls = '', d = 0) {
  // --w: the tile's place in the dealing wave
  cells.forEach((c, i) => c.style.setProperty('--w', String(Math.min(6, (i % cols) + Math.floor(i / cols)))));
  const b = el('div', `story-board ${cls}`, ...cells);
  b.style.setProperty('--cols', String(cols));
  b.style.setProperty('--d', `${d}ms`);
  return b;
}

function art(kind, reduce) {
  const w = el('div', `story-art story-art-${kind}`);
  w.setAttribute('aria-hidden', 'true');
  if (kind === 'count') {
    // 3 x 3: the 2 in the middle counts the two mines in its ring
    const mines = [0, 5];
    const n = numbers(3, 3, mines);
    const ring = [0, 1, 2, 5, 8, 7, 6, 3];
    const cells = Array.from({ length: 9 }, (_, i) => {
      if (i === 4) return cell(reduce, { open: true, n: n[i], popNum: true, d: 1800 });
      const k = ring.indexOf(i);
      return cell(reduce, { lit: true, d: k * 180, reveal: mines.includes(i), mine: mines.includes(i) });
    });
    w.append(board(3, cells, 'story-count'));
  } else if (kind === 'flag') {
    // 3 x 3: hold on the mine, the flag lands, the 1 is satisfied, everything else next to it opens green.
    const n = numbers(3, 3, [0]);
    const ring = [1, 2, 5, 8, 7, 6, 3];
    const cells = Array.from({ length: 9 }, (_, i) => {
      if (i === 0) return cell(reduce, { flag: true, fd: 1000, press: 350 });
      if (i === 4) return cell(reduce, { open: true, n: n[i], done: true });
      const d = 1700 + ring.indexOf(i) * 100;
      return cell(reduce, { reveal: true, n: n[i], d, wave: d + 230 }); // the green follows the stone down
    });
    w.append(board(3, cells, 'story-flagging'));
  } else if (kind === 'hit') {
    // a board blows apart at the mine, and a different one rises
    const mA = [7, 12, 16];
    const nA = numbers(5, 4, mA);
    // everything goes outwards from the mine (tile 7), the far ones later and less
    const dist = (i) => Math.hypot((i % 5) - 2, Math.floor(i / 5) - 1);
    const brk = (i) => {
      const r = dist(i) || 1;
      const push = 1.6 / (1 + r * 0.5) / r;
      return { dx: ((i % 5) - 2) * push, dy: (Math.floor(i / 5) - 1) * push, rot: (i % 5 < 2 ? -1 : 1) * (60 / (1 + r)) };
    };
    const cellsA = Array.from({ length: 20 }, (_, i) => {
      const hit = i === 7;
      return cell(reduce, {
        open: !mA.includes(i) && !hit,
        n: hit ? 0 : nA[i], // no digit under the mine
        reveal: hit,
        mine: hit,
        burst: hit ? 1080 : 0,
        d: 500,
        brk: brk(i),
        bd: Math.round(1100 + dist(i) * 70),
      });
    });
    const mB = [3, 9, 13, 18];
    const nB = numbers(5, 4, mB);
    const patch = openPatch(5, 4, mB);
    const cellsB = Array.from({ length: 20 }, (_, i) => cell(reduce, { open: patch.has(i), n: nB[i] }));
    const fresh = board(5, cellsB, 'story-hit-new');
    cellsB.forEach((c, i) => c.style.setProperty('--w', String(dist(i)))); // the new board surfaces from the same spot
    w.append(board(5, cellsA, 'story-hit-old'), fresh);
  } else {
    // three boards filling green at their own speed; the first one full gets the flag and one of three wins
    const won = 16 * 90 + 240;
    const lanes = [['Chill', 7, 200], ['Steady', 11, 130], ['Cracked', 16, 90]].map(([name, count, step], k) => {
      const first = k === 2;
      const cells = Array.from({ length: 16 }, (_, i) =>
        cell(reduce, i < count ? { reveal: true, d: i * step, wave: first ? won + ((i % 4) + Math.floor(i / 4)) * 60 : undefined } : {}));
      const slot = el('span', 'story-slot');
      const b = board(4, cells, 'story-race');
      const pips = el('span', 'story-pips', el('i', first ? 'is-won' : ''), el('i', ''), el('i', ''));
      if (first) {
        const label = el('b', 'story-win', 'Cleared first');
        slot.append(label);
        const f = flag();
        f.classList.add('story-trophy');
        if (!reduce) f.classList.add('story-plant');
        b.append(f);
      }
      const lane = el('div', `story-lane${first ? ' story-lane-won' : ''}`, slot, b, el('span', 'story-tag', name), pips);
      lane.style.setProperty('--win', `${won}ms`);
      lane.style.setProperty('--d', `${won}ms`);
      return lane;
    });
    w.append(el('div', 'story-row', ...lanes));
  }
  return w;
}

function backdrop() {
  return el('div', 'story-back', ...['deep story-deep-a', 'deep story-deep-b', 'shafts', 'snow story-snow-far', 'snow story-snow-near'].map((c) => el('i', `story-${c}`)));
}

export function playStory(container, onDone) {
  const reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const opener = document.activeElement;

  const root = el('div', 'story-root');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', 'story-title');

  const fills = SCENES.map(() => el('i', ''));
  const bars = el('div', 'story-bars', ...fills.map((f) => el('span', 'story-bar', f)));
  const skip = el('button', 'story-skip', 'Skip');
  skip.type = 'button';
  const top = el('div', 'story-top', bars, skip);

  const stage = el('div', 'story-stage');
  const scenes = SCENES.map(() => {
    const sec = el('section', 'story-scene');
    stage.append(sec);
    return sec;
  });

  const title = el('h2', 'story-title');
  title.id = 'story-title';
  const line = el('p', 'story-line');
  const next = el('button', 'story-next', 'Next');
  next.type = 'button';
  const action = el('button', 'story-action', 'Got it');
  action.type = 'button';
  const foot = el('div', 'story-foot', title, line, next, action);
  foot.setAttribute('aria-live', 'polite');

  root.append(backdrop(), top, stage, foot);
  container.append(root);

  let idx = 0;
  let t = 0;
  let paused = false;
  let pressing = false;
  let held = false;
  let holdTimer = 0;
  let raf = 0;
  let last = 0;
  let ended = false;

  // Reduced motion: scenes are static and only change on a tap or Next.
  function show(i) {
    idx = i;
    t = 0;
    // Built anew each time, so a scene always starts clean, also when skipped back to while it is still leaving.
    scenes[i].replaceChildren(art(SCENES[i].art, reduce));
    scenes.forEach((s, k) => s.classList.toggle('is-active', k === i));
    fills.forEach((f, k) => {
      f.style.transform = `scaleX(${k < i || (reduce && k === i) ? 1 : 0})`;
    });
    title.textContent = SCENES[i].title;
    line.textContent = SCENES[i].line;
    action.hidden = i !== LAST;
    next.hidden = !reduce || i === LAST;
    // Replay the text rise: remove, force reflow, add back.
    [title, line, action].forEach((c, k) => {
      c.classList.remove('story-rise');
      c.style.setProperty('--i', k);
    });
    void foot.offsetWidth;
    [title, line, action].forEach((c) => c.classList.add('story-rise'));
  }

  function go(i) {
    if (ended || i < 0 || i > LAST) return;
    show(i);
  }

  function setPaused(v) {
    paused = v;
    root.classList.toggle('is-paused', v);
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (paused) return;
    t += dt;
    const p = Math.min(1, (t * 1000) / SCENE_MS);
    fills[idx].style.transform = `scaleX(${p})`;
    // The last scene waits for its button rather than ending on its own.
    if (p >= 1 && idx < LAST) go(idx + 1);
  }

  function down(e) {
    if (ended || e.target.closest('button')) return;
    pressing = true;
    held = false;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
      held = true;
      setPaused(true);
    }, HOLD_MS);
  }

  function up(e) {
    if (ended || !pressing) return;
    pressing = false;
    clearTimeout(holdTimer);
    if (held) {
      held = false;
      setPaused(false);
      return; // a long press is never also a tap
    }
    if (e.type === 'pointercancel') return;
    const r = root.getBoundingClientRect();
    go(e.clientX < r.left + r.width / 2 ? idx - 1 : idx + 1);
  }

  function focusables() {
    return [...root.querySelectorAll('button')].filter((b) => !b.hidden);
  }

  function key(e) {
    if (ended) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      finish();
    } else if (e.key === 'ArrowRight') {
      go(idx + 1);
    } else if (e.key === 'ArrowLeft') {
      go(idx - 1);
    } else if (e.key === 'Tab') {
      const f = focusables();
      const i = f.indexOf(document.activeElement);
      const n = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : i === -1 || i === f.length - 1 ? 0 : i + 1;
      e.preventDefault();
      f[n].focus();
    }
  }

  function teardown() {
    ended = true;
    cancelAnimationFrame(raf);
    clearTimeout(holdTimer);
    document.removeEventListener('keydown', key, true);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    root.inert = true;
    setTimeout(() => root.remove(), 120);           // it leaves first (style.css, #story)
    if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus();
  }

  // Every way out (Skip, the final button, Escape, close()) comes through here, so onDone runs once.
  function finish() {
    if (ended) return;
    teardown();
    if (typeof onDone === 'function') onDone();
  }

  root.addEventListener('pointerdown', down);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  document.addEventListener('keydown', key, true);
  skip.addEventListener('click', finish);
  action.addEventListener('click', finish);
  next.addEventListener('click', () => go(idx + 1));

  show(0);
  if (!reduce) {
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  skip.focus();

  return { close: finish };
}
