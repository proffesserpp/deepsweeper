// Seven races in a row, solo with bots: page errors, DOM nodes, JS heap after a forced GC, live audio nodes.
// Run: NODE_PATH=$(npm root -g) node test/soak.e2e.mjs   (project served at BASE). Under 90 s.
import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
let playwright
try { playwright = require('playwright') } catch { playwright = require(execSync('npm root -g').toString().trim() + '/playwright') }
const BASE = process.env.BASE ?? 'http://localhost:3000/', RACES = 7

const browser = await playwright.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] })
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()) })
  await page.addInitScript(() => {
    localStorage.setItem('sweep-seen', '1')
    // the game reads performance.now(), so adding to it skips the countdown and the result screen
    const now = performance.now.bind(performance)
    window.__skip = 0
    performance.now = () => now() + window.__skip
    // live audio nodes: made and not yet disconnected
    window.__audio = { live: new Set(), made: 0 }
    const proto = BaseAudioContext.prototype
    for (const k of ['createGain', 'createOscillator', 'createBufferSource', 'createBiquadFilter']) {
      const make = proto[k]
      proto[k] = function (...a) { const n = make.apply(this, a); window.__audio.live.add(n); window.__audio.made++; return n }
    }
    const off = AudioNode.prototype.disconnect
    AudioNode.prototype.disconnect = function (...a) { window.__audio.live.delete(this); return off.apply(this, a) }
  })
  const cdp = await page.context().newCDPSession(page)
  const measure = async () => {
    await cdp.send('HeapProfiler.collectGarbage')
    const { usedSize } = await cdp.send('Runtime.getHeapUsage')
    return { heap: usedSize / 1e6, ...await page.evaluate(() => ({ dom: document.getElementsByTagName('*').length, audio: window.__audio.live.size, made: window.__audio.made })) }
  }
  const until = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 30000, polling: 100 })
  const skip = ms => page.evaluate(ms => { window.__skip += ms }, ms)

  await page.goto(BASE)
  await page.waitForFunction(() => window.__renderer__, null, { timeout: 30000 })
  await page.click('#bSolo')
  await until(() => document.body.dataset.screen === 'lobby')
  await page.click('#bStart')

  const samples = []
  for (let n = 1; n <= RACES; n++) {
    await until(n => window.__sweep__.view?.race?.n === n && window.__sweep__.field, n)
    await skip(3000)
    await until(() => window.__sweep__.view.race.phase === 'go')
    await page.waitForTimeout(1500) // let the go sounds finish
    samples.push(await measure())
    console.log(`race ${n}: ${JSON.stringify(samples.at(-1))}`)
    await page.keyboard.press('Shift') // a gesture, like a player: unlocks audio
    await page.evaluate(() => {
      const s = window.__sweep__, open = s.board.mines.map(m => m ? 0 : 1)
      s.field = { open: Uint8Array.from(open), flags: new Uint8Array(open.length), dead: false, left: 0 }
    })
    await until(() => window.__sweep__.view.race.phase === 'over' || window.__sweep__.view.screen === 'podium')
    if (n === RACES) break
    await skip(7000)
    // first to three wins ends a match
    await until(n => window.__sweep__.view.screen === 'podium' || window.__sweep__.view.race.n > n, n)
    if (await page.evaluate(() => window.__sweep__.view.screen === 'podium')) await page.click('#bRematch')
  }

  // by race 4 every screen has been built once, the podium too; race 7 comes after the second podium
  const base = samples[3], last = samples.at(-1)
  assert.deepEqual(errors, [])
  assert.ok(last.made > base.made, 'sound never played, so the audio count means nothing')
  assert.ok(last.dom <= base.dom + 5, `DOM nodes grew ${base.dom} -> ${last.dom}`)
  assert.ok(last.heap <= base.heap * 1.25 + 2, `heap grew ${base.heap.toFixed(1)} -> ${last.heap.toFixed(1)} MB`)
  assert.ok(last.audio <= base.audio + 6, `live audio nodes grew ${base.audio} -> ${last.audio}`)
  console.log('PASS')
} finally { await browser.close() }
