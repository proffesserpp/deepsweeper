// Every sound is synthesised at play time with WebAudio. No files.
// Underwater feel: sines and triangles with soft attacks, filtered noise only for the low rumble and the thump.
// The bed (scene) is a fixed set of nodes built once at unlock and kept for the life of the page.
// Only bubbles are made over time, a few per minute, and each one disconnects itself.

const MAX_VOICES = 16;
const VOLUME = 0.85;
const PENTA = [0, 2, 4, 7, 9]; // pentatonic steps: flow climbs this scale, two octaves
const DEPTH_HZ = [0, 130.8, 110, 92.5, 73.4, 58.3]; // index = depth; deeper = lower
const HISS_HZ = [0, 1200, 900, 650, 450, 300]; // water hiss cutoff; deeper = duller
const BED_LEVEL = [0, 0.04, 0.035, 0.03, 0.026, 0.022]; // peak with heat 1 stays under 0.08
// The tap (open), flag, unflag and clear sounds take their colour from the depth: [lowpass Hz, resonance in dB (-3 is flat), pitch factor, tail].
// Tail stretches each tone's decay, and energy grows with it, so loudness stays within 1 dB of depth 1 (checked in the test).
const COLOUR = [null, [12000, -3, 1, 1], [3000, 2, 1, 0.85], [5000, 5, 1.03, 0.95], [2300, -3, 0.96, 1.1], [2000, -3, 0.9, 1.15]];
const COLOURED = new Set(['open', 'flag', 'unflag', 'clear']);

// T = tone(type, f0, f1, t, dur, gain, attack), H = hit(filterType, f0, f1, t, dur, gain, q): one-shot synth helpers.
const SOUNDS = {
  open(T, H, p, t, flow) { // a small bubble; slightly different each time, fuller when many tiles open
    const step = Math.min(9, Math.floor(flow * 10));
    const semis = PENTA[step % 5] + 12 * Math.floor(step / 5);
    const f = 430 * 2 ** ((semis + 2.5 * p) / 12) * (1 + (Math.random() - 0.5) * 0.03); // p is the size: a wave climbs up to 2.5 semitones
    T('sine', f * 0.7, f * 1.25, t, 0.07, 0.16 + 0.12 * p);
    T('triangle', f * 0.5, f * 0.5, t, 0.06, 0.08 * p);
    T('sine', f * 2, f * 2.5, t, 0.03, 0.02 + 0.05 * p);
    // the stone lands on the bottom about 90 ms after the start: a tiny low knock, in the depth's colour
    T('sine', 140, 96, t + 0.08, 0.02, 0.05, 0.004);
    H('lowpass', 260, 140, t + 0.08, 0.02, 0.02, 0.7);
  },
  flag(T, H, p, t) { // crisp little tick
    T('triangle', 1320, 1320, t + 0.05, 0.05, 0.2); // the pole hits about 60 ms in
    T('sine', 1980, 1980, t + 0.062, 0.05, 0.08);
  },
  unflag(T, H, p, t) { // the tick turned around
    T('triangle', 1500, 760, t, 0.08, 0.2);
  },
  nope(T, H, p, t) { // dull low bump
    T('sine', 165, 105, t, 0.14, 0.3);
    H('lowpass', 320, 200, t, 0.1, 0.1, 0.7);
  },
  boom(T, H, p, t) { // deep, muffled, with a rumble tail
    H('lowpass', 1100, 180, t, 0.4, 0.8, 0.7);
    T('triangle', 260, 62, t, 0.45, 0.45, 0.004); // the part a phone speaker can play
    T('sine', 78, 34, t, 1.25, 0.75, 0.01);
    H('lowpass', 320, 90, t, 1.2, 0.5, 0.6);
    T('sine', 52, 30, t + 0.25, 1.35, 0.15, 0.2); // a deeper rumble that rolls on to about 1.2 s, well before 'rise'
    // far-off pops: irregular gaps, each quieter and lower than the one before, so the other mines are heard going
    [[0.14, 150, 0.2], [0.4, 120, 0.19], [0.58, 98, 0.18], [0.76, 82, 0.16], [0.95, 68, 0.14]].forEach(([d, f, g]) => {
      T('sine', f, f * 0.6, t + d, 0.3, g, 0.006);
      H('lowpass', f * 3, f, t + d, 0.09, g * 0.6, 0.7);
    });
  },
  rise(T, H, p, t) { // soft upward swell
    T('sine', 220, 540, t, 0.8, 0.2, 0.3);
    T('triangle', 330, 810, t, 0.8, 0.07, 0.3);
  },
  dive(T, H, p, t) { // going down: a rush of water that falls away from you, then the water catches and brakes
    T('triangle', 66, 66, t, 1.7, 0.105, 0.3); // the pressure hum, steady, no siren
    H('bandpass', 2000, 260, t, 0.9, 0.63, 1, 0.3); // the rush: the noise falls and swells
    H('lowpass', 700, 90, t + 0.9, 0.7, 0.53, 0.7, 0.01); // the brake
    T('sine', 120, 55, t + 0.9, 0.7, 0.25, 0.01);
  },
  say(T, H, p, t) { // small pop, a reaction
    T('sine', 620, 1240, t, 0.09, 0.18, 0.004);
    T('triangle', 930, 1400, t + 0.01, 0.06, 0.05);
  },
  best(T, H, p, t) { // a new personal best: a short bright rise
    [784, 988, 1175].forEach((f, i) => T('triangle', f, f, t + i * 0.07, i < 2 ? 0.12 : 0.35, 0.16));
    T('sine', 1568, 1568, t + 0.21, 0.4, 0.06);
  },
  tick(T, H, p, t) { // countdown: lands with the digit, so the attack is as short as a click allows
    T('sine', 880, 880, t, 0.06, 0.28, 0.002);
    T('sine', 1760, 1760, t, 0.02, 0.05, 0.002);
  },
  pulse(T, H, p, t) { // countdown ring: a low soft stone thud under 'tick', so the tick still reads
    T('sine', 96, 58, t, 0.2, 0.14, 0.002);
    H('lowpass', 260, 110, t, 0.12, 0.05, 0.7, 0.002);
  },
  glide(T, H, p, t) { // a screen change: water passing, very soft
    H('bandpass', 350, 900, t, 0.5, 0.07, 1.2);
    T('sine', 260, 180, t, 0.5, 0.04, 0.1);
  },
  podium(T, H, p, t) { // three soft stone thuds: third, second, then the winner's column lands, heaviest and lowest; a short warm bloom
    [[0.46, 150, 0.12], [0.66, 130, 0.14], [0.98, 80, 0.22]].forEach(([d, f, g]) => {
      T('sine', f, f * 0.75, t + d, 0.22, g, 0.002);
      H('lowpass', 320, 140, t + d, 0.1, g * 0.4, 0.7, 0.002);
    });
    T('triangle', 262, 262, t + 1.1, 0.6, 0.06, 0.08);
    T('sine', 330, 330, t + 1.1, 0.6, 0.04, 0.08);
  },
  go(T, H, p, t) {
    T('triangle', 523, 523, t, 0.3, 0.22);
    T('sine', 784, 784, t, 0.3, 0.2);
    T('sine', 1046, 1046, t + 0.02, 0.25, 0.06);
  },
  lead(T, H, p, t) { // a rival took the lead: two bright notes, rising
    T('sine', 587, 587, t, 0.12, 0.22);
    T('sine', 740, 740, t + 0.11, 0.16, 0.22);
  },
  close(T, H, p, t) { // a rival is near the end: two soft low pulses
    T('sine', 220, 175, t, 0.13, 0.28);
    T('sine', 220, 175, t + 0.17, 0.13, 0.24);
  },
  clear(T, H, p, t) { arpeggio(T, t, 0.08, 0.5, 0.22); },
  win(T, H, p, t) {
    arpeggio(T, t, 0.11, 0.9, 0.2);
    T('triangle', 1046, 1046, t + 0.44, 1.0, 0.12, 0.02); // the chord lasts as long as before, but falls more gently
    T('sine', 1318, 1318, t + 0.44, 1.0, 0.09, 0.02);
    T('sine', 1568, 1568, t + 0.46, 0.95, 0.03, 0.03); // the top, quiet
  },
  lose(T, H, p, t) { // gentle and a bit funny: the last note sags like a bubble popping
    T('sine', 392, 330, t, 0.16, 0.2, 0.02);
    T('sine', 330, 262, t + 0.15, 0.16, 0.19, 0.02);
    T('sine', 294, 147, t + 0.3, 0.42, 0.2, 0.03);
  },
  hover(T, H, p, t) { // a faint blip under the pointer: 26 dB under 'click'; play() allows at most 12 a second
    T('sine', 1100, 1500, t, 0.04, 0.0145, 0.006);
  },
  click(T, H, p, t) {
    H('highpass', 2500, 2500, t, 0.015, 0.2, 1);
    T('sine', 1800, 1800, t, 0.02, 0.15);
  },
  join(T, H, p, t) {
    T('sine', 440, 440, t, 0.14, 0.25);
    T('sine', 660, 660, t + 0.1, 0.2, 0.25);
  },
  matchpoint(T, H, p, t) { // somebody is one win away: the same low note twice, then up
    T('triangle', 392, 392, t, 0.12, 0.2);
    T('triangle', 392, 392, t + 0.14, 0.12, 0.2);
    T('sine', 587, 587, t + 0.28, 0.3, 0.22);
  },
  award(T, H, p, t) { // a small shine
    T('triangle', 1046, 1046, t, 0.12, 0.14);
    T('sine', 1568, 1568, t + 0.08, 0.3, 0.14);
  },
  back(T, H, p, t) { // you are in your seat again: down and settle
    T('sine', 660, 660, t, 0.14, 0.2);
    T('sine', 440, 440, t + 0.11, 0.3, 0.24);
    H('lowpass', 500, 200, t + 0.11, 0.15, 0.08, 0.7);
  },
  handover(T, H, p, t) { // somebody else runs the room now: two soft notes, a fifth apart, calm
    T('sine', 392, 392, t, 0.24, 0.15, 0.03);
    T('triangle', 523, 523, t + 0.14, 0.36, 0.1, 0.03);
    T('sine', 784, 784, t + 0.14, 0.36, 0.05, 0.03);
  },
  ghost(T, H, p, t) { // a ghost dive starts: airy and far away, a detuned pair of high tones over breath
    T('sine', 988, 1318, t, 0.9, 0.06, 0.35);
    T('sine', 1000, 1330, t + 0.05, 0.85, 0.03, 0.4);
    H('bandpass', 2000, 3000, t, 0.8, 0.03, 2);
  },
  sighting(T, H, level, t) { SIGHTING[level - 1](T, H, t); },
};

// Far, low calls, one per level. Soft and slow so they stay under the game; the upper partials are what a phone plays.
const SIGHTING = [
  (T, H, t) => { // orca: a call that lifts, then falls
    T('sine', 300, 520, t, 1.3, 0.035, 0.5);
    T('sine', 520, 250, t + 0.9, 1.9, 0.035, 0.5);
    T('triangle', 150, 130, t, 2.8, 0.012, 1);
  },
  (T, H, t) => { // giant octopus: slow soft swells, like water pushed out
    [0, 0.7, 1.4].forEach(d => {
      T('sine', 190, 120, t + d, 1.3, 0.04, 0.4);
      H('lowpass', 500, 160, t + d, 1.2, 0.03, 0.7);
    });
  },
  (T, H, t) => { // sperm whale: spaced clicks over a low hum
    [0, 0.5, 1, 1.35, 1.7, 2.4].forEach(d => {
      H('bandpass', 700, 500, t + d, 0.09, 0.09, 3);
      T('sine', 260, 180, t + d, 0.12, 0.035);
    });
    T('triangle', 98, 98, t, 2.7, 0.015, 1);
  },
  (T, H, t) => { // lost diver: knocks on a brass helmet, and breath
    [0, 0.9, 1.8].forEach(d => {
      T('triangle', 415, 408, t + d, 0.55, 0.035, 0.004);
      T('sine', 1130, 1120, t + d, 0.3, 0.01, 0.004);
    });
    H('bandpass', 600, 900, t + 0.2, 1.1, 0.04, 1.2);
    H('bandpass', 800, 400, t + 1.4, 1.3, 0.04, 1.2);
  },
  (T, H, t) => { // leviathan: the lowest and the longest
    T('sine', 62, 41, t, 3.8, 0.05, 1.4);
    T('triangle', 124, 82, t, 3.8, 0.03, 1.4);
    H('lowpass', 220, 90, t, 3.6, 0.02, 0.7);
  },
];

function arpeggio(T, t, step, last, g) {
  [523, 659, 784, 1046].forEach((f, i) => T('triangle', f, f, t + i * step, i < 3 ? step * 1.6 : last, g));
}

const num = (x, fallback) => (typeof x === 'number' && !Number.isNaN(x) ? x : fallback);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// The bed: a drone, a fifth, water hiss and a slow heat pulse on the whole mix. Built once, never rebuilt.
// Goes straight to master, so setMuted silences it and the compressor stays on the effects only.
function buildBed(ctx, master, noise) {
  const out = ctx.createGain();
  out.gain.value = 0;
  const duck = ctx.createGain(); // a sighting turns the bed down for a moment
  out.connect(duck).connect(master);
  const mix = ctx.createGain();
  mix.connect(out);
  const lfo = ctx.createOscillator(); // heat: a slow soft pulse
  lfo.frequency.value = 0.25;
  const lfoAmp = ctx.createGain();
  lfoAmp.gain.value = 0;
  lfo.connect(lfoAmp).connect(mix.gain);
  const drone = ctx.createOscillator();
  drone.frequency.value = DEPTH_HZ[1];
  const droneAmp = ctx.createGain();
  droneAmp.gain.value = 0.6;
  drone.connect(droneAmp).connect(mix);
  const fifth = ctx.createOscillator();
  fifth.frequency.value = DEPTH_HZ[1] * 1.5;
  const fifthAmp = ctx.createGain();
  fifthAmp.gain.value = 0.25;
  fifth.connect(fifthAmp).connect(mix);
  const hiss = ctx.createBufferSource();
  hiss.buffer = noise;
  hiss.loop = true;
  const hissLP = ctx.createBiquadFilter();
  hissLP.type = 'lowpass';
  hissLP.Q.value = 0.5;
  hissLP.frequency.value = HISS_HZ[1];
  const hissAmp = ctx.createGain();
  hissAmp.gain.value = 0.12;
  hiss.connect(hissLP).connect(hissAmp).connect(mix);
  for (const s of [lfo, drone, fifth, hiss]) s.start();
  return { out, duck, lfoAmp, drone, fifth, hissLP };
}

export function createAudio() {
  let ctx = null, master = null, out = null, noise = null, muted = false, hoverAt = -1;
  const voices = [];
  // The bed's state. scene() only remembers values until unlock(), then applies them.
  let bed = null, depth = 0, heat = 0, paused = false, bubbleTimer = 0;

  function release(v) {
    const i = voices.indexOf(v);
    if (i < 0) return;
    voices.splice(i, 1);
    for (const n of v.nodes) { try { n.disconnect(); } catch {} }
  }

  function steal(v) {
    for (const s of v.srcs) { try { s.stop(); } catch {} }
    release(v);
  }

  // Safari can leave the context "interrupted" (a call, the lock screen) and can refuse resume(): ask again on the next tap or return.
  function wake() {
    try { ctx.resume?.()?.catch?.(() => {}); } catch {}
  }

  function applyScene() {
    if (!bed) return;
    const t = ctx.currentTime, k = depth || 1, on = depth > 0 && !paused;
    if (depth) {
      bed.drone.frequency.setTargetAtTime(DEPTH_HZ[k], t, 0.8);
      bed.fifth.frequency.setTargetAtTime(DEPTH_HZ[k] * 1.5, t, 0.8);
      bed.hissLP.frequency.setTargetAtTime(HISS_HZ[k], t, 0.8);
    }
    bed.out.gain.setTargetAtTime(on ? BED_LEVEL[k] : 0, t, 0.6); // about 2 s to fade in or out
    bed.lfoAmp.gain.setTargetAtTime(0.45 * heat, t, 0.4);
    startBubbles();
  }

  // Bubbles: a few a minute, fewer as you go deeper. The only nodes made over time.
  function startBubbles() {
    if (!bubbleTimer && bed && depth > 0 && !paused) bubbleTimer = setTimeout(bubbleTick, (6 + 3 * depth) * (0.6 + Math.random() * 0.8) * 1000);
  }

  function bubbleTick() {
    bubbleTimer = 0;
    if (!bed || depth === 0 || paused) return;
    if (ctx.state === 'running') try { bubble(); } catch {} // a stopped clock would save them all up
    startBubbles();
  }

  function bubble() {
    const t = ctx.currentTime + 0.01, f = 380 + Math.random() * 420;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 1.8, t + 0.12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g).connect(bed.out);
    o.start(t);
    o.stop(t + 0.2);
    setTimeout(() => { o.disconnect(); g.disconnect(); }, 400);
  }

  function unlock() {
    if (!ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return;
      try {
        ctx = new AC();
        const comp = ctx.createDynamicsCompressor(); // many sounds at once must not clip
        comp.threshold.value = -20;
        comp.ratio.value = 6;
        master = ctx.createGain();
        master.gain.value = muted ? 0 : VOLUME;
        comp.connect(master).connect(ctx.destination);
        out = comp;
        noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const d = noise.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        bed = buildBed(ctx, master, noise);
      } catch { ctx = null; bed = null; return; }
      paused = !!globalThis.document?.hidden;
      globalThis.document?.addEventListener?.('visibilitychange', () => {
        paused = !!globalThis.document.hidden;
        applyScene();
        if (!paused) wake();
      });
      // cut what was sounding, so its tail does not play when the sound comes back
      ctx.onstatechange = () => { if (ctx.state !== 'running') while (voices.length) steal(voices[0]); };
      applyScene();
    }
    wake(); // iOS Safari: the first one must run inside a user gesture
  }

  function play(name, power = 1, flow = 0) {
    // not running: drop the sound rather than queue it on a stopped clock
    if (!ctx || ctx.state !== 'running' || muted || typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(SOUNDS, name)) return;
    try {
      const sighting = name === 'sighting'; // its second argument is the level, not a power
      const p = sighting ? Math.round(clamp(num(power, 1), 1, 5)) : clamp(num(power, 1), 0, 1);
      const fl = clamp(num(flow, 0), 0, 1);
      if (name === 'hover') { if (ctx.currentTime - hoverAt < 1 / 12) return; hoverAt = ctx.currentTime; } // at most 12 a second
      while (voices.length >= MAX_VOICES) steal(voices[0]);
      const col = COLOURED.has(name) ? COLOUR[depth || 1] : null;
      const bus = ctx.createGain();
      const v = { nodes: [bus], srcs: [], live: 0 };
      if (col) { // one filter per sound, released with its voice
        const flt = ctx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.value = col[0];
        flt.Q.value = col[1];
        flt.connect(out);
        bus.connect(flt);
        v.nodes.push(flt);
      } else bus.connect(out);
      voices.push(v);

      // Each source frees its voice when it ends, so nodes are disconnected as sounds finish.
      const voice = (src, t, dur, mid) => {
        let prev = src;
        for (const n of mid) { prev.connect(n); prev = n; }
        prev.connect(bus);
        v.nodes.push(src, ...mid);
        v.srcs.push(src);
        v.live++;
        src.onended = () => { if (--v.live === 0) release(v); };
        src.start(t);
        src.stop(t + dur + 0.05);
      };
      const env = (e, t, dur, g, a = 0.008) => {
        e.gain.setValueAtTime(0.0001, t);
        e.gain.exponentialRampToValueAtTime(g, t + a);
        e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        return e;
      };
      const T = (type, f0, f1, t, dur, g, a) => {
        const o = ctx.createOscillator(), pf = col ? col[2] : 1, d = dur * (col ? col[3] : 1);
        o.type = type;
        o.frequency.setValueAtTime(f0 * pf, t);
        if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1 * pf, t + d);
        voice(o, t, d, [env(ctx.createGain(), t, d, g, a)]);
      };
      const H = (type, f0, f1, t, dur, g, q, a) => {
        const s = ctx.createBufferSource(), flt = ctx.createBiquadFilter();
        s.buffer = noise;
        flt.type = type;
        flt.Q.value = q;
        flt.frequency.setValueAtTime(f0, t);
        if (f1 !== f0) flt.frequency.exponentialRampToValueAtTime(f1, t + dur);
        voice(s, t, dur, [flt, env(ctx.createGain(), t, dur, g, a)]);
      };
      SOUNDS[name](T, H, p, ctx.currentTime + 0.01, fl);
      if (sighting) {
        const g = bed.duck.gain, now = ctx.currentTime;
        g.cancelScheduledValues(now);
        g.setTargetAtTime(0.6, now, 0.2);
        g.setTargetAtTime(1, now + 2.2, 0.6);
      }
    } catch {}
  }

  return {
    unlock,
    play,
    // Cheap to call often: only the values that really changed reach the audio graph.
    scene(s) {
      const d = Math.round(clamp(num(s?.depth, depth), 0, 5));
      const h = Math.round(clamp(num(s?.heat, heat), 0, 1) * 100) / 100;
      if (d === depth && h === heat) return;
      depth = d;
      heat = h;
      applyScene();
    },
    setMuted(m) {
      muted = !!m;
      if (master) master.gain.setTargetAtTime(muted ? 0 : VOLUME, ctx.currentTime, 0.02);
    },
    get muted() { return muted; },
  };
}
