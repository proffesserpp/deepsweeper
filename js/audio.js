// Every sound is synthesised at play time with WebAudio. No files.
// Underwater feel: sines and triangles with soft attacks, filtered noise only for the low rumble and the thump.

const MAX_VOICES = 16;
const VOLUME = 0.85;

// T = tone(type, f0, f1, t, dur, gain, attack), H = hit(filterType, f0, f1, t, dur, gain, q): one-shot synth helpers.
const SOUNDS = {
  open(T, H, p, t) { // a small bubble; slightly different each time, fuller when many tiles open
    const f = 430 * (1 + (Math.random() - 0.5) * 0.08);
    T('sine', f * 0.7, f * 1.25, t, 0.07, 0.16 + 0.12 * p);
    T('triangle', f * 0.5, f * 0.5, t, 0.06, 0.08 * p);
    T('sine', f * 2, f * 2.5, t, 0.03, 0.02 + 0.05 * p);
  },
  flag(T, H, p, t) { // crisp little tick
    T('triangle', 1320, 1320, t, 0.05, 0.2);
    T('sine', 1980, 1980, t + 0.012, 0.05, 0.08);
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
  },
  rise(T, H, p, t) { // soft upward swell
    T('sine', 220, 540, t, 0.8, 0.2, 0.3);
    T('triangle', 330, 810, t, 0.8, 0.07, 0.3);
  },
  tick(T, H, p, t) { // countdown
    T('sine', 880, 880, t, 0.06, 0.28);
    T('sine', 1760, 1760, t, 0.02, 0.05);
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
    [1046, 1318, 1568].forEach(f => T('triangle', f, f, t + 0.44, 1.0, 0.12));
  },
  lose(T, H, p, t) { // gentle and a bit funny: the last note sags like a bubble popping
    T('sine', 392, 330, t, 0.16, 0.26);
    T('sine', 330, 262, t + 0.15, 0.16, 0.24);
    T('sine', 294, 147, t + 0.3, 0.4, 0.22);
  },
  click(T, H, p, t) {
    H('highpass', 2500, 2500, t, 0.015, 0.2, 1);
    T('sine', 1800, 1800, t, 0.02, 0.15);
  },
  join(T, H, p, t) {
    T('sine', 440, 440, t, 0.14, 0.25);
    T('sine', 660, 660, t + 0.1, 0.2, 0.25);
  },
};

function arpeggio(T, t, step, last, g) {
  [523, 659, 784, 1046].forEach((f, i) => T('triangle', f, f, t + i * step, i < 3 ? step * 1.6 : last, g));
}

export function createAudio() {
  let ctx = null, master = null, out = null, noise = null, muted = false;
  const voices = [];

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
      } catch { ctx = null; return; }
    }
    ctx.resume?.().catch(() => {}); // iOS Safari: must run inside a user gesture
  }

  function play(name, power = 1) {
    if (!ctx || muted || typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(SOUNDS, name)) return;
    try {
      const p = typeof power === 'number' && !Number.isNaN(power) ? Math.min(1, Math.max(0, power)) : 1;
      while (voices.length >= MAX_VOICES) steal(voices[0]);
      const bus = ctx.createGain();
      bus.connect(out);
      const v = { nodes: [bus], srcs: [], live: 0 };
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
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(f0, t);
        if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
        voice(o, t, dur, [env(ctx.createGain(), t, dur, g, a)]);
      };
      const H = (type, f0, f1, t, dur, g, q) => {
        const s = ctx.createBufferSource(), flt = ctx.createBiquadFilter();
        s.buffer = noise;
        flt.type = type;
        flt.Q.value = q;
        flt.frequency.setValueAtTime(f0, t);
        if (f1 !== f0) flt.frequency.exponentialRampToValueAtTime(f1, t + dur);
        voice(s, t, dur, [flt, env(ctx.createGain(), t, dur, g)]);
      };
      SOUNDS[name](T, H, p, ctx.currentTime + 0.01);
    } catch {}
  }

  return {
    unlock,
    play,
    setMuted(m) {
      muted = !!m;
      if (master) master.gain.setTargetAtTime(muted ? 0 : VOLUME, ctx.currentTime, 0.02);
    },
    get muted() { return muted; },
  };
}
