import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { createHost, raceEvents, COUNTDOWN, GRACE, OVER, RESTART, WINS, MAX_PLAYERS } from '../js/race.js'
import { makeBoard, createField, packOpen } from '../js/board.js'
import { FLAGS } from '../js/flags.js'
import { BOT_SAYS, REACTIONS } from '../js/content.js'
import { createBot } from '../js/bots.js'
import { createAwards } from '../js/awards.js'
import { lock } from '../js/seat.js'

const ME = { id: 'host', name: 'Hosty', flag: FLAGS[0].id }
const peer = (name = 'Pal', extra) => ({ name, flag: FLAGS[1].id, ...extra })
const peers = (...ids) => new Map(ids.map(id => [id, peer(id)]))
const ids = v => v.roster.map(m => m.id)
const run = (v, id) => v.race.runners.find(r => r.id === id)

// A table with friends, already in 'go'. goAt is the time go was announced.
function game(friends = ['a', 'b'], seed = 7) {
  const h = createHost(ME)
  h.peers(peers(...friends))
  h.start(1000, seed)
  const goAt = 1000 + COUNTDOWN
  const v = h.tick(goAt)
  return { h, goAt, v }
}
const boardOf = (v, k = 1) => makeBoard(v.size, v.race.seed, k)
const solved = (v, k = 1) => packOpen(Uint8Array.from(boardOf(v, k).mines, m => 1 - m))
const rep = (v, ms, extra) => ({ ...peer(), n: v.race.n, k: 1, open: solved(v, extra?.k), ms, ...extra })
const send = (h, friends, reports) => h.peers(new Map(friends.map(id => [id, reports[id] ?? peer(id)])))

test('lobby: order, bots, setters, full room', () => {
  const h = createHost(ME)
  for (let i = 0; i < 9; i++) h.addBot()
  let v = h.tick(0)
  assert.equal(v.roster.length, MAX_PLAYERS)
  assert.equal(new Set(v.roster.map(m => m.name)).size, MAX_PLAYERS)
  h.peers(peers('a'))
  v = h.tick(1)
  assert.deepEqual(ids(v).slice(0, 2), ['host', 'a'])
  assert.equal(v.roster.filter(m => m.bot !== null).length, 6, 'last bot replaced')
  assert.ok(!ids(v).includes('bot7'))
  h.cycleBot('bot1'); h.cycleBot('a'); h.removeBot('a'); h.removeBot('bot2'); h.removeBot('nope')
  v = h.tick(2)
  assert.equal(v.roster.find(m => m.id === 'bot1').bot, 1, 'bots start Chill, one tap makes them Steady')
  assert.equal(v.roster.find(m => m.id === 'a').bot, null)
  assert.ok(!ids(v).includes('bot2'))
  h.setSize('__proto__'); h.setSize('huge')
  assert.equal(h.tick(3).size, 'medium')

  const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']
  h.peers(peers(...many))
  v = h.tick(4)
  assert.deepEqual(ids(v), ['host', ...many.slice(0, 7)], 'the 8th friend is left out')
  h.addBot()
  assert.equal(h.tick(5).roster.length, 8)
  h.peers(peers(...many.slice(1)))
  assert.deepEqual(ids(h.tick(6)), ['host', ...many.slice(1, 8)], 'a waiting friend moves up')
})

test('untrusted names, flags and junk peers', () => {
  const h = createHost(ME)
  h.peers(new Map([['a', { name: '  <b>Bob</b> and more  ', flag: 'nope' }], ['b', { name: 5 }], ['c', null], ['host', peer('evil')],
    ['d', peer('\u0000\ud800😀😀😀😀😀😀😀')]]))
  const v = h.tick(0)
  assert.deepEqual(v.roster.map(m => m.name), ['Hosty', '<b>Bob</b> a', 'Player', '😀😀😀😀😀😀'])
  assert.equal(v.roster[1].flag, FLAGS[2].id, 'junk reads as the first flag; the host has it and d picked the second')
})

test('countdown, go, a clear, grace, over, next race, podium, new match', () => {
  const h = createHost(ME)
  h.peers(peers('a'))
  h.start(1000, 7)
  let v = h.tick(1000)
  assert.deepEqual([v.screen, v.race.phase, v.race.t], ['race', 'countdown', COUNTDOWN])
  assert.equal(run(v, 'a').open, packOpen(createField(boardOf(v)).open))
  h.report(rep(v, 1)) // nothing counts during the countdown
  assert.equal(h.tick(2000).race.runners[0].ms, 0)
  let now = 1000 + COUNTDOWN
  v = h.tick(now)
  assert.equal(v.race.phase, 'go')
  const seeds = []
  for (let n = 1; n <= WINS; n++) {
    assert.equal(v.race.n, n)
    seeds.push(v.race.seed)
    now += 60000
    send(h, ['a'], { a: rep(v, 60000) })
    v = h.tick(now)
    assert.equal(v.race.phase, 'go', 'grace')
    v = h.tick(now += GRACE)
    assert.deepEqual([v.race.phase, v.race.winner, run(v, 'a').place, run(v, 'host').place], ['over', 'a', 1, 2])
    assert.equal(v.roster[1].wins, n, 'wins carry over, counted once')
    h.report(rep(v, 5)) // too late
    v = h.tick(now += 100)
    assert.equal(run(v, 'host').ms, 0)
    v = h.tick(now += OVER)
    if (n < WINS) v = h.tick(now += COUNTDOWN)
  }
  assert.equal(new Set(seeds).size, WINS)
  assert.equal(v.screen, 'podium')
  assert.equal(h.tick(now += 1e6).screen, 'podium', 'stays until the host acts')
  h.addBot()
  assert.equal(h.tick(now).roster.length, 2, 'bots change only in the lobby')
  h.start(now, 9)
  v = h.tick(now)
  assert.deepEqual([v.race.n, v.race.phase, v.roster[1].wins], [4, 'countdown', 0])
  h.toLobby()
  v = h.tick(now)
  assert.deepEqual([v.screen, v.race], ['lobby', null])
})

test('the faster player wins although their report arrives later, also when the host tab ticks rarely', () => {
  for (const late of [900, 1800]) { // 1800: the next tick is already past the whole grace window
    const { h, goAt, v } = game()
    send(h, ['a', 'b'], { a: rep(v, 100000) })
    h.tick(goAt + 100000)
    send(h, ['a', 'b'], { a: rep(v, 100000), b: rep(v, 99500) })
    const end = h.tick(goAt + 100000 + late)
    const over = end.race.phase === 'over' ? end : h.tick(goAt + 100000 + GRACE)
    assert.equal(over.race.winner, 'b')
  }
})

test('ms is trusted within 2 s of what the host saw', () => {
  for (const [claim, got] of [[1, 48000], [-5, 48000], [49000, 49000], [99999, 52000], [NaN, 50000], ['1', 50000], [undefined, 50000]]) {
    const { h, goAt, v } = game()
    send(h, ['a', 'b'], { a: rep(v, claim) })
    assert.equal(run(h.tick(goAt + 50000), 'a').ms, got, String(claim))
  }
})

test('reports that cannot be true are ignored', () => {
  const { h, goAt, v } = game()
  const mine = packOpen(Uint8Array.from(boardOf(v).mines, () => 1))
  const start = run(v, 'a').open
  const bad = [
    { n: v.race.n + 1 }, { n: '1' }, { k: 0 }, { k: 1.5 }, { k: 7 }, { k: '1' }, { open: mine }, { open: 'zz!' }, { open: null },
    { open: 'A'.repeat(1000) }, { k: 2 }, // k 2 with the board of attempt 1
  ]
  let now = goAt + 30000
  for (const extra of bad) {
    send(h, ['a', 'b'], { a: rep(v, 30000, { open: solved(v), ...extra }) })
    const r = run(h.tick(now += 100), 'a')
    assert.deepEqual([r.k, r.open, r.pct, r.ms], [1, start, 0, 0], JSON.stringify(extra).slice(0, 60))
  }
  // an honest restart moves k up and k never goes back
  send(h, ['a', 'b'], { a: rep(v, 0, { k: 3, open: packOpen(createField(boardOf(v, 3)).open) }) })
  assert.equal(run(h.tick(now += 100), 'a').k, 3)
  send(h, ['a', 'b'], { a: rep(v, 30000) })
  assert.equal(run(h.tick(now += 100), 'a').k, 3)
})

test('leaving in each phase; runners gone except one; nothing hangs', () => {
  for (const phase of ['countdown', 'go', 'over', 'podium']) {
    const h = createHost(ME)
    h.peers(peers('a', 'b'))
    let now = 0
    h.start(now, 3)
    let v = h.tick(now)
    const to = want => {
      for (let i = 0; i < 40 && (want === 'podium' ? v.screen !== 'podium' : v.race.phase !== want); i++) {
        if (v.race.phase === 'go') h.report(rep(v, 1000))
        v = h.tick(now += v.race.phase === 'go' ? 1500 : OVER)
      }
    }
    to(phase)
    h.peers(peers())
    v = h.tick(now)
    assert.deepEqual(ids(v), ['host', 'a', 'b'], phase)
    assert.deepEqual(v.race.runners.map(r => r.gone), [false, true, true], phase)
    if (phase !== 'podium') {
      to('over')
      assert.equal(v.race.winner, 'host', phase)
      v = h.tick(now += OVER)
    }
    h.start(now, 4)
    v = h.tick(now)
    assert.deepEqual(v.race.runners.map(r => r.id), ['host'], 'no runner for the away')
    v = h.tick(now += 46000)
    assert.deepEqual(ids(v), ['host'], phase)
  }
})

test('a clear still counts if its sender leaves before the tick; a silent peer can come back', () => {
  const { h, goAt, v } = game()
  send(h, ['a', 'b'], { a: rep(v, 20000) })
  h.peers(peers('b'))
  let now = goAt + 20000
  assert.equal(run(h.tick(now), 'a').ms, 20000)
  assert.equal(h.tick(now += GRACE).race.winner, 'a')
  h.peers(peers('a', 'b'))
  assert.equal(run(h.tick(now), 'a').gone, false)
})

test('a friend joining in each phase watches, then races with 0 wins', () => {
  let { h, goAt, v } = game(['a'])
  let now = goAt
  const joined = []
  const join = id => { joined.push(id); h.peers(peers('a', ...joined)) }
  join('j1') // go
  send(h, ['a', 'j1'], { a: rep(v, 9000), j1: rep(v, 8500) })
  v = h.tick(now += 9000)
  assert.ok(ids(v).includes('j1') && !run(v, 'j1'))
  v = h.tick(now += GRACE)
  assert.equal(v.race.winner, 'a')
  join('j2') // over
  v = h.tick(now += OVER)
  join('j3') // countdown
  v = h.tick(now += 10)
  assert.deepEqual(v.race.runners.map(r => r.id), ['host', 'a', 'j1', 'j2'])
  assert.deepEqual(v.roster.map(m => m.wins), [0, 1, 0, 0, 0])
})

test('full lobby of bots: a friend joining mid-race takes the last bot\'s place', () => {
  const h = createHost(ME)
  for (let i = 0; i < 7; i++) h.addBot()
  h.start(0, 5)
  h.tick(COUNTDOWN)
  h.peers(peers('a'))
  const v = h.tick(COUNTDOWN + 100)
  assert.equal(v.roster.length, 8)
  assert.deepEqual(ids(v).slice(0, 2), ['host', 'a'])
  assert.equal(v.race.runners.length, 7)
})

test('bots finish a race by themselves; a rare tick times them like a steady one', () => {
  const play = step => {
    const h = createHost(ME)
    h.addBot(); h.addBot(); h.addBot()
    h.peers(peers('a'))
    h.start(0, 11)
    h.tick(COUNTDOWN)
    h.peers(peers()) // everybody but the bots leaves
    let v, now = COUNTDOWN
    for (let i = 0; i < 2000 && v?.race.phase !== 'over'; i++) v = h.tick(now += step)
    return v
  }
  const a = play(1000), b = play(3600000)
  assert.equal(a.race.phase, 'over')
  assert.ok(a.race.winner.startsWith('bot'))
  const best = v => run(v, v.race.winner).ms
  assert.equal(b.race.phase === 'over' ? b.race.winner : a.race.winner, a.race.winner)
  assert.ok(best(a) > 20000 && best(a) < 600000, String(best(a)))
})

test('the View fits net.js: 8 runners, large board, worst names and ids', () => {
  const h = createHost({ id: 'h'.repeat(36), name: '漢'.repeat(12), flag: 'bubble' })
  h.setSize('large')
  const friends = Array.from({ length: 7 }, (_, i) => String(i).repeat(36))
  const say = [7, Number.MAX_SAFE_INTEGER]
  h.peers(new Map(friends.map(id => [id, { name: '漢'.repeat(12), flag: 'bubble', say }])))
  h.start(1e12, 0xffffffff)
  let v = h.tick(1e12 + COUNTDOWN)
  send(h, friends, Object.fromEntries(friends.map(id => [id, rep(v, 599999.4, { say, lock: lock(id), voice: id[0].replace(/[01]/, 'z').repeat(6) + (id[0] === '0' ? 'aaaaaa' : 'bbbbbb') })])))
  h.report(rep(v, 599999, { say, lock: lock('mine'), voice: 'c'.repeat(12) }))
  h.tick(1e12 + COUNTDOWN + 600000)
  v = h.tick(1e12 + COUNTDOWN + 600000 + GRACE)
  assert.equal(v.race.phase, 'over')
  assert.ok(v.roster.every(m => m.say && m.lock && m.voice), 'all 8 said something, have a lock and are in the voice chat')
  for (const r of v.roster) { r.wins = 3; r.away = true }
  v.screen = 'podium'
  v.awards = v.roster.map(m => [m.id, 'untouched', 599999])
  assert.ok(Buffer.byteLength(JSON.stringify(v)) < 3600, 'room for the envelope')
  const wire = JSON.stringify({ host: true, s: { n: 1e9, d: v } }) // the room transport's whole presence, in bytes
  const bytes = Buffer.byteLength(wire)
  console.log('worst View', JSON.stringify(v).length, 'chars,', bytes, 'bytes on the wire')
  assert.ok(bytes <= 4096, String(bytes))
})

test('raceEvents', () => {
  const view = (runners, phase = 'go', extra = {}) => ({
    roster: runners.map(r => ({ id: r.id })),
    race: { n: 1, phase, winner: null, runners: runners.map(r => ({ k: 1, pct: 0, ms: 0, gone: false, ...r })), ...extra },
  })
  const types = (p, v) => raceEvents(p, v).map(e => e.type + ':' + e.id)
  const v0 = view([{ id: 'a' }, { id: 'b' }])
  assert.deepEqual(raceEvents(null, v0), [])
  const v1 = view([{ id: 'a', pct: 20 }, { id: 'b', pct: 5 }])
  assert.deepEqual(types(v0, v1), ['lead:a'])
  const v2 = view([{ id: 'a', pct: 55 }, { id: 'b', pct: 55 }])
  assert.deepEqual(types(v1, v2), ['half:a', 'half:b'])
  const v3 = view([{ id: 'a', pct: 55 }, { id: 'b', pct: 92 }])
  assert.deepEqual(types(v2, v3), ['close:b', 'lead:b'])
  const v4 = view([{ id: 'a', pct: 0, k: 2 }, { id: 'b', pct: 100, ms: 5 }])
  assert.deepEqual(types(v3, v4), ['boom:a', 'cleared:b'])
  const v5 = view([{ id: 'a', k: 2, gone: true }, { id: 'b', pct: 100, ms: 5 }], 'over', { winner: 'b' })
  assert.deepEqual(types(v4, v5), ['left:a', 'win:b'])
  assert.deepEqual(types(v5, view([{ id: 'b' }, { id: 'c' }], 'countdown', { n: 2 })), ['host:b', 'joined:c'])
})

const flagsOf = v => Object.fromEntries(v.roster.map(m => [m.id, m.flag]))
const pick = (flag, say) => ({ name: 'Pal', flag, say })
const sayOf = (v, id) => v.roster.find(m => m.id === id).say

test('flags are never shared: bots give way, the later person moves, picks come back', () => {
  const h = createHost(ME) // sun
  h.addBot(); h.addBot()
  assert.deepEqual(flagsOf(h.tick(0)), { host: 'sun', bot1: 'tide', bot2: 'fin' })
  h.peers(new Map([['a', pick('tide')]]))
  assert.deepEqual(flagsOf(h.tick(1)), { host: 'sun', a: 'tide', bot1: 'nova', bot2: 'fin' })
  // two people with one flag: the later one gets the first free flag, never another person's pick
  h.peers(new Map([['a', pick('sun')], ['b', pick('tide')]]))
  assert.deepEqual(flagsOf(h.tick(2)), { host: 'sun', a: 'bubble', b: 'tide', bot1: 'nova', bot2: 'fin' })
  h.setMe({ name: 'Hosty', flag: 'moon' })
  assert.equal(flagsOf(h.tick(3)).a, 'sun', 'pick is back')
  h.setMe({ name: 'Hosty', flag: 'sun' })
  const v = h.tick(4)
  assert.equal(new Set(Object.values(flagsOf(v))).size, v.roster.length)

  const all = createHost(ME)
  all.peers(new Map(Array.from({ length: 7 }, (_, i) => ['p' + i, pick('sun')])))
  assert.equal(new Set(Object.values(flagsOf(all.tick(0)))).size, FLAGS.length)
})

test('say: every screen, junk ignored, one per 1.5 s', () => {
  const h = createHost(ME)
  const a = say => h.peers(new Map([['a', pick('tide', say)]]))
  let now = 0
  for (const junk of [undefined, null, 'gg', 3, {}, [], [0], [0, 1, 2], [8, 1], [-1, 1], [1.5, 1], ['1', 1], [0, '1'], [0, 0], [0, -4], [0, 1.5], [0, 1e300], [0, NaN], { length: 2, 0: 0, 1: 5 }]) {
    a(junk)
    assert.equal(sayOf(h.tick(now += 2000), 'a'), null, JSON.stringify(junk))
  }
  h.report({ say: [2, 1] }) // lobby
  a([0, 1])
  let v = h.tick(now += 2000)
  assert.deepEqual([sayOf(v, 'host'), sayOf(v, 'a')], [[2, 1], [0, 1]])
  let taken = 0
  for (let n = 2; n <= 41; n++) { // spam: 10 a second for 4 s
    a([1, n])
    const next = h.tick(now += 100)
    if (sayOf(next, 'a')[1] !== sayOf(v, 'a')[1]) taken++
    v = next
  }
  assert.equal(taken, 2)
  a([3, 41])
  assert.deepEqual(sayOf(h.tick(now += 2000), 'a'), [3, 41], 'a held back one is taken once the gap passes')
  a([4, 40])
  assert.deepEqual(sayOf(h.tick(now += 2000), 'a'), [3, 41], 'the counter only rises')

  h.start(now, 5)
  a([4, 42])
  assert.deepEqual(sayOf(h.tick(now += 2000), 'a'), [4, 42], 'countdown')
  v = h.tick(now += COUNTDOWN)
  for (let i = 0; i < 100 && v.screen !== 'podium'; i++) {
    if (v.race.phase === 'go') h.report(rep(v, 1000))
    v = h.tick(now += v.race.phase === 'go' ? 1500 : OVER)
  }
  assert.equal(v.screen, 'podium')
  a([5, 43])
  assert.deepEqual(sayOf(h.tick(now += 2000), 'a'), [5, 43], 'podium')
})

test('raceEvents: say, not for people who just joined', () => {
  const view = (...roster) => ({ roster, race: null })
  const m = (id, say = null) => ({ id, say })
  assert.deepEqual(raceEvents(view(m('a'), m('b', [1, 1])), view(m('a', [2, 1]), m('b', [1, 1]), m('c', [3, 9]))),
    [{ type: 'joined', id: 'c' }, { type: 'say', id: 'a', i: 2 }])
  assert.deepEqual(raceEvents(view(m('a', [2, 1])), view(m('a', [2, 2]))), [{ type: 'say', id: 'a', i: 2 }])
})

test('bots talk now and then, one at a time, the same way every time', () => {
  const play = () => {
    const h = createHost(ME)
    for (let i = 0; i < 7; i++) h.addBot()
    h.start(0, 11)
    let now = 0, v = h.tick(now), prev = v
    const log = []
    while (v.race.n < 3 && now < 2e6) {
      v = h.tick(now += 100)
      for (const e of raceEvents(prev, v)) if (e.type === 'say') log.push({ ...e, now, phase: v.race.phase, n: v.race.n })
      prev = v
    }
    return log
  }
  const log = play()
  assert.deepEqual(play(), log)
  log.forEach((e, i) => {
    assert.ok(e.id.startsWith('bot') && REACTIONS[e.i])
    if (i) assert.ok(e.now - log[i - 1].now >= 4000, 'never two close together')
  })
  for (const n of [1, 2]) assert.ok(log.some(e => e.n === n && e.phase === 'over' && BOT_SAYS.over.includes(e.i)), 'a word after race ' + n)
})

test('dive counts races inside a match and resets on rematch; alone is fine', () => {
  const h = createHost(ME)
  let now = 0, v
  for (let match = 0; match < 2; match++) {
    h.start(now, 3)
    v = h.tick(now)
    const dives = []
    while (v.screen !== 'podium') {
      if (dives.at(-1) !== v.race.dive) dives.push(v.race.dive)
      if (v.race.phase === 'go') h.report(rep(v, 1000))
      v = h.tick(now += v.race.phase === 'go' ? 1500 : OVER)
    }
    assert.deepEqual(dives, [1, 2, 3])
  }
  h.toLobby()
  h.start(now, 4)
  v = h.tick(now)
  assert.deepEqual([v.race.dive, v.race.n, v.race.runners.length], [1, 7, 1])
})

const KEY = 'abcdefgh12345678', KEY2 = 'bbbbbbbb12345678', KEY3 = 'cccccccc12345678'
const has = secret => ({ lock: lock(secret) }) // what somebody sends who sits in their seat
const back = (secret, ...keys) => ({ lock: lock(secret), keys }) // and what they send while coming back to it
const sit = (h, map) => h.peers(new Map(Object.entries(map).map(([id, extra]) => [id, peer(id, extra)])))
const lockOf = (v, id) => v.roster.find(m => m.id === id).lock

test('seat: a new id takes over a dropped or still listed member mid-race; the secret is never in the View', () => {
  for (const dropped of [true, false]) {
    const h = createHost(ME)
    sit(h, { a: { ...has(KEY), say: [1, 5] } })
    h.start(0, 7)
    let now = COUNTDOWN, v = h.tick(now)
    sit(h, { a: rep(v, 0, { k: 3, open: packOpen(createField(boardOf(v, 3)).open), ...has(KEY) }) })
    v = h.tick(now += 100)
    assert.equal(lockOf(v, 'a'), lock(KEY))
    const before = run(v, 'a')
    if (dropped) { sit(h, {}); assert.equal(h.tick(now += 100).roster[1].away, true) }
    sit(h, { ...(!dropped && { a: has(KEY) }), b: back(KEY2, KEY3, KEY) })
    v = h.tick(now += 2000)
    assert.deepEqual(ids(v), ['host', 'b'])
    assert.deepEqual(run(v, 'b'), { ...before, id: 'b' })
    assert.ok(!('away' in v.roster[1]))
    assert.equal(lockOf(v, 'b'), lock(KEY2), 'a new lock on the old seat')
    assert.ok(![KEY, KEY2, KEY3].some(k => JSON.stringify(v).includes(k)), 'secrets stay secret')
    sit(h, { a: has(KEY), b: { ...has(KEY2), say: [2, 1] } }) // the old id stays ignored; say counts from 1 again
    v = h.tick(now += 2000)
    assert.deepEqual(ids(v), ['host', 'b'])
    assert.equal(sayOf(v, 'b')[0], 2)
    sit(h, { b: rep(v, 0, { k: 3, open: before.open, ...has(KEY2) }) })
    h.report(rep(v, 1000))
    v = h.tick(now += 100)
    sit(h, { b: rep(v, 30000, { k: 3, ...has(KEY2) }) })
    assert.equal(run(h.tick(now), 'b').pct, 100, 'the new id is judged')
  }
})

test('seat: a lock opens nothing, a key works once, and wrong or junk keys take nothing', () => {
  const h = createHost(ME)
  sit(h, { a: has(KEY) })
  const junk = [undefined, null, 'x', KEY, {}, [], [lock(KEY)], [KEY2], [[KEY]], [null, 5], [KEY2, KEY3, KEY], ['a'.repeat(1000)], { 0: KEY, length: 1 }]
  for (const keys of junk) {
    sit(h, { a: has(KEY), b: { lock: lock(KEY), keys } }) // b also claims a's public lock
    const v = h.tick(0)
    assert.deepEqual(ids(v), ['host', 'a', 'b'], JSON.stringify(keys))
    assert.deepEqual([lockOf(v, 'a'), lockOf(v, 'b')], [lock(KEY), undefined])
    h.peers(peers('a'))
    h.tick(1); h.tick(50000)
  }
  for (const l of [undefined, null, 5, 'short', 'a'.repeat(23), [lock(KEY)], '"'.repeat(22)]) {
    sit(h, { a: has(KEY), j: { lock: l } })
    assert.equal(lockOf(h.tick(50000), 'j'), undefined)
  }
  sit(h, { a: has(KEY) })
  h.tick(50000); h.tick(1e5)
  sit(h, { a: has(KEY), c: {} })
  sit(h, { a: has(KEY), c: { keys: [KEY] } }) // already seated: no jumping into another seat
  assert.deepEqual(ids(h.tick(1e5)), ['host', 'a', 'c'])

  sit(h, { c: {}, a2: back(KEY, KEY) }) // the same secret again is no new lock
  let v = h.tick(1e5)
  assert.deepEqual([ids(v), lockOf(v, 'a2')], [['host', 'a2', 'c'], undefined])
  sit(h, { c: {}, a2: has(KEY2) })
  sit(h, { c: {}, a2: has(KEY2), a3: back(KEY3, KEY) })
  v = h.tick(1e5)
  assert.deepEqual(ids(v), ['host', 'a2', 'c', 'a3'], 'the used key opens nothing')
})

test("seat: the host's seat is locked too, but nobody can take it while they are host", () => {
  const h = createHost(ME)
  h.report({ ...ME, ...has(KEY) })
  sit(h, { a: back(KEY, KEY) })
  const v = h.tick(0)
  assert.deepEqual([ids(v), lockOf(v, 'host'), lockOf(v, 'a')], [['host', 'a'], lock(KEY), undefined])
})

test('away: kept 45 s in the lobby, wins and winner follow on the podium, a full room evicts bots first', () => {
  const h = createHost(ME)
  sit(h, { a: has(KEY) })
  sit(h, {})
  assert.equal(h.tick(0).roster[1].away, true)
  assert.equal(h.tick(44999).roster.length, 2)
  assert.equal(h.tick(45000).roster.length, 1)

  sit(h, { a: has(KEY) })
  h.start(0, 3)
  let now = 0, v = h.tick(now)
  while (v.screen !== 'podium') {
    if (v.race.phase === 'go') sit(h, { a: rep(v, 1000, has(KEY)) })
    v = h.tick(now += v.race.phase === 'go' ? 1500 : OVER)
  }
  sit(h, {})
  h.tick(now)
  sit(h, { z: back(KEY2, KEY) })
  v = h.tick(now += 1000)
  assert.equal(v.race.winner, 'z')
  assert.equal(v.roster.find(m => m.id === 'z').wins, WINS)
  assert.equal(run(v, 'z').place, 1)
  assert.ok(v.awards.some(x => x[0] === 'z') && !v.awards.some(x => x[0] === 'a'))

  const full = createHost(ME)
  for (let i = 0; i < 6; i++) full.addBot()
  sit(full, { a: {} })
  sit(full, { b: {} })
  assert.ok(ids(full.tick(0)).includes('a'), 'the bot went first')
  const many = Object.fromEntries('bcdefgh'.split('').map(id => [id, {}]))
  sit(full, many)
  assert.ok(!ids(full.tick(1)).includes('a'), 'then the away seat')
})

test('attempts rise no faster than booms can happen, and never too slow for an honest player', () => {
  const { h, goAt, v } = game()
  const empty = packOpen(new Uint8Array(boardOf(v).mines.length))
  let r
  for (let i = 1; i <= 100; i++) {
    const k = 1 + Math.floor(i * 100 / RESTART) // b booms the moment each board is up
    send(h, ['a', 'b'], { a: rep(v, 0, { k: (r?.k ?? 1) + 5, open: empty }), b: rep(v, 0, { k, open: empty }) })
    const now = h.tick(goAt + i * 100)
    r = run(now, 'a')
    assert.equal(run(now, 'b').k, k)
  }
  assert.ok(r.k <= 6 + 10000 / RESTART, 'k ' + r.k)
})

test('reports in the lobby are not kept', async () => {
  setFlagsFromString('--expose-gc')
  const h = createHost(ME)
  const ref = (() => { const d = peer('a'); h.peers(new Map([['a', d]])); return new WeakRef(d) })()
  h.peers(peers())
  h.tick(0)
  await new Promise(ok => setTimeout(ok))
  runInNewContext('gc')()
  assert.equal(ref.deref(), undefined)
})

test('raceEvents: back in the seat under a new id is not leaving', () => {
  const h = createHost(ME)
  sit(h, { a: has(KEY), c: {} })
  h.start(0, 7)
  const prev = h.tick(COUNTDOWN)
  sit(h, { a: has(KEY), b: { name: 'a', ...back(KEY2, KEY) }, c: {} })
  assert.deepEqual(raceEvents(prev, h.tick(COUNTDOWN + 100)), [{ type: 'joined', id: 'b' }])
})

// ---------- another player takes over ----------

const dice = s => () => { // mulberry32
  s = s + 0x6d2b79f5 | 0
  let t = Math.imul(s ^ s >>> 15, 1 | s)
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
  return ((t ^ t >>> 14) >>> 0) / 4294967296
}
const who = id => id.split('_')[0] // p3_2 is the second id of p3

// What everybody does in one race, as a function of race time only, so a run with takeovers and one without
// must end the same. p2 or p3 clears (or a bot does); nobody changes anything in the seconds after the end.
const plans = new Map()
function planOf(v) {
  const { seed, runners } = v.race, key = JSON.stringify([v.size, seed, runners.map(r => who(r.id))])
  if (plans.has(key)) return plans.get(key)
  const roll = dice(seed), skill = id => v.roster.find(m => m.id === id)?.bot ?? null
  const times = runners.map((r, i) => {
    if (skill(r.id) === null) return Infinity
    const b = createBot(v.size, seed, skill(r.id), i)
    let t = 0
    while (b.field.left) b.tick(t += 100)
    return t
  })
  const bot = Math.min(...times)
  let clear = bot < Infinity && roll() < 0.35 ? Infinity : 8000 + roll() * 20000
  if (clear > bot - 100 && clear < bot + 9000) clear = bot - 3000
  const end = Math.min(clear, bot), [first, second] = roll() < 0.5 ? ['p2', 'p3'] : ['p3', 'p2'], near = roll() < 0.5
  const plan = { end, of: {} }
  for (const p of ['p0', 'p1', 'p2', 'p3', 'p4']) {
    const steps = []
    for (let t = 500 + roll() * 2000, k = 1, part = 0; t < end - 300; t += 1600 + roll() * 3000) {
      if (roll() < 0.2) { k++; part = 0 } else part += (1 - part) * roll() * 0.6
      steps.push({ t, k, part })
    }
    // the hosts that vanish: what they do while nobody hears them is lost, so they are done early
    if (p === 'p0' || p === 'p1') steps.splice(0, Infinity, { t: 100, k: 1 + Math.floor(roll() * 4), part: roll() * 0.9 })
    const ms = p === first ? clear : p === second && near ? end + 100 + roll() * 700 : Infinity
    plan.of[p] = { steps, ms }
  }
  plans.set(key, plan)
  return plan
}
const boards = new Map()
function playing(v, p, t) {
  const { steps, ms } = planOf(v).of[p], at = steps.findLast(s => s.t <= t) ?? { k: 1, part: 0 }, done = t >= ms
  const key = v.size + v.race.seed + '/' + at.k
  if (!boards.has(key)) boards.set(key, makeBoard(v.size, v.race.seed, at.k))
  const shot = key + '/' + (done || at.part)
  if (!boards.has(shot)) {
    const board = boards.get(key), { open } = createField(board)
    const rest = [...open.keys()].filter(i => !open[i] && !board.mines[i])
    for (const i of rest.slice(0, done ? rest.length : Math.min(rest.length - 1, Math.floor(rest.length * at.part)))) open[i] = 1
    boards.set(shot, packOpen(open))
  }
  return { n: v.race.n, k: at.k, open: boards.get(shot), ms: done ? ms : 0 }
}

// A whole match: five people on machines with their own clocks, bots, messages that take a step to arrive.
// takeovers: [{ dive, phase, t, outage }], the host vanishes there and is back as a player soon after, like a refreshed page.
function match({ seed, bots = 3, size = 'small', takeovers = [], names = ['p0', 'p1', 'p2', 'p3', 'p4'] }) {
  const roll = dice(seed * 31 + takeovers.length), todo = [...takeovers], log = {}, trouble = []
  const people = names.map((name, i) => {
    const o = { p: 'p' + i, id: 'p' + i, name, flag: FLAGS[i].id, lock: lock(('p' + i).padEnd(20, 'x')), off: roll() * 9e5, secret: ('p' + i).padEnd(20, 'x'), keys: null, past: new Map(), view: null, at: 0, goAt: null, from: 0 }
    return o
  })
  let now = 0, host = people[0], h = createHost(host), wire = new Map(), next = null, last = null, ids = 0, moves = 0
  const clock = o => now + o.off
  const comeBack = (o, delay) => { o.keys = [o.secret]; o.secret = ('s' + ++ids).padEnd(20, 'y'); o.lock = lock(o.secret); o.id = o.p + '_' + ids; o.view = null; o.goAt = null; o.from = now + delay }
  const report = o => {
    const t = o.goAt === null ? 0 : clock(o) - o.goAt, v = o.view
    const mine = v?.race?.phase === 'go' && v.race.runners.some(r => r.id === o.id) ? playing(v, o.p, t) : { n: 0, k: 1, open: '', ms: 0 }
    return { name: o.name, flag: o.flag, lock: o.lock, ...(o.keys && { keys: o.keys }), ...mine }
  }
  const receive = (o, v) => { // what main.js does with a View
    v = JSON.parse(JSON.stringify(v))
    if (o.view) {
      const events = raceEvents(o.view, v)
      if (events.some(e => e.type === 'host')) { o.moves = (o.moves ?? 0) + 1; if (events.some(e => e.type === 'left' && e.id === o.view.roster[0].id)) trouble.push('left with host') }
    }
    const n = v.race?.n
    if (n !== o.view?.race?.n) o.goAt = null
    if (v.race?.phase === 'go') o.goAt = Math.min(o.goAt ?? Infinity, clock(o) - v.race.t)
    if (v.screen === 'lobby' || v.race?.dive === 1 && v.race.phase === 'countdown') o.past.clear()
    else if (v.race?.phase === 'over') o.past.set(n, v)
    if (v.roster.find(m => m.id === o.id)?.lock === o.lock) o.keys = null
    o.view = v; o.at = clock(o)
  }
  h.setSize(size)
  for (let i = 0; i < bots; i++) { h.addBot(); for (let s = 0; s < i; s++) h.cycleBot('bot' + (i + 1)) }

  const step = () => {
    now += 100
    // people play on without a host; what they send arrives one step later
    h.peers(wire)
    h.report(report(host))
    const v = h.tick(clock(host))
    if (last) for (const o of people) if (o !== host && o.from <= now && !o.quit) receive(o, last)
    receive(host, v)
    wire = new Map(people.filter(o => o !== host && o.from <= now && !o.quit).map(o => [o.id, report(o)]))
    last = v
    const r = v.race
    if (r?.phase === 'over') log[r.dive] = { seed: r.seed, winner: who(r.winner), wins: v.roster.filter(m => who(m.id) !== 'p4').map(m => who(m.id) + m.wins).sort(), runners: Object.fromEntries(r.runners.map(x => [who(x.id), [x.k, x.open, x.pct, x.ms]]).sort()), raw: structuredClone(r.runners).map(x => ({ ...x, id: who(x.id) })) }
    // p4 leaves for good in the first race, p3 gets a new id in every second one
    if (r?.phase === 'go' && r.t > 1500) {
      if (r.dive === 1) people[4].quit = true
      if (r.dive % 2 === 0 && people[3] !== host && people[3].cut !== r.dive) { people[3].cut = r.dive; comeBack(people[3], 1000) }
    }
    return v
  }

  const takeOver = ({ outage }) => {
    const lost = host, lostId = host.id
    now += outage + Math.floor(roll() * 100)
    const live = people.filter(o => o !== lost && !o.quit)
    const heir = live.find(o => o.id === o.view?.roster.find(m => m.bot === null && !m.away && m.id !== lostId)?.id)
    assert.ok(heir, 'somebody can take over')
    const { view, at, past } = heir
    host = heir; heir.keys = null
    const args = JSON.stringify([view, [...past.values()]])
    h = createHost({ id: heir.id, name: heir.name, flag: heir.flag }, { view, at, past: [...past.values()] })
    assert.equal(JSON.stringify([view, [...past.values()]]), args, 'the last View is left alone')
    wire = new Map(); last = null; moves++
    const race = ['go'].includes(view.race?.phase) && view.screen === 'race'
    for (const o of live) if (o !== heir) o.from = Math.max(o.from, now + (race ? roll() * 3500 : 0))
    comeBack(lost, race ? 1000 + roll() * 3000 : 0)
    if (!race) wire = new Map(people.filter(o => o !== host && !o.quit).map(o => [o.id, report(o)]))
    const v = step()
    // the first View of the new host against the last one of the old host
    assert.equal(v.roster[0].id, heir.id)
    assert.equal(new Set(v.roster.map(m => m.flag)).size, v.roster.length)
    for (const m of view.roster) {
      const m2 = v.roster.find(x => who(x.id) === who(m.id))
      assert.deepEqual([m2?.name, m2?.wins, m2?.bot, m2?.flag], [m.name, m.wins, m.bot, m.flag])
      if (race && m.id !== lostId && !m.away) assert.ok(!m2.away, m.id + ' is not called away yet')
      if (race && m.id === lostId) assert.equal(m2.away, true)
    }
    if (race && v.race.phase === 'go') {
      assert.deepEqual([v.race.n, v.race.dive, v.race.seed], [view.race.n, view.race.dive, view.race.seed])
      assert.ok(Math.abs(v.race.t - (view.race.t + clock(heir) - at)) < 2, 'the clock never stopped')
      for (const r of v.race.runners) {
        const o = view.race.runners.find(x => who(x.id) === who(r.id))
        assert.ok(r.k > o.k || (r.k === o.k && r.pct >= o.pct), r.id + ' is not behind')
      }
    }
    if (view.screen === 'podium') assert.deepEqual(v.awards.map(([id, ...a]) => [who(id), ...a]), view.awards.map(([id, ...a]) => [who(id), ...a]))
    return v
  }

  const hit = v => {
    const x = todo[0]
    if (!x) return false
    if (x.phase === 'lobby' || x.phase === 'podium') return v.screen === x.phase && steps > 3
    if (v.screen !== 'race' || v.race.dive < x.dive || v.race.phase !== x.phase) return false
    const from = x.phase === 'go' ? (x.near === undefined ? x.t : planOf(v).end - x.near) : x.t
    return (x.phase === 'go' ? v.race.t : (x.phase === 'over' ? OVER : COUNTDOWN) - v.race.t) >= from
  }
  let v, steps = 0
  const go = until => { do { v = step(); if (hit(v)) v = takeOver(todo.shift()); assert.ok(++steps < 40000, 'the match hangs') } while (!until()) }
  go(() => steps > 5)
  h.start(clock(host), seed * 77777)
  go(() => v.screen === 'podium' && todo[0]?.phase !== 'podium')
  for (let i = 0; i < 5; i++) v = step()
  assert.deepEqual(trouble, [])
  assert.equal(people[2].moves ?? 0, moves, 'everybody hears of every new host once')
  // the awards are those of the races as they ended
  const same = createAwards()
  for (const d of Object.values(log)) { same.race(d.raw); delete d.raw }
  const expected = same.list(v.roster.map(m => who(m.id)))
  if (!takeovers.some(x => x.phase === 'podium')) assert.deepEqual(v.awards.map(([id, ...a]) => [who(id), ...a]), expected)
  return { log, moves, left: todo.length }
}

const MATCHES = Number(process.env.MATCHES ?? 2) // MATCHES=200 for a long run
test('takeover: a match ends as it would have, whoever hosts, whenever they left', () => {
  const kinds = [
    [{ phase: 'lobby', outage: 500 }],
    [{ dive: 1, phase: 'countdown', t: 900, outage: 300 }],
    [{ dive: 2, phase: 'countdown', t: 2500, outage: 5000 }],
    [{ dive: 1, phase: 'go', t: 3000, outage: 400 }],
    [{ dive: 1, phase: 'go', near: 2000, outage: 4000 }], // somebody clears while nobody hosts
    [{ dive: 2, phase: 'go', near: 100, outage: 9000 }],
    [{ dive: 1, phase: 'go', near: -400, outage: 2500 }], // the host goes in the grace after a clear
    [{ dive: 1, phase: 'over', t: 1000, outage: 800 }],
    [{ dive: 2, phase: 'over', t: 6000, outage: 9000 }],
    [{ phase: 'podium', outage: 3000 }],
    [{ dive: 1, phase: 'go', near: 6000, outage: 1500 }, { dive: 1, phase: 'go', near: 1000, outage: 3000 }], // twice in one race
    [{ dive: 1, phase: 'over', t: 500, outage: 300 }, { dive: 3, phase: 'go', near: 1500, outage: 3000 }],
    [{ phase: 'lobby', outage: 500 }, { phase: 'podium', outage: 500 }],
  ]
  let moves = 0
  for (let seed = 1; seed <= MATCHES; seed++) {
    const setup = { seed, bots: [3, 0, 2][seed % 3], size: seed % 4 ? 'small' : 'medium', names: seed % 2 ? ['p0', 'p1', 'p2', 'p3', 'p4'] : ['Host', 'Player', 'Player', 'Player', 'Player'] }
    const plain = match(setup), roll = dice(seed)
    const random = Array.from({ length: 2 }, (_, i) => ({ dive: 1 + i * 2, phase: 'go', t: 900 + roll() * 9000, outage: 200 + roll() * 9000 }))
    for (const takeovers of [...kinds, random]) {
      const what = JSON.stringify({ seed, takeovers })
      let run
      try { run = match({ ...setup, takeovers }) } catch (e) { e.message = what + '\n' + e.message; throw e }
      // a lobby does not say how many races there were, and the later boards hang on that number
      if (takeovers[0].phase === 'lobby') assert.deepEqual(run.log[1], plain.log[1], what)
      else assert.deepEqual(run.log, plain.log, what)
      moves += run.moves
    }
  }
  console.log(moves, 'takeovers')
})

const over = (h, extra, me = 'a') => createHost({ ...ME, id: me, name: me }, { view: h, at: 5000, past: [], ...extra })

test('takeover: order, the lost host is away and can come back with a key, the silent are called away after 6 s', () => {
  const h = createHost(ME)
  h.report(has(KEY))
  sit(h, { a: { ...has(KEY2), flag: 'sun' }, b: { ...has(KEY3), flag: 'tide' }, c: {} })
  h.addBot()
  h.start(0, 7)
  sit(h, { a: { ...has(KEY2), flag: 'sun' }, b: { ...has(KEY3), flag: 'tide' } }) // c dropped before
  const last = h.tick(COUNTDOWN)
  const g = over(last)
  g.setMe({ name: 'a', flag: 'sun' })
  let v = g.tick(5100)
  assert.deepEqual(ids(v), ['a', 'b', 'c', 'host', 'bot1'])
  assert.deepEqual(v.roster.map(m => !!m.away), [false, false, true, true, false])
  assert.deepEqual(v.race.runners.map(r => [r.id, r.gone]), [['host', true], ['a', false], ['b', false], ['c', true], ['bot1', false]])
  assert.deepEqual(flagsOf(v), flagsOf(last), 'nobody loses a flag because I am first now')
  assert.deepEqual(['a', 'b', 'host'].map(id => lockOf(v, id)), [KEY2, KEY3, KEY].map(lock))
  assert.deepEqual(raceEvents(last, v).map(e => e.type + ':' + e.id), ['host:a'])
  sit(g, { h2: { name: 'Hosty', ...back('d'.repeat(16), KEY) } })
  const v2 = g.tick(6000)
  assert.deepEqual(ids(v2), ['a', 'b', 'c', 'h2', 'bot1'])
  assert.equal(run(v2, 'h2').gone, false)
  assert.equal(g.tick(11099).roster[1].away, undefined)
  v = g.tick(11100)
  assert.deepEqual([v.roster[1].away, run(v, 'b').gone], [true, true])
  assert.deepEqual(ids(g.tick(5100 + 45000)), ['a', 'b', 'c', 'h2', 'bot1'], 'seats last to the end of the race')
  g.toLobby()
  assert.deepEqual(ids(g.tick(11100 + 45000)), ['a', 'h2', 'bot1'])
  g.addBot(); g.addBot()
  assert.equal(new Set(ids(g.tick(6e4))).size, 5, 'new bots get new ids')
})

test('takeover: a clear nobody was there to see gets its real time, once, and the result waits for it', () => {
  const start = () => {
    const { h, goAt } = game()
    return h.tick(goAt + 50000)
  }
  const last = start() // race time 50 s at 5000 on my clock; I am back after 10 s
  let g = over(last)
  g.report(rep(last, 59000))
  assert.equal(run(g.tick(15000), 'a').ms, 59000)
  g.report(rep(last, 59000))
  assert.equal(g.tick(18900).race.phase, 'go', 'b has not reported')
  g.peers(new Map([['b', rep(last, 52000)]]))
  let v = g.tick(18950)
  assert.deepEqual([v.race.phase, v.race.winner, run(v, 'b').ms], ['over', 'b', 52000])

  g = over(last)
  g.report(rep(last, 59000))
  assert.equal(g.tick(15000).race.phase, 'go')
  assert.equal(g.tick(18999).race.phase, 'go')
  assert.equal(g.tick(19000).race.winner, 'a', 'but not longer than 4 s')

  g = over(last)
  g.report(rep(last, 0, { open: run(last, 'a').open }))
  g.peers(new Map([['b', rep(last, 10)]]))
  assert.equal(run(g.tick(15000), 'b').ms, 48000, 'never before the last View')
  g.report(rep(last, 50000))
  assert.equal(run(g.tick(15100), 'a').ms, 58100, 'only the first report has that credit')

  g = over(last) // ten booms while nobody hosted
  g.report(rep(last, 0, { k: 11, open: packOpen(createField(boardOf(last, 11)).open) }))
  assert.equal(run(g.tick(20000), 'a').k, 11)
})

test('takeover: no start before everybody is there, or 4 s', () => {
  const h = createHost(ME)
  h.peers(peers('a', 'b'))
  h.start(0, 7)
  const last = h.tick(2000)
  for (const there of [true, false]) {
    const g = over(last)
    g.report({})
    assert.equal(g.tick(8000).race.phase, 'countdown')
    if (there) g.peers(peers('b'))
    assert.equal(g.tick(8100).race.phase, there ? 'go' : 'countdown')
    assert.equal(g.tick(12000).race.phase, 'go')
  }
})

test('takeover by somebody who only watched: a race nobody is left in makes way for the next', () => {
  const h = createHost(ME)
  h.start(0, 7)
  h.peers(peers('a'))
  const last = h.tick(COUNTDOWN)
  const g = over(last)
  assert.equal(g.tick(5100).race.n, 1)
  assert.equal(g.tick(11000).race.n, 1, 'the lost host may still come back')
  const v = g.tick(11100)
  assert.deepEqual([v.race.n, v.race.phase, v.race.runners.map(r => r.id), v.roster.map(m => m.wins)], [2, 'countdown', ['a'], [0, 0]])
})

test('takeover: what was said is not said again, what is new is heard', () => {
  const h = createHost(ME)
  sit(h, { a: { ...has(KEY), say: [1, 50] }, c: {} })
  h.tick(0)
  sit(h, { a: {}, b: back(KEY2, KEY), c: {} })
  h.tick(10)
  sit(h, { b: { ...has(KEY2), say: [2, 3] }, c: { say: [4, 1] } }) // b counts from 1 again: 53 in the View
  const last = h.tick(2000)
  assert.deepEqual([sayOf(last, 'b'), sayOf(last, 'c')], [[2, 53], [4, 1]])
  const said = (b, c) => {
    const g = over(last, {}, 'd'), v0 = g.tick(5000)
    g.peers(new Map([['b', peer('b', { say: b })], ['c', peer('c', { say: c })]]))
    const v = g.tick(5100)
    return [raceEvents(v0, v).filter(e => e.type === 'say').map(e => e.id + e.i), g]
  }
  assert.deepEqual(said([2, 3], [4, 1])[0], [])
  assert.deepEqual(said([5, 4], [6, 2])[0], ['b5', 'c6'])
  const [, g] = said([2, 3], undefined)
  g.peers(new Map([['b', peer('b', { say: [2, 4] })], ['c', peer('c', { say: [4, 2] })]]))
  const v = g.tick(9000)
  assert.deepEqual([sayOf(v, 'b'), sayOf(v, 'c')], [[2, 54], [4, 3]])
})

test('takeover: any junk as the last View makes a host that works', () => {
  const h = createHost(ME)
  for (let i = 0; i < 3; i++) h.addBot()
  sit(h, { a: has(KEY), b: { ...has(KEY2), say: [1, 2] } })
  h.start(0, 5)
  const go = h.tick(COUNTDOWN) && h.tick(COUNTDOWN + 30000)
  const pod = { ...go, screen: 'podium', race: { ...go.race, phase: 'over', winner: 'a', t: 0 }, awards: [['a', 'sprint', 5]] }
  const junk = [undefined, null, true, -1, 0, 1.5, 1e300, -1e300, NaN, Infinity, '', 'a', 'bot1', '__proto__', 'x'.repeat(5000), [], {}, [null], [[]], { valueOf: 1, toString: 1 }, { length: 1e9 }]
  const roll = dice(4), pick = list => list[Math.floor(roll() * list.length)]
  const spoil = v => { // replaces one random value anywhere in it
    if (v === null || typeof v !== 'object' || roll() < 0.15) return pick(junk)
    const key = pick(Object.keys(v))
    if (key === undefined) return pick(junk)
    const out = Array.isArray(v) ? [...v] : { ...v }
    if (Array.isArray(v) && roll() < 0.2) out.push(pick(v)); else out[key] = spoil(v[key])
    return out
  }
  const use = from => {
    const g = createHost({ ...ME, id: 'a' }, from)
    let now = 5000
    for (let i = 0; i < 12; i++) {
      g.setMe(ME); g.report({ n: from?.view?.race?.n, k: 1, open: '', ...has(KEY) })
      g.peers(peers('b', 'z'))
      const v = g.tick(now += [100, 3000, 7000][i % 3])
      assert.equal(v.roster[0].id, 'a')
      assert.ok(v.roster.length <= MAX_PLAYERS && new Set(v.roster.map(m => m.id)).size === v.roster.length)
      assert.ok(Buffer.byteLength(JSON.stringify(v)) < 3600)
      for (const r of v.race?.runners ?? []) assert.ok(v.roster.some(m => m.id === r.id))
      assert.ok(Number.isFinite(v.race?.t ?? 0))
    }
    g.toLobby(); g.addBot(); g.start(now, 1); g.tick(now)
  }
  for (const x of junk) for (const from of [x, { view: x }, { view: go, at: x, past: x }, { view: pod, at: 1, past: [x, { race: x }, { race: { phase: 'over', n: 1, runners: x }, roster: x }] }]) use(from)
  for (let i = 0; i < 300; i++) {
    let view = pick([go, pod])
    for (let n = 0; n < 1 + i % 4; n++) view = spoil(view)
    try { use({ view, at: 1, past: [spoil(pod)] }) } catch (e) { e.message = JSON.stringify(view) + '\n' + e.message; throw e }
  }
})

test('voice ids: only well formed ones, one owner each, gone with their owner, kept by the next host', () => {
  const A = 'a'.repeat(12), B = 'b'.repeat(12)
  const h = createHost({ id: 'h', name: 'H', flag: 'bubble' })
  const seen = () => Object.fromEntries(h.tick(1000).roster.map(m => [m.id, m.voice]))
  const peers = (ann, bob) => h.peers(new Map([['ann', { name: 'Ann', voice: ann }], ...(bob === null ? [] : [['bob', { name: 'Bob', voice: bob }]])]))
  h.report({ voice: A })
  peers(B, undefined)
  assert.deepEqual(seen(), { h: A, ann: B, bob: undefined })
  peers(B, A) // the host's id is taken
  assert.deepEqual(seen(), { h: A, ann: B, bob: undefined })
  for (const junk of ['deep-sweep-v1-BCDF', 'A'.repeat(12), 'a'.repeat(13), 7, {}, ['a']]) { peers(junk, B); assert.deepEqual(seen(), { h: A, ann: undefined, bob: B }) }
  peers(B, null)
  h.report({}) // left the voice chat
  peers(B, null) // Bob had B until the last message
  const view = h.tick(1100)
  assert.deepEqual(view.roster.map(m => m.voice), [undefined, B, undefined])
  assert.ok(view.roster[2].away)
  const next = createHost({ id: 'ann', name: 'Ann', flag: 'bubble' }, { view: { ...view, roster: view.roster.map((m, i) => i === 0 ? { ...m, voice: A } : m) }, at: 1200, past: [] })
  const after = Object.fromEntries(next.tick(1200).roster.map(m => [m.id, m.voice]))
  assert.deepEqual(after, { ann: B, h: undefined, bob: undefined })
})
