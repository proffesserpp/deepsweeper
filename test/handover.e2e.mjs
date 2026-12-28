// The host leaves, freezes or refreshes and the race goes on: node test/handover.e2e.mjs peer|room [case ...]
// Cases: close freeze refresh two join clear sleep (none = all; two or three per run keeps it short).
// PEER_PATH as in net.e2e.mjs, project served at BASE. Uses broker port 9151, so never next to game.e2e.
import assert from 'node:assert/strict'
import { spawn, execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fakeRoom } from './fake-room.mjs'

const require = createRequire(import.meta.url)
let playwright
try { playwright = require('playwright') } catch { playwright = require(execSync('npm root -g').toString().trim() + '/playwright') }
const [transport = 'peer', ...wanted] = process.argv.slice(2)
const BASE = process.env.BASE ?? 'http://localhost:3000/', BROKER = 9151
const PEER = process.env.PEER_PATH ?? 'peer'
const sleep = ms => new Promise(ok => setTimeout(ok, ms))

let broker
if (transport === 'peer') {
  broker = spawn(process.execPath, ['-e', `require(${JSON.stringify(PEER)}).PeerServer({host:'127.0.0.1',port:${BROKER},path:'/'},()=>console.log('up'))`], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((ok, no) => { broker.stdout.once('data', ok); broker.once('exit', no) })
}
const browser = await playwright.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-features=WebRtcHideLocalIpsWithMdns'] })
let context, errors, logs

async function fresh() {
  await context?.close()
  errors = []; logs = []
  context = await browser.newContext({ viewport: { width: 360, height: 640 } })
  await context.addInitScript(() => localStorage.setItem('sweep-seen', '1'))
  if (transport === 'room') await context.addInitScript(fakeRoom, 'ok')
  else await context.addInitScript(o => { window.SWEEP_PEER_OPTS = o }, { host: '127.0.0.1', port: BROKER, path: '/', config: { iceServers: [] } })
  // the game does not tell who hosts: let the test see it
  await context.route('**/js/main.js', async route => {
    const res = await route.fetch()
    await route.fulfill({ response: res, body: await res.text() + '\n;window.__dbg__ = () => ({ mode, id: session?.myId, isHost: session?.isHost === true, k: L?.k, open: L?.field && packOpen(L.field.open), mines: L?.board && [...L.board.mines].join("") });' })
  })
}

async function open(name, hash = '') {
  const page = await context.newPage()
  page.who = name
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`))
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`${name}: ${m.text()}`) })
  await page.goto(BASE + hash)
  await page.waitForFunction(() => window.__renderer__, null, { timeout: 30000 })
  await page.fill('#name', name)
  return page
}
const until = (page, fn, arg, ms = 60000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 100 })
const go = (page, n) => until(page, n => window.__sweep__.view?.race?.n === n && window.__sweep__.view.race.phase === 'go' && window.__sweep__.field, n)
// a busy main thread: nothing of this page runs, its channels stay open
const freeze = (page, ms) => page.evaluate(ms => { const end = Date.now() + ms; while (Date.now() < end); }, ms)

// Plays by deduction with the keyboard. boom: step on a mine instead.
const play = (page, moves = 1e4, boom = false) => page.evaluate(async ([moves, boom]) => {
  const { deduce } = await import(new URL('js/board.js', location.href))
  const canvas = document.querySelector('#board'), sweep = window.__sweep__
  canvas.focus()
  const press = (key, code, times = 1) => {
    for (let i = 0; i < times; i++) for (const type of ['keydown', 'keyup']) canvas.dispatchEvent(new KeyboardEvent(type, { key, code, bubbles: true, cancelable: true }))
  }
  while (moves > 0 && sweep.field.left) {
    const { w, h } = sweep.board
    const i = boom ? sweep.board.mines.findIndex(Boolean) : deduce(sweep.board, sweep.field).safe.find(i => !sweep.field.open[i])
    if (i === undefined) throw new Error('nothing to deduce, ' + sweep.field.left + ' left')
    press('a', 'KeyA', w); press('w', 'KeyW', h)
    press('d', 'KeyD', i % w); press('s', 'KeyS', Math.floor(i / w))
    press(' ', 'Space')
    if (!boom && (sweep.field.dead || !sweep.field.open[i])) throw new Error('keyboard did not open cell ' + i)
    moves--
    await new Promise(requestAnimationFrame)
  }
  return sweep.field.left
}, [moves, boom])

const state = page => page.evaluate(() => {
  const v = window.__sweep__.view, r = v?.race, name = id => v.roster.find(m => m.id === id)?.name
  return {
    ...window.__dbg__(), screen: document.body.dataset.screen, now: Date.now(), n: r?.n, seed: r?.seed, phase: r?.phase, t: r?.t, winner: r && name(r.winner),
    host: v?.roster[0].id, people: Object.fromEntries((v?.roster ?? []).map(m => [m.name, { id: m.id, wins: m.wins, away: !!m.away }])),
    runners: Object.fromEntries((r?.runners ?? []).map(x => [name(x.id), { k: x.k, open: x.open, ms: x.ms, gone: x.gone }])),
  }
})
const states = pages => Promise.all(pages.map(state))

// Three racers, Ann has won race 1, everybody has played a little of race 2, the others have boomed once.
async function party() {
  await fresh()
  const host = await open('Hosty')
  await host.click('#bHost')
  await until(host, () => document.body.dataset.screen === 'lobby')
  const code = (await host.locator('#bigCode').innerText()).replace(/\s/g, '')
  await host.check('#sizes input[value=small]')
  const pages = [host]
  for (const name of ['Ann', 'Bob']) {
    const p = await open(name, '#' + code)
    await p.click('#joinForm .primary')
    await until(p, () => document.body.dataset.screen === 'lobby')
    pages.push(p)
  }
  await until(host, () => window.__sweep__.view.roster.length === 3 && !document.querySelector('#bStart').disabled)
  await host.click('#bStart')
  await Promise.all(pages.map(p => go(p, 1)))
  const [, ann, bob] = pages
  assert.equal(await play(ann), 0)
  await Promise.all(pages.map(p => go(p, 2)))
  for (const p of [host, bob]) {
    await play(p, 1, true)
    await until(p, () => window.__dbg__().k === 2 && !window.__sweep__.field.dead)
  }
  for (const p of pages) await play(p, 1)
  await until(host, () => { const r = window.__sweep__.view.race.runners; return r.length === 3 && r.filter(x => x.k === 2).length === 2 })
  await sleep(500)
  return { code, pages, host, ann, bob, before: await state(ann) }
}

// Exactly one host, the others follow it, and the race is the one from before. Then it has to stay that way.
async function settled(pages, before, hostName, ms = 25000) {
  const end = Date.now() + ms
  let all, why
  const ok = () => {
    const hosts = all.filter(s => s.isHost)
    if (hosts.length !== 1 || hosts[0].mode !== 'host') return `${hosts.length} hosts`
    for (const [i, s] of all.entries()) {
      const who = pages[i].who, me = s.people[who]
      if (s !== hosts[0] && s.mode !== 'client') return `${who} is ${s.mode} on ${s.screen}`
      if (s.host !== hosts[0].id) return `${who} follows another host`
      if (!me || me.id !== s.id || me.away || s.runners[who]?.gone) return `${who} is not back in the roster (${JSON.stringify(me)})`
    }
  }
  // good only when it holds for 3 s without a break: right after a long freeze the old picture can still be up
  for (let since = 0; !since || Date.now() - since < 3000; await sleep(200)) {
    all = await states(pages)
    why = ok()
    if (!why && hostName && pages[all.findIndex(s => s.isHost)].who !== hostName) why = `${pages[all.findIndex(s => s.isHost)].who} hosts, not ${hostName}`
    since = why ? 0 : since || Date.now()
    assert.ok(since || Date.now() < end, `not settled after ${ms} ms: ${why}`)
  }
  const boards = new Map()
  for (const [i, s] of all.entries()) {
    const who = pages[i].who
    assert.deepEqual([s.n, s.seed], [before.n, before.seed], `${who}: race number and seed`)
    for (const [name, p] of Object.entries(before.people)) if (s.people[name]) assert.equal(s.people[name].wins, p.wins, `${who}: wins of ${name}`)
    for (const [name, r] of Object.entries(before.runners)) {
      assert.ok(s.runners[name], `${who}: ${name} lost their runner`)
      assert.ok(s.runners[name].k >= r.k, `${who}: attempts of ${name} went from ${r.k} to ${s.runners[name].k}`)
    }
    if (before.runners[who]) {
      assert.equal(s.k, before.runners[who].k, `${who}: own attempt`)
      assert.equal(s.runners[who].open, s.open, `${who}: the host does not have the tiles opened here`)
      if (boards.has(s.k)) assert.equal(s.mines, boards.get(s.k), `${who}: another board on attempt ${s.k}`)
      boards.set(s.k, s.mines)
    }
    if (s.phase === 'go' && before.phase === 'go') {
      const drift = (s.t - s.now) - (before.t - before.now)
      assert.ok(Math.abs(drift) < 1500, `${who}: race clock moved ${drift} ms across the takeover`)
      const off = (s.t - s.now) - (all[0].t - all[0].now)
      assert.ok(Math.abs(off) < 1500, `${who}: race clock ${off} ms from ${pages[0].who}'s`)
    }
  }
  return all
}

// Local play in the gap: one more safe tile, on this page's own board.
async function playOn(page) {
  const was = (await state(page)).open
  await play(page, 1)
  const is = (await state(page)).open
  assert.notEqual(is, was, `${page.who} could not play in the gap`)
  return is
}
const kept = async (page, open) => assert.equal((await state(page)).open, open, `${page.who}: a tile opened in the gap is gone`)

const cases = {
  // the host closes the page mid-race
  async close() {
    const { host, ann, bob, before } = await party()
    await host.close({ runBeforeUnload: false })
    const open = await playOn(ann)
    await settled([ann, bob], before, 'Ann')
    await kept(ann, open)
  },
  // the host freezes 12 s and comes back
  async freeze() {
    const { host, ann, bob, before } = await party()
    const awake = freeze(host, 12000)
    await sleep(1500)
    const open = await playOn(ann)
    await awake
    // 12 s is right at the edge of the takeover: either may keep the room, but only one of them
    const all = await settled([ann, bob, host], before, null, 30000)
    console.log('  hosting now:', all[0].isHost ? 'Ann (taken over)' : all[2].isHost ? 'Hosty (kept it)' : 'Bob')
    await kept(ann, open)
  },
  async refresh() {
    const { host, ann, bob, before } = await party()
    const reload = host.reload()
    const open = await playOn(ann)
    await reload
    await until(host, () => document.body.dataset.screen === 'race' && window.__sweep__.field, null, 40000)
    await settled([ann, bob, host], before, 'Ann')
    await kept(ann, open)
  },
  // two hosts in a row leave, then a friend joins by code
  async two() {
    const { code, host, ann, bob, before } = await party()
    await host.close({ runBeforeUnload: false })
    await settled([ann, bob], before, 'Ann')
    await ann.close({ runBeforeUnload: false })
    const open = await playOn(bob)
    await settled([bob], before, 'Bob')
    await kept(bob, open)
    await latecomer(code, [bob], before)
  },
  async join() {
    const { code, host, ann, bob, before } = await party()
    await host.close({ runBeforeUnload: false })
    await settled([ann, bob], before, 'Ann')
    await latecomer(code, [ann, bob], before)
  },
  // Ann clears the board while nobody hosts: wins, with the real time
  async clear() {
    const { host, ann, bob, before } = await party()
    const awake = freeze(host, 16000)
    await sleep(300)
    assert.equal(await play(ann), 0)
    const real = before.t + await ann.evaluate(() => Date.now()) - before.now
    await Promise.all([ann, bob].map(p => until(p, () => window.__sweep__.view.race.phase === 'over', null, 30000)))
    const [a, b] = await states([ann, bob])
    assert.deepEqual([a.isHost, b.isHost, a.host, b.host], [true, false, a.id, a.id], 'one host: Ann')
    for (const s of [a, b]) {
      assert.deepEqual([s.n, s.seed, s.winner, s.people.Ann.wins], [before.n, before.seed, 'Ann', 2], 'Ann wins the same race')
      assert.ok(Math.abs(s.runners.Ann.ms - real) < 1500, `cleared at ${Math.round(real)} ms, scored ${s.runners.Ann.ms} ms`)
    }
    await awake
    await until(host, () => window.__dbg__().mode === 'client' && window.__sweep__.view.roster.find(m => m.name === 'Ann').wins === 2, null, 20000)
    assert.equal((await states([host, ann, bob])).filter(s => s.isHost).length, 1, 'one host after the old one woke')
  },
  // a client sleeps 12 s and is back within about 6 s, same host, same board
  async sleep() {
    const { host, ann, bob, before } = await party()
    await freeze(ann, 12000)
    const woke = Date.now()
    await until(ann, t => window.__dbg__().mode === 'client' && window.__sweep__.view.race.t > t, before.t + 12000, 6000)
    await until(host, () => window.__sweep__.view.roster.every(m => !m.away) && window.__sweep__.view.race.runners.every(r => !r.gone), null, Math.max(1, 6000 - (Date.now() - woke)))
    console.log('  back after', Date.now() - woke, 'ms')
    await settled([host, ann, bob], before, 'Hosty', 5000)
  },
}

async function latecomer(code, pages, before) {
  const late = await open('Late')
  await late.click('#bJoin')
  await late.fill('#code', code)
  await late.click('#joinForm .primary')
  await until(late, () => document.body.dataset.screen === 'race' && window.__sweep__.view?.roster.some(m => m.name === 'Late'), null, 30000)
  const all = await settled([...pages, late], before)
  assert.ok(!all.at(-1).runners.Late, 'late joiner only watches this race')
}

let ran = 'none'
try {
  for (const name of wanted.length ? wanted : Object.keys(cases)) {
    assert.ok(cases[name], 'no such case: ' + name)
    ran = name
    const t = Date.now()
    await cases[name]()
    assert.deepEqual(errors, [], 'page errors')
    console.log(transport, name, 'ok', Math.round((Date.now() - t) / 1000), 's')
  }
  console.log(transport, 'PASS')
} catch (e) {
  console.error(transport, ran, 'FAIL', e.message, e.stack.split('\n').filter(l => l.includes('handover.e2e')), errors, logs.slice(-10))
  for (const p of context?.pages() ?? []) console.error(p.who, await state(p).then(s => JSON.stringify({ ...s, mines: undefined })).catch(e => e.message.split('\n')[0]))
  process.exitCode = 1
} finally { await browser.close(); broker?.kill() }
