import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAwards } from '../js/awards.js'

// A runner as race.js reports a finished race: k attempts (1 = no boom), ms 0 = not finished.
const run = (id, k, pct, ms = 0, gone = false) => ({ id, k, pct, ms, gone })
const m = id => ({ id, name: id, flag: null, bot: null, wins: 0 })
const roster = ids => ids.map(m)
const kindsOf = (list, id) => list.filter(x => x[0] === id).map(x => x[1])
const count = (list, kind) => list.filter(x => x[1] === kind).length

test('junk input never throws', () => {
  const aw = createAwards()
  const junk = [undefined, null, 1, 'x', {}, [], [null, 3, 'a'], [{ id: '' }, { id: 5, k: 2 }], [{ id: 'a', k: 'lots', ms: NaN, pct: 'high' }]]
  for (const j of junk) {
    assert.doesNotThrow(() => aw.race(j))
    assert.doesNotThrow(() => aw.list(j))
    assert.doesNotThrow(() => aw.rename(j, j))
  }
  assert.doesNotThrow(() => aw.list([null, {}, { id: '' }, 'a', 'a']))
  aw.reset()
  assert.deepEqual(aw.list(roster(['a'])), [])
})

test('junk runner fields are clamped or skipped, not kept as nonsense', () => {
  const aw = createAwards()
  aw.race([{ id: 'a', k: 'lots', ms: NaN, pct: 'high' }])
  // raced once with k 1, pct 0: a diver with 1 race and nothing else
  assert.deepEqual(aw.list(roster(['a'])), [['a', 'diver', 1]])
})

test('one player gets exactly one award', () => {
  const aw = createAwards()
  aw.race([run('a', 1, 100, 42000)])
  aw.race([run('a', 1, 100, 39000)])
  const out = aw.list(roster(['a']))
  assert.equal(out.length, 1)
  assert.equal(out[0][0], 'a')
})

test('one player with no clears gets deep, not nothing', () => {
  const aw = createAwards()
  aw.race([run('a', 2, 60)])
  assert.deepEqual(aw.list(roster(['a'])), [['a', 'deep', 60]])
})

test('eight players all get an award and no unique kind repeats', () => {
  const aw = createAwards()
  const ids = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']
  // Race 1: p1 clears clean and fast, p2 lost at 95, p3 booms a lot, p4 stubborn, the rest just run.
  aw.race([
    run('p1', 1, 100, 30000), run('p2', 1, 95), run('p3', 5, 20), run('p4', 3, 40),
    run('p5', 1, 50), run('p6', 2, 30), run('p7', 1, 10), run('p8', 1, 0),
  ])
  aw.race([
    run('p1', 1, 100, 33000), run('p2', 1, 92), run('p3', 5, 10), run('p4', 4, 30),
    run('p5', 1, 70), run('p6', 1, 20), run('p7', 1, 15), run('p8', 1, 5),
  ])
  aw.race([
    run('p1', 1, 100, 31000), run('p2', 1, 98, 0), run('p3', 5, 25), run('p4', 1, 100, 52000),
    run('p5', 3, 45), run('p6', 1, 40), run('p7', 1, 5), run('p8', 1, 0),
  ])
  const out = aw.list(roster(ids))
  for (const id of ids) assert.equal(kindsOf(out, id).length, 1, `${id} gets one award`)
  assert.equal(out.length, 8)
  for (const kind of ['sprint', 'stubborn', 'boom', 'photo', 'steady', 'untouched']) {
    assert.ok(count(out, kind) <= 1, `${kind} handed out at most once`)
  }
  assert.equal(count(out, 'deep') + count(out, 'diver') >= 1, true)
})

test('deep and diver may repeat, nothing else', () => {
  const aw = createAwards()
  aw.race([run('a', 1, 0), run('b', 1, 0), run('c', 1, 0)])
  const out = aw.list(roster(['a', 'b', 'c']))
  assert.equal(out.length, 3)
  assert.ok(out.every(x => x[1] === 'diver'))
  assert.deepEqual(out.map(x => x[2]), [1, 1, 1])
})

test('ties go by roster order', () => {
  const aw = createAwards()
  aw.race([run('b', 1, 100, 40000), run('a', 1, 100, 40000)])
  const out = aw.list(roster(['a', 'b']))
  assert.deepEqual(out[0], ['a', 'sprint', 40000])
  assert.deepEqual(out[1], ['b', 'untouched', 1])
  const flipped = aw.list(roster(['b', 'a']))
  assert.deepEqual(flipped[0], ['b', 'sprint', 40000])
})

test('sprint is the fastest clear, untouched counts boomless clears', () => {
  const aw = createAwards()
  aw.race([run('a', 1, 100, 50000), run('b', 2, 100, 31000)])
  const out = aw.list(roster(['a', 'b']))
  assert.deepEqual(out.find(x => x[1] === 'sprint'), ['b', 'sprint', 31000]) // fastest, even with a boom
  assert.deepEqual(out.find(x => x[1] === 'untouched'), ['a', 'untouched', 1])
})

test('sprint stays with the fastest clear even when a slower one is the only other fit', () => {
  const aw = createAwards()
  aw.race([run('a', 1, 100, 40000), run('b', 1, 100, 40000)])
  const out = aw.list(roster(['a', 'b']))
  assert.deepEqual(out[0], ['a', 'sprint', 40000])
  assert.deepEqual(out[1], ['b', 'untouched', 1])
})

test('photo: lost a race at 90% or more, not one who left', () => {
  const aw = createAwards()
  aw.race([run('a', 1, 93), run('b', 1, 93, 0, true), run('c', 1, 80)])
  const out = aw.list(roster(['a', 'b', 'c']))
  assert.ok(out.some(x => x[0] === 'a' && x[1] === 'photo' && x[2] === 93))
  assert.ok(!out.some(x => x[0] === 'b' && x[1] === 'photo'))
})

test('boom needs at least 4 booms, stubborn needs 3 attempts in one race', () => {
  const aw = createAwards()
  aw.race([run('a', 3, 30), run('b', 2, 30)])
  aw.race([run('a', 2, 30), run('b', 2, 30)])
  let out = aw.list(roster(['a', 'b']))
  assert.ok(!out.some(x => x[1] === 'boom')) // a has 3 booms, b has 2
  assert.ok(out.some(x => x[0] === 'a' && x[1] === 'stubborn' && x[2] === 3))

  aw.race([run('a', 2, 30), run('b', 5, 30)]) // b: 2 + 4 = 6 booms
  out = aw.list(roster(['a', 'b']))
  assert.deepEqual(out.find(x => x[1] === 'boom'), ['b', 'boom', 6])
})

test('steady: fewest booms per race, at least 2 races', () => {
  const aw = createAwards()
  aw.race([run('a', 1, 50), run('b', 2, 50)])
  let out = aw.list(roster(['a', 'b']))
  assert.ok(!out.some(x => x[1] === 'steady')) // one race is not enough
  aw.race([run('a', 1, 60), run('b', 2, 60)])
  out = aw.list(roster(['a', 'b']))
  assert.ok(out.some(x => x[0] === 'a' && x[1] === 'steady'))
  assert.ok(!out.some(x => x[0] === 'b' && x[1] === 'steady'))
})

test('a match winner does not take the only award someone else could get', () => {
  const aw = createAwards()
  // a is fastest, clears clean; b is the only one who lost at 90%+ (photo).
  aw.race([run('a', 1, 100, 30000), run('b', 1, 95)])
  const out = aw.list(roster(['a', 'b']))
  assert.ok(out.some(x => x[0] === 'b' && x[1] === 'photo'))
  assert.ok(out.some(x => x[0] === 'a'))
  assert.equal(kindsOf(out, 'a').length, 1)
  assert.equal(kindsOf(out, 'b').length, 1)
})

test('rename moves a player to their new id, stats kept', () => {
  const aw = createAwards()
  aw.race([run('old', 1, 100, 35000)])
  aw.rename('old', 'new')
  const out = aw.list(roster(['new']))
  assert.deepEqual(out, [['new', 'sprint', 35000]])
  assert.deepEqual(aw.list(roster(['old'])), [])
})

test('rename into an id that already has history merges the stats', () => {
  const aw = createAwards()
  aw.race([run('x', 1, 100, 50000)])
  aw.race([run('y', 4, 20)])
  aw.rename('y', 'x')
  const out = aw.list(roster(['x']))
  assert.equal(out.length, 1)
  assert.ok(!out.some(x => x[1] === 'boom')) // 3 booms is under the 4 needed
  assert.ok(out.some(x => x[1] === 'sprint' && x[2] === 50000))
})

test('people who left get no award, their stats stay out of the list', () => {
  const aw = createAwards()
  aw.race([run('gone', 1, 100, 20000), run('here', 1, 100, 45000)])
  const out = aw.list(roster(['here']))
  assert.deepEqual(out, [['here', 'sprint', 45000]])
})

test('a player in the roster who did not race gets nothing', () => {
  const aw = createAwards()
  aw.race([run('a', 1, 40)])
  assert.deepEqual(aw.list(roster(['a', 'b'])), [['a', 'deep', 40]])
})

test('reset clears everything', () => {
  const aw = createAwards()
  aw.race([run('a', 1, 100, 30000)])
  aw.reset()
  assert.deepEqual(aw.list(roster(['a'])), [])
  aw.race([run('a', 1, 10)])
  assert.deepEqual(aw.list(roster(['a'])), [['a', 'deep', 10]])
})

test('deterministic: same input, same output', () => {
  const play = () => {
    const aw = createAwards()
    aw.race([run('a', 2, 60), run('b', 1, 100, 40000), run('c', 1, 91)])
    aw.race([run('a', 1, 100, 41000), run('b', 1, 100, 39000), run('c', 1, 30)])
    return aw.list(roster(['a', 'b', 'c']))
  }
  assert.deepEqual(play(), play())
})
