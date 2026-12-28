import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRecap } from '../js/recap.js'

// A view as race.js sends it: t in ms since go, runners with k, pct and ms.
const view = (t, runners, extra = {}) => ({ race: { n: 1, phase: 'go', t, runners, ...extra } })
const r = (id, k, pct, ms = 0, gone = false) => ({ id, k, pct, ms, gone })
const feed = (rc, from, to, make) => { for (let t = from; t <= to; t += 100) rc.sample(make(t)) }
const one = (rc, id) => rc.snapshot().runners.find(x => x.id === id)

test('junk never throws and never records', () => {
  const rc = createRecap()
  const junk = [undefined, null, 1, 'x', {}, { race: null }, { race: 5 }, { race: { runners: 'no' } },
    { race: { phase: 'go', t: NaN, runners: [] } }, { race: { phase: 'go', t: -5, runners: [] } },
    { race: { phase: 'countdown', t: 2000, runners: [r('a', 0, 10)] } },
    { race: { phase: 'go', t: 100, runners: [null, 3, 'a', { id: {}, pct: 4 }, { id: 'a', pct: 'high' }, { id: 'b', pct: NaN }] } }]
  for (const v of junk) assert.doesNotThrow(() => rc.sample(v))
  assert.deepEqual(rc.snapshot().runners, [])
})

test('one point per runner per second', () => {
  const rc = createRecap()
  feed(rc, 0, 4900, t => view(t, [r('a', 0, t / 1000)]))   // 10 Hz for 5 s
  const a = one(rc, 'a')
  assert.deepEqual(a.pts.map(p => p[0]), [0, 1000, 2000, 3000, 4000])
})

test('a rise in k is a boom and the pct drop is kept', () => {
  const rc = createRecap()
  rc.sample(view(0, [r('a', 0, 40)]))
  rc.sample(view(100, [r('a', 0, 41)]))
  rc.sample(view(200, [r('a', 1, 25)]))   // boom: k rose, pct fell
  const a = one(rc, 'a')
  assert.deepEqual(a.booms, [[200, 25]])
  assert.deepEqual(a.pts.at(-1), [200, 25])
})

test('k never counts down and a repeated k is not a boom', () => {
  const rc = createRecap()
  rc.sample(view(0, [r('a', 3, 50)]))
  rc.sample(view(100, [r('a', 2, 50)]))
  rc.sample(view(200, [r('a', 3, 50)]))
  assert.deepEqual(one(rc, 'a').booms, [])
  assert.equal(one(rc, 'a').k, 3)
})

test('first clear is kept once, at 100%, and only from ms above zero', () => {
  const rc = createRecap()
  rc.sample(view(0, [r('a', 0, 90, 0)]))
  rc.sample(view(100, [r('a', 0, 95, 0)]))
  rc.sample(view(5000, [r('a', 0, 100, 4200)]))
  rc.sample(view(5100, [r('a', 0, 100, 4200)]))
  assert.deepEqual(one(rc, 'a').clear, [5000, 100])
})

test('pct is clamped to 0..100 and NaN is skipped', () => {
  const rc = createRecap()
  rc.sample(view(0, [r('a', 0, 150)]))
  rc.sample(view(1000, [r('a', 0, -20)]))
  rc.sample(view(2000, [r('a', 0, Infinity)]))
  assert.deepEqual(one(rc, 'a').pts, [[0, 100], [1000, 0]])
})

test('time going backwards is ignored', () => {
  const rc = createRecap()
  rc.sample(view(3000, [r('a', 0, 30)]))
  rc.sample(view(1000, [r('a', 0, 10)]))
  assert.deepEqual(one(rc, 'a').pts, [[3000, 30]])
})

test('countdown and over are not recorded', () => {
  const rc = createRecap()
  rc.sample({ race: { n: 1, phase: 'countdown', t: 2000, runners: [r('a', 0, 50)] } })
  rc.sample({ race: { n: 1, phase: 'over', t: 900, runners: [r('a', 0, 60)] } })
  assert.deepEqual(rc.snapshot().runners, [])
})

test('a new race number starts again, and reset clears', () => {
  const rc = createRecap()
  rc.sample(view(0, [r('a', 0, 50)]))
  rc.sample({ race: { n: 2, phase: 'go', t: 0, runners: [r('b', 0, 5)] } })
  assert.deepEqual(rc.snapshot().runners.map(x => x.id), ['b'])
  rc.reset()
  assert.deepEqual(rc.snapshot().runners, [])
  assert.equal(rc.snapshot().tMax, 0)
})

test('at most 16 runners and 60 booms per runner', () => {
  const rc = createRecap()
  const many = Array.from({ length: 30 }, (_, i) => r(`p${i}`, 0, 10))
  rc.sample(view(0, many))
  assert.equal(rc.snapshot().runners.length, 16)
  const b = createRecap()
  for (let t = 0; t < 200; t++) b.sample(view(t * 100, [r('a', t, 20)]))   // a boom every tick
  assert.equal(one(b, 'a').booms.length, 60)
})

test('points stop at the cap of 1200 per runner', () => {
  const rc = createRecap()
  for (let s = 0; s < 1300; s++) rc.sample(view(s * 1000, [r('a', 0, 10)]))
  assert.equal(one(rc, 'a').pts.length, 1200)
})
