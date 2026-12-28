import test from 'node:test';
import assert from 'node:assert/strict';
import { SIZES, makeBoard, neighbors, createField, act, deduce } from '../js/board.js';
import { explain } from '../js/coach.js';

/* ---------- the judge: knows nothing of how coach.js works, only what the numbers say ---------- */

const distance = ({ w }, a, b) => Math.max(Math.abs(a % w - b % w), Math.abs(Math.floor(a / w) - Math.floor(b / w)));
const ruleOf = (board, open, c) => ({ need: board.nums[c], tiles: neighbors(board, c).filter((t) => !open[t]) });
const counterOf = (board, open) => ({ need: SIZES[board.size].mines, tiles: [...open.keys()].filter((t) => !open[t]) });
const numbersOf = (board, open, i) => [...open.keys()].filter((c) => open[c]).sort((a, b) => distance(board, a, i) - distance(board, b, i)).map((c) => ruleOf(board, open, c)).filter((r) => r.tiles.length);

// A layout of mines that keeps every rule and everything in `known` (tile -> 0 | 1), or null when there is none.
// Tries everything, in the order of the rules. `hint` only says which value to try first.
function layout(rules, known, hint) {
  const put = new Map(known);
  let pick;
  for (let again = true; again;) {
    again = false;
    pick = undefined;
    for (const r of rules) {
      const free = r.tiles.filter((t) => !put.has(t)), need = r.need - r.tiles.reduce((sum, t) => sum + (put.get(t) ?? 0), 0);
      if (need < 0 || need > free.length) return null;
      if (!free.length) continue;
      if (!need || need === free.length) { for (const t of free) put.set(t, need ? 1 : 0); again = true; } else pick ??= free[0];
    }
  }
  if (pick === undefined) return put;
  const first = hint?.[pick] ?? 1;
  return layout(rules, [...put, [pick, first]], hint) ?? layout(rules, [...put, [pick, 1 - first]], hint);
}
const proves = (rules, t, v, known = []) => !layout(rules, [...known, [t, 1 - v]]);

// What one or two rules at a time teach when nobody ever looks at tile i.
function without(i, rules) {
  const known = new Map();
  for (let more = true; more;) {
    more = false;
    const left = rules.map((r) => ({ need: r.need - r.tiles.reduce((s, t) => s + (known.get(t) ?? 0), 0), tiles: r.tiles.filter((t) => !known.has(t)) })).filter((r) => r.tiles.length);
    for (const a of [...left, { need: 0, tiles: [] }]) for (const b of [...left, { need: 0, tiles: [] }]) {
      const own = a.tiles.filter((t) => !b.tiles.includes(t));
      if (a.need - b.need !== own.length) continue;
      for (const t of own) if (t !== i && !known.has(t)) { known.set(t, 1); more = true; }
      for (const t of b.tiles) if (t !== i && !a.tiles.includes(t) && !known.has(t)) { known.set(t, 0); more = true; }
    }
  }
  return known;
}

// Everything explain() claims, checked. chord = the number that was tapped, if it was a chord.
function judge(board, field, i, chord, where) {
  const { open, flags } = field, e = explain(board, field, i), rules = e.cells.map((c) => ruleOf(board, open, c));
  const numbers = numbersOf(board, open, i), counter = counterOf(board, open), all = [...numbers, counter];
  where += ` mine ${i} ${JSON.stringify(e)}`;
  assert.deepEqual(Object.keys(e), ['kind', 'tile', 'cells', 'tiles'], where);
  assert.ok(e.cells.every((c) => open[c]) && new Set(e.cells).size === e.cells.length, where);
  assert.deepEqual(new Set(e.tiles), new Set((rules.length ? rules : [counter]).flatMap((r) => r.tiles)), where);
  assert.ok(e.tiles.includes(e.tile) && !open[e.tile], where);
  if (chord !== undefined) assert.equal(e.kind, 'flag', where);

  if (e.kind === 'flag') {
    assert.ok(flags[e.tile] && !board.mines[e.tile], where);
    const [c] = e.cells, tapped = e.cells.length === 1 && rules[0].tiles.includes(i) && rules[0].tiles.filter((t) => flags[t]).length === board.nums[c];
    assert.ok(tapped || proves(rules, e.tile, 0), where);
    return e;
  }
  assert.deepEqual(explain({ ...board, mines: new Uint8Array(open.length) }, field, i), e, `${where}: peeked`);
  const beside = numbers.filter((r) => r.tiles.includes(i)), one = beside.some((r) => proves([r], i, 1));
  if (e.kind === 'one') { assert.ok(rules.length === 1 && proves(rules, i, 1), where); return e; }
  assert.ok(!one, `${where}: one number was enough`);
  if (e.kind === 'pair') { assert.ok(rules.length === 2 && proves(rules, i, 1), where); return e; }
  for (const a of beside) for (const b of numbers) if (b.tiles.some((t) => a.tiles.includes(t))) assert.ok(!proves([a, b], i, 1), `${where}: two numbers were enough`);

  if (e.kind === 'chain') {
    assert.equal(e.tile, i, where);
    assert.ok(proves(all, i, 1), `${where}: not proven at all`);
    assert.ok(proves(rules.length ? rules : all, i, 1, without(i, all)), `${where}: the last step does not follow`);
    return e;
  }
  assert.equal(e.kind, 'guess', where);
  const other = layout(all, [[i, 0]], board.mines);
  assert.ok(other, `${where}: it was provable`);
  assert.ok(!other.get(i) && all.every((r) => r.tiles.reduce((sum, t) => sum + other.get(t), 0) === r.need), where);
  assert.ok(!board.mines[e.tile] && proves(rules.length ? rules : all, e.tile, 0), `${where}: tile not proven safe`);
  assert.equal(distance(board, e.tile, i), Math.min(...deduce(board, field).safe.map((t) => distance(board, t, i))), `${where}: not the nearest`);
  return e;
}

/* ---------- pictures ---------- */

// * mine, o open, . closed and safe, F closed and safe with a wrong flag. Rows below hold the mines that are missing to 17.
function picture(rows) {
  const w = rows[0].length;
  let lack = 17 - rows.join('').replace(/[^*]/g, '').length;
  while (lack > 0) { rows = [...rows, '.'.repeat(w), '*'.repeat(Math.min(lack, w)).padEnd(w, '.')]; lack -= w; }
  const all = rows.join(''), at = (char) => Uint8Array.from(all, (c) => +(c === char)), mines = at('*');
  const board = { size: 'small', w, h: rows.length, mines, start: [], safe: mines.filter((m) => !m).length };
  board.nums = mines.map((m, i) => (m ? 0 : neighbors(board, i).filter((n) => mines[n]).length));
  return { board, field: { open: at('o'), flags: at('F'), dead: false, left: 1 } };
}
const see = ({ kind, tile, cells }) => ({ kind, tile, cells });

test('one number is enough when several do', () => {
  // three 1s prove mine 0 on their own
  const { board, field } = picture(['*oo', 'ooo', 'ooo', '...']);
  assert.deepEqual(see(judge(board, field, 0, undefined, 'corner')), { kind: 'one', tile: 0, cells: [1] });
});

test('two numbers: 1-2 along a wall', () => {
  // row 0 closed, row 1 open: 1 2 .. The 2 needs one more than the 1 and has one tile of its own.
  const { board, field } = picture(['..*.*', 'ooooo', 'ooooo']);
  const e = judge(board, field, 2, undefined, 'wall');
  assert.equal(e.kind, 'pair');
  assert.equal(e.cells.length, 2);
});

test('a chord through a wrong flag, also when the flag cannot be shown wrong', () => {
  const sure = picture(['*ooo', 'Fooo', 'oooo', 'oooo']);
  assert.deepEqual(act(sure.board, sure.field, 'open', 5), [{ type: 'boom', i: 0 }]);
  assert.deepEqual(see(judge(sure.board, sure.field, 0, 5, 'sure')), { kind: 'flag', tile: 4, cells: [8] }); // the 0 beside it
  const open = picture(['.F*', '.o.', '...']);
  assert.deepEqual(act(open.board, open.field, 'open', 4), [{ type: 'boom', i: 2 }]);
  assert.deepEqual(see(judge(open.board, open.field, 2, 4, 'open')), { kind: 'flag', tile: 1, cells: [4] });
});

test('a wrong flag somewhere else does not matter, nor does it hide a safe tile', () => {
  const { board, field } = picture(['*ooF', 'oooo', 'oooo']);
  assert.equal(judge(board, field, 0, undefined, 'elsewhere').kind, 'one');
});

test('only the mine counter: no numbers to point at', () => {
  // three rows, the first 17 tiles are all mines and all that is closed: nobody touches the far ones
  const { board, field } = picture(['*******', '*******', '***oooo']);
  const e = judge(board, field, 0, undefined, 'counter');
  assert.deepEqual([e.kind, e.cells, e.tiles.length], ['chain', [], 17]);
});

test('the counter together with several numbers', () => {
  // The end of a real board, five safe tiles left. No two rules settle mine 197, the count and all the numbers at once do.
  const board = makeBoard('medium', 1969, 1), field = createField(board), closed = [181, 184, 196, 198, 210];
  field.open = board.mines.map((m, t) => (m || closed.includes(t) ? 0 : 1));
  field.left = closed.length;
  const e = judge(board, field, 197, undefined, 'ending');
  assert.deepEqual([e.kind, e.cells], ['chain', []]);
});

/* ---------- many real positions ---------- */

let s = 20261228;
const below = (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor(s / 2 ** 32 * n); };
const oneOf = (list) => list[below(list.length)];

// Plays by the rules up to somewhere in the middle: sure moves, lucky guesses, and now and then a wrong flag that stays.
function play(size, seed) {
  const board = makeBoard(size, seed, 1), field = createField(board), goal = below(4) ? below(field.left) : below(6) + 1, luck = [0, 5, 25][seed % 3];
  const shut = () => [...field.open.keys()].filter((c) => !field.open[c] && !field.flags[c] && !board.mines[c]);
  while (field.left > goal) {
    const sure = deduce(board, field).safe.filter((c) => !field.flags[c]);
    if (!sure.length) { field.flags.fill(0); continue; }
    for (let n = below(6) + 1; n-- && field.left > goal;) {
      const c = oneOf(below(100) < luck ? shut() : sure);
      if (!field.open[c]) act(board, field, 'open', c); // on an open number it would be a chord
    }
    if (seed % 4 === 0 && field.left > 9 && !below(3)) act(board, field, 'flag', oneOf(shut()));
  }
  return { board, field };
}

test('every claim holds on random positions of every size', { timeout: 60000 }, () => {
  const kinds = {}, took = [];
  for (const [size, boards] of [['small', 260], ['medium', 170], ['large', 110]]) for (let seed = 1; seed <= boards; seed++) {
    const { board, field } = play(size, seed), where = `${size} ${seed}`, copy = () => ({ ...field, open: field.open.slice(), flags: field.flags.slice() });
    if (!field.left) continue; // the last 0 took the rest with it
    const mines = [...board.mines.keys()].filter((c) => board.mines[c]), edge = mines.filter((c) => neighbors(board, c).some((n) => field.open[n]));
    for (let n = 0; n < 6; n++) {
      const after = copy(), i = oneOf(n && edge.length ? edge : mines);
      assert.deepEqual(act(board, after, 'open', i), [{ type: 'boom', i }], where);
      const from = performance.now();
      explain(board, after, i);
      if (size === 'large') took.push(performance.now() - from);
      const { kind, cells } = judge(board, after, i, undefined, where);
      kinds[kind] = (kinds[kind] ?? 0) + 1;
      if (!cells.length) kinds.counter = (kinds.counter ?? 0) + 1;
    }
    // a chord with as many flags as the number says, one of them wrong
    const after = copy(), loose = [...after.open.keys()].filter((c) => {
      const around = neighbors(board, c).filter((n) => !after.open[n]);
      return after.open[c] && around.some((n) => board.mines[n]) && around.some((n) => !board.mines[n]);
    });
    if (!loose.length) continue;
    const c = oneOf(loose), around = neighbors(board, c).filter((n) => !after.open[n]);
    for (const n of around) after.flags[n] = 0;
    const wrong = oneOf(around.filter((n) => !board.mines[n])), right = around.filter((n) => board.mines[n]);
    right.splice(below(right.length), 1);
    for (const n of [wrong, ...right]) act(board, after, 'flag', n);
    const [boom] = act(board, after, 'open', c);
    assert.equal(boom.type, 'boom', where);
    judge(board, after, boom.i, c, where);
    kinds.chord = (kinds.chord ?? 0) + 1;
  }
  took.sort((a, b) => a - b);
  console.log(JSON.stringify(kinds), `large: median ${took[took.length >> 1].toFixed(2)} ms, slowest ${took.at(-1).toFixed(2)} ms`);
  for (const kind of ['flag', 'one', 'pair', 'chain', 'guess', 'chord', 'counter']) assert.ok(kinds[kind] > 5, `too few ${kind}`);
  assert.ok(took[Math.floor(took.length * 0.99)] < 30, 'under 30 ms on large');
});
