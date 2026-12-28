// Every browser must build the same board from the same three numbers: integer maths only in here.
export const SIZES = { small: { w: 9, h: 13, mines: 17 }, medium: { w: 12, h: 18, mines: 34 }, large: { w: 14, h: 24, mines: 60 } };

const grids = new Map();
// near[i] = the cells touching i. far[i] = the cells whose neighbours can overlap those of i.
function gridOf({ w, h }) {
  const key = w * 1000 + h;
  if (!grids.has(key)) {
    const within = (r) => Array.from({ length: w * h }, (_, i) => {
      const x = i % w, y = (i - x) / w, list = [];
      for (let v = Math.max(0, y - r); v <= Math.min(h - 1, y + r); v++)
        for (let u = Math.max(0, x - r); u <= Math.min(w - 1, x + r); u++) if (v * w + u !== i) list.push(v * w + u);
      return list;
    });
    grids.set(key, { near: within(1), far: within(2) });
  }
  return grids.get(key);
}

export const neighbors = (board, i) => gridOf(board).near[i].slice();

// The bit operators also turn whatever a stranger sends into a plain 32-bit number.
function randomOf(seed, k) {
  let s = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(k, 0xc2b2ae35);
  return (n) => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

// Opens the cells in `from` and everything their 0s lead to. Flagged cells stay shut.
function spread(near, nums, open, flags, from) {
  const cells = [...from];
  for (const c of cells) open[c] = 1;
  for (let q = 0; q < cells.length; q++) {
    if (nums[cells[q]]) continue;
    for (const n of near[cells[q]]) if (!open[n] && !flags?.[n]) { open[n] = 1; cells.push(n); }
  }
  return cells;
}

// Everything that follows from the open numbers. Reads nums of open cells only.
// Returns know[i]: 0 unsure, 1 safe, 2 mine. With `play` it opens what it finds safe and carries on.
function think(board, open, play) {
  const { nums } = board, { near, far } = gridOf(board), size = open.length;
  const know = new Uint8Array(size), unsure = new Uint8Array(size), found = new Uint8Array(size), queued = new Uint8Array(size);
  const todo = [], pairs = [];
  let unknown = size, hidden = SIZES[board.size].mines;

  const learn = (i, v) => {
    know[i] = v;
    unknown--;
    if (v === 2) hidden--;
    else if (play) open[i] = 1;
    for (const n of near[i]) {
      unsure[n]--;
      if (v === 2) found[n]++;
      if (open[n]) todo.push(n);
    }
    if (open[i]) todo.push(i);
  };
  // Settles every unsure cell of `cells` that does not touch `but`.
  const settle = (cells, v, but = -1) => {
    for (const n of cells) if (!know[n] && (but < 0 || !near[but].includes(n))) learn(n, v);
  };
  // Two overlapping numbers: if a needs as many more mines than b as a has cells of its own, those are all mines and b's own are safe.
  const compare = (a, b) => {
    const more = nums[a] - found[a] - nums[b] + found[b];
    if (more < 0 || more > unsure[a]) return false;
    let own = 0;
    for (const n of near[a]) if (!know[n] && !near[b].includes(n)) own++;
    if (own !== more || (!own && unsure[a] === unsure[b])) return false;
    settle(near[a], 2, b);
    settle(near[b], 1, a);
    return true;
  };
  const matchPairs = () => {
    while (pairs.length) {
      const a = pairs[pairs.length - 1];
      if (unsure[a]) for (const b of far[a]) if (open[b] && unsure[b] && (compare(a, b) || compare(b, a))) return true;
      queued[a] = 0;
      pairs.pop();
    }
    return false;
  };
  const countMines = () => {
    if (!unknown) return false;
    const all = know.keys();
    if (!hidden || hidden === unknown) { settle(all, hidden ? 2 : 1); return true; }
    for (let c = 0; c < size; c++) {
      if (!open[c] || !unsure[c] || unsure[c] === unknown) continue;
      const rest = hidden - nums[c] + found[c];
      if (!rest || rest === unknown - unsure[c]) { settle(all, rest ? 2 : 1, c); return true; }
    }
    return false;
  };

  for (let i = 0; i < size; i++) unsure[i] = near[i].length;
  for (let i = 0; i < size; i++) if (open[i] && !know[i]) learn(i, 1);
  do {
    while (todo.length) {
      const c = todo.pop(), need = nums[c] - found[c];
      if (!unsure[c]) continue;
      if (!need || need === unsure[c]) settle(near[c], need ? 2 : 1);
      else if (!queued[c]) { queued[c] = 1; pairs.push(c); }
    }
  } while (matchPairs() || countMines());
  return know;
}

export function makeBoard(size, seed, k) {
  if (!Object.hasOwn(SIZES, size)) size = 'medium';
  const { w, h, mines: count } = SIZES[size], total = w * h, safe = total - count;
  const { near } = gridOf(SIZES[size]), below = randomOf(seed, k);
  for (let tries = 0; ; tries++) {
    // About one layout in twenty is good, so 5000 misses never happen. If they do: all mines at the far end, which is always solvable.
    const giveUp = tries === 5000, mines = new Uint8Array(total);
    if (giveUp) mines.fill(1, safe);
    else for (let left = count; left;) { const i = below(total); if (!mines[i]) { mines[i] = 1; left--; } }
    const first = giveUp ? 0 : below(total);
    if (mines[first]) continue;
    const nums = Uint8Array.from(mines, (m, i) => { let sum = 0; if (!m) for (const n of near[i]) sum += mines[n]; return sum; });
    const board = { size, w, h, mines, nums, start: [], safe }, open = new Uint8Array(total);
    board.start = spread(near, nums, open, null, [first]);
    // An eighth to a quarter of the board: room to begin in several places, plenty left to race for.
    const fits = board.start.length * 8 >= safe && board.start.length * 4 <= safe;
    if (giveUp || (fits && !think(board, open, true).includes(0))) return board;
  }
}

export function createField(board) {
  const open = new Uint8Array(board.w * board.h);
  for (const i of board.start) open[i] = 1;
  return { open, flags: new Uint8Array(open.length), dead: false, left: board.safe - board.start.length };
}

export function act(board, field, type, i) {
  const { open, flags } = field, { near } = gridOf(board);
  if (field.dead || !field.left || !near[i]) return [];
  if (type === 'flag' && !open[i]) {
    flags[i] ^= 1;
    return [{ type: 'flag', i, on: !!flags[i] }];
  }
  let from = [i];
  if (open[i]) {
    if (near[i].reduce((sum, n) => sum + flags[n], 0) !== board.nums[i]) return [{ type: 'nope', i }];
    from = near[i].filter((n) => !open[n] && !flags[n]);
    if (!from.length) return [];
  } else if (flags[i]) return [{ type: 'nope', i }];

  const mine = from.find((n) => board.mines[n]);
  if (mine !== undefined) {
    field.dead = true;
    return [{ type: 'boom', i: mine }];
  }
  const { w } = board, x = i % w, y = (i - x) / w;
  const cells = spread(near, board.nums, open, flags, from).map((c) => ({ i: c, d: Math.max(Math.abs((c % w) - x), Math.abs(Math.floor(c / w) - y)) }));
  field.left -= cells.length;
  const events = [{ type: 'open', from: i, cells }];
  if (!field.left) events.push({ type: 'clear' });
  return events;
}

export function progress(board, open) {
  const begun = board.start.length;
  return Math.max(0, (open.reduce((sum, o) => sum + o, 0) - begun) / (board.safe - begun));
}

export function packOpen(open) {
  const bytes = new Uint8Array(Math.ceil(open.length / 8));
  open.forEach((o, i) => { if (o) bytes[i >> 3] |= 1 << (i & 7); });
  return btoa(String.fromCharCode(...bytes));
}

export function unpackOpen(str, board) {
  const open = new Uint8Array(board.w * board.h);
  if (typeof str !== 'string' || str.length !== packOpen(open).length) return null;
  let raw;
  try { raw = atob(str); } catch { return null; }
  for (let i = 0; i < open.length; i++) {
    open[i] = (raw.charCodeAt(i >> 3) >> (i & 7)) & 1;
    if (open[i] && board.mines[i]) return null;
  }
  return packOpen(open) === str ? open : null; // spare bits, spaces and missing padding do not survive the round trip
}

export function deduce(board, field) {
  const safe = [], mines = [];
  think(board, field.open, false).forEach((v, i) => { if (v === 2) mines.push(i); else if (v && !field.open[i]) safe.push(i); });
  return { safe, mines };
}
