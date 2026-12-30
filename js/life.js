// Who lives in the water, and how it moves there. js/render.js puts them on the screen, their shapes are in js/models.js.

// Who lives where. at: a still one, in half screens from the middle: x, z, depth, turn, size. lap: a swimmer crosses the long side of
// the screen, then stays away for a while: seconds per lap, depth, size, seconds into the first lap on arrival, how far off course, room to leave the screen.
// move: the way it swims (0 none or a plain bend, 1 fluke, 2 bell, 3 jet, 4 lazy S, 5 walk, 6 frond, 7 serpent), sway: the three numbers of that way (see SWIM). beat: jets and pulses. lamp: how far its light carries. wide: only on wide screens, below the panel at the left. rim: light caught in thin skin.
export const LIFE = [null, [
  { name: 'moored-mines', at: [.82, -.62, -14, .5, .85] }, { name: 'wreck', at: [-.75, .7, -22, .7, 1.1] }, { name: 'bridge', at: [.72, .75, -24, -.35, 1.2] },
  { name: 'whale', lap: 46, y: -13, size: .95, far: 9, move: 1, sway: [.016, .22, 1.15] },
], [
  { name: 'kelp', at: [.7, -.55, -15, .5, .95], move: 6, sway: [1.5, .22, .9] }, { name: 'streetcar', at: [-.5, .62, -19, .22, 1], lamp: 7 },
  { name: 'whale', lap: 52, y: -12, size: 1.05, head: 6, far: 9, move: 1, sway: [.016, .22, 1.15] },
], [
  ...[[88, -9, .5, 34], [104, -15, .72, 52], [96, -20, .62, 21], [120, -12, .4, 74], [112, -25, .9, 12]].map(([lap, y, size, head]) =>
    ({ name: 'jelly', lap, y, size, head, off: 1.1, far: 8, move: 2, sway: [.05, 3.9], beat: 1.4, lamp: 5, rim: .5 })),
  { name: 'squid', lap: 47, y: -14, size: .85, head: 4, off: .5, far: 11, move: 3, sway: [.05, -.6], beat: 1.25, lamp: 5, rim: .2 },
], [
  { name: 'vents', at: [.66, .6, -20, .3, 1.05], lamp: 11 }, { name: 'vents', at: [-1, .68, -26, 2.4, .85], lamp: 9, wide: true }, { name: 'wreck', at: [-.72, -.6, -22, .5, 1.3] },
  { name: 'angler', lap: 70, y: -11, size: .72, head: 12, off: .4, far: 9, move: 4, sway: [.011, .42, 1.6], lamp: 9 },
], [
  { name: 'arches', at: [.55, -.6, -26, .3, 1.35], lamp: 8 }, { name: 'arches', at: [-.75, .8, -29, 2.6, 1.2] },
  { name: 'sturgeon', lap: 80, y: -17, size: 1.35, head: 13, far: 15, move: 4, sway: [.007, .28, 1.25], lamp: 9 },
]];
// The rare one of each depth, once under the whole board: longest side, sway, beat, and how much light it gets.
export const CROSS = 9, RARE = [null,
  { size: 21, move: 1, sway: [.0075, .2, 1.9], lit: 5 }, { size: 17, move: 3, sway: [.06, .4], beat: 1.7, lit: 5 }, { size: 24, move: 1, sway: [.008, .17, 1.25], lit: 7 },
  { size: 19, move: 5, sway: [.18, 0, 2.1], lit: 7 }, { size: 36, move: 7, sway: [2.2, .3, 1.6], lit: 7 },
];
// The small fish of each depth: how many, how long, tiles per second, how far down, how far apart, colour, and how much of a flank shines by itself.
export const SCHOOL = [null,
  { n: 60, size: .9, pace: 3.1, y: -5, loose: 1, hue: '#9cc9d0', lit: 0 }, { n: 46, size: 1.05, pace: 2.6, y: -5.5, loose: 1.15, hue: '#7ea6d8', lit: 0 },
  { n: 30, size: .8, pace: 1.9, y: -5, loose: 1.5, hue: '#8fdcf4', lit: .85 }, { n: 20, size: .95, pace: 1.5, y: -5.5, loose: 1.7, hue: '#ffc98c', lit: .8 },
  { n: 11, size: 1.15, pace: 1.1, y: -6, loose: 2.2, hue: '#a6f2cf', lit: .9 },
], FISH = 60;

// How a body moves in itself, for the skin and for the lights it carries. uSway and uMove come from the tables above: uMove is move, beat, salt and
// a phase: the stroke of jet and bell (set by pose), extra tail beats of the fish of the school. `own` is one more phase, for each fish.
// Lengths are model units; the numbers inside fit the shapes of js/models.js. 1: stroke up and down that grows to the fluke, which shows as size and
// foreshortening from above, and the flippers row. 2, 3: snap shut, open slowly, what trails follows later (uSway: wave, where the bell sits or the
// arms start). 4: a wave that runs to the tail (uSway: amplitude, wave number, speed), the angler's lure nods. 5: a walk. 6: from the root, tip last.
export const SWIM = `uniform vec3 uSway; uniform vec4 uMove;
float shut(float f) { f = fract(f); return smoothstep(0., .22, f) * (1. - smoothstep(.22, 1., f)); }
vec3 swim(vec3 p, float own) {
  int kind = int(uMove.x); float t = uT * uSway.z;
  if (kind == 0) p.z += max(p.x * uSway.x, 0.) * sin(p.x * uSway.y + t + uMove.w + own);
  else if (kind == 1) {
    float u = max(2. - p.x, 0.), dy = uSway.x * u * u * sin(t - u * uSway.y);
    p.y += dy; p.x += .3 * dy * dy * smoothstep(4., 8., u); p.z *= 1. + .13 * dy * smoothstep(7., 10., u);
    p.x -= max(abs(p.z) - 2.6, 0.) * step(u, 5.5) * .22 * sin(t * .5);
  } else if (kind == 2 || kind == 3) {
    float d = max(uSway.y - p.x, 0.), c = shut(uMove.w * .159155 - max(d - 2., 0.) * (kind == 2 ? .045 : .02));
    p.z *= 1. - c * (kind == 2 ? .27 : mix(.17, .5, smoothstep(0., 3., d)));
    p.x += (kind == 2 ? -.17 : -.12) * d * c;
    p.z += uSway.x * d * sin(uMove.w * .5 - d * .55);
  } else if (kind == 4) {
    float u = max(3. - p.x, 0.);
    p.z += uSway.x * u * u * sin(p.x * uSway.y + t) - uSway.x * 30. * sin(t + 3. * uSway.y) * smoothstep(3., 8., p.x); // the head answers
    p.z += max(p.x - 4.5, 0.) * .13 * sin(uT * .8) * step(.008, uSway.x); // only the angler bends that hard
  } else if (kind == 5) {
    float s = sign(p.z) * sin(t) * uSway.x;
    p.x += s * (max(-3. - p.x, 0.) - max(p.x - 5., 0.) * step(2.4, abs(p.z)));
  } else if (kind == 6) {
    float d = max(p.x + 7.5, 0.), w = d / 16., a = sin(t - d * uSway.y + p.z * .2);
    p.z += uSway.x * w * w * a; p.x -= .5 * w * w * w * a * a;
  } else if (kind == 7) p.z += uSway.x * (.25 + .75 * clamp((18. - p.x) / 38., 0., 1.)) * sin(p.x * uSway.y + t);
  return p;
}`;

// How the whole body lies in the water. k: how far across the screen, 0 to 1, course: where to, dir: 1 or -1. Jet and bell get their stroke here,
// and are pushed on by it: ahead of their mean way while they shut, back to it while they open. The rare one (it has `lit`) comes up from far below,
// nose first, and banks once in the middle to show its flank.
export function pose(m, t, k, course, dir, beat, size) {
  const { life, salt } = m.userData;
  m.rotation.set(Math.sin(t * .7) * .06, course - Math.cos(k * 5) * .1 * dir, Math.sin(t * .8) * .05);
  m.scale.setScalar(size);
  if (life.move === 2 || life.move === 3) {
    const phase = t * life.beat + salt, f = (phase / (2 * Math.PI) % 1 + 1) % 1, s = Math.min(f / .3, 1), push = (s * s * (3 - 2 * s) - f) * (life.move === 2 ? 2 : 3) * size;
    m.material.uniforms.uMove.value.w = phase;
    m.position.x += Math.cos(course) * push; m.position.z -= Math.sin(course) * push;
  }
  if (life.lit) {
    const low = Math.max(0, 1 - k / .5) ** 2, mid = Math.max(0, Math.min(1, (k - .4) / .35)); // it starts off screen, so the rise is long
    m.position.y -= 14 * low; m.rotation.z += .45 * low; m.rotation.x += .5 * Math.sin(mid * Math.PI) ** 2;
  }
}
