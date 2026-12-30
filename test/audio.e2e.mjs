// Run: NODE_PATH=$(npm root -g) node test/audio.e2e.mjs   (project served at http://localhost:3000)
// Renders every sound offline with OfflineAudioContext, through the real js/audio.js code (master volume and
// compressor included), and measures the output. Nothing is played aloud.
// The bed and bubbles run on a fake clock (setTimeout is replaced in the page), so 60 s checks take no time.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const URL = process.env.DEEP_URL ?? 'http://localhost:3000/dev/audio/';
// Audible length ceilings in seconds (from the brief). Sounds without a brief limit get a generous one.
const LIMITS = {
  open: 0.09, flag: 0.2, unflag: 0.2, nope: 0.3, boom: 1.4, rise: 0.9, tick: 0.2, go: 0.6,
  lead: 0.6, close: 0.6, clear: 1.0, win: 1.6, lose: 1.0, click: 0.1, join: 0.5,
  dive: 2.0, say: 0.12, best: 0.8, matchpoint: 0.6, award: 0.4, back: 0.5,
  handover: 0.7, ghost: 1.0, glide: 0.55, pulse: 0.4, podium: 1.8,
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
// Math.random is seeded so the bubble counts are the same on every run.
await page.addInitScript(() => {
  window.__state = 'running'; window.__resume = () => Promise.resolve();
  window.__now = 0; window.__len = 88200; window.__made = 0; window.__last = null;
  let s = 12345;
  Math.random = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  window.AudioContext = class extends OfflineAudioContext {
    constructor() { super(1, window.__len, 44100); window.__made++; window.__last = this; }
    get currentTime() { return window.__now; }
    // an offline context is never "running"; the tests set the state they want
    get state() { return window.__state; }
    resume() { this.resumes = (this.resumes || 0) + 1; return window.__resume(this); }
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
  out.sightings = [];
  for (let level = 1; level <= 5; level++) out.sightings.push(await window.__render(5, a => a.play('sighting', level)));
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

  // flow: a higher step is a higher pitch. Zero crossings in the first 80 ms of the open sound.
  const zcOf = async (flow) => {
    window.__len = 8820; window.__now = 0;
    const a = window.__createAudio(); a.unlock();
    a.play('open', 1, flow);
    const buf = await window.__last.startRendering();
    const d = buf.getChannelData(0); let n = 0;
    for (let i = 1; i < 3528; i++) if ((d[i - 1] < 0) !== (d[i] < 0)) n++;
    return n;
  };
  out.zcLow = await zcOf(0);
  out.zcHigh = await zcOf(1);
  // size: a 30-tile wave is a higher pitch than one tile (main.js passes power = tiles / 30)
  const zcSize = async (power) => {
    window.__len = 2646; window.__now = 0;
    const a = window.__createAudio(); a.unlock();
    a.play('open', power, 0);
    const d = (await window.__last.startRendering()).getChannelData(0); let n = 0;
    for (let i = 1; i < 2646; i++) if ((d[i - 1] < 0) !== (d[i] < 0)) n++;
    return n;
  };
  out.zcTile = await zcSize(1 / 30);
  out.zcWave = await zcSize(1);
  // open's knock: the stone lands about 90 ms after the start, when the bubble has gone quiet
  {
    window.__len = 8820; window.__now = 0;
    const a = window.__createAudio(); a.unlock(); a.play('open', 1, 0);
    const d = (await window.__last.startRendering()).getChannelData(0);
    const en = (t0, t1) => { let q = 0; for (let i = Math.round(t0 * 44100); i < Math.round(t1 * 44100); i++) q += d[i] * d[i]; return q; };
    out.knockRatio = en(0.08, 0.11) / Math.max(en(0.05, 0.08), 1e-12);
  }
  // hover: 40 ms long, 26 dB under click, and at most 12 a second (30 offered in one second)
  out.hover = await window.__render(1, a => a.play('hover', 1));
  out.clicks = [];
  for (let i = 0; i < 5; i++) out.clicks.push(await window.__render(1, a => a.play('click', 1)));
  {
    const BASE2 = Object.getPrototypeOf(OfflineAudioContext.prototype), orig = BASE2.createOscillator;
    let made = 0;
    BASE2.createOscillator = function (...args) { made++; return orig.apply(this, args); };
    await window.__render(1, () => {}); // the bed's own oscillators, counted once
    const bed = made; made = 0;
    await window.__render(1, a => { for (let i = 0; i < 30; i++) { window.__now = i / 30; a.play('hover', 1); } });
    BASE2.createOscillator = orig;
    out.hoverFlood = made - bed;
  }
  // boom: each far pop after 0.4 s makes a bump in the level: 10 ms rms just after it beats the quietest 10 ms in the 80 ms before
  {
    window.__len = 88200; window.__now = 0;
    const a = window.__createAudio(); a.unlock(); a.play('boom', 1);
    const d = (await window.__last.startRendering()).getChannelData(0);
    const rms = (t0) => { let q = 0, n = 0; for (let i = Math.round(t0 * 44100); i < Math.round((t0 + 0.01) * 44100); i++) { q += d[i] * d[i]; n++; } return Math.sqrt(q / n); };
    out.popsUp = [0.4, 0.58, 0.76, 0.95].map(p => {
      let hi = 0, lo = Infinity;
      for (let t = p; t < p + 0.06; t += 0.005) hi = Math.max(hi, rms(t));
      for (let t = p - 0.08; t < p; t += 0.005) lo = Math.min(lo, rms(t));
      return hi > lo * 1.25;
    });
  }

  // colour per depth: tap, open, flag and clear at depths 1 to 5, bed silent (hidden at unlock), random fixed
  out.colour = {};
  {
    const savedRandom = Math.random;
    Math.random = () => 0.5;
    const render = async (name, d) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      window.__len = 88200; window.__now = 0;
      const a = window.__createAudio(); a.unlock(); a.scene({ depth: d, heat: 0 }); a.play(name, 1, 0);
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      return (await window.__last.startRendering()).getChannelData(0).slice();
    };
    const db = (x) => 10 * Math.log10(x + 1e-12);
    for (const name of ['open', 'flag', 'unflag', 'clear']) {
      const ref = await render(name, 1), refSq = ref.reduce((q, v) => q + v * v, 0);
      out.colour[name] = [];
      for (let d = 1; d <= 5; d++) {
        const x = d === 1 ? ref : await render(name, d);
        let sq = 0, dif = 0;
        for (let i = 0; i < x.length; i++) { sq += x[i] * x[i]; dif += (x[i] - ref[i]) ** 2; }
        out.colour[name].push({ db: db(sq / x.length), change: Math.sqrt(dif / (refSq + 1e-12)) });
      }
    }
    Math.random = savedRandom;
  }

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
  try { const a = window.__createAudio(); a.unlock(); a.play('open'); a.setMuted(true); a.setMuted(false); a.scene({ depth: 3, heat: 1 }); }
  catch (e) { threw = String(e); }
  window.AudioContext = saved[0]; window.webkitAudioContext = saved[1];
  out.noContext = { threw, made: window.__made - m2 };

  // ---------- the bed, bubbles and scene() ----------
  // Count every node made and every node disconnected, from the offline context's base class.
  const BASE = Object.getPrototypeOf(OfflineAudioContext.prototype);
  const alive = new Set();
  let oscMade = 0;
  for (const m of ['createOscillator', 'createGain', 'createBufferSource', 'createBiquadFilter']) {
    const orig = BASE[m];
    BASE[m] = function (...a) { const n = orig.apply(this, a); alive.add(n); if (m === 'createOscillator') oscMade++; return n; };
  }
  const origDisc = AudioNode.prototype.disconnect;
  AudioNode.prototype.disconnect = function (...a) { alive.delete(this); return origDisc.apply(this, a); };
  // Count parameter writes, to see that scene() is cheap.
  let setCalls = 0;
  const origSTAV = AudioParam.prototype.setTargetAtTime;
  AudioParam.prototype.setTargetAtTime = function (...a) { setCalls++; return origSTAV.apply(this, a); };
  // Fake clock: setTimeout and clearTimeout run on it, and advance(ms) fires what is due, in order.
  let timers = [], tid = 1, clock = 0;
  window.setTimeout = (fn, ms = 0) => { const id = tid++; timers.push({ id, at: clock + (ms || 0), fn }); return id; };
  window.clearTimeout = (id) => { timers = timers.filter(t => t.id !== id); };
  const advance = (ms) => {
    const end = clock + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift(); clock = t.at; window.__now = clock / 1000; t.fn();
    }
    clock = end; window.__now = end / 1000;
  };
  // A fresh offline context of `secs`, built by script(a), rendered and measured.
  const renderBed = async (secs, script) => {
    window.__len = Math.round(secs * 44100); timers = []; clock = 0; window.__now = 0;
    const a = window.__createAudio();
    script(a);
    const buf = await window.__last.startRendering();
    return stats(buf.getChannelData(0), buf.sampleRate);
  };

  // scene() before unlock only remembers: no context, then the bed plays what was remembered
  const pre = window.__createAudio();
  const m3 = window.__made;
  pre.scene({ depth: 3, heat: 0.5 });
  out.beforeUnlockScene = window.__made - m3;
  out.bedRemembered = await renderBed(20, a => { a.scene({ depth: 3, heat: 0.5 }); a.unlock(); advance(20000); });
  // bad input never throws
  let sceneThrew = null;
  try { const a = window.__createAudio(); a.unlock(); a.scene(); a.scene(null); a.scene({ depth: 'x', heat: NaN }); a.scene({ depth: 99, heat: -4 }); }
  catch (e) { sceneThrew = String(e); }
  out.sceneThrew = sceneThrew;

  // cheap: 1000 identical calls touch no parameter; one real change touches a few
  const L = window.__createAudio();
  window.__len = 88200; timers = []; clock = 0; window.__now = 0;
  L.unlock();
  L.scene({ depth: 3, heat: 0.5 });
  const s0 = setCalls;
  for (let i = 0; i < 1000; i++) L.scene({ depth: 3, heat: 0.5 });
  out.sameCalls = setCalls - s0;
  const s1 = setCalls;
  L.scene({ depth: 3, heat: 0.6 });
  out.heatChangeCalls = setCalls - s1;
  const s2 = setCalls;
  L.scene({ depth: 4, heat: 0.6 });
  out.depthChangeCalls = setCalls - s2;

  const duckTo = [];
  const counting = AudioParam.prototype.setTargetAtTime;
  AudioParam.prototype.setTargetAtTime = function (v, ...a) { duckTo.push(v); return counting.call(this, v, ...a); };
  L.play('sighting', 3);
  AudioParam.prototype.setTargetAtTime = counting;
  out.duckTo = duckTo;

  // bubbles: per minute at each depth, and no node growth. The bed's fixed nodes are the baseline.
  L.scene({ depth: 0, heat: 0 });
  advance(3000);
  const liveBase = alive.size;
  const perMinute = {};
  let maxInFlight = 0;
  for (const d of [1, 5]) {
    L.scene({ depth: d, heat: 0 });
    const o0 = oscMade;
    for (let m = 0; m < 5; m++) {
      advance(60000);
      maxInFlight = Math.max(maxInFlight, alive.size - liveBase);
    }
    perMinute[d] = (oscMade - o0) / 5;
    L.scene({ depth: 0, heat: 0 });
    advance(2000);
  }
  out.perMinute = perMinute;
  out.liveAfter = alive.size - liveBase;
  out.maxInFlight = maxInFlight;
  // long run at heat: 10 minutes, the count stays flat
  L.scene({ depth: 2, heat: 1 });
  const flatStart = alive.size;
  let flatMax = 0;
  for (let m = 0; m < 10; m++) { advance(60000); flatMax = Math.max(flatMax, alive.size - liveBase); }
  L.scene({ depth: 0, heat: 0 });
  advance(2000);
  out.flatGrowth = alive.size - flatStart;
  out.flatMax = flatMax;
  out.flatEnd = alive.size - liveBase;

  // hidden tab: the bed pauses (no bubbles), and it comes back when shown
  let hiddenFlag = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hiddenFlag });
  L.scene({ depth: 2, heat: 0 });
  advance(1000);
  hiddenFlag = true; document.dispatchEvent(new Event('visibilitychange'));
  const oh = oscMade;
  advance(60000);
  out.hiddenBubbles = oscMade - oh;
  hiddenFlag = false; document.dispatchEvent(new Event('visibilitychange'));
  const os = oscMade;
  advance(60000);
  out.shownBubbles = oscMade - os;
  L.scene({ depth: 0, heat: 0 });
  advance(2000);
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });

  // bed level: peak with heat 1 at every depth (no effects), and with heat 0
  out.bedPeaks = {};
  for (let d = 1; d <= 5; d++) out.bedPeaks[d] = await renderBed(20, a => { a.scene({ depth: d, heat: 1 }); a.unlock(); advance(20000); });
  out.bedHeat0 = await renderBed(20, a => { a.scene({ depth: 1, heat: 0 }); a.unlock(); advance(20000); });
  // muted silences the bed (set before unlock, as main.js does on load)
  out.bedMuted = await renderBed(10, a => { a.setMuted(true); a.scene({ depth: 3, heat: 1 }); a.unlock(); advance(10000); });
  // bed + 8 players opening at once, and a boom: the compressor keeps it under full scale
  out.bedPlayers = await renderBed(6, a => {
    a.scene({ depth: 4, heat: 1 }); a.unlock();
    for (let i = 0; i < 8; i++) { advance(40); a.play('open', 1, i / 8); }
    advance(200); a.play('boom'); advance(6000 - clock);
  });

  // iPhone: "interrupted", resume() refused or throwing, then back on a tap or when the page is shown
  {
    let sources = 0, stops = 0;
    const proto = BaseAudioContext.prototype, orig = [proto.createOscillator, proto.createBufferSource];
    proto.createOscillator = function () { sources++; return orig[0].call(this); };
    proto.createBufferSource = function () { sources++; return orig[1].call(this); };
    const stop = AudioScheduledSourceNode.prototype.stop;
    AudioScheduledSourceNode.prototype.stop = function (...a) { if (!a.length) stops++; return stop.apply(this, a); };
    const a = window.__createAudio();
    window.__len = 88200; window.__now = 0; a.unlock(); a.scene({ depth: 2, heat: 0 });
    const ctx = window.__last;
    a.play('win');
    window.__state = 'interrupted'; ctx.onstatechange();
    const cut = stops;
    const s0 = sources;
    let threw = null;
    try {
      window.__resume = () => Promise.reject(new Error('refused'));
      a.unlock();
      window.__resume = () => { throw new Error('refused'); };
      a.unlock();
      for (let i = 0; i < 50; i++) a.play('open');
      advance(120000);
    } catch (e) { threw = String(e); }
    const piled = sources - s0;
    window.__resume = () => { window.__state = 'running'; return Promise.resolve(); };
    const r0 = ctx.resumes;
    document.dispatchEvent(new Event('visibilitychange'));
    const shown = ctx.resumes - r0, burst = sources - s0;
    a.play('flag');
    const after = sources - s0;
    window.__state = 'interrupted'; a.setMuted(true); a.unlock();
    const s1 = sources;
    a.play('flag');
    out.ios = { cut, threw, piled, shown, burst, after, state: window.__state, muted: a.muted, mutedPlayed: sources - s1 };
    a.scene({ depth: 0 });
    [proto.createOscillator, proto.createBufferSource] = orig;
    AudioScheduledSourceNode.prototype.stop = stop;
  }

  AudioParam.prototype.setTargetAtTime = origSTAV;
  AudioNode.prototype.disconnect = origDisc;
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

const quietestOpen = Math.min(...data.open.map(s => s.peak));
data.sightings.forEach((s, i) => {
  check(s.peak > 0.01 && s.peak < quietestOpen, `sighting ${i + 1} is quieter than open: peak ${s.peak.toFixed(3)} in (0.01, ${quietestOpen.toFixed(3)})`);
  check(s.len >= 1.8 && s.len <= 3.3, `sighting ${i + 1} lasts ${s.len.toFixed(2)}s, about 2.5`);
  check(s.tail < 0.001 && Math.abs(s.dc) < 0.002, `sighting ${i + 1} ends near zero, no DC`);
});
check(data.sightings.slice(0, 4).every(s => s.len < data.sightings[4].len), 'sighting 5 is the longest');
check(new Set(data.sightings.map(s => `${s.peak.toFixed(5)} ${s.len.toFixed(3)}`)).size === 5, 'each sighting has its own voice');
check(NAMES.every(n => n === 'boom' || data.sounds[n].peak < data.sounds.boom.peak), 'boom is the loudest sound');
// Round 5 (ROUND5.md section G). The boom peak before round 5 was 0.406.
const BOOM_PEAK_BEFORE = 0.406;
const boom = data.sounds.boom;
check(Math.abs(boom.peak - BOOM_PEAK_BEFORE) <= BOOM_PEAK_BEFORE * 0.05, `boom peak within 5% of ${BOOM_PEAK_BEFORE}: ${boom.peak.toFixed(3)}`);
check(boom.len >= 1.0 && boom.len <= 1.3, `boom tail about 1.2 s audible: ${boom.len.toFixed(3)}s`);
check(boom.start + boom.len < 1.5, `boom is silent before 'rise' starts 1.5 s later (audible end ${(boom.start + boom.len).toFixed(3)}s)`);
check(data.sounds.glide.peak < data.sounds.click.peak, `glide is quieter than click: ${data.sounds.glide.peak.toFixed(3)} vs ${data.sounds.click.peak.toFixed(3)}`);
check(data.sounds.glide.len >= 0.3 && data.sounds.glide.len <= 0.5, `glide lasts about 0.5 s: ${data.sounds.glide.len.toFixed(3)}s`);
check(data.sounds.pulse.peak >= 0.02 && data.sounds.pulse.peak <= 0.6 * data.sounds.tick.peak, `pulse is audible but under tick: ${data.sounds.pulse.peak.toFixed(3)} vs tick ${data.sounds.tick.peak.toFixed(3)}`);
check(['handover', 'ghost'].every(n => data.sounds[n].peak < data.sounds.win.peak), `handover and ghost are never louder than win (${data.sounds.handover.peak.toFixed(3)}, ${data.sounds.ghost.peak.toFixed(3)} vs ${data.sounds.win.peak.toFixed(3)})`);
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

console.log('\n-- flow, scene and bed --');
check(data.zcHigh > data.zcLow * 1.5, `flow 1 is a higher pitch than flow 0 (zero crossings ${data.zcHigh} vs ${data.zcLow})`);
check(data.zcWave > data.zcTile, `a 30-tile wave is a higher pitch than one tile (zero crossings ${data.zcWave} vs ${data.zcTile})`);
check(data.knockRatio > 10, `open's knock lands 80 to 110 ms after the start, over the bubble's gap (energy ratio ${data.knockRatio.toExponential(1)})`);
check(data.popsUp.every(Boolean), `boom: each pop from 0.4 s on lifts the level above the sound just before it (${data.popsUp})`);
check(data.hover.made === 1 && data.hover.start + data.hover.len <= 0.04 && data.hover.tail < 0.001, `hover ends within 40 ms (audible ${(data.hover.start + data.hover.len).toFixed(3)} s)`);
const clickPeak = data.clicks.reduce((x, s) => x + s.peak, 0) / data.clicks.length; // click's peak is noise: average five
const hoverGap = 20 * Math.log10(data.hover.peak / clickPeak);
check(hoverGap > -27.5 && hoverGap < -24.5, `hover is about 26 dB under click: ${hoverGap.toFixed(1)} dB`);
check(data.hoverFlood >= 1 && data.hoverFlood <= 12, `30 hovers offered in one second make ${data.hoverFlood} sounds (at most 12)`);
check(data.sounds.win.len <= 1.3 && data.sounds.lose.len <= 0.65, `win and lose end inside today's length: ${data.sounds.win.len.toFixed(3)} s, ${data.sounds.lose.len.toFixed(3)} s`);
check(data.beforeUnlockScene === 0, `scene() before unlock() creates no context (${data.beforeUnlockScene})`);
check(data.bedRemembered.peak > 0.005, `scene() before unlock() is remembered: bed plays after unlock (peak ${data.bedRemembered.peak.toFixed(4)})`);
check(data.sceneThrew === null, `scene() with junk input does not throw (${data.sceneThrew})`);
check(data.sameCalls === 0, `1000 identical scene() calls touch no parameter (${data.sameCalls})`);
check(data.heatChangeCalls > 0 && data.heatChangeCalls <= 8, `a heat change moves a few parameters with setTargetAtTime (${data.heatChangeCalls})`);
check(data.depthChangeCalls > 0 && data.depthChangeCalls <= 12, `a depth change moves a few parameters with setTargetAtTime (${data.depthChangeCalls})`);
for (const d of [1, 5]) {
  const pm = data.perMinute[d];
  check(pm >= 2 && pm <= 12, `bubbles at depth ${d}: ${pm.toFixed(1)} a minute (a few)`);
}
check(data.perMinute[5] < data.perMinute[1], `deeper is emptier: ${data.perMinute[5].toFixed(1)} a minute at depth 5 vs ${data.perMinute[1].toFixed(1)} at depth 1`);
check(data.maxInFlight <= 2, `at most one bubble in flight (${data.maxInFlight} nodes)`);
check(data.liveAfter === 0, `no leaked nodes after 5 minutes of bubbles and scene 0 (${data.liveAfter} left)`);
check(data.flatGrowth === 0 && data.flatMax <= 2, `10 minutes at depth 2, heat 1: node count flat (growth ${data.flatGrowth}, max in flight ${data.flatMax})`);
check(data.duckTo.length === 2 && data.duckTo[0] < 1 && data.duckTo[0] >= 0.4 && data.duckTo[1] === 1, `sighting ducks the bed a little and lets it back (${data.duckTo})`);
check(data.flatEnd === 0, `node count back to the bed after 10 minutes (${data.flatEnd} left)`);
check(data.hiddenBubbles === 0, `hidden tab: no bubbles while hidden (${data.hiddenBubbles})`);
check(data.shownBubbles > 0, `shown again: bubbles return (${data.shownBubbles} nodes in a minute)`);
for (let d = 1; d <= 5; d++) {
  const s = data.bedPeaks[d];
  check(s.peak > 0.01 && s.peak < 0.08, `bed at depth ${d}, heat 1: peak ${s.peak.toFixed(3)} in (0.01, 0.08)`);
}
check(data.bedHeat0.peak > 0.01 && data.bedHeat0.peak < 0.08, `bed at heat 0: peak ${data.bedHeat0.peak.toFixed(3)} in (0.01, 0.08)`);
check(data.bedMuted.peak === 0, `setMuted(true) silences the bed (peak ${data.bedMuted.peak})`);
check(data.bedPlayers.peak < 0.95, `bed + 8 players + boom: peak ${data.bedPlayers.peak.toFixed(3)} < 0.95, no clipping`);
check(data.bedPlayers.peak > data.bedPeaks[4].peak * 3, `the effects sit well over the bed (${data.bedPlayers.peak.toFixed(3)} vs bed ${data.bedPeaks[4].peak.toFixed(3)})`);

// Round 7 (ROUND7.md section G): each depth's tap, open, flag and clear sound differs from depth 1 and stays within 1 dB of it
{
  const rows = Object.entries(data.colour).flatMap(([n, r]) => r.slice(1).map((s, i) => ({ n, d: i + 2, change: s.change, gap: s.db - r[0].db })));
  const ok = rows.every(r => r.change > 0.1 && Math.abs(r.gap) <= 1);
  const worst = rows.reduce((w, r) => (Math.abs(r.gap) > Math.abs(w.gap) ? r : w));
  const least = rows.reduce((w, r) => (r.change < w.change ? r : w));
  check(ok, `depths 2 to 5 of open, flag, unflag and clear differ from depth 1 (least change ${least.change.toFixed(2)}, ${least.n} at ${least.d}) and stay within 1 dB (largest ${worst.gap.toFixed(2)} dB, ${worst.n} at ${worst.d})`);
}

console.log('\n-- interrupted (iPhone) --');
const ios = data.ios;
check(ios.cut > 0, `interruption cuts what was sounding (${ios.cut} sources stopped)`);
check(ios.threw === null, `resume() refused or throwing never throws (${ios.threw})`);
check(ios.piled === 0, `no sources made while interrupted (${ios.piled})`);
check(ios.shown === 1 && ios.state === 'running', `page shown: resume() again (${ios.shown}), and a tap too`);
check(ios.burst === 0 && ios.after > 0, `back with no burst (${ios.burst}), new sounds play (${ios.after})`);
check(ios.muted === true && ios.mutedPlayed === 0, `mute stays muted through it (${ios.mutedPlayed})`);

console.log(`\nmeasured: open peaks ${Math.min(...openPeaks).toFixed(3)}..${Math.max(...openPeaks).toFixed(3)}, 30 opens in 1 s peak ${data.thirty.peak.toFixed(3)}, 200 plays peak ${data.rapid?.peak?.toFixed(3)}`);
console.log(`measured: bed peaks depth 1..5 at heat 1: ${[1, 2, 3, 4, 5].map(d => data.bedPeaks[d].peak.toFixed(3)).join(' ')}; heat 0 depth 1: ${data.bedHeat0.peak.toFixed(3)}; bubbles a minute: depth 1 ${data.perMinute[1].toFixed(1)}, depth 5 ${data.perMinute[5].toFixed(1)}`);
await browser.close();

if (failures.length) { console.log(`\nFAILED: ${failures.length}`); process.exit(1); }
console.log('\nPASS');
