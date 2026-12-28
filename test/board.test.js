import test from 'node:test';
import assert from 'node:assert/strict';
import { SIZES, makeBoard, neighbors, createField, act, progress, packOpen, unpackOpen, deduce } from '../js/board.js';

// A board from a picture: * is a mine. Start is empty, so every cell is closed.
function draw(...rows) {
  const w = rows[0].length, mines = Uint8Array.from(rows.join(''), (c) => c === '*');
  const board = { size: 'medium', w, h: rows.length, mines, start: [], safe: mines.filter((m) => !m).length };
  board.nums = mines.map((m, i) => (m ? 0 : neighbors(board, i).filter((n) => mines[n]).length));
  return board;
}
const cellsOf = (ev) => ev.cells.map((c) => c.i).sort((a, b) => a - b);
const hash = (board) => [...board.mines, ...board.start].reduce((h, v) => Math.imul(h ^ v, 16777619) >>> 0, 2166136261);

test('every board can be cleared from its start by deduction alone', () => {
  for (const size in SIZES) for (let seed = 0; seed < 300; seed++) {
    const board = makeBoard(size, seed * 7919, 1 + (seed % 6)), field = createField(board), where = `${size} ${seed}`;
    assert.equal(board.mines.reduce((a, b) => a + b), SIZES[size].mines, where);
    assert.equal(board.safe, board.w * board.h - SIZES[size].mines);
    assert.ok(board.start.length * 8 >= board.safe && board.start.length * 4 <= board.safe, `${where}: start ${board.start.length}`);
    while (field.left) {
      const { safe, mines } = deduce(board, field);
      assert.ok(safe.length, `${where}: stuck with ${field.left} left`);
      assert.ok(mines.every((i) => board.mines[i]), `${where}: wrong mine`);
      for (const i of safe) act(board, field, 'open', i);
      assert.ok(!field.dead, `${where}: wrong safe cell`);
    }
    assert.equal(progress(board, field.open), 1);
  }
});

test('nums and start are what the mines say', () => {
  const board = makeBoard('medium', 5, 1);
  const open = new Set(board.start);
  assert.equal(open.size, board.start.length);
  board.mines.forEach((m, i) => { if (!m) assert.equal(board.nums[i], neighbors(board, i).filter((n) => board.mines[n]).length); });
  for (const i of board.start) {
    assert.equal(board.mines[i], 0);
    if (!board.nums[i]) assert.ok(neighbors(board, i).every((n) => open.has(n)));
  }
});

test('same numbers, same board', () => {
  const golden = [['small', 0, 1, 1650685894], ['small', 123456789, 3, 2189481148], ['medium', 0, 1, 2837081159], ['medium', 1, 1, 3826096425], ['medium', 1, 2, 2053960077], ['medium', 4294967295, 1, 1018839857], ['large', 42, 1, 797397221], ['large', 3141592653, 9, 4292675397]];
  for (const [size, seed, k, want] of golden) assert.equal(hash(makeBoard(size, seed, k)), want, `${size} ${seed} ${k}`);
  assert.deepEqual(makeBoard('small', -1, 1), makeBoard('small', 4294967295, 1));
  for (const junk of [NaN, Infinity, null, undefined, 'x', {}, 1e300, 0.5]) assert.equal(hash(makeBoard('small', junk, 1)), hash(makeBoard('small', 0, 1)));
  assert.equal(makeBoard('constructor', 1, 1).size, 'medium');
});

test('the next attempt is a very different board', () => {
  for (let k = 1; k < 20; k++) {
    const a = makeBoard('medium', 77, k), b = makeBoard('medium', 77, k + 1);
    assert.ok(a.mines.filter((m, i) => m && b.mines[i]).length < 17, `k ${k}`);
  }
});

test('neighbors: corner, edge, middle, and a copy each time', () => {
  const board = draw('....', '....', '....');
  assert.deepEqual(neighbors(board, 0), [1, 4, 5]);
  assert.deepEqual(neighbors(board, 7), [2, 3, 6, 10, 11]);
  assert.equal(neighbors(board, 5).length, 8);
  neighbors(board, 0).pop();
  assert.equal(neighbors(board, 0).length, 3);
});

test('open floods from a 0, with ring distances, and clears', () => {
  const board = draw('....*', '.....', '.....', '*....'), field = createField(board);
  const [ev, end] = act(board, field, 'open', 0);
  assert.equal(ev.from, 0);
  assert.equal(ev.cells.length, 18);
  assert.deepEqual(ev.cells.find((c) => c.i === 19), { i: 19, d: 4 });
  assert.deepEqual(ev.cells.find((c) => c.i === 0), { i: 0, d: 0 });
  assert.deepEqual(end, { type: 'clear' });
  assert.equal(field.left, 0);
  assert.deepEqual(act(board, field, 'flag', 4), []);
});

test('flood does not open or pass flagged tiles', () => {
  const board = draw('.......*', '.......*'), field = createField(board);
  for (const i of [3, 11]) assert.deepEqual(act(board, field, 'flag', i), [{ type: 'flag', i, on: true }]);
  const [ev] = act(board, field, 'open', 0);
  assert.deepEqual(cellsOf(ev), [0, 1, 2, 8, 9, 10]);
  assert.equal(field.left, 8);
  assert.deepEqual(act(board, field, 'open', 3), [{ type: 'nope', i: 3 }]);
  assert.deepEqual(act(board, field, 'open', 2), [{ type: 'nope', i: 2 }]); // a 0 with flags next to it
  assert.deepEqual(act(board, field, 'flag', 3), [{ type: 'flag', i: 3, on: false }]);
});

test('chord opens, refuses, does nothing, or booms', () => {
  const board = draw('*...', '....', '...*'), setup = () => { const f = createField(board); act(board, f, 'open', 5); return f; };
  for (const type of ['open', 'flag']) {
    let field = setup();
    assert.deepEqual(act(board, field, type, 5), [{ type: 'nope', i: 5 }]);
    act(board, field, 'flag', 0);
    const [ev] = act(board, field, type, 5);
    assert.equal(ev.from, 5);
    assert.deepEqual(cellsOf(ev), [1, 2, 3, 4, 6, 7, 8, 9, 10]);
    assert.ok(ev.cells.every((c) => c.d === (c.i % 4 === 3 ? 2 : 1)));
    assert.deepEqual(act(board, field, type, 5), []);

    field = setup();
    act(board, field, 'flag', 1);
    const before = field.open.slice();
    assert.deepEqual(act(board, field, type, 5), [{ type: 'boom', i: 0 }]);
    assert.equal(field.dead, true);
    assert.deepEqual(field.open, before);
    assert.deepEqual(act(board, field, 'open', 10), []);
    assert.deepEqual(act(board, field, 'flag', 10), []);
  }
});

test('opening a mine booms, a tap off the board is ignored', () => {
  const board = draw('*..'), field = createField(board);
  assert.deepEqual(act(board, field, 'open', -1), []);
  assert.deepEqual(act(board, field, 'open', 0), [{ type: 'boom', i: 0 }]);
  assert.equal(field.open[0], 0);
});

test('progress starts at 0 and never leaves 0..1', () => {
  const board = makeBoard('small', 3, 1), field = createField(board);
  assert.equal(progress(board, field.open), 0);
  assert.equal(progress(board, new Uint8Array(117)), 0);
  act(board, field, 'open', deduce(board, field).safe[0]);
  assert.ok(progress(board, field.open) > 0 && progress(board, field.open) < 1);
});

test('pack and unpack', () => {
  for (const size in SIZES) {
    const board = makeBoard(size, 9, 2), field = createField(board), str = packOpen(field.open);
    assert.deepEqual(unpackOpen(str, board), field.open);
    const all = board.mines.map((m) => 1 - m);
    assert.deepEqual(unpackOpen(packOpen(all), board), all);

    const hit = field.open.slice();
    hit[board.mines.indexOf(1)] = 1;
    const bad = [packOpen(hit), str.slice(4), str + 'AAAA', str.slice(0, -1) + '!', ' ' + str.slice(1), 'é'.repeat(str.length), '', undefined, null, 7, {}, [str], { length: str.length }, new String(str)];
    for (const b of bad) assert.equal(unpackOpen(b, board), null, String(b));
  }
  const small = makeBoard('small', 9, 2), spare = Uint8Array.from({ length: 120 }, (_, i) => +(i === 119));
  assert.equal(unpackOpen(packOpen(spare), small), null, 'bits past the last cell');
});

test('deduce never looks at the mines or at closed numbers', () => {
  const real = makeBoard('medium', 21, 1), field = createField(real);
  const nums = new Proxy(real.nums, { get(t, key) { if (/^\d+$/.test(key) && !field.open[key]) throw new Error(`peeked at ${key}`); return t[key]; } });
  const blind = { size: real.size, w: real.w, h: real.h, start: real.start, safe: real.safe, nums, get mines() { throw new Error('peeked'); } };
  while (field.left) for (const i of deduce(blind, field).safe) act(real, field, 'open', i);
  assert.equal(field.dead, false);
});

test('making a board is fast', () => {
  for (const size in SIZES) {
    const took = Array.from({ length: 300 }, (_, i) => { const t = performance.now(); makeBoard(size, i * 104729, 1); return performance.now() - t; }).sort((a, b) => a - b);
    console.log(`# ${size}: median ${took[150].toFixed(2)} ms, worst ${took[299].toFixed(2)} ms`);
    assert.ok(took[150] < 50 && took[299] < 250);
  }
});
