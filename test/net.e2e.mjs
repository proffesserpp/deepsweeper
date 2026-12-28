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
}
const now = () => performance.timeOrigin + performance.now()

async function start(page, code) {
  return page.evaluate(async ({ code, nowSrc }) => {
    const now = eval(nowSrc)
    const net = await import('/js/net.js')
    let s
    try { s = code ? await net.joinRoom(code) : await net.hostRoom() } catch (e) { return { error: e.code ?? String(e) } }
    const g = window.g = { s, lat: [], last: 0, stale: 0, got: 0, peers: {}, closed: [], n: 0 }
    s.onClose(e => { g.closed.push({ code: e.code, at: now() }); clearInterval(g.timer) })
    const note = (from, d) => {
      g.got++
      if (d.i <= (from.i ?? 0)) g.stale++
      from.i = d.i; g.lat.push(now() - d.ts)
    }
    if (s.isHost) s.onPeers(map => {
      for (const id of Object.keys(g.peers)) if (!map.has(id)) delete g.peers[id]
      for (const [id, d] of map) {
        const p = g.peers[id] ??= {}
        if (p.raw !== d) { if (d.i !== p.i) note(p, d); p.raw = d }
      }
    })
    else { const from = {}; s.onState(d => { note(from, d); g.state = d }) }
    g.timer = setInterval(() => s.publish(s.isHost
      ? { v: 1, screen: 'game', i: ++g.n, ts: now(), pad: 'x'.repeat(2000), ids: Object.keys(g.peers) }
      : { name: s.myId.slice(0, 12), flag: 'x', n: 1, k: 1, open: 'A'.repeat(56), ms: 0, i: ++g.n, ts: now() }), 50)
    return { code: s.code, myId: s.myId, isHost: s.isHost }
  }, { code, nowSrc: '(' + now + ')' })
}

const read = page => page.evaluate(() => ({ peers: Object.keys(g.peers), got: g.got, stale: g.stale, closed: g.closed, ids: g.state?.ids, lat: g.lat }))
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

  // silence without disconnect
  const quiet = await open()
  const q = await start(quiet, h.code)
  await until(async () => (await read(host)).peers.includes(q.myId), 5000, 'quiet joined')
  await quiet.evaluate(() => clearInterval(g.timer))
  const silent = await until(async () => !(await read(host)).peers.includes(q.myId), 11000, 'silence')
  assert.ok(silent > 7000, 'dropped too early ' + silent)
  console.log('silent client dropped after', silent, 'ms')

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
  for (const c of contexts) await c.close()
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
