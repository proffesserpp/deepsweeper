// The real game, three browsers, then a mid-race refresh and a page that sleeps through Go, with two: node test/game.e2e.mjs peer|room   (PEER_PATH as in net.e2e.mjs, project served at BASE)
import assert from 'node:assert/strict'
import { spawn, execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fakeRoom } from './fake-room.mjs'

const require = createRequire(import.meta.url)
let playwright
try { playwright = require('playwright') } catch { playwright = require(execSync('npm root -g').toString().trim() + '/playwright') }
const transport = process.argv[2] ?? 'peer'
const BASE = process.env.BASE ?? 'http://localhost:3000/', BROKER = 9151
const PEER = process.env.PEER_PATH ?? 'peer'
const SHOTS = process.env.SHOTS

let broker
if (transport === 'peer') {
  broker = spawn(process.execPath, ['-e', `require(${JSON.stringify(PEER)}).PeerServer({host:'127.0.0.1',port:${BROKER},path:'/'},()=>console.log('up'))`], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((ok, no) => { broker.stdout.once('data', ok); broker.once('exit', no) })
}
const browser = await playwright.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-features=WebRtcHideLocalIpsWithMdns'] })
// taller than wide, so the board is not turned and screen right = +1, screen down = +w
const context = await browser.newContext({ viewport: { width: 360, height: 640 } })
const errors = []
await context.addInitScript(() => localStorage.setItem('sweep-seen', '1'))
if (transport === 'room') await context.addInitScript(fakeRoom, 'ok')
else await context.addInitScript(o => { window.SWEEP_PEER_OPTS = o }, { host: '127.0.0.1', port: BROKER, path: '/', config: { iceServers: [] } })

async function open(name, hash = '') {
  const page = await context.newPage()
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`))
  await page.goto(BASE + hash)
  await page.waitForFunction(() => window.__renderer__, null, { timeout: 30000 })
  await page.fill('#name', name)
  return page
}
const screen = (page, name) => page.waitForFunction(n => document.body.dataset.screen === n, name, { timeout: 20000 })
const view = page => page.evaluate(() => window.__sweep__.view)
// long: three software-rendered pages can stall the shared browser process for half a minute
const until = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 90000, polling: 100 })
const go = (page, n) => until(page, n => window.__sweep__.view?.race?.n === n && window.__sweep__.view.race.phase === 'go' && window.__sweep__.field, n)
const board = page => page.evaluate(() => {
  const { board: b, field: f } = window.__sweep__
  return { w: b.w, mines: [...b.mines], nums: [...b.nums], start: [...b.start], open: [...f.open] }
})
const shot = (page, n) => SHOTS && page.screenshot({ path: `${SHOTS}/${transport}-${n}.png` })

// Plays by deduction, with the keyboard, on this machine's own board. Returns the safe cells still closed.
const play = (page, moves = 1e4) => page.evaluate(async moves => {
  const { deduce } = await import(new URL('js/board.js', location.href))
  const canvas = document.querySelector('#board'), sweep = window.__sweep__
  canvas.focus()
  const press = (key, code, times = 1) => {
    for (let i = 0; i < times; i++) for (const type of ['keydown', 'keyup']) canvas.dispatchEvent(new KeyboardEvent(type, { key, code, bubbles: true, cancelable: true }))
  }
  while (moves > 0 && sweep.field.left) {
    const { w, h } = sweep.board
    const i = deduce(sweep.board, sweep.field).safe.find(i => !sweep.field.open[i])
    if (i === undefined) throw new Error('nothing to deduce, ' + sweep.field.left + ' left')
    press('a', 'KeyA', w); press('w', 'KeyW', h)
    press('d', 'KeyD', i % w); press('s', 'KeyS', Math.floor(i / w))
    press(' ', 'Space')
    if (sweep.field.dead || !sweep.field.open[i]) throw new Error('keyboard did not open cell ' + i)
    moves--
    await new Promise(requestAnimationFrame)
  }
  return sweep.field.left
}, moves)

// A client reloads in race 1 and must come back by itself to its seat.
async function refresh() {
  const host = await open('Hosty')
  await host.click('#bHost')
  await screen(host, 'lobby')
  const code = (await host.locator('#bigCode').innerText()).replace(/\s/g, '')
  await host.check('#sizes input[value=small]')
  const ann = await open('Ann', '#' + code)
  await ann.click('#joinForm .primary')
  await screen(ann, 'lobby')
  await until(host, () => window.__sweep__.view.roster.length === 2)
  await host.click('#bStart')
  await Promise.all([go(host, 1), go(ann, 1)])

  // boom once first, so "same attempt" cannot pass with a fresh start
  await ann.evaluate(() => {
    const { board: b } = window.__sweep__, canvas = document.querySelector('#board')
    canvas.focus()
    const press = (key, code, times = 1) => {
      for (let i = 0; i < times; i++) for (const type of ['keydown', 'keyup']) canvas.dispatchEvent(new KeyboardEvent(type, { key, code, bubbles: true, cancelable: true }))
    }
    const i = b.mines.findIndex(Boolean)
    press('a', 'KeyA', b.w); press('w', 'KeyW', b.h)
    press('d', 'KeyD', i % b.w); press('s', 'KeyS', Math.floor(i / b.w))
    press(' ', 'Space')
  })
  await until(ann, () => document.querySelector('#tries').textContent === '2' && !window.__sweep__.field.dead)
  await play(ann, 1)
  const mine = () => ann.evaluate(async () => {
    const { progress } = await import(new URL('js/board.js', location.href))
    const s = window.__sweep__
    return { open: [...s.field.open].map(Number), pct: Math.floor(progress(s.board, s.field.open) * 100) }
  })
  const seat = v => {
    const m = v.roster.find(m => m.name === 'Ann'), r = v.race.runners.find(r => r.id === m?.id)
    return { people: v.roster.length, runners: v.race.runners.length, wins: m?.wins, k: r?.k, open: r?.open }
  }
  const before = await mine()
  await until(host, pct => window.__sweep__.view.race.runners.some(r => r.k === 2 && r.pct === pct), before.pct)
  const was = seat(await view(host))

  await ann.reload()
  const missing = async (what, wait) => {
    try { await wait } catch (e) {
      const at = await ann.evaluate(() => `screen "${document.body.dataset.screen}", saved seat ${sessionStorage.getItem('sweep-seat') ?? 'none'}`)
      throw new Error(`refresh: MISSING ${what} (${at}). ${e.message.split('\n')[0]}`)
    }
  }
  await missing('auto rejoin: the reloaded page never got back into the race (main.js sweep-seat, ROUND2 UI section)',
    ann.waitForFunction(() => document.body.dataset.screen === 'race' && window.__sweep__?.view?.race?.n === 1 && window.__sweep__.field, null, { timeout: 30000 }))
  await missing('board rebuild: own open tiles differ after the reload (main.js)',
    ann.waitForFunction(open => [...window.__sweep__.field.open].map(Number).join() === open, before.open.join(), { timeout: 10000 }))
  await new Promise(ok => setTimeout(ok, 1000)) // let the returned client report, so a restarted attempt would show
  assert.deepEqual(seat(await view(host)), was, 'refresh: MISSING kept seat on the host (race.js): people, runners, wins, attempt or open tiles changed')
  assert.deepEqual(seat(await view(ann)), was, 'refresh: the reloaded client sees a different seat than before')
  assert.deepEqual(await mine(), before, 'refresh: own open tiles changed after rejoining')
}

// A client whose page is frozen through Go must still show the race's clock, and a friend who left must not count for Start.
async function asleep() {
  const host = await open('Hosty')
  await host.click('#bHost')
  await screen(host, 'lobby')
  const code = (await host.locator('#bigCode').innerText()).replace(/\s/g, '')
  const ann = await open('Ann', '#' + code)
  await ann.click('#joinForm .primary')
  await screen(ann, 'lobby')
  await until(host, () => window.__sweep__.view.roster.length === 2 && !document.querySelector('#bStart').disabled)
  await host.click('#bStart')
  await until(ann, () => window.__sweep__.view?.race?.phase === 'countdown' && window.__sweep__.field)
  await ann.evaluate(() => { const t = performance.now(); while (performance.now() - t < 6500); })
  await until(ann, () => window.__sweep__.view.race.phase === 'go' && window.__sweep__.view.race.t > 2500)
  await new Promise(ok => setTimeout(ok, 500))
  const [shown, t] = await ann.evaluate(() => {
    const [m, s] = document.querySelector('#time').textContent.split(':')
    return [m * 60 + +s, window.__sweep__.view.race.t / 1000]
  })
  assert.ok(Math.abs(shown - t) < 1.6, `a page that slept through Go shows ${shown} s in a race of ${t} s`)
  await Promise.all([host.close(), ann.close()])
  const lone = await open('Hosty')
  await lone.click('#bHost')
  await screen(lone, 'lobby')
  const again = await open('Ann', '#' + (await lone.locator('#bigCode').innerText()).replace(/\s/g, ''))
  await again.click('#joinForm .primary')
  await until(lone, () => !document.querySelector('#bStart').disabled)
  await again.close()
  await until(lone, () => window.__sweep__.view.roster.every(m => m.name !== 'Ann' || m.away))
  await until(lone, () => document.querySelector('#bStart').disabled)
}

try {
  const host = await open('Hosty')
  await host.click('#bHost')
  await screen(host, 'lobby')
  const code = (await host.locator('#bigCode').innerText()).replace(/\s/g, '')
  assert.match(code, /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/)
  await host.check('#sizes input[value=small]')

  const ann = await open('Ann', '#' + code) // invite link
  assert.equal(await ann.inputValue('#code'), code)
  await ann.click('#joinForm .primary')
  const bob = await open('<b>Bob</b>') // typed code, hostile name
  await bob.click('#bJoin')
  await bob.fill('#code', code.toLowerCase())
  await bob.click('#joinForm .primary')
  await Promise.all([screen(ann, 'lobby'), screen(bob, 'lobby')])
  await until(host, () => /Ann/.test(document.querySelector('#roster').innerText) && document.querySelector('#roster').innerText.includes('<b>Bob</b>'))
  assert.equal(await host.locator('#roster b', { hasText: /^Bob$/ }).count(), 0, 'name stays text')
  await shot(host, 'lobby')

  await host.click('#bStart')
  const all = [host, ann, bob]
  await Promise.all(all.map(p => screen(p, 'race')))
  await Promise.all(all.map(p => go(p, 1)))
  const [h, a, b] = await Promise.all(all.map(board))
  assert.equal(h.w, 9)
  assert.deepEqual(a, h); assert.deepEqual(b, h)

  const roster = (await view(host)).roster
  const annId = roster.find(m => m.name === 'Ann').id, bobId = roster.find(m => m.name === '<b>Bob</b>').id

  await play(ann, 1)
  await until(host, id => window.__sweep__.view.race.runners.find(r => r.id === id).pct > 0, annId)
  await shot(ann, 'race')
  assert.equal(await play(ann), 0)
  await Promise.all(all.map(p => until(p, id => window.__sweep__.view.race.phase === 'over' && window.__sweep__.view.race.winner === id, annId)))
  await Promise.all(all.map(p => p.locator('#result').waitFor({ state: 'visible', timeout: 5000 })))
  for (const p of [host, bob]) assert.match(await p.locator('#result').innerText(), /Ann/)
  await shot(bob, 'over')

  await Promise.all(all.map(p => go(p, 2)))
  const late = await open('Late', '#' + code)
  await late.click('#joinForm .primary')
  await screen(late, 'race')
  await until(late, () => window.__sweep__.view?.roster.some(m => m.name === 'Late'))
  let v = await view(late)
  const lateId = v.roster.find(m => m.name === 'Late').id
  assert.ok(!v.race.runners.some(r => r.id === lateId), 'late joiner only watches')

  await bob.close()
  await until(host, id => window.__sweep__.view.race.runners.find(r => r.id === id).gone, bobId)

  assert.equal(await play(ann), 0)
  await go(late, 3)
  v = await view(late)
  assert.ok(v.race.runners.some(r => r.id === lateId), 'late joiner is in the next race')
  // the quitter's seat is kept for 45 s: listed as away at most, never racing
  assert.ok(!v.race.runners.some(r => r.id === bobId), 'quitter has no runner')
  assert.ok(v.roster.every(m => m.id !== bobId || m.away), 'quitter is away or dropped')
  assert.equal(v.roster.find(m => m.id === annId).wins, 2)

  await host.close()
  // the host leaves: Ann is next in the roster and runs the same race on
  const race = (await view(ann)).race
  await Promise.all([ann, late].map(p => until(p, ([id, n]) => {
    const v = window.__sweep__.view
    return v?.roster[0].id === id && v.race?.n === n && document.body.dataset.screen === 'race'
  }, [annId, race.n])))
  await until(late, t => window.__sweep__.view.race.phase === 'go' && window.__sweep__.view.race.t > t, race.phase === 'go' ? race.t + 500 : 0)
  v = await view(late)
  assert.equal(v.race.seed, race.seed, 'same race after the takeover')
  assert.equal(v.roster.find(m => m.id === annId).wins, 2, 'wins kept')
  await shot(ann, 'takeover')
  assert.deepEqual(errors, [])
  console.log(transport, 'match ok')
  await Promise.all(context.pages().map(p => p.close()))
  await refresh()
  await Promise.all(context.pages().map(p => p.close()))
  await asleep()
  assert.deepEqual(errors, [])
  console.log(transport, 'PASS')
} catch (e) {
  console.error(transport, 'FAIL', e.message, e.stack.split('\n').filter(l => l.includes('game.e2e')), errors)
  for (const p of context.pages()) console.error(await p.evaluate(() => { const v = window.__sweep__?.view; return JSON.stringify([document.body.dataset.screen, v?.race?.n, v?.race?.phase, v?.race?.t, !!window.__sweep__?.field, document.visibilityState, v?.race?.runners.map(r => [r.pct, r.gone]), v?.roster.map(m => m.name), document.querySelector('#errTitle').textContent]) }).catch(e => e.message))
  process.exitCode = 1
} finally { await browser.close(); broker?.kill() }
