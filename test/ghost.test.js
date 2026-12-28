import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { makeBoard, createField, act, deduce, packOpen, progress, neighbors } from '../js/board.js';
import { createLog, dateOf } from '../js/log.js';
import { createTape, readGhost } from '../js/ghost.js';

// Far enough on that every day used here has come.
mock.timers.enable({ apis: ['Date'], now: new Date(2029, 0, 1).getTime() });
const seedOf = (day) => createLog().daily(dateOf(day)).seed;

let s = 12345;
const rnd = (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 4294967296) * n); };

// Plays one daily the way main.js does: flags (some wrong), chords, booms, a new board after each.
function play(day, { booms = rnd(3), sloppy = true } = {}) {
  const seed = seedOf(day), tape = createTape(seed), log = []; // log: what was on screen, from when
  let ms = 0, k = 0, chords = 0, blocked = 0;
  for (;;) {
    const board = makeBoard('medium', seed, ++k), field = createField(board);
    const see = () => log.push({ ms, k, open: packOpen(field.open), pct: Math.floor(progress(board, field.open) * 100) });
    see();
    const boomAfter = k <= booms ? rnd(30) : Infinity;
    for (let move = 0; field.left && !field.dead; move++) {
      ms += 150 + rnd(2500);
      const { safe, mines } = deduce(board, field);
      for (const i of mines) if (!field.flags[i] && rnd(3) === 0) act(board, field, 'flag', i);
      // a wrong flag stops the spread; it comes off again a little later
      if (sloppy && rnd(4) === 0) { const i = rnd(216); if (!field.open[i] && !field.flags[i] && !board.mines[i]) { act(board, field, 'flag', i); blocked++; } }
      let events;
      const chordable = [...field.open.keys()].filter((i) => field.open[i] && board.nums[i]
        && neighbors(board, i).reduce((a, n) => a + field.flags[n], 0) === board.nums[i]
        && neighbors(board, i).some((n) => !field.open[n] && !field.flags[n]));
      if (move >= boomAfter) events = act(board, field, 'open', board.mines.findIndex((m, i) => m && !field.flags[i]));
      else if (chordable.length && rnd(2)) { events = act(board, field, 'open', chordable[rnd(chordable.length)]); chords++; }
      else {
        const goals = safe.filter((i) => !field.flags[i]);
        if (!goals.length) { field.flags.fill(0); continue; }
        events = act(board, field, 'open', goals[rnd(goals.length)]);
      }
      for (const ev of events) if (ev.type === 'open') { tape.open(k, ev.cells, ms); see(); }
    }
    if (!field.left) return { seed, tape, log, ms, k, chords, blocked };
    ms += 1500;
  }
}

const lengths = [];

test('round trip: 300 boards with booms, chords and flags match the real play at random times', () => {
  let chords = 0, booms = 0, blocked = 0;
  for (let day = 1; day <= 300; day++) {
    const sloppy = day > 100;
    const run = play(day, { sloppy });
    const text = run.tape.text({ day, name: 'Kai', flag: 'nova', ms: run.ms });
    assert.ok(text, `day ${day}`);
    assert.match(text, /^[\w.-]+$/);
    if (!sloppy) assert.ok(text.length < 500, `day ${day}: ${text.length}`);
    lengths.push(text.length);
    const g = readGhost(text);
    assert.ok(g, `day ${day}: ${text}`);
    assert.deepEqual([g.day, g.name, g.flag, g.ms, g.tries], [day, 'Kai', 'nova', run.ms, run.k]);
    const began = run.log.find((e, i) => e.k === run.k && run.log[i - 1]?.k === run.k).ms;
    const times = [0, began, run.ms - 1, run.ms, run.ms + 1e7, ...Array.from({ length: 60 }, () => rnd(run.ms + 3000))];
    for (const t of times) { // in any order, so going back is covered
      const got = g.at(t);
      assert.equal(got.ms, t >= run.ms ? run.ms : 0);
      // times are kept to 0.1 s, never early: the ghost shows what was there at t, or up to 0.1 s before
      const truth = (u) => run.log.findLast((e) => e.ms <= u);
      if (t >= Math.ceil(began / 100) * 100 || t >= run.ms) {
        const ok = [truth(t), truth(t - 100), ...run.log.filter((e) => e.ms > t - 100 && e.ms <= t)];
        assert.ok(ok.some((e) => e.k === got.k && e.open === got.open && e.pct === got.pct), `day ${day} at ${t}`);
      } else {
        assert.equal(got.pct, 0);
        assert.equal(got.k, Math.max(1, run.k - 1));
      }
    }
    assert.equal(g.at(run.ms).pct, 100);
    chords += run.chords; booms += run.k - 1; blocked += run.blocked;
  }
  assert.ok(chords > 100 && booms > 100 && blocked > 100, `${chords} ${booms} ${blocked}`);
  lengths.sort((a, b) => a - b);
  console.log(`link length: typical ${lengths[150]}, worst ${lengths.at(-1)}`);
});

test('text is null until the board is clear, and after a new attempt starts', () => {
  const run = play(3, { booms: 0, sloppy: false });
  const who = { day: 3, name: 'Kai', flag: 'sun', ms: run.ms };
  assert.ok(run.tape.text(who));
  const next = makeBoard('medium', run.seed, 2), field = createField(next);
  run.tape.open(2, act(next, field, 'open', deduce(next, field).safe[0])[0].cells, run.ms + 5);
  assert.equal(run.tape.text(who), null);
  assert.equal(createTape(run.seed).text(who), null);
});

test('name and flag are cleaned, a future day is refused', () => {
  const run = play(5);
  const g = readGhost(run.tape.text({ day: 5, name: '  \u202eAda\u0000 Lovelace the first ', flag: '<x>', ms: run.ms }));
  assert.equal(g.name, 'Ada Lovelace');
  assert.equal(g.flag, 'sun');
  const text = run.tape.text({ day: 5, name: '🐙🐙🐙🐙🐙🐙🐙', flag: 'moon', ms: run.ms });
  assert.equal(readGhost(text).name, '🐙🐙🐙🐙🐙🐙');
  assert.equal(readGhost(`zzz${text.slice(1)}`), null);
});

test('junk, cut and altered ghosts give null or a valid ghost, always within 20 ms', () => {
  const abc = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.';
  const any = () => (rnd(8) ? abc[rnd(abc.length)] : String.fromCharCode(rnd(65536)));
  const junk = (n) => Array.from({ length: n }, any).join('');
  const real = [1, 2, 3, 4, 5].map((day) => { const r = play(day); return r.tape.text({ day, name: 'Kai', flag: 'fin', ms: r.ms }); });
  for (const t of real) readGhost(t); // warm up, as a page that has drawn a board is

  const inputs = [null, undefined, 5, {}, [], '', '.', '1.1.', 'a'.repeat(1e7), `1.1.${'A'.repeat(1e7)}`, `1.zzzzzz.${'A'.repeat(1390)}`, `1.zzzzzz.${'_'.repeat(1390)}`];
  for (let i = 0; i < 3000; i++) inputs.push(junk(rnd(600)), `${1 + rnd(9)}.${1 + rnd(9)}zz.${junk(rnd(600)).replace(/[^\w-]/g, 'A')}`);
  for (const t of real) {
    for (let n = 0; n < t.length; n++) { inputs.push(t.slice(0, n)); assert.equal(readGhost(t.slice(0, n - 3)), null); }
    for (let i = 0; i < 1500; i++) {
      const a = [...t];
      for (let j = rnd(3) + 1; j; j--) a.splice(rnd(a.length), rnd(3), ...junk(rnd(3)));
      inputs.push(a.join(''));
    }
  }
  let worst = 0, valid = 0;
  for (const input of inputs) {
    let t0 = performance.now(), g = readGhost(input), took = performance.now() - t0;
    if (took > 20) { t0 = performance.now(); readGhost(input); took = performance.now() - t0; } // a GC pause is not slow input
    worst = Math.max(worst, took);
    if (!g) continue;
    valid++;
    assert.ok(dateOf(g.day) && g.ms > 0 && g.tries > 0 && g.name.length <= 12);
    assert.equal(g.at(g.ms).pct, 100);
    for (const u of [0, -5, NaN, g.ms / 2]) assert.ok(g.at(u).pct >= 0);
  }
  assert.ok(worst < 20, `${worst} ms`);
  console.log(`${inputs.length} inputs, ${valid} still valid, worst ${worst.toFixed(1)} ms`);
});
