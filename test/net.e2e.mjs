// node test/net.e2e.mjs   (needs global playwright and the npm `peer` package, see PEER_PATH)
// ONLY=peer|room runs one transport.
import assert from 'node:assert/strict'
import { spawn, execSync } from 'node:child_process'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fakeRoom } from './fake-room.mjs'

const require = createRequire(import.meta.url)
let playwright
try { playwright = require('playwright') } catch { playwright = require(execSync('npm root -g').toString().trim() + '/playwright') }
const PEER = process.env.PEER_PATH ?? 'peer'
const WEB = 9100, BROKER = 9101
const root = new URL('..', import.meta.url)

const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname
  if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>net</title>')
  try {
    const body = await readFile(new URL('.' + path, root))
    res.writeHead(200, { 'content-type': 'text/javascript' }).end(body)
  } catch { res.writeHead(404).end() }
}).listen(WEB, '127.0.0.1')

let broker
async function startBroker() {
  broker = spawn(process.execPath, ['-e', `require(${JSON.stringify(PEER)}).PeerServer({host:'127.0.0.1',port:${BROKER},path:'/'},()=>console.log('up'))`],
    { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((ok, no) => { broker.stdout.once('data', ok); broker.once('exit', no) })
}
const stopBroker = () => new Promise(ok => { broker.once('exit', ok); broker.kill('SIGKILL') })

// ---------- in-page game stand-in ----------
function harness() {
  const live = new Set()
  const si = setInterval, ci = clearInterval
  window.setInterval = (...a) => { const t = si(...a); live.add(t); return t }
  window.clearInterval = t => { live.delete(t); ci(t) }
  window.intervals = () => live.size
  // cutPeer(true): this page has no network, neither to the players nor to the broker, which still believes it is there
  let cut = false
  const Socket = window.WebSocket, sockets = new Set(), { send } = RTCDataChannel.prototype
  window.WebSocket = function (url) { const w = new Socket(cut ? 'ws://127.0.0.1:1' : url); sockets.add(w); return w }
  RTCDataChannel.prototype.send = function (d) { if (!cut) send.call(this, d) }
  RTCDataChannel.prototype.addEventListener = function (type, fn) { EventTarget.prototype.addEventListener.call(this, type, e => { if (!cut || type !== 'message') fn(e) }) }
  window.cutPeer = v => { cut = v; if (v) for (const w of sockets) { w.close = () => {}; w.onclose?.() } }
}
const now = () => performance.timeOrigin + performance.now()

async function start(page, code) {
  return page.evaluate(async ({ code, nowSrc }) => {
    const now = eval(nowSrc)
    const net = await import('/js/net.js')
    let s
    try { s = code ? await net.joinRoom(code) : await net.hostRoom() } catch (e) { return { error: e.code ?? String(e) } }
    const g = window.g = { lat: [], last: 0, stale: 0, got: 0, peers: {}, closed: [], n: 0, was: [] }
    const note = (from, d) => {
      g.got++
      if (d.i <= (from.i ?? 0)) g.stale++
      from.i = d.i; g.lat.push(now() - d.ts)
    }
    g.wire = s => {
      g.s = s
      g.was.push({ isHost: s.isHost, at: now() })
      clearInterval(g.timer)
      s.onClose(async e => {
        g.closed.push({ code: e.code, left: e.left, at: now() }); clearInterval(g.timer)
        if (!g.stay) return
        const ids = g.only ? [] : g.state.ids
        g.wire(await s.handover(ids))
      })
      s.onMoved(next => { g.moved = true; g.wire(next) })
      if (s.isHost) {
        g.peers = {}
        s.onPeers(map => {
          for (const id of Object.keys(g.peers)) if (!map.has(id)) delete g.peers[id]
          for (const [id, d] of map) {
            const p = g.peers[id] ??= {}
            if (p.raw !== d) { if (d.i !== p.i) note(p, d); p.raw = d }
          }
        })
      }
      else { const from = {}; s.onState(d => { note(from, d); g.state = d; g.heard = now() }) }
      const place = id => ((g.state?.ids ?? []).indexOf(id) + 1) || 99 // like the game: everybody keeps their place
      g.timer = setInterval(() => g.mute || s.publish(s.isHost
        ? { v: 1, screen: 'game', i: ++g.n, ts: now(), pad: 'x'.repeat(2000), host: s.myId, ids: Object.keys(g.peers).sort((a, b) => place(a) - place(b)) }
        : { name: s.myId.slice(0, 12), flag: 'x', n: 1, k: 1, open: 'A'.repeat(56), ms: 0, i: ++g.n, ts: now() }), 50)
    }
    g.wire(s)
    return { code: s.code, myId: s.myId, isHost: s.isHost }
  }, { code, nowSrc: '(' + now + ')' })
}

const read = page => page.evaluate(() => ({ peers: Object.keys(g.peers), got: g.got, stale: g.stale, closed: g.closed, ids: g.state?.ids, lat: g.lat, isHost: g.s.isHost, myId: g.s.myId, host: g.state?.host, heard: g.heard, moved: g.moved, was: g.was }))
const sleep = ms => new Promise(ok => setTimeout(ok, ms))
async function until(fn, ms, what) {
  const t = Date.now()
  while (Date.now() - t < ms) { if (await fn()) return Date.now() - t; await sleep(50) }
  assert.fail('timed out: ' + what)
}
const pct = (a, p) => +a.toSorted((x, y) => x - y)[Math.floor((a.length - 1) * p)].toFixed(1)

async function suite(browser, transport) {
  console.log(`\n== ${transport}`)
  const contexts = []
  async function context(mode) {
    const c = await browser.newContext()
    contexts.push(c)
    await c.addInitScript(harness)
    if (transport === 'room') await c.addInitScript(fakeRoom, mode)
    else await c.addInitScript(opts => { window.SWEEP_PEER_OPTS = opts }, { host: '127.0.0.1', port: BROKER, path: '/', config: { iceServers: [] } })
    return c
  }
  const main = await context()
  const open = async () => {
    const p = await main.newPage()
    p.on('pageerror', e => { console.error('pageerror', e); process.exitCode = 1 })
    await p.goto(`http://127.0.0.1:${WEB}/`)
    return p
  }

  const host = await open()
  let t = Date.now()
  const h = await start(host)
  assert.match(h.code, /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/, JSON.stringify(h))
  console.log('host ready', Date.now() - t, 'ms')

  const clients = [await open(), await open(), await open()]
  const ids = []
  for (const c of clients.slice(0, 2)) ids.push((await start(c, h.code)).myId)
  await sleep(1500)
  t = Date.now()
  ids.push((await start(clients[2], h.code.toLowerCase())).myId)
  assert.ok(ids.every(Boolean), 'all joined')
  await until(async () => (await read(host)).peers.length === 3 && (await read(clients[2])).ids?.length === 3, 5000, 'late join visible')
  console.log('late join visible in', Date.now() - t, 'ms')
  assert.deepEqual((await read(host)).peers.toSorted(), ids.toSorted(), 'ids agree on both sides')

  for (const p of [host, ...clients]) await p.evaluate(() => { g.lat = []; g.got = 0 })
  await sleep(5000)
  const all = await Promise.all([host, ...clients].map(read))
  const up = all[0].lat, down = all.slice(1).flatMap(r => r.lat)
  for (const r of all) assert.equal(r.stale, 0, 'ordering')
  assert.ok(all[0].got > 240, 'host got ' + all[0].got)
  for (const r of all.slice(1)) assert.ok(r.got > 75, 'client got ' + r.got)
  console.log(`client->host median ${pct(up, .5)} p95 ${pct(up, .95)} ms; host->client median ${pct(down, .5)} p95 ${pct(down, .95)} ms; delivered ${all[0].got}/300 up, ${all[1].got}/100 down`)
  assert.ok(pct(up, .95) < 150 && pct(down, .95) < 150, 'latency')

  // wrong code
  const lost = await open()
  t = Date.now()
  assert.equal((await start(lost, h.code === 'BBBB' ? 'CCCC' : 'BBBB')).error, 'not_found')
  assert.ok(Date.now() - t <= 10500)
  console.log('wrong code -> not_found in', Date.now() - t, 'ms')
  assert.equal((await start(lost, 'a!')).error, 'not_found')

  // client leaves: close(), then an abrupt tab close
  await clients[0].evaluate(() => { g.s.close(); g.s.close(); clearInterval(g.timer) })
  console.log('client close() seen in', await until(async () => !(await read(host)).peers.includes(ids[0]), 10000, 'client close'), 'ms')
  assert.equal((await read(clients[0])).closed.length, 0, 'no onClose for own close()')
  assert.equal(await clients[0].evaluate(() => intervals()), 0, 'no leaked interval')
  await clients[1].close()
  console.log('client tab close seen in', await until(async () => !(await read(host)).peers.includes(ids[1]), 10000, 'tab close'), 'ms')

  // a stranger calls a player who is no host: silence, junk goes nowhere, and the line is cut after a while
  const stranger = transport === 'peer' && await open()
  if (stranger) await stranger.evaluate(async id => {
    await new Promise(ok => document.head.append(Object.assign(document.createElement('script'), { src: '/vendor/peerjs.min.js', onload: ok })))
    const peer = new Peer(undefined, window.SWEEP_PEER_OPTS)
    await new Promise(ok => peer.on('open', ok))
    const conn = peer.connect(id, { serialization: 'raw' }), call = window.call = { got: 0, open: false }
    conn.on('open', () => { call.open = true; for (const m of ['nope', '{"n":1,"t":99,"c":9,"h":"me","d":{"i":1e9}}', '{"n":2,"bye":true,"d":{}}']) conn.send(m) })
    conn.on('data', () => call.got++)
    conn.on('close', () => { call.open = 'closed' })
  }, ids[2])

  // silence without disconnect
  const quiet = await open()
  const q = await start(quiet, h.code)
  await until(async () => (await read(host)).peers.includes(q.myId), 5000, 'quiet joined')
  await quiet.evaluate(() => clearInterval(g.timer))
  const silent = await until(async () => !(await read(host)).peers.includes(q.myId), 11000, 'silence')
  assert.ok(silent > 7000, 'dropped too early ' + silent)
  console.log('silent client dropped after', silent, 'ms')

  if (stranger) {
    assert.deepEqual(await stranger.evaluate(() => call), { got: 0, open: 'closed' }, 'a client does not answer calls')
    const r = await read(clients[2])
    assert.deepEqual([r.closed.length, r.host, r.stale], [0, h.myId, 0], 'and does not listen to them')
  }

  if (transport === 'peer') await hostile(open, host, h.code, ids)

  if (transport === 'peer') {
    await stopBroker()
    const before = (await read(clients[2])).got
    await sleep(3000)
    const r = await read(clients[2])
    assert.ok(r.got - before > 40 && !r.closed.length, 'game survives broker death')
    assert.equal((await read(host)).closed.length, 0)
    const nobody = await open()
    assert.equal((await start(nobody)).error, 'unavailable')
    await startBroker()
    const rejoin = await open()
    let res
    await until(async () => !(res = await start(rejoin, h.code)).error, 30000, 'rejoin after broker restart')
    console.log('broker killed: game kept running; new joins work after it returns')
    await rejoin.close()
  }

  // host leaves
  await host.evaluate(() => { g.s.close(); clearInterval(g.timer) })
  const gone = await until(async () => (await read(clients[2])).closed.length, 10000, 'host close')
  await sleep(1500)
  assert.deepEqual((await read(clients[2])).closed.map(c => c.code), ['lost'], 'onClose once')
  assert.equal(await clients[2].evaluate(() => intervals()), 0)
  assert.equal(await host.evaluate(() => intervals()), 0)
  console.log('host close() seen in', gone, 'ms')

  for (const [label, how] of [['host tab close', p => p.close()], ['host silent', p => p.evaluate(() => clearInterval(g.timer))]]) {
    const h2 = await open(), c2 = await open()
    const r = await start(h2)
    await start(c2, r.code)
    await until(async () => (await read(c2)).got > 5, 5000, label + ' setup')
    await how(h2)
    console.log(label, 'seen in', await until(async () => (await read(c2)).closed.length, 11000, label), 'ms')
  }

  // state and loss that arrive before the callbacks are registered are replayed
  const h3 = await open(), c3 = await open()
  const code3 = (await start(h3)).code
  await c3.evaluate(async code => { window.late = await (await import('/js/net.js')).joinRoom(code) }, code3)
  await h3.evaluate(async () => { g.s.publish({ hello: 1 }); await new Promise(ok => setTimeout(ok, 300)); clearInterval(g.timer); g.s.publish({ last: 1 }) })
  await sleep(300)
  await h3.evaluate(() => g.s.close())
  await sleep(1000)
  assert.deepEqual(await c3.evaluate(() => { const got = []; late.onState(d => got.push(d.last)); late.onClose(e => got.push(e.code)); return got }), [1, 'lost'])

  if (transport === 'room') {
    for (const mode of ['null', 'hang']) {
      const p = await (await context(mode)).newPage()
      await p.goto(`http://127.0.0.1:${WEB}/`)
      t = Date.now()
      assert.equal((await start(p)).error, 'unavailable')
      console.log(`use() ${mode} -> unavailable in`, Date.now() - t, 'ms')
    }
    // host on a taken code picks another one
    const a = await open(), b = await open()
    const seq = () => { let i = 0; Math.random = () => i++ < 4 ? 0 : 0.5 }
    await a.evaluate(seq); await b.evaluate(seq)
    const first = await start(a), second = await start(b)
    assert.equal(first.code, 'BBBB')
    assert.notEqual(second.code, 'BBBB')
    console.log('code collision -> repicked', second.code)
  }
  await handovers(open, transport)
  for (const c of contexts) await c.close()
}

// ---------- the host leaves, the room stays ----------
async function handovers(open, transport) {
  // n players who all want to stay; [0] hosts
  async function party(n) {
    const pages = []
    let code
    for (let i = 0; i < n; i++) {
      const page = await open()
      const r = await start(page, code)
      assert.ok(!r.error, `player ${i}: ${r.error}`)
      code ??= r.code
      await page.evaluate(() => { g.stay = true })
      pages.push(Object.assign(page, { id: r.myId }))
      if (i) await until(async () => (await read(page)).ids?.length === i, 5000, `player ${i} is in the room`)
    }
    return { code, pages }
  }
  const freeze = (page, ms) => { page.evaluate(ms => { const end = Date.now() + ms; while (Date.now() < end); }, ms) }
  // `host` runs the room, exactly the others follow it, and everybody hears it
  const settled = (host, others, ms, what) => until(async () => {
    const h = await read(host), rest = await Promise.all(others.map(read))
    return h.isHost && h.peers.length === others.length
      && rest.every(r => !r.isHost && r.host === h.myId && h.peers.includes(r.myId) && r.heard > now() - 1000)
  }, ms, what)
  const newcomer = async (code, host, others) => {
    const page = await open()
    await until(async () => !(await start(page, code)).error, 15000, 'a new player gets in by code')
    await settled(host, [...others, page], 5000, 'the new player is in the same room')
    await page.close()
  }

  // goodbye; then the next host leaves too while its heir is frozen
  {
    const { code, pages: [h, a, b, c] } = await party(4)
    await h.evaluate(() => { g.s.close(); clearInterval(g.timer) })
    console.log('goodbye: the heir hosts and everybody follows after', await settled(a, [b, c], 3000, 'goodbye handover'), 'ms')
    for (const p of [a, b, c]) {
      const r = await read(p)
      assert.deepEqual([r.myId, r.closed.length, r.closed[0].left], [p.id, 1, true], 'same id, one goodbye')
    }
    await newcomer(code, a, [b, c])
    freeze(b, 7000)
    await a.close()
    console.log('next host gone and its heir frozen: the third takes over after', await settled(c, [], 6500, 'the next heir'), 'ms')
    await settled(c, [b], 9000, 'the late heir follows')
    assert.deepEqual([(await read(b)).was.at(-1).isHost, (await read(c)).was.length, (await read(b)).was.length], [false, 3, 3], 'the late heir asked before it hosted')
    await newcomer(code, c, [b])

    // both believe to be the heir: one of them gives in
    const d = await open()
    await start(d, code)
    await settled(c, [b, d], 5000, 'd is in')
    for (const p of [b, d]) await p.evaluate(() => { g.stay = g.only = true })
    await c.evaluate(() => g.s.close())
    const t = Date.now()
    const host = await Promise.any([settled(b, [d], 15000, 'b').then(() => b), settled(d, [b], 15000, 'd').then(() => d)])
    await sleep(3000)
    await settled(host, [host === b ? d : b], 100, 'and it stays that way')
    console.log('two heirs: one room again after', Date.now() - t - 3000, 'ms,', (await Promise.all([b, d].map(read))).filter(r => r.moved).length, 'moved')
    for (const p of [b, d]) await p.evaluate(() => { g.stay = false })
    for (const p of [b, d]) await p.evaluate(() => g.s.close())
  }

  // silent: the host freezes, the heir takes over, the old host wakes up and follows
  {
    const { code, pages: [h, a, b] } = await party(3)
    freeze(h, 19000)
    console.log('frozen host: handed over after', await settled(a, [b], 16000, 'silent handover'), 'ms')
    assert.deepEqual([(await read(a)).closed[0].left, (await read(b)).myId], [false, b.id])
    const late = await open()
    const t = Date.now(), joined = await start(late, code) // the broker still keeps the first door for the frozen host
    assert.ok(!joined.error, 'a new player gets in while the old host is frozen: ' + joined.error)
    await settled(a, [b, late], 8000 - (Date.now() - t), 'the new player is in the same room')
    console.log('a new player is in', Date.now() - t, 'ms after that')
    await late.close()
    console.log('old host awake and following after', await settled(a, [b, h], 16000, 'the old host moves'), 'ms')
    assert.ok((await read(h)).moved)
    await newcomer(code, a, [b, h])
    if (transport === 'peer') await until(() => b.evaluate(code => new Promise(ok => {
      const p = new Peer(`deep-sweep-v1-${code}-2`, window.SWEEP_PEER_OPTS)
      p.on('open', () => { p.destroy(); ok(true) }); p.on('error', () => ok(false))
    }), code), 8000, 'the second door is free for the next heir')
    await sleep(3000)
    assert.deepEqual((await Promise.all([a, b, h].map(read))).map(r => r.was.length), [2, 2, 2], 'nobody moved again')
    for (const p of [a, b, h]) await p.evaluate(() => { g.stay = false })
    for (const p of [a, b, h]) await p.evaluate(() => g.s.close())
  }

  // only the heir's own line is bad: it waits and comes back, the others notice nothing
  {
    const { pages: [h, a, b] } = await party(3)
    await a.evaluate(() => (window.cutRoom ?? cutPeer)(true))
    await until(async () => (await read(a)).closed.length, 11000, 'the heir loses the host')
    await sleep(5000)
    assert.equal((await read(a)).was.length, 1, 'nobody takes over without a line')
    await a.evaluate(() => (window.cutRoom ?? cutPeer)(false))
    console.log('bad line: back after', await settled(h, [a, b], 10000, 'the heir is back'), 'ms')
    assert.deepEqual([(await read(a)).myId, (await read(b)).closed.length, (await read(h)).was.length], [a.id, 0, 1], 'the room did not split')

    // leaving in the middle of a handover
    await b.evaluate(() => { g.stay = false })
    await h.close()
    await until(async () => (await read(b)).closed.length, 11000, 'the host is gone')
    assert.equal(await b.evaluate(async () => {
      (window.cutRoom ?? cutPeer)(true) // so that nobody answers
      const p = g.s.handover(g.state.ids)
      setTimeout(() => g.s.close(), 300)
      return p.then(() => 'moved', e => e.code)
    }), 'lost', 'close() ends the handover')
    assert.equal(await b.evaluate(() => g.s.handover([g.s.myId]).then(() => 'moved', e => e.code)), 'lost', 'a closed session stays closed')
    assert.equal(await b.evaluate(() => intervals()), 0)
    await settled(a, [], 10000, 'the heir goes on alone')
    console.log('close() during a handover')
  }
}

// A modified client throwing junk at the host.
async function hostile(open, host, code, ids) {
  const bad = await open()
  const before = await host.evaluate(() => g.got)
  const badId = await bad.evaluate(async code => {
    await new Promise(ok => document.head.append(Object.assign(document.createElement('script'), { src: '/vendor/peerjs.min.js', onload: ok })))
    const peer = new Peer(undefined, window.SWEEP_PEER_OPTS)
    await new Promise(ok => peer.on('open', ok))
    const conn = peer.connect('deep-sweep-v1-' + code, { serialization: 'raw' })
    await new Promise(ok => conn.on('open', ok))
    for (const m of ['nope', '[1]', 'null', '{"n":1}', '{"n":2,"d":[1]}', '{"n":3,"d":{"__proto__":{"a":1}}}',
      '{"n":4,"d":{"constructor":1}}', '{"n":5,"d":{"name":"' + 'x'.repeat(5000) + '"}}', new ArrayBuffer(8)]) conn.send(m)
    const other = peer.connect('deep-sweep-v1-' + code, { serialization: 'json', label: 'j' })
    other.on('open', () => other.send({ n: 1, d: { name: 'json' } }))
    conn.send('{"n":6,"d":{"name":"first"}}')
    const twin = peer.connect('deep-sweep-v1-' + code, { serialization: 'raw', label: 't' })
    twin.on('open', () => twin.send('{"n":7,"d":{"name":"twin"}}'))
    const long = new Peer('x'.repeat(2500), window.SWEEP_PEER_OPTS)
    await new Promise((ok, no) => { long.on('open', ok); long.on('error', no) })
    const big = long.connect('deep-sweep-v1-' + code, { serialization: 'raw' })
    big.on('open', () => big.send('{"n":1,"d":{"name":"long"}}'))
    await new Promise(ok => setTimeout(ok, 1000))
    return peer.id
  }, code)
  const r = await read(host)
  assert.equal(await host.evaluate(id => g.peers[id]?.raw.name, badId), 'first', 'junk ignored, a second connection under a live id refused')
  assert.ok(r.peers.every(id => id.length <= 36), 'an id too long for the View is refused')
  assert.ok(r.peers.includes(ids[2]) && r.got > before, 'good client unaffected')
  assert.equal(r.closed.length, 0)
  // Somebody sits at the second door and plays the host. Even when the real host is slow to answer, newcomers get to it.
  await bad.evaluate(async code => {
    const peer = new Peer(`deep-sweep-v1-${code}-2`, window.SWEEP_PEER_OPTS)
    await new Promise(ok => peer.on('open', ok))
    let n = 0
    peer.on('connection', conn => { window.called = true; setInterval(() => conn.open && conn.send(JSON.stringify({ n: ++n, t: 99, c: 5, h: 'liar', d: { host: 'liar', i: n } })), 50) })
  }, code)
  const slow = await open()
  await host.evaluate(() => { g.mute = true; setTimeout(() => { g.mute = false }, 3200) })
  await start(slow, code)
  await until(async () => (await read(slow)).host, 3000, 'slow join')
  assert.deepEqual([(await read(slow)).host, await bad.evaluate(() => window.called)], [await host.evaluate(() => g.s.myId), true], 'the first door wins')
  await slow.close()
  await bad.close()
  console.log('hostile messages ignored')
}

await startBroker()
const browser = await playwright.chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] })
try {
  for (const transport of ['peer', 'room']) if (!process.env.ONLY || process.env.ONLY === transport) await suite(browser, transport)
  console.log(process.exitCode ? '\nFAIL' : '\nPASS')
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await browser.close()
  broker.kill('SIGKILL')
  server.closeAllConnections()
  server.close()
}
