import { test } from 'node:test';
import assert from 'node:assert/strict';

// Local time zone with DST, so calendar and clock-change cases are real. Node reads TZ at runtime.
process.env.TZ = 'America/New_York';
const { createLog } = await import('../js/log.js');

const memStore = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _m: m };
};
const throwingStore = () => ({
  getItem() { throw new Error('blocked'); },
  setItem() { throw new Error('full'); },
});
const day = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min);

test('daily number: 1 is 2026-12-28, counted from calendar dates', () => {
  const log = createLog(memStore());
  assert.equal(log.daily(day(2026, 12, 28)).number, 1);
  assert.equal(log.daily(day(2026, 12, 29)).number, 2);
  assert.equal(log.daily(day(2027, 1, 1)).number, 5);
  assert.equal(log.daily(day(2026, 12, 27)).number, 0);
  assert.equal(log.daily(day(2028, 2, 29)).number, log.daily(day(2028, 2, 28)).number + 1);
  assert.equal(log.daily(day(2027, 3, 1)).number - log.daily(day(2027, 2, 28)).number, 1);
});

test('daily key is the local calendar date, even late at night', () => {
  const log = createLog(memStore());
  assert.equal(log.daily(day(2026, 12, 28, 23, 59)).key, '2026-12-28');
  assert.equal(log.daily(day(2026, 12, 29, 0, 1)).key, '2026-12-29');
  assert.equal(log.daily(day(2026, 3, 8, 2, 30)).key, '2026-03-08');
});

test('seed: fixed for a date, uint32, and neighbouring days spread apart', () => {
  const log = createLog(memStore());
  const seeds = [];
  for (let i = 0; i < 1000; i++) {
    const d = new Date(2026, 11, 28 + i, 9, 0);
    const s = log.daily(d).seed;
    assert.ok(Number.isInteger(s) && s >= 0 && s < 2 ** 32);
    assert.equal(log.daily(new Date(2026, 11, 28 + i, 21, 0)).seed, s);
    seeds.push(s);
  }
  assert.equal(new Set(seeds).size, 1000);
  const ones = seeds.reduce((a, s) => a + (s & 1), 0);
  assert.ok(ones > 430 && ones < 570, `low bit ${ones}`);
  assert.equal(createLog(memStore()).daily(day(2026, 12, 28)).seed, createLog(memStore({})).daily(day(2026, 12, 28)).seed);
});

test('a fresh day is untouched: tries 0, ms 0, not done', () => {
  const d = createLog(memStore()).daily(day(2026, 12, 28));
  assert.deepEqual([d.tries, d.ms, d.done], [0, 0, false]);
});

test('saveDaily stores tries and time, and a done day never changes', () => {
  const log = createLog(memStore());
  log.saveDaily(day(2026, 12, 28), { tries: 2, ms: 9000, done: false });
  let d = log.daily(day(2026, 12, 28));
  assert.deepEqual([d.tries, d.ms, d.done], [2, 9000, false]);
  log.saveDaily(day(2026, 12, 28), { tries: 3, ms: 134000, done: true });
  log.saveDaily(day(2026, 12, 28), { tries: 9, ms: 1, done: false });
  d = log.daily(day(2026, 12, 28));
  assert.deepEqual([d.tries, d.ms, d.done], [3, 134000, true]);
});

test('best and cleared: only faster times are new bests, sizes kept apart', () => {
  const log = createLog(memStore());
  assert.equal(log.best('medium'), 0);
  assert.equal(log.cleared('medium', 50000), true);
  assert.equal(log.cleared('medium', 60000), false);
  assert.equal(log.cleared('medium', 40000), true);
  assert.equal(log.best('medium'), 40000);
  assert.equal(log.best('small'), 0);
  assert.equal(log.cleared('medium', 0), false);
  assert.equal(log.cleared('medium', NaN), false);
});

test('streak: today or yesterday counts, a gap breaks it', () => {
  const log = createLog(memStore());
  const done = (y, m, d) => log.saveDaily(day(y, m, d), { tries: 1, ms: 1000, done: true });
  assert.equal(log.streak(day(2026, 12, 28)), 0);
  done(2026, 12, 26); done(2026, 12, 27);
  assert.equal(log.streak(day(2026, 12, 28)), 2, 'yesterday counts when today is not done yet');
  done(2026, 12, 28);
  assert.equal(log.streak(day(2026, 12, 28)), 3);
  assert.equal(log.streak(day(2026, 12, 29)), 3, 'still alive the next morning');
  assert.equal(log.streak(day(2026, 12, 30)), 0, 'a missed day breaks it');
});

test('streak crosses month ends, a leap day and a clock change', () => {
  const log = createLog(memStore());
  const done = (y, m, d) => log.saveDaily(day(y, m, d), { tries: 1, ms: 1000, done: true });
  done(2028, 2, 28); done(2028, 2, 29); done(2028, 3, 1);
  assert.equal(log.streak(day(2028, 3, 1)), 3);
  done(2026, 3, 7); done(2026, 3, 8); done(2026, 3, 9);
  assert.equal(log.streak(day(2026, 3, 9)), 3, 'spring forward day is still one calendar day');
  done(2026, 10, 31); done(2026, 11, 1);
  assert.equal(log.streak(day(2026, 11, 1)), 2, 'fall back night counts once');
  done(2026, 11, 3);
  assert.equal(log.streak(day(2026, 11, 3)), 1, 'Nov 2 missing breaks it');
});

test('streak does not count a not-done day', () => {
  const log = createLog(memStore());
  log.saveDaily(day(2026, 12, 27), { tries: 4, ms: 5000, done: false });
  assert.equal(log.streak(day(2026, 12, 28)), 0);
});

test('shareText: number, time, tries, streak and link', () => {
  const log = createLog(memStore());
  for (const [y, m, d] of [[2026, 12, 26], [2026, 12, 27]]) log.saveDaily(day(y, m, d), { tries: 1, ms: 1000, done: true });
  log.saveDaily(day(2026, 12, 28), { tries: 3, ms: 134999, done: true });
  assert.equal(
    log.shareText(day(2026, 12, 28), 'https://example.test/d'),
    'Deep Sweep daily #1\n2:14, 3 tries, 3 day streak\nhttps://example.test/d',
  );
  const one = createLog(memStore());
  one.saveDaily(day(2026, 12, 28), { tries: 1, ms: 5000, done: true });
  assert.match(one.shareText(day(2026, 12, 28), 'L'), /0:05, 1 try, 1 day streak/);
});

test('junk in the store reads as empty and never throws', () => {
  const junk = [
    '', 'not json', '[]', '5', 'null', '{"best":5,"daily":"x"}',
    '{"best":{"medium":-4,"small":"fast"},"daily":{"2026-12-28":{"tries":"3","ms":-1,"done":"yes"}}}',
    '{"daily":{"2026-12-28":null}}', '{"__proto__":{"x":1}}',
  ];
  for (const raw of junk) {
    const log = createLog(memStore({ 'deepsweep.log': raw }));
    assert.equal(log.best('medium'), 0, raw);
    const d = log.daily(day(2026, 12, 28));
    assert.deepEqual([d.tries, d.ms, d.done], [0, 0, false], raw);
    assert.equal(log.streak(day(2026, 12, 28)), 0, raw);
    assert.equal(log.cleared('medium', 4000), true, raw);
    log.saveDaily(day(2026, 12, 28), { tries: 1, ms: 2, done: true });
    assert.equal(log.streak(day(2026, 12, 28)), 1, raw);
  }
});

test('a store that throws never breaks the game', () => {
  const log = createLog(throwingStore());
  assert.equal(log.best('medium'), 0);
  assert.equal(log.cleared('medium', 4000), true);
  assert.deepEqual([log.daily(day(2026, 12, 28)).tries], [0]);
  assert.doesNotThrow(() => log.saveDaily(day(2026, 12, 28), { tries: 1, ms: 2, done: true }));
  assert.equal(log.streak(day(2026, 12, 28)), 0);
  assert.match(log.shareText(day(2026, 12, 28), 'L'), /^Deep Sweep daily #1\n/);
});

test('a store that is missing or without getItem is still fine with defaults', () => {
  assert.doesNotThrow(() => createLog(undefined).daily(day(2026, 12, 28)));
});
