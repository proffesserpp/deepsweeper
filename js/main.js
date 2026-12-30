import { SIZES, makeBoard, createField, act, progress, packOpen, unpackOpen, deduce } from './board.js';
import { SKILLS } from './bots.js';
import { WINS, RESTART, OVER, MAX_PLAYERS, COUNTDOWN, createHost, raceEvents } from './race.js';
import { hostRoom, joinRoom } from './net.js';
import { lock, isVoice } from './seat.js';
import { BOT_NAMES, TIPS, DEPTHS, REACTIONS, SIGHTINGS, awardLine, callout, coachLine } from './content.js';
import { explain } from './coach.js';
import { createRecap, coachCard } from './recap.js';
import { FLAGS, flagImage } from './flags.js';
import { createAudio } from './audio.js';
import { createInput } from './input.js';
import { createLog, sighting } from './log.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const CODE_RE = /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/;
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const load = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const save = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sandboxed: forget it */ } };
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const randomSeed = () => (Math.random() * 2 ** 31) | 0;
const clamp = (v, lo, hi) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
const int = (v, lo, hi) => Math.floor(clamp(v, lo, hi));
const validFlag = (f) => FLAGS.some((x) => x.id === f) ? f : FLAGS[0].id;
const cleanName = (n) => String(n ?? '').trim().slice(0, 12) || 'Player';
const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
const ordinal = (n) => n + (['st', 'nd', 'rd'][n - 1] ?? 'th');
const text = (sel, value) => { const e = $(sel); if (e.textContent !== String(value)) e.textContent = value; };
// restart a CSS animation
const replay = (e, cls) => { e.classList.remove(cls); void e.offsetWidth; e.classList.add(cls); };
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const EASE_OUT = 'cubic-bezier(.16, 1, .3, 1)', SINK = 'cubic-bezier(.5, 0, .9, .4)';
const css = getComputedStyle(document.documentElement), SPRING = css.getPropertyValue('--ease-spring');
// ms, the same as in style.css: until an old screen has left, from the start of a beat to its landing, until the winner's column hits the ground
const GONE = 100, BEAT = 130, HIT = 980;

// A result counts up from 0 once, after `wait`; frame() moves it on. words(n) is what stands there.
const rolls = new Map();
function roll(e, to, words, ms, wait = 0) {
  rolls.delete(e);
  if (to && !calm.matches && !document.hidden) rolls.set(e, { to, words, ms, at: performance.now() + wait });
  e.textContent = words(rolls.has(e) ? 0 : to);
}
function runRolls() {
  for (const [e, r] of rolls) {
    const k = clamp((performance.now() - r.at) / r.ms, 0, 1), line = r.words(Math.round(r.to * (1 - (1 - k) ** 3)));
    if (e.textContent !== line) e.textContent = line;
    if (k === 1 || !e.isConnected) rolls.delete(e);
  }
}

// A counter rolls to its new value, digit by digit from the right; textContent is the value from the first moment. The look: .roll in style.css.
function digits(e, value) {
  const s = String(value), was = e.textContent;
  if (s === was) return;
  const parts = s.match(/[\d:]|[^\d:]+/g) ?? [], old = [...e.children].reverse(), still = calm.matches || !was, unit = /\d/.test(s) ? 'd u' : 'd';
  const spans = parts.map((part, n) => {
    const d = old[parts.length - 1 - n] ?? el('span');
    if (d.textContent === part) return d;
    d.dataset.was = still ? '' : d.textContent;
    d.textContent = part;
    d.className = /[\d:]/.test(part) ? 'd' : unit;
    if (!still) d.animate({ transform: ['translateY(calc(var(--way) * 100%))', 'none'] }, { duration: 320, easing: EASE_OUT }).onfinish = () => { d.dataset.was = ''; };
    return d;
  });
  e.classList.add('roll');
  e.style.setProperty('--way', parseInt(s) < parseInt(was) ? -1 : 1);
  if (spans.length !== e.children.length) e.replaceChildren(...spans);
}

// Whatever change() moves swims from where it was to its new place. Rows are known by who they show, so a rebuilt row is still the same one.
function flip(list, change, race = false) {
  const key = (e) => e.dataset.who ?? e, from = new Map(calm.matches || document.hidden ? [] : list().map((e) => [key(e), e.getBoundingClientRect()]));
  change();
  for (const e of list()) {
    const was = from.get(key(e));
    if (!was) continue;
    for (const a of e.getAnimations()) if (a.id === 'flip') a.cancel();
    const to = e.getBoundingClientRect(), x = was.left - to.left, y = was.top - to.top, up = race && (y > 1 || x > 1);
    if (Math.abs(x) + Math.abs(y) < 1) continue;
    // who overtakes comes up over the others and drops into the gap, who is passed gives way a little later
    e.animate({ transform: [`translate(${x}px, ${y}px)`, 'none'], zIndex: [+up, +up] }, { id: 'flip', duration: 480, delay: race && !up ? 50 : 0, fill: 'backwards', easing: up ? SPRING : EASE_OUT });
    if (race) e.animate({ scale: [1, up ? 1.08 : .97, 1] }, { duration: up ? 420 : 300, easing: 'ease-in-out' });
  }
}

// What is taken away leaves first, faster than it came. What only hides does the same in style.css.
function part(e, how = { opacity: [1, 1, 0], translate: '-64px 0', easing: SINK }, ms = 140) {
  e.inert = true;
  if (calm.matches || document.hidden) return e.remove();
  e.animate(how, ms).onfinish = () => e.remove();
}

// A small jump in answer to a tap, a row of them one after the other.
const hop = (list, high = 8) => { if (!calm.matches) [...list].forEach((e, i) => e.animate({ translate: ['0 0', `0 ${-high}px`, '0 0'] }, { duration: 300, delay: i * 40, easing: 'ease-in-out' })); };

// A flag is one thing: it flies from where it stood (a rect) to where it stands now, and the one there shows when it lands.
// high: so many px above its place it stops and drops. Infinity: it is thrown off the top of the screen and comes down with whatever carries it there.
function fly(from, to, high = 12) {
  fly.img?.remove();
  if (!from?.width || !to || calm.matches || document.hidden) return;
  let x = 0, y = 0; // where it will rest: offsets know nothing of the entrance that is moving it right now
  for (let e = to; e; e = e.offsetParent) { x += e.offsetLeft - (e === to ? 0 : e.scrollLeft); y += e.offsetTop - (e === to ? 0 : e.scrollTop); }
  const w = to.offsetWidth, h = to.offsetHeight, f = fly.img = to.cloneNode(), start = `translate(${from.left + from.width / 2 - x - w / 2}px, ${from.bottom - y - h}px) scale(${from.width / w})`;
  f.removeAttribute('id');
  f.className = 'fly';
  Object.assign(f.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  document.body.append(f);
  const up = high === Infinity;
  f.animate(up ? [{ transform: start, easing: 'cubic-bezier(.2, .6, .5, 1)' }, { transform: `translateY(${-y - h}px)` }] : [
    { transform: start, easing: 'cubic-bezier(.4, 0, .3, 1)' }, { offset: 0.54, transform: `translateY(${-high}px) scale(1.14) rotate(-5deg)`, easing: SINK },
    { offset: 0.74, transform: 'none' }, { offset: 0.82, transform: 'scale(1.1, .88)', easing: 'ease-out' }, { transform: 'none' }], up ? 380 : 480).onfinish = () => f.remove();
  if (!up) to.animate({ opacity: [0, 0] }, 480);
}

const audio = createAudio();
let store;
try { store = localStorage; } catch { store = { getItem: () => null, setItem() {} }; }
const log = createLog(store);
const recap = createRecap();
const canvas = $('#board');
let renderer = null, input = null, broken = null;
let mode = 'menu';            // menu | solo | host | client | daily
let session = null, host = null, attempt = 0, retry = null;
let view = null;              // the latest View, from our own host or the other machine
let L = null;                 // my side of the current race: board, field, clock
let lastRecv = 0, story = null;
let moving = false;           // the host is gone and net.js is finding the next one
const past = new Map();       // race number -> last View of every finished race of this match
let recorder = null, replays = [];
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
// modules the start does not need
const ghostModule = () => import('./ghost.js').catch((e) => { console.error(e); return null; });
const replayModule = () => import('./replay.js').catch((e) => { console.error(e); return null; });
const online = () => mode === 'host' || mode === 'client';
let pointer = { hover: -1, press: -1, cursor: -1 };

/* ---------- depth, sound bed, flow ---------- */

let depth = 1, heat = 0, flow = 0, openAt = 0;
const bed = () => audio.scene({ depth, heat });
function setDepth(level, dive = false) {
  if (level === depth && !dive) return;
  depth = level;
  document.documentElement.dataset.depth = level; // tokens.css: the light of each depth
  renderer?.setDepth(level, { dive });
  bed();
}
function setHeat(h) {
  if (Math.abs(h - heat) < 0.05 && (h || !heat)) return;
  heat = h;
  bed();
}
const depthName = () => `${DEPTHS[depth - 1].name}, ${DEPTHS[depth - 1].metres.toLocaleString('en-US')} m`;

/* ---------- screens, menu views, insets ---------- */

// The board is centred in whatever the visible HUD boxes leave free; each says which edge it covers in --edge.
function measure() {
  const ins = { top: 0, right: 0, bottom: 0, left: 0 };
  for (const e of $$('[data-inset]')) {
    if (e.closest('[hidden]') || !e.getClientRects().length) continue; // a screen on its way out no longer counts
    const css = getComputedStyle(e), edge = css.getPropertyValue('--edge').trim(), fixed = e.classList.contains('screen');
    // offset* ignores the entrance animations' transforms
    const r = { left: e.offsetLeft, top: e.offsetTop, right: e.offsetLeft + e.offsetWidth, bottom: e.offsetTop + e.offsetHeight };
    const covered = { top: r.bottom, left: r.right, right: innerWidth - r.left, bottom: innerHeight - r.top }[edge];
    // --bleed: the outer part of a panel, where it is only water over the board
    if (covered !== undefined) ins[edge] = Math.max(ins[edge], covered - (fixed && edge === 'left' ? parseFloat(css.paddingRight) - 24 : 0));
  }
  // phone menu and lobby: let the demo board run under the sheet so it stays big
  const name = document.body.dataset.screen;
  if (ins.bottom > innerHeight / 2 && (name === 'menu' || name === 'lobby')) { ins.top -= 150; ins.bottom -= 150; }
  const stage = $('#stage').style;
  stage.inset = `${ins.top}px ${ins.right}px ${ins.bottom}px ${ins.left}px`;
  stage.setProperty('--w', `${innerWidth - ins.left - ins.right}px`);
  stage.setProperty('--h', `${innerHeight - ins.top - ins.bottom}px`);
  stage.setProperty('--t', `${ins.top}px`);
  renderer?.resize(ins);
  if (L) paintRivals(true);
}
const sizes = new ResizeObserver(measure);
for (const e of [document.documentElement, ...$$('[data-inset]')]) sizes.observe(e);

// Where the camera is on the one long dive: menu, lobby, race, over, podium.
let place = 'menu';
function scene(name, flag) {
  place = name;
  renderer?.setScene?.(name, { flag: flag ?? rosterFlag() });
}

const LEVEL = { podium: 0, menu: 1, lobby: 2, race: 3 }; // how deep a screen lies: the change moves that way
function setScreen(name) {
  const from = document.body.dataset.screen;
  if (from === name) return;
  // the flag that goes along: mine to the lobby, the champion's to the podium
  const mine = (list) => [...$$(list)].find((e) => e.dataset.who === myId())?.querySelector(':scope > img'), champ = $('#steps .p1');
  const flag = (name === 'lobby' ? (from === 'menu' ? $('#flagList input:checked + img') : from === 'podium' && mine('#steps li')) : name === 'podium' && view.race?.winner === champ.dataset.who && $('#resFlag')) || null;
  const stood = flag?.getBoundingClientRect();
  document.body.dataset.screen = name;
  document.body.style.setProperty('--dir', LEVEL[name] < LEVEL[from] ? -1 : 1);
  if (name !== 'menu') $('.mast h1').classList.remove('first');
  if (name !== 'race') { scene(name); audio.play('glide'); } // a race has its own camera (newRace) and its own dive
  $('#qrDialog').close();
  stopReplays();
  const id = name === 'race' ? 'hud' : name;
  for (const s of $$('.screen')) s.hidden = s.id !== id;
  fly(stood, name === 'lobby' ? mine('#roster li') : champ?.querySelector('img'), name === 'podium' ? Infinity : 12);
  if (!calm.matches) flag?.animate({ opacity: [0, 0] }, 200); // it is on its way already
  document.activeElement?.blur();
  canvas.tabIndex = name === 'race' ? 0 : -1;
  input?.setEnabled(name === 'race');
  if (name !== 'race') { L = null; document.body.classList.remove('watching'); $('#sight').hidden = true; }
  if (name === 'race') mines.length = 0;
  if (name === 'menu' || name === 'lobby') { demo = null; setHeat(0); setDepth(1); }
  if (name === 'podium') setHeat(0);
  if (name === 'race') { story?.close(); canvas.focus({ preventScroll: true }); }
  if (name === 'lobby') { $('#tip').textContent = pick(TIPS); $('#lobbyTitle').focus({ preventScroll: true }); offerStory(); }
  if (name === 'podium') { story?.close(); $('#podium').scrollTop = 0; $('#winTitle').focus({ preventScroll: true }); }
  measure();
}

let menuView = '';
function show(v) {
  const prev = menuView, changed = v !== prev;
  const back = v === 'home' && prev && (changed || document.body.dataset.screen !== 'menu');
  menuView = v;
  if (prev && changed) document.body.style.setProperty('--dir', v === 'home' ? -.3 : 1); // deeper into the menu, and back: a short way, name and flags stand right above
  if (v === 'home') paintDaily();
  const away = [...$$('[data-v]')].filter((e) => !e.dataset.v.split(' ').includes(v));
  // what leaves does so from where it stands, out of the way of what comes
  for (const [e, top, left, width] of away.filter((e) => !e.hidden).map((e) => [e, e.offsetTop, e.offsetLeft, e.offsetWidth])) Object.assign(e.style, { top: `${top}px`, left: `${left}px`, width: `${width}px` });
  for (const e of $$('[data-v]')) {
    e.hidden = away.includes(e);
    if (!e.hidden) Object.assign(e.style, { top: '', left: '', width: '' });
  }
  setScreen('menu');
  // going home hides whatever was focused: land on the button that led away
  if (back) return $({ log: '#bLog', daily: '#bDaily', join: '#bJoin' }[prev] ?? '#bHost').focus({ preventScroll: true });
  if (!changed) return;
  const target = { ghost: '#ghostTitle', log: '#logTitle', daily: '#dailyTitle', join: '#joinForm .primary', error: '#errTitle', busy: '[data-v="busy"] .back' }[v];
  if (target) $(target).focus({ preventScroll: true });
}

function fail(title, message, again) {
  retry = again ?? null;
  $('#errTitle').textContent = title;
  $('#errText').textContent = message;
  $('#bRetry').hidden = !again;
  show('error');
}

function toast(message) {
  const t = $('#toast');
  t.textContent = message;
  t.hidden = false;
  replay(t, 'in');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.hidden = true; }, 2600);
}

/* ---------- identity ---------- */

const nameInput = $('#name');
nameInput.value = (load('sweep-name') ?? pick(BOT_NAMES)).slice(0, 12);
let myFlag = validFlag(load('sweep-flag') ?? pick(FLAGS).id);
const myName = () => cleanName(nameInput.value);
nameInput.addEventListener('input', () => save('sweep-name', nameInput.value));

const badge = (flag, cls) => {
  const img = el('img', cls);
  img.src = flagImage(flag, 96);
  img.alt = '';
  return img;
};

function buildPicker() {
  $('#flagList').replaceChildren(...FLAGS.map((f) => {
    const label = el('label');
    label.title = f.name;
    const radio = el('input');
    Object.assign(radio, { type: 'radio', name: 'flag', value: f.id, checked: f.id === myFlag });
    radio.setAttribute('aria-label', f.name);
    radio.addEventListener('change', () => {
      myFlag = f.id;
      save('sweep-flag', f.id);
      $('#flagName').textContent = f.name;
      hop([radio.nextElementSibling], 12);
      audio.play('click');
    });
    label.append(radio, badge(f.id));
    return label;
  }));
  $('#flagName').textContent = FLAGS.find((f) => f.id === myFlag).name;
}

/* ---------- my seat: what brings this tab back to the same place in the room ---------- */

const newSeat = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => (b % 36).toString(36)).join('');
const isSecret = (k) => /^[a-z0-9]{16,32}$/.test(k);
function readSeat() {
  try {
    const k = JSON.parse(sessionStorage.getItem('sweep-seat'));
    if (isSecret(k.seat) && CODE_RE.test(k.code)) return { ...k, old: Array.isArray(k.old) ? k.old.filter(isSecret).slice(0, 2) : [] };
  } catch { /* none, or blocked */ }
  return { code: '', seat: newSeat(), old: [] };
}
let keep = readSeat();
// true: coming back after a refresh, until the host's View has me in it. 'moved': the same, but not news.
let back = false;
let backAt = 0;     // when that connection opened
function saveSeat() {
  if (!online()) return;
  Object.assign(keep, { name: myName(), flag: myFlag });
  try { sessionStorage.setItem('sweep-seat', JSON.stringify(keep)); } catch { /* sandboxed */ }
}
function forgetSeat() {
  keep = { code: '', seat: newSeat(), old: [] };
  try { sessionStorage.removeItem('sweep-seat'); } catch { /* sandboxed */ }
}
// A connection with a new id gets a new secret; the old ones open my old seat until the host has moved me.
function holdSeat(s) {
  if (keep.code === s.code && keep.id && keep.id !== s.myId) {
    keep.old = [keep.seat, ...keep.old].slice(0, 2);
    keep.seat = newSeat();
  }
  Object.assign(keep, { code: s.code, id: s.myId });
  saveSeat();
}
if (keep.code) { nameInput.value = cleanName(keep.name); myFlag = validFlag(keep.flag); }

/* ---------- renderer and input (three.js loads after the menu has painted) ---------- */

const rendererReady = import('./render.js').then(({ createRenderer }) => {
  try {
    renderer = createRenderer(canvas);
  } catch (e) {
    console.error(e);
    broken = ['No 3D here', 'This browser could not start WebGL. Turn on hardware acceleration, or try another browser.'];
    return;
  }
  input = createInput(canvas, {
    zoom: (factor, x, y) => renderer.zoomBy(factor, x, y),
    pan: (dx, dy) => renderer.panBy(dx, dy),
    zoomed: () => renderer.zoom() > 1.001,
    pick: (x, y) => renderer.pick(x, y),
    move: (i, dx, dy) => renderer.move(i, dx, dy),
    act: play,
    view(v) {
      const moved = v.cursor !== pointer.cursor;
      pointer = { hover: v.hover ?? -1, press: v.press ?? -1, cursor: v.cursor ?? -1 };
      if (moved) announce();
    },
  });
  renderer.setDepth(depth, { dive: false });
  scene(place);
  input.setEnabled(document.body.dataset.screen === 'race');
  document.body.classList.add('ready');
  if (L?.field) renderer.setBoard(L.board, L.field, { flag: rosterFlag(), rise: true });
  if (L) L.watch = null;
  measure();
}, (e) => {
  console.error(e);
  broken = ['The board did not load', 'Check your connection, then reload the page.'];
}).finally(() => { $('#sceneNote').hidden = true; });

// What the keyboard cursor is on, in screen rows and columns (the board may be turned).
function announce(prefix = '') {
  const i = pointer.cursor;
  if (!L?.field || !renderer || i < 0) return;
  // steps to the left and top edge; rectOf is no use here, a sunk cell is partly hidden
  const steps = (dx, dy) => { let n = 1, c = i; for (let to; (to = renderer.move(c, dx, dy)) !== c; c = to) n++; return n; };
  const col = steps(-1, 0), row = steps(0, -1);
  const what = L.field.open[i] ? (L.board.nums[i] || 'empty') : L.field.flags[i] ? 'flag' : 'closed';
  $('#live').textContent = `${prefix}Row ${row}, column ${col}: ${what}`;
}

/* ---------- my board ---------- */

function setMode(m) {
  input?.setMode(m);
  $('#mOpen').setAttribute('aria-pressed', String(m === 'open'));
  $('#mFlag').setAttribute('aria-pressed', String(m === 'flag'));
}

// The roster may hand out another flag than the one I picked, when somebody had it first.
const rosterFlag = () => view?.roster.find((p) => p.id === myId())?.flag ?? myFlag;
let toldFlag = '';

function newAttempt(k, board) {
  L.k = k;
  L.board = board ?? makeBoard(view.size, L.seed, k);
  L.field = createField(L.board);
  L.boomAt = 0;
  L.next = null;
  setMode('open');
  // a tap begun on the old board must not land on this one
  if (document.body.dataset.screen === 'race') { input?.setEnabled(false); input?.setEnabled(true); }
  renderer?.setBoard(L.board, L.field, { flag: rosterFlag(), rise: true });
  updateMine();
}

function newRace(v) {
  const r = v.race;
  const mine = r.runners.some((x) => x.id === myId());
  L = { n: r.n, seed: r.seed, k: 1, board: null, field: null, goAt: 0, ms: 0, boomAt: 0, next: null, phase: '', count: 0, cards: new Map(), blank: { ...SIZES[v.size], mines: new Uint8Array(SIZES[v.size].w * SIZES[v.size].h) } };
  document.body.classList.toggle('watching', !mine);
  if (!mine && $('#mode').contains(document.activeElement)) canvas.focus({ preventScroll: true });
  $('#result').hidden = true;
  scene('race');
  $('#callout').hidden = true;
  const me = r.runners.find((x) => x.id === myId());
  if (!me) text('#mines', SIZES[v.size].mines);
  else if (mode !== 'daily' && mode !== 'solo' && (back || r.phase !== 'countdown')) resume(v, me);
  else newAttempt(mode === 'daily' ? daily.tries + 1 : 1);
  L.sight = mode === 'daily' ? null : sighting(r.seed);
  // too late to share the moment
  if (r.phase !== 'countdown' && r.phase !== 'go' || r.phase === 'go' && r.t > (L.sight + 5) * 1000) L.sight = null;
  $('#sight').hidden = true;
  $('#watchNote').hidden = mine;
  // while the board is dealt, before every race until I have flagged once; at Go nothing may lie over a tile
  $('#keys').hidden = !mine || r.phase !== 'countdown' || !!load('sweep-keys') || !matchMedia('(pointer: fine)').matches;
  big('');
  buildRivals(v);
  $('#mySay').dataset.who = myId();
  flow = 0;
  recap.reset();
  setHeat(0);
  setDepth(Math.min(r.dive || 1, DEPTHS.length), r.phase === 'countdown');
  if (r.phase === 'countdown') {
    audio.play('dive');
    // after the dive, so the two do not cover each other
    if (mode === 'daily' && daily.ghost) setTimeout(() => audio.play('ghost'), 500);
  }
  stopReplays();
  if (mode !== 'daily' && !recorder) replayModule().then((m) => { recorder ??= m?.createRecorder() ?? null; });
  measure();
}

// My board again, from what the host last saw plus what this tab remembers.
function resume(v, me) {
  const r = v.race, saved = keep.seed === L.seed ? keep : null;
  // never backwards: a boom the host had not heard of yet still counts
  const k = Math.max(me.k, saved?.k ?? 1), flags = saved?.k === k && Array.isArray(saved.flags) ? saved.flags : [];
  newAttempt(k);
  const { board, field } = L;
  const open = k === me.k ? unpackOpen(me.open, board) : null;
  if (open) {
    field.open.set(open);
    field.left = board.safe - open.reduce((a, b) => a + b, 0);
  }
  for (const i of flags) if (Number.isInteger(i) && i >= 0 && i < field.open.length && !field.open[i]) field.flags[i] = 1;
  L.ms = me.ms;
  if (r.phase !== 'countdown') {
    // the View's clock stops meaning race time once the race is over
    L.goAt = performance.now() - (r.phase === 'go' ? r.t : 0);
    L.shown = me.ms;
    L.phase = r.phase === 'go' ? 'go' : '';
  }
  renderer?.setBoard(board, field, { flag: rosterFlag(), rise: true });
  updateMine();
}

// What the hand feels. Nothing when the sound is off or motion is unwelcome.
const buzz = (pattern) => { if (!muted && !calm.matches) navigator.vibrate?.(pattern); };

function play(type, i) {
  if (!L?.field || view?.race?.phase !== 'go' || L.boomAt || L.ms) return;
  const chord = L.field.open[i];
  const events = act(L.board, L.field, type, i);
  for (const ev of events) {
    // the clear that wins the match is the bigger one
    renderer?.onEvent(ev.type === 'clear' ? { ...ev, big: view.roster.find((p) => p.id === myId())?.wins === WINS - 1 } : ev, L.field);
    if (ev.type === 'open') {
      const now = performance.now();
      if (mode === 'daily') daily.tape?.open(L.k, ev.cells, Math.round(now - L.goAt));
      if (now - openAt < 2000) flow = Math.min(1, flow + 0.12);
      openAt = now;
      audio.play('open', Math.min(1, ev.cells.length / 30), flow);
      if (ev.cells.length > 9) buzz(12); else if (chord) buzz(10);
    }
    else if (ev.type === 'flag') { audio.play(ev.on ? 'flag' : 'unflag'); buzz(8); save('sweep-keys', '1'); }
    else if (ev.type === 'nope') audio.play('nope');
    else if (ev.type === 'boom') {
      audio.play('boom');
      noteBoom(ev.i);
      flow = 0;
      buzz([30, 40, 60]);
      L.boomAt = performance.now() + RESTART;
      // written down now, so a refresh cannot undo the boom
      Object.assign(keep, { seed: L.seed, k: L.k + 1, flags: [] });
      saveSeat();
      big('Boom', 'boom', 0, `Attempt ${L.k + 1} coming up`);
      $('#live').textContent = 'Boom. You hit a mine. A new board is on the way.';
      // build the next board while the old one is still flying apart
      const race = L, k = L.k + 1;
      setTimeout(() => { if (L === race && L.boomAt) L.next = makeBoard(view.size, L.seed, k); }, 50);
    } else if (ev.type === 'clear') {
      L.ms = Math.max(1, Math.round(performance.now() - L.goAt));
      audio.play('clear');
      buzz([12, 70, 12, 70, 26]);
      let best = false;
      if (mode === 'daily') finishDaily();
      else {
        const had = log.best(view.size);
        best = log.cleared(view.size, L.ms) && !!had;
        if (best) audio.play('best');
      }
      cleared(i, best);
    }
  }
  updateMine();
  if (i === pointer.cursor && !L.boomAt && !L.ms) announce();
}

function updateMine() {
  if (!L?.field) return;
  const left = SIZES[view.size].mines - L.field.flags.reduce((a, b) => a + b, 0);
  digits($('#mines'), left);
  if (Number($('#tries').textContent) !== L.k) { digits($('#tries'), L.k); if (L.k > 1) replay($('#tries'), 'bump'); else $('#tries').classList.remove('bump'); }
  const bar = $('#mine-progress i'), done = L.ms ? 1 : progress(L.board, L.field.open);
  bar.style.transform = `translateX(${(done - 1) * 100}%)`;
  if (done > L.done) replay(bar, 'push');
  bar.parentElement.classList.toggle('hot', done >= 0.9 && done < 1);
  L.done = done;
  if (online() && !L.boomAt) {
    Object.assign(keep, { seed: L.seed, k: L.k, flags: [...L.field.flags.keys()].filter((i) => L.field.flags[i]) });
    saveSeat();
  }
}

const report = () => ({
  name: myName(), flag: myFlag, say: mySay, lock: lock(keep.seat), voice: voice?.id, ...(keep.old.length && { keys: keep.old }),
  n: L?.field ? L.n : 0, k: L?.k ?? 1, open: L?.field ? packOpen(L.field.open) : '', ms: L?.ms ?? 0,
});

const wide = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().width; }; // the letters, not the box
function big(message, cls = '', ms = 0, sub = '') {
  const b = $('#big');
  // a beat of the countdown is knocked away by the next one: it keeps its look and its place until it is hit
  const old = b.hidden || !b.classList.contains('count') || calm.matches ? [] : [...b.children].filter((e) => !e.inert && (e.tagName === 'SPAN' || !sub)).map((e) => {
    const { font, color, letterSpacing } = getComputedStyle(e);
    return [e, e.getBoundingClientRect(), { font, color, letterSpacing }, wide(e)];
  });
  clearTimeout(big.t);
  b.hidden = !message;
  if (!message) return; // the old word stands there while it leaves
  const word = el('span', '', message);
  b.replaceChildren(word, ...(sub ? [el('small', '', sub)] : []));
  b.className = cls;
  const at = b.getBoundingClientRect(), far = (cls === 'go' ? 1.5 : 1.15) * parseFloat(getComputedStyle(word).fontSize), reach = wide(word); // far: where @keyframes strike and slam start
  replay(b, 'in');
  for (const [e, r, look, width] of old) {
    Object.assign(e.style, look, { left: `${r.left - at.left}px`, top: `${r.top - at.top}px`, width: `${r.width}px` });
    e.className = 'out';
    b.append(e);
    // hit when the new one touches it, then pushed along until that one stops, and on from there
    const gap = Math.min(far, (reach + width) / 2), end = BEAT + 40;
    if (e.tagName === 'SPAN') part(e, [{ transform: 'none' }, { offset: (1 - gap / far) * BEAT / end, transform: 'none' }, { offset: 0.66, opacity: 1 }, { offset: BEAT / end, transform: `translate(${-gap}px, .03em) rotate(-11deg)` }, { opacity: 0, transform: `translate(${-gap * 1.25}px, .05em) rotate(-15deg)` }], end);
    else part(e, { opacity: [1, 1, 0], translate: '0 40px', easing: SINK }, 120);
  }
  if (ms) big.t = setTimeout(() => { b.hidden = true; }, ms);
}

// What a word sets off when it lands.
const land = (ms, fn) => { const race = L; if (calm.matches) fn(); else setTimeout(() => { if (L === race) fn(); }, ms); };

// The word, letter by letter as one reads it, then my time and my place among who is through.
function cleared(last, best) {
  const word = 'Cleared', facts = [[best ? 'New best' : 'Time', clock(L.ms)]];
  if (mode !== 'daily') facts.push(['Place', ordinal(1 + view.race.runners.filter((r) => r.id !== myId() && r.ms).length)]);
  big(word, 'clear', 0, ' ');
  const [top, sub] = $('#big').children, tile = renderer?.rectOf(last);
  L.last = tile && new DOMRect(tile.x, tile.y, tile.w, tile.h); // should I win, my flag comes from here
  top.setAttribute('aria-hidden', 'true'); // #live says it in one word
  top.replaceChildren(...[...word].map((ch, n) => {
    const letter = el('i', '', ch);
    letter.style.setProperty('--n', n);
    return letter;
  }));
  sub.replaceChildren(...facts.map(([label, value]) => {
    const fact = el('span', '', label), b = el('b');
    digits(b, value);
    fact.append(b);
    return fact;
  }));
  $('#live').textContent = `Cleared in ${clock(L.ms)}${best ? ', new best' : ''}`;
}

function say(line) {
  const c = $('#callout');
  c.textContent = line;
  c.hidden = false;
  replay(c, 'in');
  clearTimeout(say.t);
  say.t = setTimeout(() => { c.hidden = true; }, 2600);
}


/* ---------- what gave the mine away ---------- */

const mines = []; // every mine I hit this match, newest last
let mineAt = 0;

// Right at the boom, with copies: a new board replaces these within RESTART ms.
function noteBoom(i) {
  L.lesson = null;
  const board = L.board, field = { ...L.field, open: L.field.open.slice(), flags: L.field.flags.slice() };
  try {
    const proof = explain(board, field, i);
    L.lesson = { board, field, i, explain: proof, line: coachLine(proof), race: view.race.dive || view.race.n };
    mines.push(L.lesson);
  } catch (e) { console.error(e); }
}

function drawLesson(box, lesson) {
  box.replaceChildren();
  if (lesson) coachCard(box, lesson);
}

function showMine(n) {
  mineAt = (n + mines.length) % mines.length;
  text('#mineNo', `Mine ${mineAt + 1} of ${mines.length}, race ${mines[mineAt].race}`);
  drawLesson($('#mineCard'), mines[mineAt]);
}

/* ---------- rivals ---------- */

const CELL_OPEN = css.getPropertyValue('--clear').trim(), CELL_SHUT = css.getPropertyValue('--stroke').trim();

function buildRivals(v) {
  L.cards = new Map(v.race.runners.filter((r) => r.id !== myId()).map((r, i) => {
    const p = v.roster.find((x) => x.id === r.id) ?? { name: 'Player', flag: FLAGS[0].id, wins: 0 };
    const li = el('li', 'new'), map = el('canvas'), who = el('span', 'nm'), pct = el('span', 'pct'), pips = el('span', 'pips');
    who.append(badge(p.flag), el('b', '', p.name));
    for (let i = 0; i < WINS; i++) pips.append(el('i'));
    pips.setAttribute('aria-hidden', 'true');
    map.setAttribute('aria-hidden', 'true');
    li.append(map, who, pct, pips);
    li.dataset.who = r.id;
    li.style.setProperty('--i', i);
    li.addEventListener('animationend', (e) => { if (e.target === li) li.classList.remove('new', 'push'); }); // or it would surface again after a boom
    if (document.body.classList.contains('watching')) {
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      li.setAttribute('aria-label', `Watch ${p.name}`);
      const choose = () => { L.pick = r.id; watch(view); };
      li.addEventListener('click', choose);
      li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
    }
    return [r.id, { li, map, pct, pips, open: null, k: 1, at: 0 }];
  }));
  $('#rivals').replaceChildren(...[...L.cards.values()].map((c) => c.li));
}

// One 4px square per tile, lit when open: how much is lit is how close they are.
function paint(card, packed, force) {
  const turned = innerWidth > innerHeight;
  if (!force && card.open === packed) return;
  card.open = packed;
  const open = packed && unpackOpen(packed, L.blank);
  const { w, h } = L.blank, cw = (turned ? h : w) * 4, ch = (turned ? w : h) * 4;
  if (card.map.width !== cw || card.map.height !== ch) { card.map.width = cw; card.map.height = ch; }
  const g = card.map.getContext('2d');
  g.clearRect(0, 0, cw, ch);
  for (let i = 0; i < w * h; i++) {
    const x = i % w, y = (i / w) | 0;
    g.fillStyle = open && open[i] ? CELL_OPEN : CELL_SHUT;
    g.fillRect((turned ? y : x) * 4, (turned ? x : y) * 4, 3, 3);
  }
}
function paintRivals(force) { for (const c of L.cards.values()) paint(c, c.open, force); }

function updateRivals(v) {
  const runners = v.race.runners;
  // somebody came back under a new id (or I did): the cards follow
  const others = runners.filter((r) => r.id !== myId());
  if (others.length !== L.cards.size || !others.every((r) => L.cards.has(r.id))) { buildRivals(v); L.watch = null; }
  const score = (r) => r.ms ? 1e9 - r.ms : r.pct;
  const order = runners.filter((r) => !r.gone).sort((a, b) => score(b) - score(a));
  const me = runners.find((r) => r.id === myId());
  if (me) {
    // my own numbers are fresher than the referee's
    const mine = L.ms ? 1e9 - L.ms : Math.floor(progress(L.board, L.field.open) * 100);
    const at = 1 + order.filter((r) => r.id !== me.id && score(r) > mine).length, was = L.place;
    digits($('#place'), ordinal(at));
    if (was && was !== at) { $('#place').classList.remove('gain', 'loss'); replay($('#place'), at < was ? 'gain' : 'loss'); }
    L.place = at;
  } else { text('#place', '-'); watch(v); }
  reorder(runners, order);
  const front = order.find((r) => r.id !== myId()); // the one to beat
  for (const r of runners) {
    const c = L.cards.get(r.id);
    if (!c) continue;
    paint(c, r.open);
    const who = v.roster.find((x) => x.id === r.id);
    const label = who?.away ? 'Away' : r.gone ? 'Left' : r.ms ? 'Done' : `${r.pct}%`;
    const hot = !r.gone && !r.ms && r.pct >= 90 && v.race.phase === 'go', jump = r.pct - (c.p ?? r.pct);
    digits(c.pct, label);
    if (c.p !== r.pct) c.li.style.setProperty('--p', (c.p = r.pct) / 100);
    if (jump > 7 && !hot && v.race.phase === 'go') replay(c.li, 'push'); // only a big opening, or the panel would never rest
    c.li.classList.toggle('lead', front === r && r.pct > 10);
    c.li.classList.toggle('hot', hot);
    c.li.classList.toggle('gone', r.gone);
    if (r.k > c.k) { replay(c.li, 'boom'); setTimeout(() => c.li.classList.remove('boom'), 700); }
    c.k = r.k;
    c.li.classList.toggle('away', !!who?.away);
    const wins = who?.wins ?? 0;
    [...c.pips.children].forEach((pip, i) => pip.classList.toggle('won', i < wins));
  }
}

// The cards stand in race order. When it changes they swim to their new places from wherever they are.
function reorder(runners, order) {
  const cards = [];
  for (const r of runners) { const c = L.cards.get(r.id); if (c) cards.push([c, order.indexOf(r) + 1 || MAX_PLAYERS + 1]); }
  if (cards.every(([c, at]) => c.at === at)) return;
  const line = () => { for (const [c, at] of cards) c.li.style.order = c.at = at; };
  if (cards.some(([c]) => !c.at)) line();
  else flip(() => cards.map(([c]) => c.li), line, true);
}

// Not in this race: show one rival's real board, the leader's unless I tapped somebody.
function watch(v) {
  if (!renderer) return;
  const running = v.race.runners.filter((r) => !r.gone);
  const score = (r) => r.ms ? 1e9 - r.ms : r.pct;
  const lead = running.reduce((a, b) => !a || score(b) > score(a) ? b : a, null);
  const now = running.find((r) => r.id === L.watch?.id);
  // stay put until somebody is clearly ahead, or the boards would flip back and forth
  const r = running.find((x) => x.id === L.pick) ?? (now && score(lead) - score(now) <= 5 ? now : lead);
  if (!r) return;
  let w = L.watch;
  if (!w || w.id !== r.id || w.k !== r.k) {
    const board = makeBoard(v.size, L.seed, r.k), field = createField(board);
    const open = unpackOpen(r.open, board);
    if (open) field.open.set(open);
    w = L.watch = { id: r.id, k: r.k, board, field, packed: r.open };
    renderer.setBoard(board, field, { flag: v.roster.find((p) => p.id === r.id)?.flag ?? FLAGS[0].id, rise: true });
    for (const [id, c] of L.cards) c.li.classList.toggle('watched', id === r.id);
  } else if (r.open !== w.packed) {
    const open = unpackOpen(r.open, w.board);
    if (!open) return;
    const cells = [];
    open.forEach((o, i) => { if (o && !w.field.open[i]) cells.push({ i, d: 0 }); });
    w.packed = r.open;
    w.field.open.set(open);
    w.field.left = Math.max(0, w.field.left - cells.length);
    if (cells.length) renderer.onEvent({ type: 'open', from: cells[0].i, cells }, w.field);
  }
  text('#watchNote', `Watching ${nameOf(r.id)}. You're in the next one.`);
  $('#watchNote').hidden = v.race.phase === 'over';
}

/* ---------- result and podium ---------- */

const nameOf = (id) => view.roster.find((p) => p.id === id)?.name ?? 'Someone';

function showResult(v) {
  const r = v.race, w = r.runners.find((x) => x.id === r.winner);
  if (!w) return;
  const me = r.runners.find((x) => x.id === myId()), won = w.id === myId();
  const second = r.runners.find((x) => x.place === 2);
  let line = w.ms ? `${won ? 'You' : nameOf(w.id)} cleared it in ${clock(w.ms)}.` : '';
  if (won && second) line += second.ms ? ` ${nameOf(second.id)} was ${secs(second.ms - w.ms)} behind.` : ` ${nameOf(second.id)} was only at ${second.pct}%.`;
  else if (me && !won) line += me.ms ? ` You were ${secs(me.ms - w.ms)} behind.` : ` You were at ${me.pct}%.`;
  const flag = v.roster.find((p) => p.id === w.id)?.flag ?? FLAGS[0].id;
  scene('over', flag);
  $('#resFlag').src = flagImage(flag, 192);
  $('#resTitle').textContent = won ? 'You take the race' : `${nameOf(w.id)} takes the race`;
  $('#resText').textContent = line.trim();
  $('#live').textContent = `${$('#resTitle').textContent}. ${line}`;
  // the winner's flag comes from their card, mine from the last tile I opened
  const race = L, from = won ? L.last : L.cards.get(w.id)?.li.querySelector('.nm img').getBoundingClientRect();
  const show = () => {
    if (L !== race) return;
    $('#result').hidden = false;
    $('#resTime').textContent = '';
    if (w.ms) roll($('#resTime'), w.ms, clock, 700);
    $('#resChart').replaceChildren();
    drawLesson($('#resCoach'), L.lesson); // before the chart, which is taller without one
    const chart = () => recap.chart($('#resChart'), { roster: v.roster, me: myId() });
    chart();
    replayResult(w.id, flag);
    chart(); // again, at the width the replay has left it
    fly(from, $('#resFlag'), 110); // last, now the card has its height; over its edge, so it crosses no word
  };
  // the word goes first, the card takes its place
  const word = !$('#big').hidden && !calm.matches;
  big('');
  if (word) setTimeout(show, GONE + 20); else show();
}

/* ---------- the winning run, played back ---------- */

function stopReplays() {
  for (const r of replays) r.stop();
  replays = [];
  $('#resReplay').hidden = true;
}

async function playInto(box, run, still = calm.matches) {
  const m = await replayModule();
  if (!m || box.hidden) return;
  replays.push(m.playRun(box.querySelector('canvas'), run, { still }));
}

// On the podium it lies there finished until somebody asks for it.
function podiumRun(run, still) {
  stopReplays();
  const box = $('#runView'), flag = view.roster.find((p) => p.id === view.race.winner)?.flag ?? FLAGS[0].id;
  box.querySelector('canvas').style.aspectRatio = `${SIZES[run.size].w} / ${SIZES[run.size].h}`;
  box.querySelector('img').src = flagImage(flag, 96);
  playInto(box, { ...run, flag }, still);
}

// Only where it pushes nothing off the card: the replay goes before the chart does.
function replayResult(id, flag) {
  stopReplays();
  const run = recorder?.run(id), box = $('#resReplay'), card = $('#result'), last = $('#resNext');
  if (!run) return;
  Object.assign(box.querySelector('canvas').style, { height: '', aspectRatio: `${SIZES[run.size].w} / ${SIZES[run.size].h}` }); // its true height before the check below
  box.querySelector('img').src = flagImage(flag, 96);
  box.hidden = false;
  // not scrollHeight: that counts the entrance animation too
  if (last.offsetTop + last.offsetHeight > card.clientHeight + 1) box.hidden = true;
  else playInto(box, { ...run, flag });
}

let podiumKey = '';
function showPodium(v, entering) {
  const run = recorder?.run(v.race?.winner);
  $('#bRun').hidden = $('#runView').hidden = !run;
  if (entering && run) podiumRun(run, true);
  const key = JSON.stringify([mode, v.roster.map((p) => [p.id, p.name, p.flag, p.wins, p.away]), v.awards]);
  if (!entering && key === podiumKey) return;
  podiumKey = key;
  const awards = new Map((v.awards ?? []).map(([id, kind, value]) => [id, awardLine(kind, value)]));
  const ranked = v.roster.slice().sort((a, b) => b.wins - a.wins);
  const champ = ranked[0];
  const wins = (p) => p.wins === 1 ? 'win' : 'wins';
  $('#winTitle').textContent = champ.id === myId() ? 'You take the match' : `${champ.name} takes the match`;
  $('#steps').replaceChildren(...ranked.slice(0, 3).map((p, i) => {
    const li = el('li', `p${i + 1}`), step = el('div'), won = el('span', 'won'), n = el('span', '', p.wins);
    li.style.setProperty('--i', 2 - i);
    li.dataset.who = p.id;
    won.append(n, el('small', '', wins(p)));
    step.append(won);
    if (entering) roll(n, p.wins, String, i ? 300 : 420, i ? GONE + 150 + (2 - i) * 200 : HIT);
    li.classList.toggle('away', !!p.away);
    li.append(badge(p.flag), el('b', '', p.name));
    if (p.away) li.append(el('small', 'aw-l', 'Away'));
    const a = awards.get(p.id);
    if (a) step.append(el('small', 'aw-t', a.title), el('small', 'aw-l', a.line)); // cut into the front of the stone
    li.append(step);
    return li;
  }));
  $('#steps').classList.toggle('set', !entering); // they rise once, not each time somebody leaves
  $('#rest').replaceChildren(...ranked.slice(3).map((p) => {
    const li = el('li', p.away ? 'away' : '', `${p.name}, ${p.wins} ${wins(p)}${p.away ? ', away' : ''}`), a = awards.get(p.id);
    li.prepend(badge(p.flag));
    if (a) { li.append(el('small', '', a.title)); li.lastChild.append(el('span', '', `. ${a.line}`)); } // a full room shows only the title
    li.dataset.who = p.id;
    return li;
  }));
  const boss = mode !== 'client';
  $('#bRematch').hidden = $('#bToLobby').hidden = !boss;
  $('#resWait').hidden = boss;
  $('#pdMines').hidden = !mines.length;
  if (entering && mines.length) showMine(mines.length - 1);
}

/* ---------- lobby ---------- */

let rosterKey = '';
function renderLobby(v) {
  const boss = mode !== 'client', online = mode !== 'solo';
  const best = log.best(v.size);
  const key = JSON.stringify([mode, v.size, best, v.roster.map((p) => [p.id, p.name, p.flag, p.bot, p.away, !!p.voice])]);
  if (key === rosterKey) return;
  rosterKey = key;
  text('#best', best ? `Your best on ${v.size}: ${clock(best)}` : '');
  $('.invite').hidden = !online;
  if (online && session) {
    if ($('#bigCode').textContent !== session.code) {
      $('#bigCode').replaceChildren(...[...session.code].map((ch, i) => {
        const s = el('span', '', ch);
        s.style.setProperty('--i', i);
        return s;
      }));
    }
    $('#bCopy').textContent = window.claude?.use ? 'Copy room code' : 'Copy invite link';
    $('#bInvite').hidden = !canShare() || !!window.claude; // inside Claude the link would not work
    $('#bQr').hidden = !!window.claude;
  }
  $('#count').textContent = `Racers, ${v.roster.length} of ${MAX_PLAYERS}`;
  const focused = document.activeElement?.dataset?.bot;
  // only who is new comes swimming in, who left drifts off from where they sat, and the rest closes up or makes room
  const here = new Map(document.body.dataset.screen !== 'lobby' ? [] : [...$$('#roster li:not([inert])')].map((li) => [li.dataset.who, li]));
  const left = [...here.values()].filter((li) => !v.roster.some((p) => p.id === li.dataset.who)).map((li) => [li, li.offsetTop]);
  const rows = v.roster.map((p, i) => {
    const li = el('li'), who = el('span', 'who'), you = p.id === myId();
    li.dataset.who = p.id;
    li.classList.toggle('new', !here.has(p.id));
    li.style.setProperty('--i', here.size ? 0 : i + 5); // the first ones after the screen they stand on
    const role = p.bot !== null ? 'Bot' : online && i === 0 ? (you ? 'You, hosting' : 'Host') : you ? 'You' : 'Friend';
    li.classList.toggle('away', !!p.away);
    who.append(el('b', '', p.name), el('small', '', p.away ? 'Away' : p.voice ? `${role}, in voice` : role));
    li.append(badge(p.flag), who);
    if (p.bot !== null && !boss) li.append(el('small', '', SKILLS[p.bot]));
    if (p.bot !== null && boss) {
      const skill = el('button', 'btn'), word = el('span', '', here.get(p.id)?.querySelector('[data-bot]')?.textContent ?? SKILLS[p.bot]);
      digits(word, SKILLS[p.bot]);
      skill.append(word);
      skill.dataset.bot = p.id;
      skill.setAttribute('aria-label', `${p.name} plays ${SKILLS[p.bot]}. Change skill`);
      skill.addEventListener('click', () => { host.cycleBot(p.id); sync(); });
      const x = el('button', 'btn x', '×');
      x.setAttribute('aria-label', `Remove bot ${p.name}`);
      x.addEventListener('click', () => { host.removeBot(p.id); sync(); $('#bAddBot').focus(); });
      li.append(skill, x);
    }
    return li;
  });
  flip(() => [...$$('#roster li:not([inert])')], () => {
    $('#roster').replaceChildren(...rows);
    if (here.size) rows.filter((li) => li.classList.contains('new')).at(-1)?.scrollIntoView({ block: 'nearest' }); // a full room scrolls inside its list
  });
  $('#bAddBot').hidden = !boss || v.roster.length >= MAX_PLAYERS;
  for (const [li, top] of left) {
    li.classList.remove('new');
    delete li.dataset.who;
    Object.assign(li.style, { position: 'absolute', zIndex: -1, top: `${top}px`, width: '100%' });
    $('#roster').append(li);
    part(li);
  }
  if (focused) $(`[data-bot="${focused}"]`)?.focus();
  for (const r of $$('#sizes input')) { r.checked = r.value === v.size; r.disabled = !boss; }
  $('#bStart').hidden = !boss;
  const alone = v.roster.filter((p) => !p.away).length < 2;
  $('#bStart').disabled = alone;
  $('#bStart').textContent = alone ? 'Add a bot, or wait for friends' : 'Start the race';
  $('#waiting').hidden = boss;
}

/* ---------- daily dive: one board a day, alone, against the clock ---------- */

// date, number, seed, tries, base (ms already spent), from (countdown start), off (the record), tape, ghost, own
let daily = null;

// The daily is a race of one, or of two with a ghost, so it goes through the same View handler as every other race.
function dailyView(now) {
  const left = COUNTDOWN - (now - daily.from), go = left <= 0;
  const roster = [{ id: myId(), name: myName(), flag: myFlag, bot: null, wins: 0 }];
  const runners = [{ id: myId(), k: L?.k ?? 1, open: '', pct: 0, ms: 0, place: 0, gone: false }];
  const g = daily.ghost;
  if (g) {
    roster.push({ id: 'ghost', name: daily.own ? 'Your ghost' : g.name, flag: g.flag, bot: null, wins: 0 });
    const run = g.at(go && L?.goAt ? now - L.goAt : 0);
    runners.push({ id: 'ghost', k: run.k, open: run.open, pct: run.pct, ms: run.ms, place: 0, gone: false });
  }
  return {
    v: 1, screen: 'race', size: 'medium', roster,
    race: { n: 1, dive: daily.dive, seed: daily.seed, phase: go ? 'go' : 'countdown', t: go ? -left : left, winner: null, runners },
  };
}

// Saved while playing, so leaving or reloading mid-board costs that try and the clock stands still.
function saveDive(done = false) {
  if (mode !== 'daily' || !L?.goAt || daily.off) return;
  log.saveDaily(daily.date, { tries: L.k, ms: Math.round(L.ms || performance.now() - L.goAt), done });
}

// dare: { date, ghost, own } to race a ghost. Without one: today's board.
async function startDaily(dare) {
  const date = dare?.date ?? new Date();
  if (!dare && log.daily(date).done) { showDaily(date); return; }
  const mine = ++attempt;
  if (!renderer) { $('#busyText').textContent = 'Raising the board…'; show('busy'); }
  const [mod] = await Promise.all([ghostModule(), rendererReady]);
  if (mine !== attempt) return;
  if (broken) return fail(...broken);
  const info = log.daily(date);
  // only today's board, not done yet, counts
  const off = info.done || info.key !== log.daily(new Date()).key;
  mode = 'daily';
  daily = { date, number: info.number, seed: info.seed, dive: info.dive, off, tries: off ? 0 : info.tries, base: off ? 0 : info.ms,
    from: performance.now(), tape: mod?.createTape(info.seed), ghost: dare?.ghost ?? null, own: dare?.own === true };
  document.body.classList.add('daily');
  document.body.classList.toggle('haunted', !!daily.ghost);
  onView(dailyView(performance.now()));
}

function finishDaily() {
  saveDive(true);
  const race = L, { date, number, off, ghost, own, tape } = daily, ms = L.ms;
  const made = tape?.text({ day: number, name: myName(), flag: myFlag, ms }) ?? null;
  if (made) log.saveGhost(date, made);
  let verdict = '';
  if (ghost) {
    const whole = (t) => Math.floor(t / 1000) * 1000; // the margin has to add up with the times on screen
    const d = Math.abs(ghost.ms - ms), by = d < 1000 ? secs(d) : clock(Math.abs(whole(ghost.ms) - whole(ms))), who = own ? 'your ghost' : ghost.name;
    verdict = d < 50 ? `Dead heat with ${who}.` : ms < ghost.ms ? `You beat ${who} by ${by}.` : `${own ? 'Your ghost' : who} beat you by ${by}.`;
  }
  // a moment to see the cleared board, then the result
  setTimeout(() => {
    if (L !== race) return;
    const lesson = L.lesson;
    leave('daily');
    showDaily(date, lesson, { ms, off, verdict, made });
  }, 1800);
}

let shared = '', shownDay = null, dareText = null;
function showDaily(date, lesson, run) {
  const d = log.daily(date), off = run?.off === true;
  shownDay = date;
  dareText = log.ghost(date) ?? run?.made ?? null;
  shared = log.shareText(date, window.claude?.use ? '' : location.origin + location.pathname).trim();
  $('#dailyTitle').textContent = `Daily dive #${d.number}`;
  roll($('#dailyTime'), off ? run.ms : d.ms, clock, 700);
  const counted = off ? 'Off the record.' : `Cleared in ${d.tries} ${d.tries === 1 ? 'try' : 'tries'}. ${log.streak(date)} day streak.`;
  $('#dailyText').textContent = run?.verdict ? `${run.verdict} ${counted}` : counted;
  drawLesson($('#dailyCoach'), lesson);
  $('#shareField').hidden = true;
  $('#bSend').hidden = off || !canShare();
  $('#bShare').hidden = off;
  $('#bShare').classList.toggle('primary', !canShare());
  $('#bOwn').hidden = !log.ghost(date);
  $('#bDare').hidden = !dareText || !!window.claude; // inside Claude the link would not work
  show('daily');
}

async function raceOwnGhost() {
  const mod = await ghostModule(), ghost = mod?.readGhost(log.ghost(shownDay));
  if (!ghost) return toast('Your ghost did not load.');
  startDaily({ date: shownDay, ghost, own: true });
}

function challenge() {
  const url = `${location.origin}${location.pathname}#g=${dareText}`;
  const fallback = () => copy(url, $('#shareField'), 'Link copied.');
  if (!canShare()) return fallback();
  share({ title: 'Deep Sweep', text: `Race my ghost on Deep Sweep daily #${log.daily(shownDay).number}.`, url }, fallback);
}

// A link with a ghost in it. The text is a stranger's: readGhost checks all of it.
let pending = null;
async function openGhost(text) {
  leave('busy');
  $('#busyText').textContent = 'Waking the ghost…';
  setHash(`g=${text}`); // leave() cleared it; a refresh must keep the dare
  const mine = attempt;
  const mod = await ghostModule(), ghost = mod?.readGhost(text), date = ghost && log.dateOf(ghost.day);
  if (mine !== attempt) return;
  if (!date) {
    setHash('');
    show('home');
    return toast('That ghost link did not work.');
  }
  pending = { date, ghost };
  const info = log.daily(date), off = info.done || info.key !== log.daily(new Date()).key;
  $('#ghostTitle').textContent = `${ghost.name} cleared daily #${ghost.day} in ${clock(ghost.ms)}.`;
  $('#ghostNote').textContent = off ? 'Off the record.' : 'This counts as your daily dive.';
  $('#bRaceGhost').textContent = `Race ${ghost.name}`;
  show('ghost');
}

function paintDaily() {
  const date = new Date(), d = log.daily(date);
  $('#dailyState').textContent = d.done ? `${clock(d.ms)}, ${log.streak(date)} day streak` : d.tries ? `${clock(d.ms)} so far` : 'A new board today';
}

/* ---------- dive log: what has passed under the board, and the totals ---------- */

async function showLog() {
  show('log');
  const rows = SIGHTINGS.map((s, i) => ({ s, ...log.sightings()[i], level: i + 1 }));
  let art = () => null;
  try {
    const { rareShape, silhouette } = await import('./models.js');
    art = (level) => silhouette(rareShape(level).geometry);
  } catch (e) { console.error(e); } // the words still stand without the pictures
  $('#logList').replaceChildren(...rows.map(({ s, count, first, level }) => {
    const li = el('li', count ? '' : 'unseen'), words = el('div'), shape = art(level);
    if (shape) {
      const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
      svg.setAttribute('viewBox', Array.isArray(shape.box) ? shape.box.join(' ') : shape.box);
      svg.setAttribute('aria-hidden', 'true');
      svg.classList.add('rare');
      path.setAttribute('d', shape.d);
      svg.append(path);
      li.append(svg);
    }
    words.append(el('small', '', `${DEPTHS[level - 1].name}, ${DEPTHS[level - 1].metres.toLocaleString('en-US')} m`));
    if (count) words.append(el('b', '', s.name), el('span', '', s.line), el('small', '', `Seen ${count === 1 ? 'once' : `${count} times`}, first ${first}`));
    else words.append(el('b', '', 'Not seen yet'));
    li.append(words);
    return li;
  }));
  const t = log.totals();
  $('#logTotals').hidden = !t.races;
  const n = (value, one, many = `${one}s`) => `${value} ${value === 1 ? one : many}`;
  const times = Object.keys(SIZES).filter((size) => log.best(size)).map((size) => `${size} ${clock(log.best(size))}`);
  roll($('#logTotals'), 100, (p) => `${['race', 'win', 'boom', 'clear'].map((w) => n(Math.round(t[`${w}s`] * p / 100), w)).join(', ')}.`, 600);
  $('#logBest').textContent = times.length ? `Best times: ${times.join(', ')}` : '';
}

/* ---------- reactions ---------- */

const says = new Map(); // id -> { i, until }
// counts from the clock, so what I say after a refresh is still news to the host
let mySay = null, sayN = Math.floor(Date.now() / 1000) % 1e9, saidAt = -1e9;
const pop = $('#reactions');
// Safari 16 and Firefox before 125 have no popover: there the box is shown and hidden by hand
const noPop = !pop.showPopover;
pop.hidden = noPop;
const popOpen = () => (noPop ? !pop.hidden : pop.matches(':popover-open'));
const closePop = () => { if (noPop) pop.hidden = true; else pop.hidePopover(); };

function hear(id, i) {
  if (!REACTIONS[i]) return;
  says.set(id, { i, until: performance.now() + 3000 });
  paintSays();
  audio.play('say');
}

// Cards are rebuilt now and then, so the phrase is painted onto whatever carries the speaker's id.
function paintSays() {
  for (const e of $$('[data-who]')) {
    const s = says.get(e.dataset.who), line = s && s.until > performance.now() ? REACTIONS[s.i] : '';
    let tag = e.querySelector('.say:not([inert])');
    if (!line) { if (tag) part(tag); }
    else {
      if (!tag) e.append(tag = el('span', 'say'));
      if (tag.textContent !== line) tag.textContent = line;
    }
  }
}

function react(i) {
  const now = performance.now();
  if (!view || mode === 'daily' || now - saidAt < 1500) return;
  saidAt = now;
  mySay = [i, ++sayN];
  closePop();
  hear(myId(), i);
  if (host) sync();
  else session?.publish(report());
}

pop.replaceChildren(...REACTIONS.map((line, i) => {
  const b = el('button', 'btn', line);
  b.type = 'button';
  b.style.setProperty('--i', i);
  b.setAttribute('aria-keyshortcuts', String(i + 1));
  b.addEventListener('click', () => react(i));
  return b;
}));
// The tap that closes the phrases must not also open a tile under them.
addEventListener('pointerdown', (e) => {
  if (e.target !== canvas || !popOpen()) return;
  e.stopPropagation();
  closePop();
}, { capture: true });
for (const b of $$('.react')) b.addEventListener('click', () => {
  if (noPop) pop.hidden = !pop.hidden;
  // open beside the button that asked, above it when it sits low
  const r = b.getBoundingClientRect(), w = Math.min(336, innerWidth - 16), h = 112 + 52 * (Math.ceil(voiceBox.childElementCount / 2) + (getComputedStyle(boxSound).display !== 'none'));
  pop.style.left = `${clamp(r.left, 8, innerWidth - w - 8)}px`;
  pop.style.transformOrigin = `${r.left + r.width / 2 - parseFloat(pop.style.left)}px ${r.top > innerHeight / 2 ? '100%' : '0%'}`;
  pop.style.top = `${clamp(r.top > innerHeight / 2 ? r.top - h - 8 : r.bottom + 8, 8, innerHeight - h - 8)}px`;
});
addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || story || !/^[1-8]$/.test(e.key)) return;
  if (e.target.matches?.('input:not([type=radio])') || document.body.dataset.screen === 'menu') return;
  react(Number(e.key) - 1);
});

/* ---------- voice chat: off until I tap the microphone, only between browsers ---------- */

let voice = null, micOn = true, joiningVoice = false, voiceKey = '';
// shortcut: keyed by lock, which outlives a new host but not a refresh of theirs, upgrade when somebody abuses that
const hushed = new Set();
const unreached = new Set(); // voice ids I was told about
const canTalk = () => online() && !window.claude?.use && !!navigator.mediaDevices?.getUserMedia;
const voiceBox = pop.appendChild(el('div'));
voiceBox.id = 'voiceBox';
// On a phone there is no room for a fourth button in the race: the sound switch moves in here, see style.css.
const boxSound = pop.appendChild(el('button', 'btn sound'));
boxSound.type = 'button';
boxSound.append(el('span', 'label'));
const talkers = () => (view?.roster ?? []).filter((p) => p.voice && p.id !== myId());

async function tapVoice() {
  if (voice) { voice.setMic(micOn = !micOn); return paintVoice(); }
  if (joiningVoice || !canTalk()) return;
  const mine = attempt;
  joiningVoice = true;
  paintVoice();
  try {
    const { joinVoice } = await import('./voice.js');
    const v = await joinVoice(() => { leaveVoice(); tellVoice(); toast('Your microphone went away, so voice is off.'); });
    if (mine !== attempt) return v.close();
    voice = v;
    toast('Voice is on. Everybody in voice can hear you.');
    tellVoice();
  } catch (e) {
    console.warn(e);
    if (mine === attempt) toast({ NotAllowedError: 'Your browser blocked the microphone. Allow it for this site, then try again.', NotFoundError: 'No microphone found.' }[e?.name] ?? 'Voice could not connect. The race goes on without it.');
  } finally { joiningVoice = false; paintVoice(); }
}

function leaveVoice() {
  voice?.close();
  voice = null;
  micOn = true;
  paintTalk(new Set());
}

// The others learn where to call me from my next report; this sends it now.
function tellVoice() {
  if (host) sync();
  else session?.publish(report());
  paintVoice();
}

function hush(p) {
  const key = p.lock ?? p.id;
  if (!hushed.delete(key)) hushed.add(key);
  voice?.mute(p.voice, hushed.has(key));
  paintVoice();
}

function hearVoices(prev) {
  const others = talkers();
  if (voice) {
    for (const p of others) voice.mute(p.voice, hushed.has(p.lock ?? p.id));
    voice.sync(others.map((p) => p.voice));
    const p = others.find((o) => voice.blocked(o.voice) && !unreached.has(o.voice));
    if (p) { unreached.add(p.voice); toast(`You and ${p.name} can't hear each other. One of your networks may block voice.`); }
  }
  for (const p of others) {
    const was = prev?.roster.find((o) => o.id === p.id);
    if (was && !was.voice && canTalk()) toast(`${p.name} is in voice chat.${voice ? '' : ' Tap the microphone to join.'}`);
  }
  paintVoice();
}

// The buttons, and the part of the phrase box with everybody's switch. Called with every View, so it only draws news.
function paintVoice() {
  const others = voice ? talkers() : [], can = canTalk();
  const key = JSON.stringify([can, !!voice, micOn, joiningVoice, others.map((p) => [p.id, p.name, hushed.has(p.lock ?? p.id)])]);
  if (key === voiceKey) return;
  voiceKey = key;
  for (const b of $$('.voice')) {
    b.hidden = !can;
    b.setAttribute('aria-busy', String(joiningVoice));
    b.classList.toggle('in', !!voice);
    b.classList.toggle('live', !!voice && micOn);
    b.setAttribute('aria-label', !voice ? 'Join voice chat' : micOn ? 'Mute your microphone' : 'Unmute your microphone');
  }
  const focused = document.activeElement?.dataset?.mute;
  const button = (label, fn) => { const b = el('button', 'btn', label); b.type = 'button'; b.addEventListener('click', fn); return b; };
  voiceBox.replaceChildren(...(!can ? [] : !voice ? [button('Join voice chat', () => { closePop(); tapVoice(); })] : [
    ...others.map((p) => {
      const b = button(`${hushed.has(p.lock ?? p.id) ? 'Unmute' : 'Mute'} ${p.name}`, () => hush(p));
      b.dataset.mute = p.id;
      return b;
    }),
    button('Leave voice', () => { closePop(); leaveVoice(); tellVoice(); }),
  ]));
  if (focused) $(`[data-mute="${focused}"]`)?.focus();
}

function paintTalk(ids) {
  for (const e of $$('[data-who]')) e.classList.toggle('talk', ids.has(e.dataset.who));
  for (const b of $$('.voice')) b.classList.toggle('talk', ids.has(myId()));
}
setInterval(() => {
  if (!voice || !view) return;
  const loud = voice.talking();
  paintTalk(new Set(view.roster.filter((p) => loud.has(p.id === myId() ? voice.id : p.voice)).map((p) => p.id)));
}, 120);

/* ---------- the one View handler, host and client alike ---------- */

const myId = () => session?.myId ?? 'me';

function onView(v) {
  const prev = view;
  view = v;
  const events = raceEvents(prev, v);
  // for the next host, should this one go: every finished race, for the awards
  if (v.screen === 'lobby' || v.race?.dive === 1 && v.race.phase === 'countdown') past.clear();
  else if (online() && v.race?.phase === 'over') past.set(v.race.n, v);
  recorder?.sample(v);
  hearVoices(prev);
  const flag = rosterFlag();
  if (flag !== myFlag && flag !== toldFlag && v.roster.some((p) => p.id === myId())) {
    toldFlag = flag;
    toast(`Your flag was taken. You're flying ${FLAGS.find((f) => f.id === flag).name} for now.`);
  }
  if (v.screen === 'lobby') {
    renderLobby(v);
    setScreen('lobby');
  } else if (v.screen === 'podium') {
    const entering = document.body.dataset.screen !== 'podium';
    showPodium(v, entering);
    if (entering) {
      setScreen('podium');
      const champ = v.roster.reduce((a, b) => (b.wins > a.wins ? b : a));
      renderer?.celebrate?.({ flag: champ.flag, wait: calm.matches ? 0 : HIT });
      audio.play('podium');
    }
  } else if (v.race) {
    setScreen('race');
    const r = v.race;
    if (L?.n !== r.n || (!L.field && r.runners.some((x) => x.id === myId()))) {
      const fresh = L?.n !== r.n;
      newRace(v);
      const ahead = fresh && mode !== 'daily' && r.phase === 'countdown' && v.roster.find((p) => p.wins === WINS - 1);
      if (ahead) { say(callout({ type: 'matchpoint', id: ahead.id }, nameOf)); audio.play('matchpoint'); }
    }
    $('#mySay').dataset.who = myId();
    recap.sample(v);
    updateRivals(v);
    const front = Math.max(0, ...r.runners.filter((x) => !x.gone).map((x) => x.pct));
    setHeat(r.phase === 'go' ? clamp((front - 60) / 40, 0, 1) : 0);
    if (r.phase === 'countdown') {
      const n = Math.max(1, Math.ceil(r.t / 1000));
      if (n !== L.count && L.field) {
        big(String(n), L.count ? 'count' : 'count first', 0, mode === 'daily' ? `Daily dive #${log.daily(daily.date).number}` : depthName());
        land(L.count ? BEAT : BEAT + GONE, () => { renderer?.pulse?.(1.1 - n * 0.2); audio.play('pulse'); audio.play('tick'); });
        L.count = n;
      }
    }
    if (r.phase === 'over') {
      const last = v.roster.some((p) => p.wins >= WINS);
      text('#resNext span', `${last ? 'Final standings' : 'Next race'} in ${Math.ceil(r.t / 1000)}`);
      $('#resNext').style.setProperty('--p', r.t / OVER);
    }
    if (r.phase !== L.phase) {
      $('#keys').hidden ||= r.phase !== 'countdown';
      if (r.phase === 'go' && L.field) { L.goAt = performance.now() - (mode === 'daily' ? daily.base : 0); big('Go', 'go', 500); land(BEAT, () => renderer?.pulse?.(1.5)); audio.play('go'); $('#live').textContent = 'Go'; saveDive(); }
      if (r.phase === 'over') { L.boomAt = 0; showResult(v); logRace(v); }
      L.phase = r.phase;
    }
    // a page that slept through Go starts its clock late: the host's clock corrects it
    if (r.phase === 'go' && mode !== 'daily' && L.goAt) L.goAt = Math.min(L.goAt, performance.now() - r.t);
  }
  for (const ev of events) {
    const mine = ev.id === myId();
    if (ev.type === 'say') { if (!mine) hear(ev.id, ev.i); continue; }
    if (ev.type === 'joined') { audio.play('join'); continue; }
    if (ev.type === 'host') {
      audio.play('handover');
      toast(mine ? "You're hosting now" : callout(ev, nameOf));
      continue;
    }
    if (ev.type === 'win') { audio.play(mine ? 'win' : 'lose'); continue; }
    if (mine || v.screen !== 'race') continue;
    if (ev.type === 'lead' || ev.type === 'close') audio.play(ev.type);
    const line = callout(ev, nameOf);
    if (line) say(line);
  }
  paintSays();
}

// Once per race, even if I refresh on the result.
function logRace(v) {
  const me = v.race.runners.find((x) => x.id === myId());
  if (!me || mode === 'daily' || (mode === 'client' && keep.raced === v.race.seed)) return;
  keep.raced = v.race.seed;
  saveSeat();
  log.raced({ won: v.race.winner === me.id, booms: Math.max(me.k, L.k) - 1, cleared: me.ms > 0 });
}

function sync() {
  if (!host) return;
  host.setMe({ name: myName(), flag: myFlag });
  host.report(report());
  const v = host.tick(performance.now());
  onView(v);
}

// Both kinds of client state change here, so a hidden tab (no rAF) still restarts boards and referees.
function step() {
  if (L?.boomAt && performance.now() >= L.boomAt) {
    audio.play('rise');
    newAttempt(L.k + 1, L.next);
    saveDive();
    big('');
    $('#live').textContent = `Attempt ${L.k}`;
  }
  if (!L) return;
  // runs from my own go until I clear; stops where it is when the race ends
  if (view.race.phase === 'go' && L.goAt) L.shown = L.ms || performance.now() - L.goAt;
  digits($('#time'), clock(L.ms || L.shown || (L.field ? 0 : view.race.phase === 'go' ? view.race.t : 0)));
  const r = view.race;
  if (L.sight && r.phase === 'go' && !document.hidden && r.t >= L.sight * 1000) {
    if (r.t <= (L.sight + 5) * 1000) sight(clamp(r.dive || 1, 1, SIGHTINGS.length));
    L.sight = null;
  }
}

function sight(level) {
  renderer?.sighting(level);
  audio.play('sighting', level);
  const line = $('#sight');
  line.textContent = SIGHTINGS[level - 1].name;
  if (log.saw(level)) line.append(el('small', '', 'New in your dive log'));
  line.hidden = false;
  clearTimeout(sight.t);
  sight.t = setTimeout(() => { line.hidden = true; }, 4000);
}

/* ---------- zoom: only where a whole board makes tiles too small for a thumb ---------- */

const coarse = matchMedia('(pointer: coarse)');
function paintZoom() {
  const board = L?.board ?? L?.watch?.board;
  if (!renderer || !board) return;
  const zoom = renderer.zoom(), b = $('#bZoom');
  const hide = !coarse.matches || (zoom <= 1.001 && renderer.rectOf(board.start[0]).w >= 32);
  if (hide && document.activeElement === b) canvas.focus({ preventScroll: true });
  b.hidden = hide;
  b.setAttribute('aria-pressed', String(zoom > 1.001));
}

let ticks = 0;
setInterval(() => {
  step();
  paintZoom();
  if (mode === 'daily' && L) {
    onView(dailyView(performance.now()));
    if (++ticks % 10 === 0) saveDive();
  } else if (host) {
    sync();
    session?.publish(view);
  } else if (session) {
    session.publish(report());
    const quiet = moving || performance.now() - lastRecv > 2500;
    $('#netBanner').hidden = !quiet;
    if (quiet) text('#netBanner', moving ? 'The host dropped. Finding a new one…' : 'Waiting for the host. Their game may be paused.');
  }
}, 100);

/* ---------- the board behind the menu: something quietly clearing it ---------- */

let demo = null, demoAt = 0;
function demoStep(now) {
  if (now < demoAt) return;
  demoAt = now + 650;
  const d = demo && deduce(demo.board, demo.field);
  if (!demo || !demo.field.left || !d.safe.length) {
    const board = makeBoard('medium', randomSeed(), 1);
    demo = { board, field: createField(board), last: board.start[0] };
    renderer.setBoard(board, demo.field, { flag: myFlag, rise: true });
    demoAt = now + 1500;
    return;
  }
  const { board, field } = demo;
  const far = (i) => Math.abs(i % board.w - demo.last % board.w) + Math.abs((i / board.w | 0) - (demo.last / board.w | 0));
  const flag = d.mines.filter((i) => !field.flags[i] && far(i) < 3)[0];
  const i = flag ?? d.safe.reduce((a, b) => far(b) < far(a) ? b : a);
  demo.last = i;
  for (const ev of act(board, field, flag === undefined ? 'open' : 'flag', i)) renderer.onEvent(ev, field);
}

let frameLast = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - frameLast) / 1000, 0, 0.1);
  frameLast = now;
  step();
  runRolls();
  if (!renderer) return;
  const screen = document.body.dataset.screen;
  if (screen === 'menu' || screen === 'lobby') demoStep(now);
  if (now - openAt > 2000) flow = Math.max(0, flow - dt * 0.5);
  renderer.draw(L ? { dt, ...pointer, flow } : { dt, hover: -1, press: -1, cursor: -1, flow: 0 });
}

/* ---------- connecting ---------- */

// A locked phone kills its room, so the screen stays on while one is open.
let wake = null;
async function stayAwake() {
  if (!session || document.hidden || wake && !wake.released) return;
  try {
    wake = await navigator.wakeLock?.request('screen');
    if (!session) wake?.release();
  } catch { /* refused, low battery: play on */ }
}
document.addEventListener('visibilitychange', stayAwake);

const ERRORS = {
  not_found: ['No room with that code', 'Check the four letters with your friend. The room closes when everybody has left.'],
  timeout: ['That took too long', 'The room did not answer. Try again in a moment.'],
  unavailable: ['Online play is not available', 'The connection service could not be reached. Check your network, or race the bots.'],
  lost: ['Connection lost', 'The network dropped.'],
  full: ['That room is full', 'Eight racers are already in. Try again when someone leaves.'],
};

function setHash(code) {
  try { history.replaceState(null, '', code ? `#${code}` : location.pathname + location.search); } catch { /* sandboxed */ }
}

function leave(next = 'home') {
  attempt++;
  saveDive();
  session?.close();
  leaveVoice();
  wake?.release().catch(() => {});
  wake = null;
  document.body.classList.remove('daily', 'haunted');
  session = host = view = daily = pending = null;
  mode = 'menu';
  paintVoice();
  L = null;
  back = moving = false;
  past.clear();
  recorder?.reset();
  stopReplays();
  rosterKey = '';
  $('#netBanner').hidden = true;
  setHash('');
  show(next);
}

function lost(kind, code) {
  leave();
  fail(...ERRORS[kind] ?? ERRORS.unavailable, code ? () => join(code) : () => hostGame());
}

async function connect(open, busy) {
  const mine = ++attempt;
  $('#busyText').textContent = busy;
  show('busy');
  await rendererReady;
  if (mine !== attempt) return null;
  if (broken) { fail(...broken); return null; }
  let s;
  try { s = await open(); } catch (e) { if (mine !== attempt) return null; throw e; }
  if (mine !== attempt) { s.close(); return null; }
  return s;
}

function makeHost(kind, bots) {
  mode = kind;
  host = createHost({ id: myId(), name: myName(), flag: myFlag });
  const size = load('sweep-size');
  if (Object.hasOwn(SIZES, size ?? '')) host.setSize(size);
  for (let i = 0; i < bots; i++) host.addBot();
  sync();
}

// Everything my own host session tells me.
function wire(s) {
  s.onClose(() => { if (session === s) lost('lost'); });
  s.onPeers((map) => { if (session === s) host?.peers(map); }); // the 100 ms loop syncs: a flood of messages must not redraw each time
  // two hosts never last: the other one keeps the room and I play on as its client
  s.onMoved?.((next) => {
    if (session !== s) return next.close();
    host = null;
    back = 'moved';
    attach(next, next.code);
  });
}

// I am the heir: referee the same race from the last View. My own board stays as it is.
function takeOver(s) {
  session = s;
  mode = 'host';
  moving = back = false;
  $('#netBanner').hidden = true;
  holdSeat(s);
  host = createHost({ id: s.myId, name: myName(), flag: myFlag }, { view, at: lastRecv, past: [...past.values()] });
  wire(s);
  sync();
}

async function handOver(s) {
  if (session !== s || mode !== 'client') return;
  // the live people of the last View, without the lost host
  const ids = (view?.roster ?? []).slice(1).filter((p) => p.bot === null && (!p.away || p.id === s.myId)).map((p) => p.id);
  if (!s.handover || !ids.includes(s.myId)) return lost('lost', keep.code);
  moving = true;
  let next;
  try { next = await s.handover(ids); } catch (e) {
    console.error(e);
    if (session === s) lost('lost', s.code);
    return;
  }
  if (session !== s) return next.close();
  try {
    if (next.isHost) takeOver(next);
    else attach(next, next.code);
  } catch (e) {
    console.error(e);
    next.close();
    lost('lost', s.code);
  }
}

async function hostGame() {
  try {
    const s = await connect(hostRoom, 'Opening a room…');
    if (!s) return;
    forgetSeat();
    session = s;
    stayAwake();
    mode = 'host';
    holdSeat(s);
    makeHost('host', 0);
    wire(s);
    location.hash = s.code; // not replaceState: the Claude page only mirrors a real hash change into its share link
  } catch (e) {
    console.error(e);
    lost(e?.code);
  }
}

async function solo() {
  const mine = ++attempt;
  if (!renderer) { $('#busyText').textContent = 'Raising the board…'; show('busy'); }
  await rendererReady;
  if (mine !== attempt) return;
  if (broken) return fail(...broken);
  makeHost('solo', 3);
}

// Everything the other machine sends is checked before it reaches the screen.
function cleanView(v) {
  if (v?.v !== 1 || !['lobby', 'race', 'podium'].includes(v.screen) || !Object.hasOwn(SIZES, v.size) || !Array.isArray(v.roster) || !v.roster.length) return null;
  const roster = v.roster.slice(0, MAX_PLAYERS).map((p) => ({ id: String(p?.id), name: cleanName(p?.name), flag: validFlag(p?.flag), bot: [0, 1, 2].includes(p?.bot) ? p.bot : null, wins: int(p?.wins, 0, WINS),
    lock: typeof p?.lock === 'string' && p.lock.length === 22 ? p.lock : undefined, voice: isVoice(p?.voice) ? p.voice : undefined,
    away: p?.away === true || undefined, say: Array.isArray(p?.say) ? [int(p.say[0], 0, REACTIONS.length - 1), int(p.say[1], 0, Number.MAX_SAFE_INTEGER)] : null }));
  const r = v.race;
  const race = r && Array.isArray(r.runners) && ['countdown', 'go', 'over'].includes(r.phase) ? {
    n: int(r.n, 1, 1e9), dive: int(r.dive, 1, 1e9), seed: int(r.seed, 0, 2 ** 32 - 1), phase: r.phase, t: clamp(r.t, 0, 36e5), winner: r.winner === null ? null : String(r.winner),
    runners: r.runners.slice(0, MAX_PLAYERS).map((x) => ({ id: String(x?.id), k: int(x?.k, 1, 999), open: typeof x?.open === 'string' ? x.open.slice(0, 100) : '', pct: int(x?.pct, 0, 100), ms: int(x?.ms, 0, 36e5), place: int(x?.place, 0, MAX_PLAYERS), gone: x?.gone === true })),
  } : null;
  if (v.screen === 'race' && !race) return null;
  const awards = (Array.isArray(v.awards) ? v.awards.slice(0, MAX_PLAYERS) : [])
    .filter((a) => Array.isArray(a) && typeof a[1] === 'string')
    .map(([id, kind, value]) => [String(id), kind, clamp(value, 0, 36e5)]);
  return { v: 1, screen: v.screen, size: v.size, roster, race, awards };
}

function onHostState(raw) {
  if (mode !== 'client') return;
  let v = null;
  try { v = cleanView(raw); } catch {} // junk that cannot even be read as text
  if (!v) return;
  lastRecv = performance.now();
  const me = v.roster.find((p) => p.id === myId());
  if (keep.old.length && me?.lock === lock(keep.seat)) { keep.old = []; saveSeat(); }
  if (!me) {
    // coming back: give the host a moment to hand me my seat, rather than call me new or the room full
    if (back && lastRecv - backAt < 3000) return;
    // The host may not have seen us yet, so "full" means eight humans.
    if (v.roster.length >= MAX_PLAYERS && v.roster.every((p) => p.bot === null)) return lost('full', session.code);
    if (v.screen !== 'race') return;
  }
  const returning = back && me ? back : false;
  onView(v);
  if (returning) back = false;
  if (returning === true) { toast("You're back."); audio.play('back'); }
}

// Puts a connection to a host to work: the first one, or the next host.
function attach(s, code) {
  session = s;
  mode = 'client';
  moving = false;
  $('#netBanner').hidden = true;
  lastRecv = backAt = performance.now();
  s.onClose(() => handOver(s));
  setHash(code);
  holdSeat(s);
  stayAwake();
  s.publish(report());
  s.onState(onHostState);
}

// Back after a refresh, the front door may take a few seconds: keep knocking for 25 s.
async function join(code, auto = false) {
  if (keep.code && keep.code !== code) forgetSeat(); // a seat belongs to one room
  back = keep.code === code;
  const until = Date.now() + 25000;
  const knock = async () => {
    const mine = attempt;
    for (;;) {
      try { return await joinRoom(code); } catch (e) {
        if (!auto || e?.code === 'full' || mine !== attempt || Date.now() > until) throw e;
        await sleep(1500);
        if (mine !== attempt) throw e;
      }
    }
  };
  try {
    const s = await connect(knock, auto ? 'Getting you back in…' : `Joining ${code}…`);
    if (s) attach(s, code);
  } catch (e) {
    console.error(e);
    if (!auto) return lost(e?.code, code);
    leave('join');
    setHash(code);
    $('#codeErr').textContent = 'Could not get you back in. Try joining again.';
  }
}

/* ---------- story, sound, buttons ---------- */

async function showStory() {
  if (story) return;
  const box = $('#story');
  try {
    const { playStory } = await import('./story.js');
    if (story || ['race', 'podium'].includes(document.body.dataset.screen)) return;
    box.hidden = false;
    story = playStory(box, () => { box.hidden = true; story = null; save('sweep-seen', '1'); });
  } catch (e) {
    console.error(e);
    box.hidden = true;
    toast('The how-to did not load. Numbers count the mines touching them.');
  }
}
let offered = load('sweep-seen') === '1';
function offerStory() { if (!offered) { offered = true; showStory(); } }

let muted = load('sweep-muted') === '1';
function applyMute() {
  audio.setMuted(muted);
  for (const b of $$('.sound')) {
    b.setAttribute('aria-pressed', String(!muted));
    const label = b.querySelector('.label');
    if (label) label.textContent = muted ? 'Sound off' : 'Sound on';
  }
}
applyMute();
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { audio.unlock(); bed(); }, { capture: true }); // every time: iPhones refuse some, and drop audio after a call
document.addEventListener('click', (e) => { if (e.target.closest('.btn, #mode button')) audio.play('click'); });
// the light on a slab stands where the mouse is
addEventListener('pointermove', (e) => {
  const b = e.pointerType === 'mouse' && e.target.closest?.('.btn');
  if (!b) return;
  const r = b.getBoundingClientRect();
  b.style.setProperty('--x', `${e.clientX - r.left}px`);
  b.style.setProperty('--y', `${e.clientY - r.top}px`);
}, { passive: true });
const on = (sel, fn) => { for (const b of $$(sel)) b.addEventListener('click', fn); };

on('#bPrevMine', () => showMine(mineAt - 1));
on('#bNextMine', () => showMine(mineAt + 1));
on('.sound', () => { muted = !muted; save('sweep-muted', muted ? '1' : '0'); applyMute(); });
on('.howto', showStory);
on('.voice', (e) => {
  tapVoice();
  // after a click or a tap, Space has to open tiles again, not switch my microphone
  if (e.detail && document.body.dataset.screen === 'race') canvas.focus({ preventScroll: true });
});
on('#bHost', hostGame);
on('#bJoin', () => { $('#codeErr').textContent = ''; show('join'); $('#code').focus(); });
on('#bSolo', solo);
on('#bDaily', () => startDaily());
on('#bRaceGhost', () => { if (pending) startDaily(pending); });
on('#bOwn', raceOwnGhost);
on('#bDare', challenge);
on('#bRun', () => {
  const run = recorder?.run(view?.race?.winner);
  if (!run) return;
  $('#look').scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
  podiumRun(run);
});
on('#bBots', () => { leave(); solo(); });
on('.back', () => { forgetSeat(); leave(); });
on('#bRetry', () => retry?.());
on('#mOpen', () => setMode('open'));
on('#mFlag', () => setMode('flag'));
on('#bZoom', () => { renderer?.setZoom(renderer.zoom() > 1.001 ? 1 : 2); paintZoom(); });
on('#bLog', showLog);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) $('#menu:not([hidden]) [data-v]:not([hidden]) .back')?.click(); }); // defaultPrevented: it closed the story
on('#bAddBot', () => { host?.addBot(); sync(); if ($('#bAddBot').hidden) $('#bStart').focus(); });
for (const r of $$('#sizes input')) r.addEventListener('change', () => { host?.setSize(r.value); save('sweep-size', r.value); sync(); });
const start = () => {
  if (view?.roster.filter((p) => !p.away).length >= 2) host.start(performance.now(), randomSeed());
  else host?.toLobby(); // everybody else left the podium: nobody to race
  sync();
};
on('#bStart', start);
on('#bRematch', start);
on('#bToLobby', () => { host?.toLobby(); sync(); });

// Leaving as host hands the room to a friend, so there is nothing to warn about.
on('.leave', () => {
  forgetSeat();
  leave();
});

const inviteLink = () => `${location.origin}${location.pathname}${location.search}#${session.code}`;
const copyInvite = () => copy(window.claude?.use ? session.code : inviteLink(), $('#copyText'), 'Copied. Send it to your friends.');
on('#bCopy', () => { if (session) copyInvite(); });
const copyResult = () => copy(shared, $('#shareField'), 'Copied.');
on('#bShare', copyResult);
on('#bInvite', () => { if (session) share({ title: 'Deep Sweep', text: `Race me at Deep Sweep. Room code ${session.code}.`, url: inviteLink() }, copyInvite); });
on('#bSend', () => share({ text: shared }, copyResult));

const canShare = () => matchMedia('(pointer: coarse)').matches && !!navigator.share;
// Closing the sheet is a choice. Any other refusal falls back to copy. InvalidStateError: a sheet is already up.
async function share(data, fallback) {
  try {
    await navigator.share(data);
  } catch (e) {
    if (e?.name !== 'AbortError' && e?.name !== 'InvalidStateError') fallback();
  }
}

const qrDialog = $('#qrDialog');
on('#bQr', async () => {
  if (!session) return;
  const { code } = session;
  let q = null;
  try { q = (await import('./qr.js')).qr(inviteLink()); } catch (e) { console.error(e); }
  if (session?.code !== code || document.body.dataset.screen !== 'lobby' || qrDialog.open) return;
  if (!q) return toast('No QR for this link. Copy it instead.');
  let d = '';
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.dark(x, y)) d += `M${x} ${y}h1v1h-1z`;
  const art = $('#qrArt'), side = q.size + 8; // 4 modules of white all round
  art.setAttribute('viewBox', `-4 -4 ${side} ${side}`);
  art.setAttribute('aria-label', `QR code to join room ${code}`);
  for (const [k, v] of [['x', -4], ['y', -4], ['width', side], ['height', side]]) art.firstElementChild.setAttribute(k, v);
  art.lastElementChild.setAttribute('d', d);
  $('#qrCode').textContent = code;
  qrDialog.showModal();
});
on('#bQrClose', () => qrDialog.close());
qrDialog.addEventListener('click', (e) => { if (e.target === qrDialog) qrDialog.close(); }); // the backdrop: the sheet fills the box
qrDialog.addEventListener('close', () => $('#bQr').focus({ preventScroll: true })); // a no-op once the lobby is gone

async function copy(value, field, done) {
  try {
    await navigator.clipboard.writeText(value);
    field.hidden = true;
    if (field.id === 'copyText') hop($('#bigCode').children);
    toast(done);
  } catch {
    field.value = value;
    field.hidden = false;
    field.focus();
    field.select();
    toast('Copy is blocked here. The text is selected for you.');
  }
}

const codeInput = $('#code');
codeInput.addEventListener('input', () => {
  codeInput.value = codeInput.value.toUpperCase().replace(/[^BCDFGHJKLMNPQRSTVWXZ]/g, '').slice(0, 4);
  codeInput.removeAttribute('aria-invalid');
  $('#codeErr').textContent = '';
});
$('#joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!CODE_RE.test(codeInput.value)) {
    codeInput.removeAttribute('aria-invalid');
    void codeInput.offsetWidth; // a second wrong code is refused as clearly as the first
    codeInput.setAttribute('aria-invalid', 'true');
    $('#codeErr').textContent = 'Codes are four letters, no vowels. Check with your host.';
    codeInput.focus();
    return;
  }
  join(codeInput.value);
});

// An invite link goes straight to the join form, with no story in front of it.
function fromHash() {
  if (location.hash.startsWith('#g=')) { openGhost(location.hash.slice(3)); return true; }
  const code = location.hash.slice(1).toUpperCase();
  if (!CODE_RE.test(code)) return false;
  if (session?.code === code) return true;
  leave('join');
  setHash(code); // leave() clears it; a refresh must keep the invite
  codeInput.value = code;
  return true;
}
addEventListener('hashchange', fromHash);
addEventListener('pagehide', () => { saveDive(); session?.close(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) saveDive(); });
// Waking up: a live host is heard within a couple of seconds, otherwise look for the room again.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || mode !== 'client' || !session || moving || performance.now() - lastRecv < 4000) return;
  const woke = performance.now(), s = session;
  setTimeout(() => { if (session === s && !moving && lastRecv < woke) handOver(s); }, 2000);
});
// Out of the back/forward cache the connection is gone: come in again, to the same seat.
addEventListener('pageshow', (e) => {
  if (!e.persisted || !session) return;
  const code = session.code;
  leave();
  if (keep.code !== code) return;
  setHash(code);
  join(code, true);
});

window.__sweep__ = {
  play,
  get view() { return view; },
  get board() { return L?.board; },
  get field() { return L?.field; },
  set field(f) { L.field = f; renderer?.setBoard(L.board, f, { flag: rosterFlag(), rise: false }); updateMine(); },
};

buildPicker();
show('home');
if (fromHash() && keep.code && keep.code === codeInput.value) join(keep.code, true);
requestAnimationFrame(frame);
