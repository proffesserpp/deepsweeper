import test from 'node:test';
import assert from 'node:assert/strict';
import { SKILLS, createBot } from '../js/bots.js';
import { makeBoard } from '../js/board.js';
import { RESTART } from '../js/race.js';

const seedOf = (n) => n * 7919 + 3;
function race(size, seed, skill, salt, step = 250) {
  const bot = createBot(size, seed, skill, salt);
  let ms = 0;
  while (bot.field.left && ms < 3.6e6) bot.tick(ms += step);
  return { ms, bot };
}

test('medium takes about as long as the spec says', () => {
  [230, 165, 110].forEach((want, skill) => {
    const runs = Array.from({ length: 400 }, (_, n) => race('medium', seedOf(n), skill, n % 8));
    const secs = runs.map((r) => r.ms / 1000).sort((a, b) => a - b), restarts = runs.reduce((sum, r) => sum + r.bot.k - 1, 0) / 400;
    console.log(`# ${SKILLS[skill]}: ${secs[40]} / ${secs[200]} / ${secs[360]} s (p10 / median / p90), ${restarts.toFixed(2)} restarts`);
    assert.ok(Math.abs(secs[200] / want - 1) < 0.12, `${SKILLS[skill]} median ${secs[200]}`);
    assert.ok(restarts > 0.1 && restarts < 1);
  });
});

test('every size gets finished', () => {
  for (const size of ['small', 'large']) for (let skill = 0; skill < 3; skill++) assert.equal(race(size, 11, skill, 1).bot.field.left, 0);
});

test('one jump ends where small steps end', () => {
  for (let n = 0; n < 20; n++) {
    const { ms, bot } = race('medium', n, 1, n), jump = createBot('medium', n, 1, n);
    jump.tick(ms);
    assert.equal(jump.k, bot.k);
    assert.deepEqual(jump.field, bot.field);
  }
});

test('salt makes two bots differ, the same salt repeats', () => {
  const [a, b, c] = [1, 2, 1].map((salt) => { const bot = createBot('medium', 5, 0, salt); bot.tick(40000); return bot.field; });
  assert.notDeepEqual(a, b);
  assert.deepEqual(a, c);
});

test('a slip stays on the dead board for RESTART, then goes on with the next one', () => {
  let slips = 0;
  for (let n = 0; n < 30; n++) {
    const bot = createBot('medium', n, 0, 3);
    let ms = 0, died = 0;
    while (bot.field.left && bot.k === 1) {
      bot.tick(ms += 20);
      if (bot.field.dead) died ||= ms;
    }
    if (bot.k === 1) continue;
    slips++;
    assert.ok(Math.abs(ms - died - RESTART) <= 20);
    assert.deepEqual(bot.board, makeBoard('medium', n, 2));
    assert.equal(bot.field.dead, false);
  }
  assert.ok(slips > 3);
});
