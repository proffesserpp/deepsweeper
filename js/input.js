// Mouse, pen/touch and keyboard for the board. This only decides when a gesture is a tap, a hold or a
// chord, a pinch or a pan; the board decides what it does. When unsure, do nothing: one false open costs a whole race.

const HOLD = 280, SLOP = 12;
const BUTTON_BIT = [1, 4, 2];   // event.button -> event.buttons bit (middle and right are swapped)
const MOVES = { ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0] };
const ACTS = { Space: 'open', Enter: 'open', KeyF: 'flag', KeyX: 'flag' };
const other = m => (m === 'open' ? 'flag' : 'open');

export function createInput(canvas, { pick, move, act, view, zoom, pan, zoomed }) {
  let mode = 'open', enabled = true, kb = false;  // kb: the keyboard cursor is showing
  let hover = -1, press = -1, last = -1;          // last: the tile the pointer or keyboard used last
  let mg = null;                                  // mouse gesture: { btn, tile, spoiled, up }
  // pointerId -> { x0, y0, x, y, tile, mode, timer, dead, fired, pans }: down at x0, y0, now at x, y.
  // dead: may not open or flag any more. It can still pan or pinch.
  const touches = new Map();
  let pinch = false;                              // the two fingers down are zooming
  const off = [];
  let shown = '-1 -1 -1';

  const listen = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    off.push(() => target.removeEventListener(type, fn, opts));
  };
  function tileAt(x, y) {
    const r = canvas.getBoundingClientRect();
    if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) return -1;
    const i = pick(x, y);
    return Number.isInteger(i) && i >= 0 ? i : -1;
  }
  function centreTile() {
    const r = canvas.getBoundingClientRect();
    return tileAt(r.left + r.width / 2, r.top + r.height / 2);
  }
  function refresh() {
    const cursor = kb ? last : -1;
    const key = `${hover} ${press} ${cursor}`;
    if (key === shown) return;
    shown = key;
    view({ hover, press, cursor });
  }
  function pressFrom() {
    press = mg && !mg.spoiled && !mg.up ? mg.tile : -1;
    for (const t of touches.values()) if (!t.dead && t.tile >= 0) press = t.tile;
    refresh();
  }
  const gone = t => Math.hypot(t.x - t.x0, t.y - t.y0);
  function kill(t) { t.dead = true; clearTimeout(t.timer); }
  function clearAll() {
    for (const t of touches.values()) kill(t);
    touches.clear();
    mg = null;
  }
  function reset() { clearAll(); hover = -1; pressFrom(); }
  // Showing the cursor the first time does not act: the tile was chosen before, not by this key.
  function show() { kb = true; if (last < 0) last = centreTile(); }

  function down(e) {
    if (!enabled) return;
    canvas.focus({ preventScroll: true });
    kb = false;
    if (e.pointerType === 'mouse') {
      if (e.button > 2) return;
      if (e.buttons & ~BUTTON_BIT[e.button]) {      // another button is already down: no gesture at all
        if (mg) mg.spoiled = true;
      } else {
        const tile = tileAt(e.clientX, e.clientY);
        const btn = e.button === 0 && e.ctrlKey ? 2 : e.button;   // Ctrl+click is a right click on a Mac
        mg = { btn, tile, spoiled: false, up: false };
        if (tile >= 0) last = tile;
        if (btn === 2 && tile >= 0) act('flag', tile);
        canvas.setPointerCapture(e.pointerId);
      }
      pressFrom();
      return;
    }
    const tile = tileAt(e.clientX, e.clientY);
    const second = touches.size > 0;
    for (const o of touches.values()) kill(o);
    const t = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, tile, mode, timer: 0, dead: second || tile < 0, fired: false, pans: false };
    pinch = false;
    touches.set(e.pointerId, t);
    canvas.setPointerCapture(e.pointerId);
    if (!t.dead) {
      last = tile;
      t.timer = setTimeout(() => { t.fired = true; navigator.vibrate?.(12); act(other(t.mode), t.tile); }, HOLD);
    }
    pressFrom();
  }
  function moved(e) {
    if (!enabled) return;
    if (e.pointerType === 'mouse') {
      kb = false;
      hover = tileAt(e.clientX, e.clientY);
      if (hover >= 0) last = hover;
      refresh();
      return;
    }
    const t = touches.get(e.pointerId);
    if (!t) return;
    const { x, y } = t;                             // where this finger was
    t.x = e.clientX; t.y = e.clientY;
    const far = gone(t) > SLOP;
    if (far && !t.dead) { kill(t); pressFrom(); }
    if (touches.size === 1) {
      if (far && !t.fired && zoomed?.()) t.pans = true;
      if (t.pans) pan?.(t.x - x, t.y - y);
    } else if (touches.size === 2) {
      const [a, b] = touches.values(), o = a === t ? b : a;
      if (t.fired || o.fired) return;
      // Both must move, and together past SLOP, so two overlapping taps do not nudge the zoom.
      if (gone(t) && gone(o) && gone(t) + gone(o) > SLOP) pinch = true;
      if (!pinch) return;
      const dist = (px, py) => Math.max(1, Math.hypot(px - o.x, py - o.y));
      zoom?.(dist(t.x, t.y) / dist(x, y), (x + o.x) / 2, (y + o.y) / 2);   // about the old middle, then follow it
      pan?.((t.x - x) / 2, (t.y - y) / 2);
    }
  }
  function up(e) {
    if (!enabled) return;
    if (e.pointerType === 'mouse') {
      const g = mg;
      if (g && e.button === g.btn) {
        // Left or middle, released on the tile it went down on. Right already flagged on press.
        if (!g.spoiled && g.btn !== 2 && g.tile >= 0 && tileAt(e.clientX, e.clientY) === g.tile) act('open', g.tile);
        g.up = true;
      }
      if (!e.buttons) mg = null;
      pressFrom();
      return;
    }
    const t = touches.get(e.pointerId);
    if (!t) return;
    touches.delete(e.pointerId);
    clearTimeout(t.timer);
    if (!t.dead && !t.fired && tileAt(e.clientX, e.clientY) === t.tile) act(t.mode, t.tile);
    pressFrom();
  }
  function lost(e) {
    const t = touches.get(e.pointerId);
    if (t) { kill(t); touches.delete(e.pointerId); pressFrom(); }
  }
  function key(e) {
    if (!enabled || e.ctrlKey || e.metaKey || e.altKey) return;
    const d = MOVES[e.code], type = ACTS[e.code];
    if (!d && !type) return;
    e.preventDefault();   // Space must not scroll the page
    if (d) {
      show();
      if (last >= 0) { const n = move(last, d[0], d[1]); if (Number.isInteger(n) && n >= 0) last = n; }
      refresh();
    } else if (!kb) {
      show(); refresh();
    } else if (!e.repeat && last >= 0) {
      act(type, last);
    }
  }

  canvas.style.touchAction = 'none';
  Object.assign(canvas.style, { userSelect: 'none', webkitUserSelect: 'none', webkitTouchCallout: 'none' });
  if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;
  listen(canvas, 'pointerdown', down);
  listen(canvas, 'pointermove', moved);
  listen(canvas, 'pointerup', up);
  listen(canvas, 'pointercancel', () => { clearAll(); pressFrom(); });
  listen(canvas, 'lostpointercapture', lost);
  listen(canvas, 'pointerleave', e => { if (e.pointerType === 'mouse') { hover = -1; refresh(); } });
  listen(canvas, 'mousedown', e => { if (e.button) e.preventDefault(); });   // no middle-click autoscroll
  listen(canvas, 'contextmenu', e => e.preventDefault());
  // No scroll, zoom or ghost click from the board (iOS honours the touch events, not just touch-action).
  for (const type of ['touchmove', 'touchend', 'gesturestart']) listen(canvas, type, e => e.preventDefault(), { passive: false });
  listen(canvas, 'keydown', key);
  listen(window, 'blur', reset);

  return {
    setMode(m) { mode = m === 'flag' ? 'flag' : 'open'; },
    setEnabled(on) { enabled = !!on; if (!enabled) reset(); },
    dispose() { enabled = false; clearAll(); for (const f of off) f(); off.length = 0; },
  };
}
