// Run: NODE_PATH=$(npm root -g) node test/audio.e2e.mjs   (project served at http://localhost:3000)
// Renders every sound offline with OfflineAudioContext, through the real js/audio.js code (master volume and
// compressor included), and measures the output. Nothing is played aloud.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const URL = process.env.DEEP_URL ?? 'http://localhost:3000/dev/audio/';
// Audible length ceilings in seconds (from the brief). Sounds without a brief limit get a generous one.
const LIMITS = {
  open: 0.09, flag: 0.2, unflag: 0.2, nope: 0.3, boom: 1.4, rise: 0.9, tick: 0.2, go: 0.6,
  lead: 0.6, close: 0.6, clear: 1.0, win: 1.6, lose: 1.0, click: 0.1, join: 0.5,
};
const NAMES = Object.keys(LIMITS);
const failures = [];
const check = (ok, msg) => { if (!ok) failures.push(msg); console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); };

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
const errors = [];
const badAudio = [];
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
page.on('response', r => { if (r.status() >= 400 && r.url().endsWith('/js/audio.js')) badAudio.push(r.status()); });
page.on('pageerror', e => errors.push(String(e)));

// Every AudioContext becomes an offline one of length window.__len; its clock is window.__now, so tests can
// place sounds at exact times. window.__made counts contexts created, window.__last is the latest.
await page.addInitScript(() => {
  window.__now = 0; window.__len = 88200; window.__made = 0; window.__last = null;
  window.AudioContext = class extends OfflineAudioContext {
    constructor() { super(1, window.__len, 44100); window.__made++; window.__last = this; }
    get currentTime() { return window.__now; }
  };
});

await page.goto(URL, { waitUntil: 'load' });
const data = await page.evaluate(async (names) => {
  window.__createAudio = (await import('/js/audio.js')).createAudio;
  // Sample statistics. audible = above -60 dBFS. tail = loudest sample in the last 0.1 s of the buffer.
  const stats = (d, sr) => {
    let peak = 0, sum = 0, sq = 0, first = -1, last = -1;
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
      sum += d[i]; sq += d[i] * d[i];
      if (a > 0.001) { if (first < 0) first = i; last = i; }
    }
    let tail = 0;
    for (let i = d.length - Math.round(0.1 * sr); i < d.length; i++) tail = Math.max(tail, Math.abs(d[i]));
    return {
      peak, dc: sum / d.length, rms: Math.sqrt(sq / d.length), tail,
      start: first < 0 ? 0 : first / sr, len: first < 0 ? 0 : (last - first) / sr,
    };
  };
  window.__render = async (seconds, fn) => {
    window.__len = Math.round(seconds * 44100); window.__now = 0;
    const made = window.__made;
    const a = window.__createAudio();
    a.unlock();
    if (window.__made === made) return { made: 0, peak: 0, rms: 0, dc: 0, tail: 0, start: 0, len: 0 };
    fn(a);
    window.__now = 0;
    const buf = await window.__last.startRendering();
    return { made: 1, ...stats(buf.getChannelData(0), buf.sampleRate) };
  };

  const out = { sounds: {}, open: [], thirty: null, rapid: null, unknown: null, muted: null, mutedGetter: null };
  for (const n of names) out.sounds[n] = await window.__render(2, a => a.play(n, 1));
  for (let i = 0; i < 20; i++) out.open.push(await window.__render(1, a => a.play('open', 1)));
  out.openP0 = await window.__render(1, a => a.play('open', 0));
  // 30 opens spread evenly across one second
  out.thirty = await window.__render(2, a => {
    for (let i = 0; i < 30; i++) { window.__now = i / 30; a.play('open', 1); }
  });
  // 200 overlapping plays of mixed sounds: must not throw, voices are capped
  try {
    out.rapid = await window.__render(3, a => {
      for (let i = 0; i < 200; i++) a.play(names[i % names.length], Math.random());
    });
  } catch (e) { out.rapid = { error: String(e) }; }
  out.unknown = await window.__render(1, a => { a.play('toString'); a.play('nosuch'); a.play(42); a.play('__proto__'); });
  out.muted = await window.__render(1, a => { a.setMuted(true); window.__mg = a.muted; a.play('boom'); });
  out.mutedGetter = window.__mg;

  // no sound before unlock: no context is even created
  const m0 = window.__made;
  const early = window.__createAudio();
  early.play('open'); early.play('boom');
  out.beforeUnlock = window.__made - m0;
  // unlock() three times makes one context
  const m1 = window.__made;
  const twice = window.__createAudio();
  twice.unlock(); twice.unlock(); twice.unlock();
  out.unlockCount = window.__made - m1;
  // no AudioContext at all: nothing throws
  const saved = [window.AudioContext, window.webkitAudioContext];
  window.AudioContext = undefined; window.webkitAudioContext = undefined;
  const m2 = window.__made;
  let threw = null;
  try { const a = window.__createAudio(); a.unlock(); a.play('open'); a.setMuted(true); a.setMuted(false); }
  catch (e) { threw = String(e); }
  window.AudioContext = saved[0]; window.webkitAudioContext = saved[1];
  out.noContext = { threw, made: window.__made - m2 };
  return out;
}, NAMES);

console.log('\nsound      peak    audible  start  dc        tail      limit');
for (const n of NAMES) {
  const s = data.sounds[n];
  console.log(`${n.padEnd(10)} ${s.peak.toFixed(3)}   ${s.len.toFixed(3)}s   ${s.start.toFixed(3)}  ${s.dc.toExponential(1).padStart(9)}  ${s.tail.toExponential(1).padStart(9)}  ${LIMITS[n]}s`);
}
console.log('');

for (const n of NAMES) {
  const s = data.sounds[n];
  check(s.made === 1 && s.peak > 0.02 && s.peak < 0.9, `${n} renders, peak ${s.peak.toFixed(3)} in (0.02, 0.9)`);
  check(s.len > 0.005 && s.len <= LIMITS[n], `${n} audible ${s.len.toFixed(3)}s, within ${LIMITS[n]}s`);
  check(s.tail < 0.001, `${n} ends near zero (tail ${s.tail.toExponential(1)})`);
  check(Math.abs(s.dc) < 0.002, `${n} no DC offset (mean ${s.dc.toExponential(1)})`);
}

check(NAMES.every(n => n === 'boom' || data.sounds[n].peak < data.sounds.boom.peak), 'boom is the loudest sound');
const openPeaks = data.open.map(s => s.peak);
const openRms1 = data.open.reduce((a, s) => a + s.rms, 0) / data.open.length;
check(Math.max(...openPeaks) < 0.9, `open x20 max peak ${Math.max(...openPeaks).toFixed(3)} < 0.9`);
check(new Set(openPeaks.map(p => p.toFixed(6))).size > 1, `open varies each time (${new Set(openPeaks.map(p => p.toFixed(4))).size} distinct peaks in 20)`);
check(openRms1 > data.openP0.rms, `open is fuller at power 1 (rms ${openRms1.toFixed(4)}) than power 0 (${data.openP0.rms.toFixed(4)})`);
check(data.thirty.peak < 0.9, `30 opens in one second: peak ${data.thirty.peak.toFixed(3)} < 0.9`);
check(data.rapid && !data.rapid.error && data.rapid.peak < 0.9, `200 overlapping plays: ${data.rapid?.error ?? `peak ${data.rapid.peak.toFixed(3)} < 0.9`}`);
check(data.unknown.peak === 0, `unknown names and non-strings are silent (peak ${data.unknown.peak})`);
check(data.muted.peak === 0 && data.mutedGetter === true, `setMuted(true) silences play() (peak ${data.muted.peak}), getter ${data.mutedGetter}`);
check(data.beforeUnlock === 0, `play() before unlock() creates no context (${data.beforeUnlock})`);
check(data.unlockCount === 1, `unlock() x3 creates exactly one context (${data.unlockCount})`);
check(data.noContext.threw === null && data.noContext.made === 0, `no AudioContext: nothing throws (${data.noContext.threw})`);
check(badAudio.length === 0, 'js/audio.js loads without a 4xx');
check(errors.length === 0, `no console or page errors (${errors.length}${errors.length ? ': ' + errors[0] : ''})`);

console.log(`\nmeasured: open peaks ${Math.min(...openPeaks).toFixed(3)}..${Math.max(...openPeaks).toFixed(3)}, 30 opens in 1 s peak ${data.thirty.peak.toFixed(3)}, 200 plays peak ${data.rapid?.peak?.toFixed(3)}`);
await browser.close();

if (failures.length) { console.log(`\nFAILED: ${failures.length}`); process.exit(1); }
console.log('\nPASS');
