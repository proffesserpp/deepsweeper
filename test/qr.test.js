// Pinned patterns; each was read back by jsQR when written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { qr } from '../js/qr.js';

const rows = (text) => {
  const c = qr(text);
  return Array.from({ length: c.size }, (_, y) => Array.from({ length: c.size }, (_, x) => (c.dark(x, y) ? '#' : '.')).join(''));
};
const hash = (text) => createHash('sha256').update(rows(text).join('\n')).digest('hex').slice(0, 16);

test('a one byte text, version 1', () => {
  assert.deepEqual(rows('a'), [
    '#######..#.##.#######',
    '#.....#.#.##..#.....#',
    '#.###.#.##.#..#.###.#',
    '#.###.#.#.##..#.###.#',
    '#.###.#..#..#.#.###.#',
    '#.....#...##..#.....#',
    '#######.#.#.#.#######',
    '........##...........',
    '#.....#.#.##.##..###.',
    '#..##......###.###..#',
    '..#.###..##.#.##.....',
    '.#.#.#.##..#####.#.#.',
    '##.#..####.##########',
    '........##..#.....#.#',
    '#######..###.#..####.',
    '#.....#...#...#...###',
    '#.###.#..###.#..###..',
    '#.###.#..#.#####.#...',
    '#.###.#..#.###.###.##',
    '#.....#...######.#...',
    '#######.#.#.#..#..##.',
  ]);
});

test('the room link and the largest text', () => {
  assert.equal(qr('https://proffesserpp.github.io/deepsweeper/#BCDF').size, 33);
  assert.equal(hash('https://proffesserpp.github.io/deepsweeper/#BCDF'), 'a4515524c6720b50');
  assert.equal(qr('x'.repeat(78)).size, 37);
  assert.equal(hash('x'.repeat(78)), '1de77dca12c985cc');
});

test('size follows length, over 78 bytes is null', () => {
  for (const [n, size] of [[1, 21], [14, 21], [15, 25], [53, 33], [62, 33], [63, 37], [78, 37]]) assert.equal(qr('a'.repeat(n)).size, size, String(n));
  assert.equal(qr('a'.repeat(79)), null);
  assert.equal(qr('é'.repeat(40)), null); // bytes, not characters
});
