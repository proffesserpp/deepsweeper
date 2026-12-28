import { test } from 'node:test';
import assert from 'node:assert/strict';

// Local time zone with DST, so calendar and clock-change cases are real. Node reads TZ at runtime.
process.env.TZ = 'America/New_York';
const { createLog, sighting, dateOf } = await import('../js/log.js');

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

// Exactly what today's version writes under the same key.
const TODAY_SAVE = JSON.stringify({
  best: { medium: 40000, small: 12000 },
  daily: {
    '2026-12-26': { tries: 1, ms: 61000, done: true },
    '2026-12-27': { tries: 2, ms: 70000, done: true },
    '2026-12-28': { tries: 3, ms: 134000, done: false },
  },
});

test('data saved by today\'s version keeps its best times, daily and streak', () => {
  const store = memStore({ 'deepsweep.log': TODAY_SAVE });
  const log = createLog(store);
  assert.equal(log.best('medium'), 40000);
  assert.equal(log.best('small'), 12000);
  assert.equal(log.best('large'), 0);
  const d = log.daily(day(2026, 12, 28));
  assert.deepEqual([d.tries, d.ms, d.done, d.dive], [3, 134000, false, 1]);
  assert.equal(log.streak(day(2026, 12, 28)), 2, 'yesterday and the day before still count');
  assert.equal(log.cleared('medium', 45000), false);
  assert.equal(log.cleared('medium', 30000), true);
  assert.deepEqual(log.totals(), { races: 0, wins: 0, booms: 0, clears: 0 });
  assert.deepEqual(log.sightings().map((s) => s.count), [0, 0, 0, 0, 0]);
});

test('writing new fields on top of today\'s data keeps best times and daily', () => {
  const store = memStore({ 'deepsweep.log': TODAY_SAVE });
  const log = createLog(store);
  log.saveDaily(day(2026, 12, 28), { tries: 4, ms: 99000, done: true });
  log.cleared('small', 9000);
  log.raced({ won: true, booms: 1, cleared: true });
  log.saw(3, day(2026, 12, 28));
  const raw = JSON.parse(store._m.get('deepsweep.log'));
  assert.deepEqual(raw.best, { medium: 40000, small: 9000 });
  assert.deepEqual(raw.daily['2026-12-26'], { tries: 1, ms: 61000, done: true });
  assert.deepEqual(raw.daily['2026-12-28'], { tries: 4, ms: 99000, done: true });
  assert.equal(log.streak(day(2026, 12, 28)), 3);
  assert.equal(log.best('medium'), 40000);
  assert.deepEqual(log.totals(), { races: 1, wins: 1, booms: 1, clears: 1 });
});

test('dive: 1 to 5, cycling with the day number, day 1 is 1', () => {
  const log = createLog(memStore());
  const dives = [];
  for (let i = 0; i < 10; i++) dives.push(log.daily(day(2026, 12, 28 + i)).dive);
  assert.deepEqual(dives, [1, 2, 3, 4, 5, 1, 2, 3, 4, 5]);
  assert.equal(log.daily(day(2026, 12, 27)).dive, 5, 'day 0 is the last dive of the cycle');
  assert.equal(log.daily(day(2027, 1, 1)).dive, 5);
});

test('sighting: one race in three, a second from 12 to 40, spread evenly over 100,000 seeds', () => {
  const at = new Array(41).fill(0);
  let hits = 0;
  for (let s = 0; s < 100000; s++) {
    const t = sighting(s);
    if (t === null) continue;
    assert.ok(Number.isInteger(t) && t >= 12 && t <= 40, `${s}: ${t}`);
    at[t]++;
    hits++;
  }
  assert.ok(hits > 32000 && hits < 35000, `hits ${hits}`);
  const per = hits / 29;
  for (let t = 12; t <= 40; t++) assert.ok(at[t] > per * 0.85 && at[t] < per * 1.15, `${t}: ${at[t]}`);
});

test('sighting: small consecutive seeds are not a pattern', () => {
  const times = new Set();
  let hits = 0;
  for (let s = 0; s < 1000; s++) {
    const t = sighting(s);
    if (t !== null) { hits++; times.add(t); }
  }
  assert.ok(hits > 250 && hits < 420, `hits ${hits}`);
  assert.ok(times.size >= 25, `${times.size} different seconds`);
  // Each low-bit class (seed & 15) sees about one in three as well.
  for (let c = 0; c < 16; c++) {
    let n = 0;
    for (let s = c; s < 100000; s += 16) if (sighting(s) !== null) n++;
    assert.ok(n > 1900 && n < 2300, `class ${c}: ${n}`);
  }
});

test('sighting: deterministic, and junk gives null', () => {
  assert.equal(sighting(12345), sighting(12345));
  for (const junk of [null, undefined, NaN, 1.5, '7', {}, Infinity]) assert.equal(sighting(junk), null, String(junk));
});

test('saw: first time ever is true, later ones count, first date is kept', () => {
  const log = createLog(memStore());
  assert.equal(log.saw(2, day(2026, 12, 28)), true);
  assert.equal(log.saw(2, day(2026, 12, 29)), false);
  assert.equal(log.saw(5, day(2026, 12, 30)), true);
  assert.deepEqual(log.sightings(), [
    { count: 0, first: '' },
    { count: 2, first: '2026-12-28' },
    { count: 0, first: '' },
    { count: 0, first: '' },
    { count: 1, first: '2026-12-30' },
  ]);
  assert.equal(log.saw(0), false);
  assert.equal(log.saw(6), false);
  assert.equal(log.saw('2'), false);
  assert.equal(log.sightings().length, 5);
});

test('raced adds to totals, and only real fields count', () => {
  const log = createLog(memStore());
  assert.deepEqual(log.totals(), { races: 0, wins: 0, booms: 0, clears: 0 });
  log.raced({ won: true, booms: 2, cleared: false });
  log.raced({ won: false, booms: 0, cleared: true });
  log.raced({ won: 'yes', booms: -3, cleared: 'true' });
  assert.deepEqual(log.totals(), { races: 3, wins: 1, booms: 2, clears: 1 });
});

test('junk in the new fields reads as empty and never throws', () => {
  const junk = [
    '{"sights":5,"totals":"x"}',
    '{"sights":{"1":null,"2":{"count":"3","first":"nope"}},"totals":[1,2]}',
    '{"sights":{"__proto__":{"count":2}},"totals":{"races":-1,"wins":1.5}}',
  ];
  for (const raw of junk) {
    const log = createLog(memStore({ 'deepsweep.log': raw }));
    assert.deepEqual(log.totals(), { races: 0, wins: 0, booms: 0, clears: 0 }, raw);
    assert.deepEqual(log.sightings()[1], { count: 0, first: '' }, raw);
    assert.doesNotThrow(() => log.raced({ won: true }));
    assert.equal(log.saw(1, day(2026, 12, 28)), true, raw);
    assert.deepEqual(log.sightings()[0], { count: 1, first: '2026-12-28' }, raw);
  }
});

test('a throwing store: sightings and totals stay safe', () => {
  const log = createLog(throwingStore());
  assert.doesNotThrow(() => log.saw(3, day(2026, 12, 28)));
  assert.doesNotThrow(() => log.raced({ won: true }));
  assert.deepEqual(log.totals(), { races: 0, wins: 0, booms: 0, clears: 0 });
  assert.deepEqual(log.sightings()[2], { count: 0, first: '' });
});

test('dateOf: the date of a daily number, null before day 1 and after tomorrow', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 2, 20, 0, 5).getTime() });
  const log = createLog(memStore());
  for (const n of [1, 2, 71, 75, 83, 84]) assert.equal(log.daily(dateOf(n)).number, n);
  assert.equal(log.dateOf, dateOf);
  assert.equal(log.daily(new Date()).number, 83);
  for (const junk of [0, -1, 1.5, 85, 1e9, NaN, '1', null, undefined]) assert.equal(dateOf(junk), null, String(junk));
});

test('ghost: only the newest day is kept, replaced only by a faster run', () => {
  const store = memStore(), log = createLog(store);
  const a = day(2026, 12, 28), b = day(2026, 12, 29);
  assert.equal(log.ghost(a), null);
  assert.equal(log.saveGhost(a, '1.100.abc'), true);
  assert.equal(log.saveGhost(a, '1.200.slower'), false);
  assert.equal(log.saveGhost(a, '1.100.same'), false);
  assert.equal(log.saveGhost(a, '1.zz.faster'), true);
  assert.equal(log.ghost(a), '1.zz.faster');
  assert.equal(log.ghost(b), null);
  assert.equal(log.saveGhost(b, '2.zzzz.x'), true);
  assert.equal(log.ghost(a), null);
  assert.equal(log.saveGhost(a, '1.1.x'), false, 'an older day never pushes out a newer one');
  for (const junk of [null, 5, '', 'x', '1.2', '1.2.<b>', `1.2.${'a'.repeat(2000)}`]) assert.equal(log.saveGhost(b, junk), false);
  assert.equal(log.ghost(b), '2.zzzz.x');
  for (const raw of ['x', 'null', '{}', '{"key":"2026-12-29","text":5}']) {
    assert.equal(createLog(memStore({ 'deepsweep.ghost': raw })).ghost(b), null, raw);
  }
  const broken = createLog(throwingStore());
  assert.equal(broken.ghost(a), null);
  assert.equal(broken.saveGhost(a, '1.1.x'), false);
});
