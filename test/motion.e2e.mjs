// Motion rules: every keyframe and transition moves only what the motion law allows, nothing holds its end state,
// infinite loops only where listed; with reduced motion nothing runs; after a quiet 2.5 s menu and lobby are still.
// Run: NODE_PATH=$(npm root -g) node test/motion.e2e.mjs   (project served at BASE). Under 60 s.
import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
let playwright
try { playwright = require('playwright') } catch { playwright = require(execSync('npm root -g').toString().trim() + '/playwright') }
const BASE = process.env.BASE ?? 'http://localhost:3000/'

const KEYFRAME_OK = ['transform', 'translate', 'scale', 'rotate', 'opacity', 'animation-timing-function']
const TRANSITION_OK = [...KEYFRAME_OK, 'color', 'background-color', 'outline-offset', 'display', 'overlay', 'visibility', 'none']
// today's exceptions, each with its reason; `where` is a keyframes name or a selector part. A new one needs a reason here.
const EXCEPTIONS = [
  { prop: 'font-weight', where: '@keyframes pour', why: 'title letters go from thin to heavy once on entry' },
  { prop: 'color', where: '@keyframes gain', why: 'a gained point takes the clear colour as it rises' },
  { prop: 'outline-color', where: '@keyframes story-done', why: 'story step ring closes to done' },
  { prop: 'outline-offset', where: '@keyframes story-done', why: 'the same ring moves out as it closes' },
  { prop: 'outline-color', where: '@keyframes story-lit', why: 'story step ring lights up' },
  { prop: 'background-*', where: '@keyframes story-pip', why: 'story progress pip changes from pressed to lit' },
  { prop: 'box-shadow', where: '@keyframes story-pip', why: 'story progress pip inset ring' },
  { prop: 'infinite: ic-breathe', where: '.voice.live svg', why: 'voice icon breathes while live (new today, sound screen)' },
]
// loops that run as long as their screen shows: the only infinite motion allowed
const LOOPS = ['story-sway', 'story-snow', 'story-sweep', 'slide', 'sweat']

const browser = await playwright.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const stylesheetAudit = ({ KEYFRAME_OK, TRANSITION_OK, LOOPS }) => {
  const found = []
  const split = s => s.split(/,(?![^(]*\))/).map(e => e.trim()).filter(Boolean)
  const tokens = e => { let t = e; while (/\([^()]*\)/.test(t)) t = t.replace(/\([^()]*\)/g, ' '); return t.trim().split(/\s+/) }
  const keyframeNames = new Set()
  const walk = (rules, fn) => { for (const r of rules) { fn(r); if (r.cssRules && r.type !== CSSRule.KEYFRAMES_RULE) walk(r.cssRules, fn) } }
  for (const sheet of document.styleSheets) {
    let rules
    try { rules = sheet.cssRules } catch { found.push({ where: sheet.href, prop: 'unreadable sheet' }); continue }
    walk(rules, r => { if (r.type === CSSRule.KEYFRAMES_RULE) keyframeNames.add(r.name) })
    walk(rules, r => {
      if (r.type === CSSRule.KEYFRAMES_RULE) {
        for (const k of r.cssRules) for (const p of k.style) if (!KEYFRAME_OK.includes(p)) found.push({ where: `@keyframes ${r.name}`, prop: p })
        return
      }
      if (!r.style) return
      const s = r.style, where = r.selectorText
      for (const e of split(s.getPropertyValue('transition') || s.getPropertyValue('transition-property'))) {
        const p = tokens(e)[0]
        if (!TRANSITION_OK.includes(p)) found.push({ where, prop: `transition: ${p}` })
      }
      for (const e of split(s.getPropertyValue('animation'))) {
        const t = tokens(e)
        if (t.includes('both') || t.includes('forwards')) found.push({ where, prop: 'animation-fill-mode: both/forwards' })
        if (t.includes('infinite')) for (const n of t.filter(x => keyframeNames.has(x))) if (!LOOPS.includes(n)) found.push({ where, prop: `infinite: ${n}` })
      }
      for (const v of split(s.getPropertyValue('animation-fill-mode'))) if (v === 'both' || v === 'forwards') found.push({ where, prop: 'animation-fill-mode: both/forwards' })
    })
  }
  return found
}

try {
  const t0 = Date.now()
  const open = async (reducedMotion) => {
    const context = await browser.newContext({ reducedMotion, viewport: { width: 1280, height: 720 } })
    await context.addInitScript(() => {
      localStorage.setItem('sweep-seen', '1')
      // the game reads performance.now(), so adding to it skips the countdown
      const now = performance.now.bind(performance)
      window.__skip = 0
      performance.now = () => now() + window.__skip
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(BASE)
    await page.waitForFunction(() => window.__renderer__, null, { timeout: 30000 })
    return { context, page, errors }
  }
  const running = page => page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').map(a => `${a.animationName ?? a.transitionProperty ?? 'script'} on ${a.effect?.target?.id || a.effect?.target?.className || a.effect?.target?.localName}`))
  const finiteRunning = page => page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running' && a.effect.getComputedTiming().iterations !== Infinity).map(a => a.animationName ?? a.transitionProperty ?? 'script'))
  const screenOf = page => page.evaluate(() => document.body.dataset.screen)

  // 1. the rules, read from every stylesheet the page loaded
  {
    const { context, page, errors } = await open('no-preference')
    const found = await page.evaluate(stylesheetAudit, { KEYFRAME_OK, TRANSITION_OK, LOOPS })
    await context.close()
    const used = new Set()
    const bad = found.filter(f => {
      const e = EXCEPTIONS.find(x => (x.prop.endsWith('*') ? f.prop.startsWith(x.prop.slice(0, -1)) : x.prop === f.prop) && f.where?.includes(x.where))
      if (e) used.add(e); return !e
    })
    if (EXCEPTIONS.some(e => !used.has(e))) console.log('note: an exception no longer matches, take it out:', EXCEPTIONS.filter(e => !used.has(e)).map(e => `${e.prop} ${e.where}`).join('; '))
    assert.deepEqual(errors, [])
    assert.deepEqual(bad, [], 'motion rules broken (add a reasoned exception only for a rule that is meant to stay)')
    console.log(`rules: ${found.length} findings, all excepted or none`)
  }

  // 2. reduced motion: nothing runs on the menu, the lobby, in a race or on the result card
  {
    const { context, page, errors } = await open('reduce')
    await page.waitForTimeout(600)
    assert.deepEqual(await running(page), [], 'reduced motion: menu runs something')
    await page.click('#bSolo')
    await page.waitForFunction(() => document.body.dataset.screen === 'lobby')
    assert.deepEqual(await running(page), [], 'reduced motion: lobby runs something')
    await page.click('#bStart')
    await page.waitForFunction(() => window.__sweep__.view?.race?.n === 1 && window.__sweep__.field, null, { timeout: 30000 })
    await page.evaluate(() => { window.__skip += 3000 })
    await page.waitForFunction(() => window.__sweep__.view.race.phase === 'go', null, { timeout: 30000 })
    assert.deepEqual(await running(page), [], 'reduced motion: race runs something')
    await page.evaluate(() => {
      const s = window.__sweep__, open = s.board.mines.map(m => m ? 0 : 1)
      s.field = { open: Uint8Array.from(open), flags: new Uint8Array(open.length), dead: false, left: 0 }
    })
    await page.waitForFunction(() => !document.getElementById('result').hidden, null, { timeout: 30000 })
    await page.waitForTimeout(300)
    assert.deepEqual(await running(page), [], 'reduced motion: result card runs something')
    assert.deepEqual(errors, [])
    await context.close()
  }

  // 3. normal motion: the quiet menu and lobby have no finite animation left after 2.5 s
  {
    const { context, page, errors } = await open('no-preference')
    await page.waitForTimeout(2500)
    assert.equal(await screenOf(page), 'menu')
    assert.deepEqual(await finiteRunning(page), [], 'menu: a finite animation still runs after 2.5 s')
    await page.click('#bSolo')
    await page.waitForFunction(() => document.body.dataset.screen === 'lobby')
    await page.waitForTimeout(2500)
    assert.deepEqual(await finiteRunning(page), [], 'lobby: a finite animation still runs after 2.5 s')
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('PASS')
} finally { await browser.close() }
