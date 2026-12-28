import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRecorder, timeline, MAX_RUNNERS, MAX_FRAMES } from '../js/replay.js'
import { makeBoard, packOpen, createField, progress } from '../js/board.js'
import { createBot } from '../js/bots.js'

// A View as race.js sends it: size on the view, t in ms since go, runners with k, open, ms.
const view = (n, t, runners, phase = 'go', extra = {}) => ({ v: 1, size: 'medium', race: { n, seed: 77, phase, t, winner: null, runners, ...extra } })
const m = (id, k, open, ms = 0) => ({ id, k, open, pct: 0, ms, gone: false })
const solvedOpen = seed => packOpen(Uint8Array.from(makeBoard('medium', seed, 1).mines, x => 1 - x))
const emptyOpen = () => packOpen(new Uint8Array(12 * 18))

test('junk Views never throw and record nothing', () => {
  const rc = createRecorder()
  const junk = [undefined, null, 1, 'x', {}, { race: null }, { race: 5 }, { race: { runners: 'no' } },
    { size: 'huge', race: { n: 1, seed: 1, phase: 'go', t: 0, runners: [m('a', 1, '')] } },
    { size: 'medium', race: { n: 1.5, seed: 1, phase: 'go', t: 0, runners: [m('a', 1, 'AAAA')] } },
    { size: 'medium', race: { n: 1, seed: -3, phase: 'go', t: 0, runners: [m('a', 1, 'AAAA')] } },
    { size: 'medium', race: { n: 1, seed: 1, phase: 'go', t: NaN, runners: [m('a', 1, 'AAAA')] } },
    { size: 'medium', race: { n: 1, seed: 1, phase: 'go', t: 0, runners: [null, 3, 'a', { id: {}, k: 1 }, { id: 'b', k: 'x' }, { id: 'c', k: 0, open: 'AA' }] } },
    { size: 'medium', race: { n: 1, seed: 1, phase: 'go', t: -4, runners: [m('a', 1, 'AAAA', 900)] } }]
  for (const v of junk) assert.doesNotThrow(() => rc.sample(v))
  assert.equal(rc.run('a'), null)
  assert.equal(rc.run('c'), null)
  assert.equal(rc.run(7), null)
  assert.equal(rc.run(undefined), null)
})

test('a run keeps the time and open tiles of the clearing attempt only', () => {
  const rc = createRecorder(), solved = solvedOpen(5)
  const a1 = emptyOpen()
  rc.sample(view(1, 0, [m('a', 1, a1)]))
  rc.sample(view(1, 100, [m('a', 1, a1)]))            // same open: no new frame
  rc.sample(view(1, 900, [m('a', 2, emptyOpen())]))  // boom: attempt 2 starts over
  assert.equal(rc.run('a'), null, 'not cleared yet, no run')
  rc.sample(view(1, 1000, [m('a', 2, solved, 1000)]))
  rc.sample(view(1, 1100, [m('a', 1, a1, 1000)]))   // an old attempt never comes back
  const run = rc.run('a')
  assert.equal(run.k, 2)
  assert.equal(run.ms, 1000)
  assert.equal(run.size, 'medium')
  assert.equal(run.seed, 77)
  assert.deepEqual(run.frames.map(f => f.t), [900, 1000])
  assert.equal(run.frames.at(-1).open, solved)
})

test('a new race starts over, the finished one stays until the next reaches go', () => {
  const rc = createRecorder(), solved = solvedOpen(9)
  rc.sample(view(1, 0, [m('a', 1, emptyOpen())]))
  rc.sample(view(1, 3000, [m('a', 1, solved, 3000)], 'over'))
  assert.equal(rc.run('a').ms, 3000)
  rc.sample(view(2, 2000, [m('a', 1, '')], 'countdown'))
  assert.equal(rc.run('a').ms, 3000, 'still the finished race during countdown')
  rc.sample(view(2, 1000, [m('b', 1, '')], 'countdown'))
  assert.equal(rc.run('a').ms, 3000, 'still the finished race while race 2 counts down')
  rc.sample(view(2, 0, [m('b', 1, emptyOpen())]))
  assert.equal(rc.run('a'), null, 'dropped once race 2 is in go')
  rc.sample(view(2, 500, [m('b', 1, solvedOpen(3), 500)]))
  const run = rc.run('b')
  assert.equal(run.seed, 77)
  assert.equal(run.ms, 500)
  rc.reset()
  assert.equal(rc.run('b'), null)
})

test('bounded memory: runners, frames and junk open strings are capped', () => {
  const rc = createRecorder()
  const runners = Array.from({ length: 40 }, (_, i) => m('p' + i, 1, emptyOpen()))
  rc.sample(view(1, 0, runners))
  for (let i = 0; i < 16; i++) assert.ok(rc.run('p' + i) === null, 'no clear, no run, but no throw')
  // p0 changes its open every view (two states that alternate), 2000 views: capped, the newest kept
  const A = emptyOpen(), B = solvedOpen(1)
  for (let s = 1; s <= 2000; s++) rc.sample(view(1, s * 100, [m('p0', 1, s % 2 ? A : B, 0), m('q', 1, 'x'.repeat(500))]))
  const last = 2000 * 100
  rc.sample(view(1, last + 100, [m('p0', 1, A, 2100)]))
  const run = rc.run('p0')
  assert.equal(run.frames.length, MAX_FRAMES)
  assert.equal(run.frames.at(-1).open, A)
  assert.equal(run.frames.at(-1).t, last + 100)
  for (let i = 1; i < run.frames.length; i++) assert.ok(run.frames[i].t > run.frames[i - 1].t)
  assert.ok(rc.run('q') === null, 'a junk open is never a run')
  assert.ok(MAX_RUNNERS >= 16)
})

test('timeline: each tile opens when its first frame says, mines never', () => {
  const board = makeBoard('medium', 5, 1)
  const start = packOpen(Uint8Array.from({ length: 216 }, (_, i) => (board.start.includes(i) ? 1 : 0)))
  const all = solvedOpen(5)
  const tl = timeline({ size: 'medium', seed: 5, k: 1, ms: 5000, frames: [{ t: 0, open: start }, { t: 5000, open: all }] })
  assert.equal(tl.end, 5000)
  for (const i of board.start) assert.equal(tl.at[i], 0)
  for (let i = 0; i < 216; i++) if (!board.mines[i] && !board.start.includes(i)) assert.equal(tl.at[i], 5000)
  for (let i = 0; i < 216; i++) if (board.mines[i]) assert.equal(tl.at[i], Infinity)
  assert.equal(timeline({ size: 'nope', frames: [] }), null)
  // an attempt that began 40 s into the race still plays from its own first frame
  const late = timeline({ size: 'medium', seed: 5, k: 1, ms: 45000, frames: [{ t: 40000, open: start }, { t: 45000, open: all }] })
  assert.equal(late.end, 5000)
  for (const i of board.start) assert.equal(late.at[i], 0)
})

test('a real bot run, sampled 10 times a second, comes back as the bot played it', () => {
  const size = 'medium', seed = 4321, bot = createBot(size, seed, 1, 3), rc = createRecorder();
  let ms = 0, cleared = 0;
  for (; ms <= 10 * 60 * 1000 && !cleared; ms += 100) {
    bot.tick(ms)
    if (!bot.field.left && !cleared) cleared = ms || 1
    const pct = Math.round(progress(bot.board, bot.field.open) * 100)
    rc.sample({ v: 1, size, race: { n: 1, seed, phase: 'go', t: ms, winner: null, runners: [{ id: 'bot', k: bot.k, open: packOpen(bot.field.open), pct, ms: cleared ? cleared : 0, gone: false }] } })
  }
  assert.ok(cleared, 'the bot clears within ten minutes')
  const run = rc.run('bot')
  assert.ok(run, 'a run for the bot')
  assert.equal(run.k, bot.k)
  assert.equal(run.frames.at(-1).open, packOpen(bot.field.open))
  const tl = timeline(run)
  assert.ok(tl.at.every((t, i) => bot.field.open[i] ? t <= run.frames.at(-1).t : true))
})
