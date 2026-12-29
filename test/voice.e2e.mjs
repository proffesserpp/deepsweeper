// Voice chat between real browsers with Chromium's fake microphone, which beeps: node test/voice.e2e.mjs
// PEER_PATH as in net.e2e.mjs, project served at BASE. Uses broker port 9152.
// REAL=1: over the real broker instead (0.peerjs.com, through HTTPS_PROXY if set).
import assert from 'node:assert/strict'
import { spawn, execSync } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
let playwright
try { playwright = require('playwright') } catch { playwright = require(execSync('npm root -g').toString().trim() + '/playwright') }
const BASE = process.env.BASE ?? 'http://localhost:3000/', BROKER = 9152, REAL = !!process.env.REAL
const PEER = process.env.PEER_PATH ?? 'peer'
const sleep = ms => new Promise(ok => setTimeout(ok, ms))

let broker
if (!REAL) {
  broker = spawn(process.execPath, ['-e', `require(${JSON.stringify(PEER)}).PeerServer({host:'127.0.0.1',port:${BROKER},path:'/'},()=>console.log('up'))`], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((ok, no) => { broker.stdout.once('data', ok); broker.once('exit', no) })
}
const proxy = REAL && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined
const browser = await playwright.chromium.launch({ proxy, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-features=WebRtcHideLocalIpsWithMdns', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] })
const errors = []

// mic false: this browser says no. The fake one never does, so that answer is made up here.
async function open(name, hash = '', mic = true) {
  const context = await browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true })
  await context.addInitScript(() => localStorage.setItem('sweep-seen', '1'))
  if (!REAL) await context.addInitScript(o => { window.SWEEP_PEER_OPTS = o }, { host: '127.0.0.1', port: BROKER, path: '/', config: { iceServers: [] } })
  // keep every microphone and every element that plays, to see what is really heard
  await context.addInitScript(mic => {
    window.__mics__ = []; window.__out__ = []
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async c => { if (!mic) throw new DOMException('no', 'NotAllowedError'); const s = await ask(c); window.__mics__.push(...s.getTracks()); return s }
    window.Audio = class extends window.Audio { constructor(...a) { super(...a); window.__out__.push(this) } }
  }, mic)
  await context.route('**/js/main.js', async route => {
    const res = await route.fetch()
    await route.fulfill({ response: res, body: await res.text() + '\n;window.__dbg__ = () => ({ mode, voice, inVoice: (view?.roster ?? []).filter(p => p.voice).length });' })
  })
  const page = await context.newPage()
  page.who = name
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`))
  await page.goto(BASE + hash)
  await page.waitForFunction(() => window.__renderer__, null, { timeout: 30000 })
  await page.fill('#name', name)
  return page
}
const until = (page, what, fn, arg, ms = 25000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 100 }).catch(() => { throw new Error(`${page.who}: ${what}`) })
const mic = page => page.locator('.voice:visible').first()
// how many voices this page plays aloud
const hears = (page, n, ms) => until(page, `should hear ${n}`, n => window.__out__.filter(a => a.srcObject && !a.muted && !a.paused && a.currentTime > 0).length === n, n, ms)
const lit = (page, name, on, ms) => until(page, `${name}'s flag should be ${on ? 'lit' : 'dark'}`, ([name, on]) => {
  const id = window.__sweep__.view.roster.find(p => p.name === name)?.id
  const cards = [...document.querySelectorAll('#roster li, #rivals li')].filter(e => e.dataset.who === id && e.offsetParent)
  return cards.length > 0 && cards.every(e => e.classList.contains('talk') === on)
}, [name, on], ms)
const step = async (name, fn) => { const t = Date.now(); await fn(); console.log(`ok ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`) }

let failed
try {
  const host = await open('Hosty')
  await host.click('#bHost')
  await until(host, 'lobby', () => document.body.dataset.screen === 'lobby')
  const code = (await host.locator('#bigCode').innerText()).replace(/\s/g, '')
  const join = async (name, allowed) => {
    const p = await open(name, '#' + code, allowed)
    await p.click('#joinForm .primary')
    await until(p, 'lobby', () => document.body.dataset.screen === 'lobby')
    return p
  }
  const [ann, bob, cat] = [await join('Ann'), await join('Bob'), await join('Cat', false)]
  await until(host, 'four racers', () => window.__sweep__.view.roster.length === 4)

  await step('nobody is on a microphone until they tap', async () => {
    for (const p of [host, ann, bob, cat]) assert.equal(await p.evaluate(() => window.__mics__.length), 0)
  })
  await step('three join, everybody hears the two others', async () => {
    for (const p of [ann, host, bob]) await mic(p).tap()
    for (const p of [ann, host, bob]) await hears(p, 2)
    await lit(ann, 'Bob', true); await lit(bob, 'Hosty', true); await lit(host, 'Ann', true)
  })
  await step('a blocked microphone gets a clear word, and nothing else changes', async () => {
    await mic(cat).tap()
    await until(cat, 'toast', () => /blocked the microphone/.test(document.querySelector('#toast').textContent))
    assert.equal(await cat.evaluate(() => window.__dbg__().mode), 'client')
    assert.equal(await cat.evaluate(() => window.__out__.length), 0)
  })
  await step('mute myself: my flag goes dark for the others, and comes back', async () => {
    await mic(ann).tap()
    assert.equal(await mic(ann).getAttribute('aria-label'), 'Unmute your microphone')
    assert.equal(await ann.evaluate(() => window.__mics__[0].enabled), false)
    await lit(bob, 'Ann', false); await lit(host, 'Ann', false)
    await mic(ann).tap()
    await lit(bob, 'Ann', true)
  })
  await step('mute somebody else, only for me', async () => {
    await bob.locator('.react:visible').first().tap()
    await bob.getByRole('button', { name: 'Mute Ann' }).tap()
    await hears(bob, 1); await hears(host, 2)
    await bob.getByRole('button', { name: 'Unmute Ann' }).waitFor()
    await bob.keyboard.press('Escape')
  })
  await step('a caller who is not in the roster is not let in', async () => {
    const got = await cat.evaluate(async id => {
      const peer = new window.Peer({ debug: 0, ...window.SWEEP_PEER_OPTS })
      await new Promise(ok => peer.on('open', ok))
      const ctx = new AudioContext(), call = peer.call('deep-sweep-voice-' + id, ctx.createMediaStreamDestination().stream)
      const got = await new Promise(ok => { call.on('stream', () => ok('stream')); setTimeout(() => ok('nothing'), 4000) })
      peer.destroy()
      return got
    }, await ann.evaluate(() => window.__dbg__().voice.id))
    assert.equal(got, 'nothing')
  })
  await step('it goes on in the race', async () => {
    await host.check('#sizes input[value=small]')
    await host.click('#bStart')
    for (const p of [host, ann, bob]) await until(p, 'race', () => window.__sweep__.view?.race?.phase === 'go')
    await hears(ann, 2); await lit(ann, 'Bob', true)
    assert.equal(await ann.evaluate(() => window.__out__.length), 2, 'nobody had to be called again')
    await mic(ann).tap(); await mic(ann).tap()
    await ann.keyboard.press('Space')
    assert.equal(await mic(ann).getAttribute('aria-label'), 'Mute your microphone', 'Space belongs to the board')
  })
  await step('the host closes the tab: a friend takes over, and the call never stops', async () => {
    const [before] = [await ann.evaluate(() => window.__out__.length)]
    await host.context().close()
    await hears(ann, 1, 15000)
    await until(ann, 'the room goes on', () => { const r = window.__sweep__.view.roster; return r.find(p => p.name === 'Hosty')?.away && !r.find(p => p.name === 'Bob').away }, null, 40000)
    await sleep(2000)
    await hears(ann, 1); await lit(ann, 'Bob', true)
    assert.equal(await ann.evaluate(() => window.__out__.length), before, 'the call to Bob is still the first one')
    assert.equal(await bob.evaluate(() => window.__out__.filter(a => a.muted).length >= 1), true, 'Ann is still muted for Bob')
  })
  await step('leaving voice lets go of the microphone and keeps the race', async () => {
    await ann.locator('.react:visible').first().tap()
    await ann.getByRole('button', { name: 'Leave voice' }).tap()
    assert.deepEqual(await ann.evaluate(() => window.__mics__.map(t => t.readyState)), ['ended'])
    await until(bob, 'Ann is out', () => window.__dbg__().inVoice === 1)
    await until(bob, 'no sound left', () => window.__out__.every(a => !a.srcObject))
    assert.notEqual(await ann.evaluate(() => window.__dbg__().mode), 'menu')
  })
  await step('a network that blocks voice: both are told, and both race on', async () => {
    await ann.evaluate(() => { window.SWEEP_PEER_OPTS = { ...window.SWEEP_PEER_OPTS, config: { iceServers: [], iceTransportPolicy: 'relay' } } })
    await mic(ann).tap()
    const told = who => new RegExp(`You and ${who} can't hear each other`)
    await Promise.all([[ann, 'Bob'], [bob, 'Ann']].map(([p, who]) => until(p, 'a word about the network', re => new RegExp(re).test(document.querySelector('#toast').textContent), told(who).source, 45000)))
    for (const p of [ann, bob]) assert.ok(['host', 'client'].includes(await p.evaluate(() => window.__dbg__().mode)))
    assert.ok(await bob.evaluate(() => window.__sweep__.view.roster.filter(p => !p.away).length === 3))
  })
  await step('leaving the room lets go of the microphone too', async () => {
    await until(ann, 'back in voice', () => window.__dbg__().voice)
    await ann.locator('.tools .leave').tap()
    if (await ann.evaluate(() => document.body.dataset.screen !== 'menu')) await ann.locator('.tools .leave').tap()
    await until(ann, 'menu', () => document.body.dataset.screen === 'menu')
    assert.ok(await ann.evaluate(() => window.__mics__.every(t => t.readyState === 'ended')))
    assert.equal(await ann.locator('.voice:visible').count(), 0)
  })
  await step('alone with the bots there is no microphone button', async () => {
    await ann.locator('#menu .back:visible').first().tap({ timeout: 1000 }).catch(() => {})
    await ann.click('#bSolo')
    await until(ann, 'lobby', () => document.body.dataset.screen === 'lobby')
    assert.equal(await ann.locator('.voice:visible').count(), 0)
  })
  assert.deepEqual(errors, [])
  console.log('voice e2e PASS')
} catch (e) {
  failed = e
  console.error(e, errors)
  for (const c of browser.contexts()) for (const p of c.pages()) {
    console.error(p.who, await p.evaluate(() => ({ toast: document.querySelector('#toast').textContent, ...window.__dbg__(), voice: window.__dbg__().voice?.id, mics: window.__mics__.map(t => [t.readyState, t.enabled]), out: window.__out__.map(a => [!!a.srcObject, a.muted, a.paused, a.currentTime]) })).catch(e => e.message))
  }
} finally { await browser.close(); broker?.kill() }
process.exit(failed ? 1 : 0)
