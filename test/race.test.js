import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { createHost, raceEvents, COUNTDOWN, GRACE, OVER, RESTART, WINS, MAX_PLAYERS } from '../js/race.js'
import { makeBoard, createField, packOpen } from '../js/board.js'
import { FLAGS } from '../js/flags.js'
import { BOT_SAYS, REACTIONS } from '../js/content.js'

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
  send(h, friends, Object.fromEntries(friends.map(id => [id, rep(v, 599999.4, { say, seat: id[0].repeat(32) })])))
  h.report(rep(v, 599999, { say }))
  h.tick(1e12 + COUNTDOWN + 600000)
  v = h.tick(1e12 + COUNTDOWN + 600000 + GRACE)
  assert.equal(v.race.phase, 'over')
  assert.ok(v.roster.every(m => m.say), 'all 8 said something')
  for (const r of v.roster) { r.wins = 3; r.away = true }
  v.screen = 'podium'
  v.awards = v.roster.map(m => [m.id, 'untouched', 599999])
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
  assert.deepEqual(types(v5, view([{ id: 'b' }, { id: 'c' }], 'countdown', { n: 2 })), ['joined:c'])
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

const SEAT = 'abcdefgh12345678'
const sit = (h, map) => h.peers(new Map(Object.entries(map).map(([id, extra]) => [id, peer(id, extra)])))

test('seat: a new id takes over a dropped or still listed member mid-race; never in the View', () => {
  for (const dropped of [true, false]) {
    const h = createHost(ME)
    sit(h, { a: { seat: SEAT, say: [1, 5] } })
    h.start(0, 7)
    let now = COUNTDOWN, v = h.tick(now)
    sit(h, { a: rep(v, 0, { k: 3, open: packOpen(createField(boardOf(v, 3)).open), seat: SEAT }) })
    v = h.tick(now += 100)
    const before = run(v, 'a')
    if (dropped) { sit(h, {}); assert.equal(h.tick(now += 100).roster[1].away, true) }
    sit(h, { ...(!dropped && { a: { seat: SEAT } }), b: { seat: SEAT } })
    v = h.tick(now += 2000)
    assert.deepEqual(ids(v), ['host', 'b'])
    assert.deepEqual(run(v, 'b'), { ...before, id: 'b' })
    assert.ok(!('away' in v.roster[1]))
    assert.ok(!JSON.stringify(v).includes(SEAT), 'the seat is a secret')
    sit(h, { a: { seat: SEAT }, b: { seat: SEAT, say: [2, 1] } }) // the old id stays ignored; say counts from 1 again
    v = h.tick(now += 2000)
    assert.deepEqual(ids(v), ['host', 'b'])
    assert.equal(sayOf(v, 'b')[0], 2)
    sit(h, { b: rep(v, 0, { k: 3, open: before.open, seat: SEAT }) })
    h.report(rep(v, 1000))
    v = h.tick(now += 100)
    sit(h, { b: rep(v, 30000, { k: 3, seat: SEAT }) })
    assert.equal(run(h.tick(now), 'b').pct, 100, 'the new id is judged')
  }
})

test('seat: wrong or junk seats take nothing', () => {
  const h = createHost(ME)
  sit(h, { a: { seat: SEAT } })
  for (const seat of [undefined, 'abcdefgh12345679', 'short', 'A'.repeat(16), [SEAT], 'a'.repeat(33)]) {
    sit(h, { a: { seat: SEAT }, b: { seat } })
    assert.deepEqual(ids(h.tick(0)), ['host', 'a', 'b'], String(seat))
    h.peers(peers('a'))
    h.tick(1); h.tick(50000)
  }
  sit(h, { a: { seat: SEAT }, c: {} })
  sit(h, { a: { seat: SEAT }, c: { seat: SEAT } }) // already seated: no jumping into another seat
  assert.deepEqual(ids(h.tick(50001)), ['host', 'a', 'c'])
})

test('away: kept 45 s in the lobby, wins and winner follow on the podium, a full room evicts bots first', () => {
  const h = createHost(ME)
  sit(h, { a: { seat: SEAT } })
  sit(h, {})
  assert.equal(h.tick(0).roster[1].away, true)
  assert.equal(h.tick(44999).roster.length, 2)
  assert.equal(h.tick(45000).roster.length, 1)

  sit(h, { a: { seat: SEAT } })
  h.start(0, 3)
  let now = 0, v = h.tick(now)
  while (v.screen !== 'podium') {
    if (v.race.phase === 'go') sit(h, { a: rep(v, 1000, { seat: SEAT }) })
    v = h.tick(now += v.race.phase === 'go' ? 1500 : OVER)
  }
  sit(h, {})
  h.tick(now)
  sit(h, { z: { seat: SEAT } })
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
  sit(h, { a: { seat: SEAT }, c: {} })
  h.start(0, 7)
  const prev = h.tick(COUNTDOWN)
  sit(h, { a: { seat: SEAT }, b: { name: 'a', seat: SEAT }, c: {} })
  assert.deepEqual(raceEvents(prev, h.tick(COUNTDOWN + 100)), [{ type: 'joined', id: 'b' }])
})
