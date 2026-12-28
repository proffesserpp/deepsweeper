// Playwright check for js/input.js against dev/input/index.html (project root served on :3000).
// Run: NODE_PATH=$(npm root -g) node test/input.e2e.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const URL = 'http://localhost:3000/dev/input/index.html';
// Tile centre in page px. Canvas sits at (40, 40), 8 x 8 tiles of 40 px.
const C = i => ({ x: 40 + (i % 8) * 40 + 20, y: 40 + Math.floor(i / 8) * 40 + 20 });
const CENTRE = 36;
let passes = 0, fails = 0;

async function check(name, fn) {
  try { await fn(); passes++; console.log('ok   ', name); }
  catch (e) { fails++; console.log('FAIL ', name, '\n       ', String(e.message).split('\n').slice(0, 4).join('\n        ')); }
}

const browser = await chromium.launch();
const desk = await browser.newContext({ viewport: { width: 800, height: 700 } });
const mob = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

// Fresh page with recorders. Window listeners run after the canvas ones, so defaultPrevented is final.
async function openPage(ctx) {
  const p = await ctx.newPage();
  await p.goto(URL);
  await p.waitForFunction(() => window.__input);
  await p.evaluate(() => {
    window.__ev = { cm: 0, cmPrevented: 0, md: [], keys: [], click: 0 };
    window.addEventListener('contextmenu', e => { window.__ev.cm++; if (e.defaultPrevented) window.__ev.cmPrevented++; });
    window.addEventListener('mousedown', e => window.__ev.md.push([e.button, e.defaultPrevented]));
    window.addEventListener('keydown', e => window.__ev.keys.push([e.code, e.defaultPrevented]));
    window.addEventListener('click', () => window.__ev.click++);
  });
  return p;
}
const takeActs = p => p.evaluate(() => window.__acts.splice(0));
const takeViews = p => p.evaluate(() => window.__views.splice(0));
const lastView = p => p.evaluate(() => window.__views.at(-1));
const ev = p => p.evaluate(() => window.__ev);
const near = (a, b) => assert.deepEqual(a, b);

// ---- mouse (desktop context) ----
let m = await openPage(desk);
await check('mouse: press and release on the same tile opens it', async () => {
  await m.mouse.move(C(10).x, C(10).y); await m.mouse.down(); await m.mouse.up();
  near(await takeActs(m), [['open', 10]]);
});
await check('mouse: press on one tile, release on another does nothing', async () => {
  await m.mouse.move(C(10).x, C(10).y); await m.mouse.down();
  await m.mouse.move(C(11).x, C(11).y); await m.mouse.up();
  near(await takeActs(m), []);
});
await check('mouse: release off the board does nothing', async () => {
  await m.mouse.move(C(10).x, C(10).y); await m.mouse.down();
  await m.mouse.move(5, 5); await m.mouse.up();
  near(await takeActs(m), []);
});
await check('mouse: right press flags once on press, release does nothing, no context menu', async () => {
  await m.mouse.move(C(12).x, C(12).y); await m.mouse.down({ button: 'right' });
  await m.mouse.up({ button: 'right' });
  near(await takeActs(m), [['flag', 12]]);
  const e = await ev(m);
  assert.ok(e.cm >= 1, 'contextmenu was not fired, so the check proves nothing');
  assert.equal(e.cmPrevented, e.cm);
});
await check('mouse: Ctrl+click is a right click (Mac): flags, never opens', async () => {
  await m.mouse.move(C(15).x, C(15).y); await m.keyboard.down('Control');
  await m.mouse.down(); await m.mouse.up(); await m.keyboard.up('Control');
  near(await takeActs(m), [['flag', 15]]);
});
await check('mouse: left pressed, then right: no open; right pressed, then left: flag only', async () => {
  await m.mouse.move(C(13).x, C(13).y); await m.mouse.down();
  await m.mouse.down({ button: 'right' });
  await m.mouse.up({ button: 'left' }); await m.mouse.up({ button: 'right' });
  near(await takeActs(m), []);
  await m.mouse.down({ button: 'right' });
  await m.mouse.down();
  await m.mouse.up(); await m.mouse.up({ button: 'right' });
  near(await takeActs(m), [['flag', 13]]);
});
await check('mouse: middle opens on release, and does not start autoscroll', async () => {
  await m.mouse.move(C(14).x, C(14).y); await m.mouse.down({ button: 'middle' });
  await m.mouse.up({ button: 'middle' });
  near(await takeActs(m), [['open', 14]]);
  const e = await ev(m);
  assert.ok(e.md.some(([b, prevented]) => b === 1 && prevented), 'middle mousedown was not prevented');
  assert.equal(await m.evaluate(() => window.scrollY), 0);
});
await check('mouse: hover follows the pointer; no view call unless it changed', async () => {
  await m.mouse.move(C(20).x, C(20).y);
  near((await lastView(m)).hover, 20);
  await takeViews(m);
  await m.mouse.move(C(20).x + 1, C(20).y);
  near(await takeViews(m), []);
});
await check('mouse: press shows while held; leaving the board clears hover', async () => {
  await m.mouse.move(C(21).x, C(21).y); await m.mouse.down();
  near((await lastView(m)).press, 21);
  await m.mouse.up();
  assert.equal((await lastView(m)).press, -1);
  await m.mouse.move(5, 5);
  assert.equal((await lastView(m)).hover, -1);
  near(await takeActs(m), [['open', 21]]);
});
await check('mouse: setEnabled(false) in the middle of a hold: release does nothing', async () => {
  await m.mouse.move(C(22).x, C(22).y); await m.mouse.down();
  await m.evaluate(() => window.__input.setEnabled(false));
  try { await m.mouse.up(); near(await takeActs(m), []); }
  finally { await m.evaluate(() => window.__input.setEnabled(true)); }
});
await check('mouse: window blur mid-hold: release does nothing', async () => {
  await m.mouse.move(C(23).x, C(23).y); await m.mouse.down();
  await m.evaluate(() => window.dispatchEvent(new Event('blur')));
  await m.mouse.up();
  near(await takeActs(m), []);
});
await check('mouse: a click after the board is re-enabled still works', async () => {
  await m.mouse.move(C(24).x, C(24).y); await m.mouse.down(); await m.mouse.up();
  near(await takeActs(m), [['open', 24]]);
});
await m.close();

// ---- keyboard (desktop context) ----
let k = await openPage(desk);
await check('keyboard: nothing happens while the canvas has no focus', async () => {
  await k.keyboard.press('ArrowRight');
  near(await takeViews(k), []);
  assert.equal((await ev(k)).keys.at(-1)[1], false);
});
await check('keyboard: first arrow shows the cursor at the middle and moves from there', async () => {
  await k.focus('#board');
  await k.keyboard.press('ArrowRight');
  assert.equal((await lastView(k)).cursor, CENTRE + 1);
});
await check('keyboard: WASD and arrows move; the edge stops the cursor', async () => {
  await k.keyboard.press('KeyS'); assert.equal((await lastView(k)).cursor, CENTRE + 9);
  await k.keyboard.press('KeyA'); assert.equal((await lastView(k)).cursor, CENTRE + 8);
  await k.keyboard.press('ArrowUp'); assert.equal((await lastView(k)).cursor, CENTRE);
  for (let n = 0; n < 9; n++) await k.keyboard.press('KeyW');
  assert.ok((await lastView(k)).cursor < 8, 'cursor is not on the top row');
  for (let n = 0; n < 9; n++) await k.keyboard.press('KeyA');
  assert.equal((await lastView(k)).cursor, 0);
});
await check('keyboard: Space, Enter open and F, X flag the cursor tile', async () => {
  await takeActs(k);
  await k.keyboard.press('ArrowRight');   // cursor on tile 1
  await takeActs(k);
  await k.keyboard.press('Space'); await k.keyboard.press('Enter');
  near(await takeActs(k), [['open', 1], ['open', 1]]);
  await k.keyboard.press('KeyF'); await k.keyboard.press('KeyX');
  near(await takeActs(k), [['flag', 1], ['flag', 1]]);
});
await check('keyboard: Space does not scroll the page', async () => {
  await k.keyboard.press('Space');
  assert.equal((await ev(k)).keys.at(-1)[1], true);
  assert.equal(await k.evaluate(() => window.scrollY), 0);
});
await check('keyboard: holding a key repeats movement only, never open or flag', async () => {
  await k.keyboard.press('ArrowRight');    // cursor on tile 2 (was 1, so this is 2)
  await takeActs(k);
  await k.keyboard.down('ArrowRight'); await k.keyboard.down('ArrowRight'); await k.keyboard.down('ArrowRight');
  await k.keyboard.up('ArrowRight');
  assert.equal((await lastView(k)).cursor, 5);
  await k.keyboard.down('Space'); await k.keyboard.down('Space'); await k.keyboard.down('Space');
  await k.keyboard.up('Space');
  near(await takeActs(k), [['open', 5]]);
});
await check('keyboard: Ctrl, Meta and Alt combinations are left alone', async () => {
  const before = (await lastView(k)).cursor;
  await takeViews(k);
  for (const mod of ['Control', 'Meta', 'Alt']) {
    await k.keyboard.down(mod); await k.keyboard.press('ArrowLeft'); await k.keyboard.press('KeyF');
    await k.keyboard.up(mod);
    assert.equal((await ev(k)).keys.at(-1)[1], false, `${mod}+key was prevented`);
  }
  near(await takeViews(k), []);
  near(await takeActs(k), []);
  assert.equal(before, 5);
});
await check('keyboard: after a mouse click the cursor hides; the next key brings it back on that tile', async () => {
  await k.mouse.click(C(50).x, C(50).y);
  near(await takeActs(k), [['open', 50]]);
  assert.equal((await lastView(k)).cursor, -1);
  await k.keyboard.press('Space');          // the first key only shows the cursor
  near(await takeActs(k), []);
  assert.equal((await lastView(k)).cursor, 50);
  await k.keyboard.press('Space');
  near(await takeActs(k), [['open', 50]]);
});
await check('keyboard: dispose removes every listener', async () => {
  await k.evaluate(() => window.__input.dispose());
  await takeViews(k);
  await k.mouse.click(C(55).x, C(55).y);
  await k.focus('#board');
  await k.keyboard.press('ArrowRight'); await k.keyboard.press('Space');
  near(await takeActs(k), []);
  near(await takeViews(k), []);
});
await k.close();

// ---- touch (mobile context) ----
const T = await openPage(mob);
let touches = [];
const cdp = await T.context().newCDPSession(T);
const send = async (type, list) => {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: list.map(p => ({ x: p.x, y: p.y, id: p.id })) });
  await T.waitForTimeout(40);
};
async function clearTouches() { if (touches.length) await send('touchEnd', touches); touches = []; }
async function down(id, pt) { touches.push({ id, ...pt }); await send('touchStart', touches); }
async function move(id, pt) { const p = touches.find(q => q.id === id); Object.assign(p, pt); await send('touchMove', touches); }
async function up(id) { const p = touches.find(q => q.id === id); touches = touches.filter(q => q.id !== id); await send('touchEnd', [p]); }
const wait = ms => T.waitForTimeout(ms);
const tap = async i => { await down(1, C(i)); await up(1); };
const mode = m => T.evaluate(x => window.__input.setMode(x), m);
const takeGests = () => T.evaluate(() => window.__gests.splice(0));
const zoomedIs = on => T.evaluate(x => { window.__zoomed = x; }, on);
// What a list of zoom and pan calls does to a board point that starts at (x, y).
const follow = (list, x, y) => list.reduce(([px, py], [type, a, b, c]) =>
  type === 'zoom' ? [b + (px - b) * a, c + (py - c) * a] : [px + a, py + b], [x, y]);
const close = (a, b) => a.forEach((v, n) => assert.ok(Math.abs(v - b[n]) < 0.01, `${a} is not ${b}`));
const runTouch = async (name, fn) => {
  await check(name, async () => {
    try { await fn(); } finally {
      await clearTouches(); await takeActs(T); await takeViews(T); await takeGests();
      await zoomedIs(false);
    }
  });
};

await runTouch('touch: a tap opens the tile once, and no mouse click follows', async () => {
  await tap(10);
  near(await takeActs(T), [['open', 10]]);
  assert.equal((await ev(T)).click, 0, 'a ghost click was dispatched');
});
await runTouch('touch: a tap in flag mode flags', async () => {
  await mode('flag'); await tap(11); await mode('open');
  near(await takeActs(T), [['flag', 11]]);
});
await runTouch('touch: a hold fires the other mode while still held, and the release does nothing', async () => {
  await down(1, C(12)); await wait(450);
  near(await takeActs(T), [['flag', 12]]);
  await up(1);
  near(await takeActs(T), []);
});
await runTouch('touch: a hold fires once however long it lasts', async () => {
  await down(1, C(13)); await wait(900); await up(1);
  near(await takeActs(T), [['flag', 13]]);
});
await runTouch('touch: a hold in flag mode opens', async () => {
  await mode('flag'); await down(1, C(14)); await wait(450); await up(1); await mode('open');
  near(await takeActs(T), [['open', 14]]);
});
await runTouch('touch: moving more than 12 px cancels for good, even if the finger comes back', async () => {
  await down(1, C(15)); await move(1, { x: C(15).x + 15, y: C(15).y });
  await wait(400);
  await move(1, C(15)); await up(1);
  near(await takeActs(T), []);
});
await runTouch('touch: moving 12 px or less still taps', async () => {
  await down(1, C(16)); await move(1, { x: C(16).x + 10, y: C(16).y }); await up(1);
  near(await takeActs(T), [['open', 16]]);
});
await runTouch('touch: a second finger cancels both', async () => {
  await down(1, C(17)); await down(2, C(18)); await wait(400);
  await up(1); await up(2);
  near(await takeActs(T), []);
});
await runTouch('touch: pointercancel cancels the hold', async () => {
  await down(1, C(19)); await send('touchCancel', []); touches = [];
  await wait(400);
  near(await takeActs(T), []);
});
await runTouch('touch: setEnabled(false) mid-hold, the timer never fires', async () => {
  await down(1, C(20));
  await T.evaluate(() => window.__input.setEnabled(false));
  await wait(400); await up(1);
  near(await takeActs(T), []);
  await T.evaluate(() => window.__input.setEnabled(true));
});
await runTouch('touch: window blur mid-hold, the timer never fires', async () => {
  await down(1, C(21));
  await T.evaluate(() => window.dispatchEvent(new Event('blur')));
  await wait(400); await up(1);
  near(await takeActs(T), []);
});
await runTouch('touch: the press shows while the finger is down, and hover stays off', async () => {
  await down(1, C(22));
  const v = await lastView(T);
  assert.deepEqual([v.press, v.hover], [22, -1]);
  await up(1);
  assert.equal((await lastView(T)).press, -1);
});
await runTouch('touch: the board does not scroll or zoom under a drag', async () => {
  await down(1, C(60));
  for (let s = 1; s <= 5; s++) await move(1, { x: C(60).x, y: C(60).y - s * 40 });
  await up(1);
  assert.equal(await T.evaluate(() => window.scrollY), 0);
  near(await takeActs(T), []);
});
await runTouch('touch: no text selection, no callout, no menu on a long press', async () => {
  // Chromium has no computed -webkit-touch-callout, so read the inline value the module sets.
  const s = await T.evaluate(() => {
    const b = document.getElementById('board'), cs = getComputedStyle(b);
    return [cs.touchAction, cs.userSelect, cs.webkitUserSelect, b.style.webkitTouchCallout];
  });
  near(s, ['none', 'none', 'none', 'none']);
  await down(1, C(30)); await wait(700); await up(1);
  const e = await ev(T);
  assert.equal(e.cmPrevented, e.cm, 'an unprevented context menu opened');
  assert.equal(await T.evaluate(() => getSelection().toString()), '');
});

// ---- pinch and pan (fake callbacks) ----
await runTouch('pinch: the board points under both fingers stay under them, and nothing opens', async () => {
  const a = { x: 180, y: 180 }, b = { x: 220, y: 220 }, A = { x: 90, y: 130 }, B = { x: 290, y: 330 };
  await down(1, a); await down(2, b);
  await move(1, { x: 179, y: 179 }); await takeGests();   // one finger moved: no pinch yet
  await move(2, { x: 240, y: 240 }); await takeGests();   // now both have: the pinch is on
  const from = [{ x: 179, y: 179 }, { x: 240, y: 240 }];
  await move(1, { x: 140, y: 150 }); await move(2, { x: 270, y: 300 }); await move(1, A); await move(2, B);
  const g = await takeGests();
  const f = g.reduce((n, [type, a1]) => (type === 'zoom' ? n * a1 : n), 1);
  close([f], [Math.hypot(200, 200) / Math.hypot(61, 61)]);
  // Fingers turn a little on the way, so check the middle: it is what zoom and pan can keep in place.
  close(follow(g, (from[0].x + from[1].x) / 2, (from[0].y + from[1].y) / 2), [(A.x + B.x) / 2, (A.y + B.y) / 2]);
  await up(1); await wait(350); await up(2);
  near(await takeActs(T), []);
});
await runTouch('pinch: neither finger acts when it lifts, first or last, also on its own tile', async () => {
  for (const order of [[1, 2], [2, 1]]) {
    await down(1, C(9)); await down(2, C(30));
    await move(1, { x: C(9).x - 10, y: C(9).y }); await move(2, { x: C(30).x + 10, y: C(30).y });
    await move(1, C(9)); await move(2, C(30));
    assert.ok((await takeGests()).length, 'no pinch, so the check proves nothing');
    await up(order[0]); await wait(350); await up(order[1]);
  }
  near(await takeActs(T), []);
});
await runTouch('pinch: a finger put down again after one lifts does not act either', async () => {
  await down(1, C(9)); await down(2, C(30));
  await up(1); await down(3, C(12)); await up(3); await wait(350); await up(2);
  near(await takeActs(T), []);
});
await runTouch('pinch: one moving finger next to a still one does not zoom', async () => {
  await down(1, C(9)); await down(2, C(30));
  for (const d of [20, 40, 60]) await move(2, { x: C(30).x, y: C(30).y + d });
  near(await takeGests(), []);
  near(await takeActs(T), []);
});
await runTouch('pinch: two overlapping taps that wobble do not nudge the zoom', async () => {
  await down(1, C(9)); await down(2, C(30));
  await move(1, { x: C(9).x + 4, y: C(9).y }); await move(2, { x: C(30).x, y: C(30).y + 5 });
  await up(1); await up(2);
  near(await takeGests(), []);
});
await runTouch('touch: two quick thumbs, one after the other, are two taps, zoomed or not', async () => {
  for (const z of [false, true]) {
    await zoomedIs(z);
    await down(1, C(9)); await up(1); await down(2, C(30)); await up(2);
    near(await takeActs(T), [['open', 9], ['open', 30]]);
  }
  near(await takeGests(), []);
});
await runTouch('pan: zoomed, one finger past 12 px pans, never acts, and keeps panning back at the start', async () => {
  await zoomedIs(true);
  await down(1, C(27)); await move(1, { x: C(27).x + 8, y: C(27).y });
  near(await takeGests(), []);
  await move(1, { x: C(27).x + 30, y: C(27).y - 10 }); await move(1, C(27));
  near(await takeGests(), [['pan', 22, -10], ['pan', -30, 10]]);
  await wait(350); await up(1);
  near(await takeActs(T), []);
});
await runTouch('pan: zoomed, a drag that starts off the tiles pans too', async () => {
  await zoomedIs(true);
  await T.evaluate(() => { const b = document.getElementById('board'); b.style.width = '340px'; });
  try {
    await down(1, { x: 370, y: 200 }); await move(1, { x: 340, y: 200 });
    near(await takeGests(), [['pan', -30, 0]]);
  } finally { await T.evaluate(() => { document.getElementById('board').style.width = ''; }); }
});
await runTouch('pan: not zoomed, a drag only cancels', async () => {
  await down(1, C(27)); await move(1, { x: C(27).x + 40, y: C(27).y }); await up(1);
  near(await takeGests(), []);
  near(await takeActs(T), []);
});
await runTouch('pan: a hold that has flagged never pans or pinches', async () => {
  await zoomedIs(true);
  await down(1, C(27)); await wait(350);
  await move(1, { x: C(27).x + 40, y: C(27).y });
  await down(2, C(50)); await move(2, { x: C(50).x + 40, y: C(50).y }); await move(1, { x: C(27).x + 60, y: C(27).y });
  near(await takeGests(), []);
  await up(2); await up(1);
  near(await takeActs(T), [['flag', 27]]);
});
await runTouch('pan: after a pinch the finger that stays pans on without a jump', async () => {
  await zoomedIs(true);
  await down(1, C(9)); await down(2, C(30));
  await move(1, { x: C(9).x - 20, y: C(9).y }); await move(2, { x: C(30).x + 20, y: C(30).y });
  await up(1); await takeGests();
  await move(2, { x: C(30).x + 25, y: C(30).y });
  near(await takeGests(), [['pan', 5, 0]]);
  await up(2);
  near(await takeActs(T), []);
});
await runTouch('pinch: setEnabled(false) or a cancel ends it, and the next tap is a tap', async () => {
  for (const stop of [() => T.evaluate(() => { window.__input.setEnabled(false); window.__input.setEnabled(true); }), () => send('touchCancel', [])]) {
    await down(1, C(9)); await down(2, C(30));
    await move(1, { x: C(9).x - 20, y: C(9).y }); await move(2, { x: C(30).x + 20, y: C(30).y });
    await stop(); await takeGests();
    await clearTouches().catch(() => { touches = []; });
    near(await takeActs(T), []);
    await tap(20);
    near(await takeActs(T), [['open', 20]]);
    near(await takeGests(), []);
  }
});
await runTouch('without zoom, pan and zoomed: pinch and drag do nothing and throw nothing', async () => {
  const errors = [];
  T.on('pageerror', e => errors.push(e.message));
  await T.goto(URL + '?plain');
  await T.waitForFunction(() => window.__input);
  await down(1, C(9)); await down(2, C(30));
  await move(1, { x: C(9).x - 20, y: C(9).y }); await move(2, { x: C(30).x + 20, y: C(30).y });
  await up(1); await up(2);
  await down(1, C(9)); await move(1, C(12)); await up(1);
  near(await takeActs(T), []);
  await tap(20);
  near(await takeActs(T), [['open', 20]]);
  near(errors, []);
});
await T.close();

await browser.close();
console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
