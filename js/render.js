// The board: thick dark tiles over deep water. The plane of the tile tops (y = 0) is a window that never
// moves on screen; only what lies below it shifts when the eye drifts, so nothing slides under a click.
import * as THREE from '../vendor/three.module.min.js';
import { SIZES } from './board.js';
import { tileGeometry, ledgeGeometry, mineGeometry, poleGeometry, clothGeometry, depthShapes, rareShape } from './models.js';
import { drawFlag } from './flags.js';

const MAX = Math.max(...Object.values(SIZES).map(s => s.w * s.h)), SIDE = 32; // SIDE: height map, board plus a border
const BASE = 1.7;                                               // how far the columns under the tiles reach down
const SINK = [BASE, 1.02, .82, .65, .52, .42, .35, .3, .26];    // ledge depth by number, a 0 is open to the bottom
const EDGE = .18;                                               // free space around the board, in tiles
const FLOOR = -34, FLAG = .9, ZOOM = 2.4;
const DIVE = 2.4, FADE = .8, HOLD = .9;                          // seconds: the descent, a plain change of depth, open water before the board rises

// Five depths, keyed by the uniform they set. uGlint is daylight, uGlow the light of living things, uDay the tint on the tiles.
// uSky: how much day gets down here, uMist: milky light on the floor, uAlive: share of the plankton that glows, uHaze: fog on the big shapes.
const DEEP = [null,
  { uWater: '#0b222b', uGlint: '#2f8a9c', uAbyss: '--abyss', uEdge: '--stroke-strong', uGlow: '#9fe8ea', uDay: '#ffffff', uSky: 1, uMist: 0, uAlive: 0, uHaze: .09 },
  { uWater: '#0a1f49', uGlint: '#3f7fd0', uAbyss: '#040a1a', uEdge: '#5f80ac', uGlow: '#a9d4ff', uDay: '#e2edff', uSky: .7, uMist: .008, uAlive: .16, uHaze: .075 },
  { uWater: '#111138', uGlint: '#5a5fc8', uAbyss: '#04040c', uEdge: '#7071a8', uGlow: '#86dcf2', uDay: '#dcddfb', uSky: .2, uMist: .012, uAlive: .75, uHaze: .075 },
  { uWater: '#150e0a', uGlint: '#8a6238', uAbyss: '#050302', uEdge: '#857360', uGlow: '#ffcf94', uDay: '#eee1d3', uSky: .1, uMist: .004, uAlive: .4, uHaze: .08 },
  { uWater: '#031711', uGlint: '#2f8066', uAbyss: '#000303', uEdge: '#50796d', uGlow: '#a6f2cf', uDay: '#cfe4da', uSky: .04, uMist: .022, uAlive: .6, uHaze: .055 },
];
// Who lives where. at: a still one, in half screens from the middle: x, z, depth, turn, size. lap: a swimmer crosses the long side of
// the screen, then stays away for a while: seconds per lap, depth, size, seconds into the first lap on arrival, how far off course, room to leave the screen.
// sway: bend per unit along x (minus = towards the tail), wave length, speed. beat: jets and pulses. lamp: how far its light carries. rim: light caught in thin skin.
const LIFE = [null, [
  { name: 'moored-mines', at: [.82, -.62, -14, .5, .85] }, { name: 'wreck', at: [-.75, .7, -22, .7, 1.1] }, { name: 'bridge', at: [.72, .75, -24, -.35, 1.2] },
  { name: 'whale', lap: 46, y: -13, size: .95, far: 9 },
], [
  { name: 'kelp', at: [.7, -.55, -15, .5, .95], sway: [.05, .5, .7] }, { name: 'streetcar', at: [-.5, .62, -19, .22, 1], lamp: 7 },
  { name: 'whale', lap: 52, y: -12, size: 1.05, head: 6, far: 9 },
], [
  ...[[88, -9, .5, 34], [104, -15, .72, 52], [96, -20, .62, 21], [120, -12, .4, 74], [112, -25, .9, 12]].map(([lap, y, size, head]) =>
    ({ name: 'jelly', lap, y, size, head, off: 1.1, far: 8, sway: [-.07, .9, 1.3], beat: 1.4, lamp: 5, rim: .5 })),
  { name: 'squid', lap: 47, y: -14, size: .85, head: 4, off: .5, far: 11, sway: [-.05, .7, 1.6], beat: .9, lamp: 5, rim: .2 },
], [
  { name: 'vents', at: [.66, .6, -20, .3, 1.05], lamp: 11 }, { name: 'wreck', at: [-.72, -.6, -22, .5, 1.3] },
  { name: 'angler', lap: 70, y: -11, size: .72, head: 12, off: .4, far: 9, sway: [-.05, .6, 1.1], lamp: 9 },
], [
  { name: 'arches', at: [.55, -.6, -26, .3, 1.35], lamp: 8 }, { name: 'arches', at: [-.75, .8, -29, 2.6, 1.2] },
  { name: 'sturgeon', lap: 80, y: -17, size: 1.35, head: 13, far: 15, sway: [-.045, .24, .9], lamp: 9 },
]];
// The rare one of each depth, once under the whole board: longest side, sway, beat, and how much light it gets.
const CROSS = 9, RARE = [null,
  { size: 21, sway: [-.03, .25, 1.6], lit: 5 }, { size: 17, sway: [-.06, .5, 1.5], beat: 1.7, lit: 5 }, { size: 24, sway: [-.025, .2, 1], lit: 7 },
  { size: 19, sway: [-.02, .5, 1.8], lit: 7 }, { size: 36, sway: [-.04, .22, 1.3], lit: 7 },
];
const FRAME = 1 / 60, FAST = 1 / 80;                              // seconds: about 60 pictures a second, on screens quicker than 80 Hz
const LAMPS = 7, STIRS = 3;                                      // must match the shaders

const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const lerp = (a, b, k) => a + (b - a) * k;
const out3 = k => 1 - (1 - k) ** 3;
const smooth = k => k * k * (3 - 2 * k);
const back = k => 1 + 1.9 * (k - 1) ** 3 + .9 * (k - 1) ** 2;   // a small overshoot
const chance = (i, k) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); }; // per tile, stable

const m4 = new THREE.Matrix4(), quat = new THREE.Quaternion(), axis = new THREE.Vector3(), va = new THREE.Vector3(), vb = new THREE.Vector3();

// ---------- shaders ----------
const NOISE = 'float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }';
// daylight folded by the waves far above
const WEB = `float web(vec2 p, float t) {
  for (int i = 0; i < 3; i++) p += .8 * sin(p.yx * 1.45 + vec2(t * .05, -t * .04) + float(i) * 1.9);
  return pow(1. - abs(sin(p.x + p.y * .6)), 4.);
}`;
// rings of light that run out through the water from the last tiles opened
const STIR = `uniform vec4 uStir[3];
float stir(vec2 p) { float s = 0.; for (int i = 0; i < 3; i++) if (uStir[i].w > 0.) { float r = length(p - uStir[i].xy) - uStir[i].z; s += uStir[i].w * exp(-r * r * .3); } return s; }`;
const DITHER = 'gl_FragColor.rgb += (hash(gl_FragCoord.xy) - .5) / 200.;'; // dark ramps band without it

const SOLID_VERT = `
attribute float aFade; uniform float uT;
#ifdef SEA
  attribute float aGlow; uniform vec3 uSway; varying float vGlow;
#endif
varying vec3 vP, vN, vC; varying vec2 vUv2; varying float vFade;
void main() {
  mat4 m = modelMatrix; vC = vec3(1.); vFade = 0.;
  vec3 p = position;
  #ifdef CLOTH
    vUv2 = uv; p.y += sin(uv.x * 5. - uT * 3.2 + instanceMatrix[3].x * 2.) * .035 * uv.x;
  #endif
  #ifdef SEA
    vGlow = aGlow; p.z += max(p.x * uSway.x, 0.) * sin(p.x * uSway.y + uT * uSway.z);
  #endif
  #ifdef USE_COLOR
    vC = color;
  #endif
  #ifdef USE_INSTANCING
    m = m * instanceMatrix; vFade = aFade;
  #endif
  #ifdef USE_INSTANCING_COLOR
    vC *= instanceColor;
  #endif
  vec4 w = m * vec4(p, 1.);
  vP = w.xyz; vN = mat3(m) * normal;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const SOLID_FRAG = `
uniform sampler2D uTops, uMap; uniform vec2 uGrid; uniform vec3 uSun, uWater, uGlint, uEdge, uMine, uClear; uniform vec4 uBoom, uWave, uHeart;
uniform vec3 uDay, uGlow, uLamp; uniform float uMurk, uFly, uT, uAlive, uFlow, uSky, uAway, uShine, uRim, uRich; uniform vec3 uRare; uniform vec2 uReach;
varying vec3 vP, vN, vC; varying vec2 vUv2; varying float vFade;
#ifdef SEA
  varying float vGlow;
#endif
${NOISE}
${WEB}
${STIR}
float top(vec2 c) { return texelFetch(uTops, ivec2(clamp(c, vec2(0.), uGrid + 1.)), 0).r; }
void main() {
  vec3 N = normalize(vN), c = vC;
  #ifdef CLOTH
    c = texture2D(uMap, vUv2).rgb; float wall = 0.; N = N.y < 0. ? -N : N;
  #else
    float wall = 1. - smoothstep(.0, .3, N.y);
  #endif
  #ifdef SEA
    c *= (.4 + .6 * uSky) * (1. - min(vGlow * 4., .85));
  #endif
  float lit = max(dot(N, uSun), 0.), shadow = 0., close = 0., glint = 0.;
  #ifdef BOARD
    c *= uDay;
    // the board is a height map, so shade and shadow need no shadow pass: look two cells toward the light
    vec2 g = vP.xz + N.xz * .09 + uGrid * .5 + 1., id = floor(g), f = g - id;
    vec2 dir = uSun.xz / uSun.y, s = sign(dir), t = mix(f, 1. - f, step(0., dir)) / abs(dir);
    float over = max(top(id + (t.x < t.y ? vec2(s.x, 0.) : vec2(0., s.y))) - min(t.x, t.y), top(id + s) - max(t.x, t.y)) - vP.y;
    shadow = smoothstep(0., .3, over) * (1. - uFly);
    vec4 h = vec4(top(id - vec2(1., 0.)), top(id + vec2(1., 0.)), top(id - vec2(0., 1.)), top(id + vec2(0., 1.))) - vP.y;
    vec4 e = vec4(f.x, 1. - f.x, f.y, 1. - f.y);
    close = min(dot(clamp(h, 0., 1.) * exp(-e * e * 16.), vec4(.55)), .7) * (1. - wall);
    close = max(close, wall * .55 * exp(-max(vP.y - top(id), 0.) * 4.)) * (1. - uFly);
    if (uRich > 0.) glint = uRich * web(vP.xz * .16 + 7., uT * 2.2) * lit * (1. - shadow) * (1. + .5 * clamp(vP.y, -1., 0.)); // less of it on the ledges, where the digits are
  #endif
  vec3 col = c * (.42 + wall * 3.4 + .78 * lit * (1. - shadow)) * (1. - close);
  col += uGlint * glint * .24 * (.3 + .7 * uSky);
  #ifndef CLOTH
    float tilt = dot(N.xz, normalize(uSun.xz)) * N.y;
    col = col * (1. + min(tilt, 0.) * .5) + uEdge * smoothstep(.04, .4, tilt) * .6 * (1. - shadow);
  #endif
  vec3 b = uBoom.xyz - vP; float d2 = dot(b, b);
  col += uMine * uBoom.w * (.25 + .75 * max(dot(N, b) / sqrt(d2 + .01), 0.)) / (1. + d2 * .22);
  float w = length(vP.xz - uWave.xy) - uWave.z;
  col += uClear * uWave.w * exp(-w * w * .5) * N.y * .5 * step(-3., vP.y);
  col = mix(col, uWater, max(1. - exp(min(vP.y, 0.) * uMurk * (1. + wall * 2.2)), vFade));
  float a = 1.;
  #ifdef BOARD
    // living light from below finds the walls of the holes
    if (wall > .01 && uAlive + uFlow + uRare.z > .001) {
      vec2 q = vP.xz - uRare.xy; // the rare one lights the gaps it passes under
      col += uGlow * wall * smoothstep(.15, -1.5, vP.y) * (1. - uFly) * (uAlive * .045 + uFlow * .03 + min(stir(vP.xz), 1.) * .22 + uRare.z * exp(-dot(q * q, uReach)));
    }
  #endif
  #ifdef SEA
    // its own light: on its skin, then the glowing parts themselves, which the murk hardly dims
    vec3 l = uHeart.xyz - vP; float l2 = dot(l, l);
    col += uLamp * c * uHeart.w * max(dot(N, l) / sqrt(l2 + .01), 0.) / (1. + l2 * .035);
    float edge = 1. - abs(N.y); col += uLamp * uRim * edge * edge * .3;
    col = mix(col, vC * uShine * (.55 + .45 * abs(N.y)), vGlow * vGlow * .95);
    a = 1. - uAway;
  #endif
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
  ${DITHER}
}`;

const DIGIT_VERT = `
attribute vec2 aInk; varying vec2 vQ; varying vec3 vC; varying float vA;
void main() {
  vQ = vec2((uv.x + aInk.x) / 8., uv.y); vC = instanceColor; vA = aInk.y;
  gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.);
}`;
const DIGIT_FRAG = `
uniform sampler2D uMap; varying vec2 vQ; varying vec3 vC; varying float vA;
void main() {
  float a = texture2D(uMap, vQ, -.7).a * vA;
  if (a < .01) discard;
  gl_FragColor = vec4(vC, a);
  #include <colorspace_fragment>
}`;

const WATER_VERT = 'varying vec2 vP; void main() { vec4 w = modelMatrix * vec4(position, 1.); vP = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }';
const WATER_FRAG = `
uniform float uT, uDrift, uSky, uMist, uFlow, uRush, uFall, uRich; uniform vec2 uSpan, uUnder; uniform vec3 uWater, uAbyss, uGlint, uGlow, uLampC[7]; uniform vec4 uLamps[7]; varying vec2 vP;
${NOISE}
${WEB}
${STIR}
void main() {
  vec2 v = vP / uSpan;
  float pool = exp(-dot(v + vec2(.35, .45), v + vec2(.35, .45)) * .9);
  vec3 c = mix(uAbyss, uWater, .35 + .65 * pool * uSky);
  float waves = uRich > 0. ? uRich * web(vP * .055, uDrift) : 0.;
  c += uGlint * (waves * .2 * (1. + uFlow) + .05) * (.25 + pool) * uSky;
  #ifdef LIVING
  float fog = uRich > 0. ? uRich * sin(vP.x * .1 + sin(vP.y * .09 + uDrift * .06) * 1.7) * sin(vP.y * .11 + sin(vP.x * .07 - uDrift * .05) * 1.9) : 0.;
  c += uGlow * uMist * (.25 + smoothstep(-.3, 1., fog)) * (1. + uFlow * .8);
  c += uGlow * stir(vP * .6) * .05;
  for (int i = 0; i < 7; i++) if (uLamps[i].w > 0.) { vec2 d = vP - uLamps[i].xy; float r = dot(d, d) * uLamps[i].z; c += uLampC[i] * uLamps[i].w * exp(-r) / (1. + r * 4.); }
  // falling: layers of water open up from the point right below the eye
  if (uRush * uRich > .001) for (int i = 0; i < 3; i++) {
    float f = fract(uFall * .8 + float(i) / 3.);
    c += (uGlint * .13 + uGlow * .035) * web((vP - uUnder) * .5 * exp2(-f * 4.) + float(i) * 7., uT) * sin(f * 3.1416) * uRush * uRich;
  }
  #endif
  gl_FragColor = vec4(c, 1.);
  #include <colorspace_fragment>
  ${DITHER}
}`;

// While falling every flake becomes a streak along its path on screen and passes the board towards the eye.
const SNOW_VERT = `
uniform float uT, uDrift, uPx, uEye, uAlive, uFlow, uRush, uFall; uniform vec2 uSpan, uHalf; attribute vec4 aSeed; varying vec3 vK; varying vec2 vDir;
${STIR}
void main() {
  float high = -2. + uRush * uEye * .42, y = high - (high + 28.) * fract(aSeed.y - uDrift * (.004 + .006 * aSeed.w) - uFall * (.5 + .5 * aSeed.w));
  vec2 p = fract(aSeed.xz + uDrift * vec2(.0022, -.0013) * (aSeed.w - .3)) * 2. - 1.;
  p = p * uSpan * 1.25 + vec2(sin(uT * .3 + aSeed.w * 40.), cos(uT * .23 + aSeed.x * 40.)) * .35;
  vec4 mv = viewMatrix * vec4(p.x, y, p.y, 1.), back = mv; back.z -= uRush * (3. + 9. * aSeed.w);
  gl_Position = projectionMatrix * mv; back = projectionMatrix * back;
  vec2 d = (gl_Position.xy / gl_Position.w - back.xy / back.w) * uHalf;
  float live = step(fract(aSeed.x * 7.13 + aSeed.w * 3.71), uAlive), woke = min(stir(p), 1.);
  float size = max(uPx * (.05 + .09 * aSeed.w * aSeed.w) * uEye / -mv.z, 1.5) * + uPx * live * (.12 + .2 * pow(aSeed.w, 6.)) * uEye / -mv.z + uPx * woke * .12, len = min(length(d), 7. * uPx);
  size *= 1. - .6 * uRush; gl_PointSize = size + len; vDir = len > .1 ? normalize(d) : vec2(1., 0.);
  gl_Position.xy -= vDir * len * .5 / uHalf * gl_Position.w;
  float twinkle = .6 + .4 * sin(uT * (.4 + aSeed.x) + aSeed.z * 40.);
  vK = vec3(smoothstep(-28., -20., y) * smoothstep(high, high - 3., y) * mix(.25 + .6 * aSeed.w, twinkle * (.75 + uFlow * .5) + woke, max(live, woke * .8)), max(live, woke), len / (size + len));
}`;
const SNOW_FRAG = `
uniform vec3 uColor, uGlow; varying vec3 vK; varying vec2 vDir;
void main() {
  vec2 q = gl_PointCoord * 2. - 1.; q.y = -q.y;
  float along = dot(q, vDir), r = length(vec2(max(abs(along) - vK.z, 0.), q.x * vDir.y - q.y * vDir.x)) / (1. - vK.z), soft = max(1. - r, 0.), tail = mix(1., .5 + .5 * along, vK.z);
  gl_FragColor = vec4(mix(uColor, uGlow, vK.y), min(vK.x * tail * tail * mix(smoothstep(1., .35, r), soft * soft * .6 + smoothstep(.36, .16, r) * .8, vK.y), 1.));
  #include <colorspace_fragment>
}`;

// a soft halo around every light a creature carries: small additive sprites instead of a bloom pass
const HALO_VERT = `
uniform float uT, uPx, uEye; uniform vec3 uSway; attribute vec4 aTone; attribute float aSize; varying vec4 vTone;
void main() {
  vec3 p = position; p.z += max(p.x * uSway.x, 0.) * sin(p.x * uSway.y + uT * uSway.z);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv; vTone = aTone;
  gl_PointSize = aSize * length(modelMatrix[1].xyz) * uPx * uEye / -mv.z;
}`;
const HALO_FRAG = `
uniform float uAway, uShine; varying vec4 vTone;
void main() {
  float r = max(1. - length(gl_PointCoord * 2. - 1.), 0.);
  gl_FragColor = vec4(vTone.rgb, r * r * vTone.a * uShine * (1. - uAway));
  #include <colorspace_fragment>
}`;

// flat pooled marks: 0 disc, 1 ring, 2 rounded square outline with a dark casing (the keyboard cursor)
const MARK_VERT = `
attribute vec4 iA, iB; attribute vec3 iC; varying vec2 vQ; varying vec3 vC, vK;
void main() {
  vQ = position.xy; vC = iC; vK = vec3(iA.w, iB.yz);
  gl_Position = projectionMatrix * viewMatrix * vec4(iA.x + position.x * iB.x, iA.y, iA.z - position.y * iB.x, 1.);
}`;
const MARK_FRAG = `
uniform vec3 uAbyss; varying vec2 vQ; varying vec3 vC, vK;
void main() {
  float r = length(vQ), w = fwidth(r) + .001, a; vec3 c = vC;
  if (vK.x < .5) a = 1. - smoothstep(vK.y, 1., r);
  else if (vK.x < 1.5) a = smoothstep(vK.y - w, vK.y, r) * (1. - smoothstep(1. - w, 1., r));
  else {
    vec2 q = abs(vQ) - .62; float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - .2, o = fwidth(d);
    float line = abs(d) - vK.y;
    a = 1. - smoothstep(vK.y - o, vK.y, line);
    c = mix(vC, uAbyss, smoothstep(-o, 0., line));
  }
  gl_FragColor = vec4(c, a * vK.z);
  #include <colorspace_fragment>
}`;

function markSheet(max, uniforms) {
  const F = 11, data = new Float32Array(max * F), geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const buf = new THREE.InstancedInterleavedBuffer(data, F, 1).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iA', new THREE.InterleavedBufferAttribute(buf, 4, 0));
  geo.setAttribute('iB', new THREE.InterleavedBufferAttribute(buf, 4, 4));
  geo.setAttribute('iC', new THREE.InterleavedBufferAttribute(buf, 3, 8));
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms, vertexShader: MARK_VERT, fragmentShader: MARK_FRAG, transparent: true, depthTest: false, depthWrite: false }));
  let n = 0;
  return {
    mesh,
    push(kind, x, y, z, size, inner, alpha, c) {
      if (n >= max || alpha <= 0) return;
      const o = n++ * F;
      data[o] = x; data[o + 1] = y; data[o + 2] = z; data[o + 3] = kind; data[o + 4] = size; data[o + 5] = inner; data[o + 6] = alpha;
      data[o + 8] = c.r; data[o + 9] = c.g; data[o + 10] = c.b;
    },
    flush() { geo.instanceCount = n; buf.needsUpdate = n > 0; mesh.visible = n > 0; n = 0; },
  };
}

function paintDigits(canvas) {
  const P = canvas.height, g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, P);
  g.font = `700 ${P * .6}px Unbounded, Onest, system-ui, sans-serif`;
  g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = '#fff';
  for (let n = 1; n < 9; n++) {
    const b = g.measureText(n), w = b.actualBoundingBoxLeft + b.actualBoundingBoxRight, h = b.actualBoundingBoxAscent + b.actualBoundingBoxDescent;
    const sy = P * .62 / h, sx = Math.min(sy, P * .66 / w); // same height for all, wide ones squeezed a little
    g.setTransform(sx, 0, 0, sy, (n - .5) * P - (w / 2 - b.actualBoundingBoxLeft) * sx, P / 2 + (h / 2 - b.actualBoundingBoxDescent) * sy);
    g.fillText(n, 0, 0);
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
}

// auto: draw simpler when the device cannot keep up. Off under test drivers: software GL is always slow, and pictures must repeat.
export function createRenderer(canvas, { auto = !navigator.webdriver } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const calmQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const scene = new THREE.Scene(); scene.name = 'Scene';
  const camera = new THREE.PerspectiveCamera(); camera.name = 'Camera';
  // relative to the board, so every size gets the same view: eye height, how far it sits below the middle
  const look = scene.userData = { height: 2.6, lean: .21 };
  scene.add(camera);
  camera.rotation.set(-Math.PI / 2, 0, 0);

  const css = getComputedStyle(document.documentElement), probe = document.createElement('canvas').getContext('2d');
  const token = name => {
    probe.fillStyle = '#fff'; probe.fillStyle = css.getPropertyValue(name).trim(); // an unusable value leaves the white
    return new THREE.Color(probe.fillStyle);
  };
  const INK = [null, 1, 2, 3, 4, 5, 6, 7, 8].map(n => n && token('--n' + n));
  const C = { mine: token('--mine'), clear: token('--clear'), text: token('--text'), chip: token('--stroke') };

  // ---------- shared uniforms: one object each, so every material follows ----------
  const tops = new Float32Array(SIDE * SIDE).fill(-20);
  const topsTex = new THREE.DataTexture(tops, SIDE, SIDE, THREE.RedFormat, THREE.FloatType); topsTex.needsUpdate = true;
  const U = {
    uT: { value: 0 }, uTops: { value: topsTex }, uGrid: { value: new THREE.Vector2(1, 1) }, uSun: { value: new THREE.Vector3(-.42, 1, -.55).normalize() },
    uMine: { value: C.mine }, uClear: { value: C.clear },
    uBoom: { value: new THREE.Vector4(0, 0, 0, 0) }, uWave: { value: new THREE.Vector4(0, 0, 0, 0) }, uFly: { value: 0 }, uSpan: { value: new THREE.Vector2(10, 10) },
    uPx: { value: 30 }, uEye: { value: 40 }, uDrift: { value: 0 }, uFlow: { value: 0 }, uRush: { value: 0 }, uFall: { value: 0 }, uUnder: { value: new THREE.Vector2() }, uAway: { value: 0 }, uRich: { value: 1 }, uRare: { value: new THREE.Vector3() }, uReach: { value: new THREE.Vector2() },
    uStir: { value: Array.from({ length: STIRS }, () => new THREE.Vector4()) },
    uLamps: { value: Array.from({ length: LAMPS }, () => new THREE.Vector4()) }, uLampC: { value: Array.from({ length: LAMPS }, () => new THREE.Color()) },
  };
  const KEYS = Object.keys(DEEP[1]);
  const depths = DEEP.map(d => d && KEYS.map(k => (typeof d[k] === 'number' ? d[k] : d[k][0] === '-' ? token(d[k]) : new THREE.Color(d[k]))));
  const was = depths[1].map(v => (v.isColor ? v.clone() : v)); // where a change of depth starts from
  KEYS.forEach((k, n) => { U[k] = { value: was[n].isColor ? was[n].clone() : was[n] }; });
  const solid = (murk, defines, more) => new THREE.ShaderMaterial({ uniforms: { ...U, uMurk: { value: murk }, ...more }, defines, vertexColors: true, vertexShader: SOLID_VERT, fragmentShader: SOLID_FRAG });
  const boardMat = solid(.5, { BOARD: '' }), looseMat = solid(.55, {});

  const add = (name, mesh, order = 0) => { mesh.name = name; mesh.frustumCulled = false; mesh.renderOrder = order; scene.add(mesh); return mesh; };
  function many(name, geometry, material, n, order) {
    const geo = geometry.clone(); // models.js keeps its own copy, this one can be disposed
    const mesh = add(name, new THREE.InstancedMesh(geo, material, n), order);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFade', new THREE.InstancedBufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
    return { mesh, M: mesh.instanceMatrix.array, K: mesh.instanceColor.array, F: geo.attributes.aFade.array };
  }
  const tiles = many('Tiles', tileGeometry(), boardMat, MAX * 2);     // second half: the columns under them
  const ledges = many('Ledges', ledgeGeometry(), boardMat, MAX);
  const mines = many('Mines', mineGeometry(), looseMat, MAX);
  const poles = many('FlagPoles', poleGeometry(), looseMat, MAX);
  const flagCanvas = document.createElement('canvas'); flagCanvas.width = 260; flagCanvas.height = 200;
  const flagTex = new THREE.CanvasTexture(flagCanvas); flagTex.colorSpace = THREE.SRGBColorSpace; flagTex.anisotropy = 4;
  const cloths = many('FlagCloths', clothGeometry(), solid(.55, { CLOTH: '' }, { uMap: { value: flagTex } }), MAX);
  const CHIPS = 54, chip = new THREE.OctahedronGeometry(.5, 0);
  chip.setAttribute('color', new THREE.BufferAttribute(new Float32Array(chip.attributes.position.count * 3).fill(1), 3));
  const chips = many('Chips', chip, looseMat, CHIPS); chip.dispose();

  const digitCanvas = document.createElement('canvas'); digitCanvas.width = 2048; digitCanvas.height = 256;
  paintDigits(digitCanvas);
  const digitTex = new THREE.CanvasTexture(digitCanvas); digitTex.anisotropy = 4;
  let gone = false;
  document.fonts?.load('700 100px Unbounded', '12345678').then(() => { if (!gone) { paintDigits(digitCanvas); digitTex.needsUpdate = true; } }, () => {});
  const digits = many('Digits', new THREE.PlaneGeometry(.92, .92).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: { uMap: { value: digitTex } }, vertexShader: DIGIT_VERT, fragmentShader: DIGIT_FRAG, transparent: true, depthWrite: false,
  }), MAX, 2);
  const ink = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2), 2).setUsage(THREE.DynamicDrawUsage);
  digits.mesh.geometry.setAttribute('aInk', ink);

  // ---------- the deep ----------
  // two kinds of water: plain daylight, and with everything that lives, glows and rushes past. The second costs twice as much.
  const waterOf = defines => new THREE.ShaderMaterial({ uniforms: U, defines, vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, depthWrite: false });
  const plain = waterOf({}), living = waterOf({ LIVING: '' });
  const water = add('Water', new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), plain), .5); // after the tiles: most of the floor is hidden, so most of it costs nothing
  water.position.y = FLOOR;
  const SNOW = 240, GLOWING = 220, snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((SNOW + GLOWING) * 3), 3));
  snowGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(Float32Array.from({ length: (SNOW + GLOWING) * 4 }, (_, i) => chance(i, 5)), 4));
  const snowU = { ...U, uHalf: { value: new THREE.Vector2(1, 1) }, uColor: U.uEdge };
  add('Snow', new THREE.Points(snowGeo, new THREE.ShaderMaterial({ uniforms: snowU, vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, transparent: true, depthWrite: false })), 1);
  // the lights a shape carries: one halo per lamp, and the middle and colour of the brightest as its heart
  const lit = new Map();
  function lightsOf(geometry) {
    const { position, color, aGlow } = geometry.attributes, at = [], tone = [], size = [], heart = new THREE.Vector3(), hue = new THREE.Color(0);
    let top = 0, n = 0, near = null, last = 0, area = 0;
    const close = () => { if (!near) return; at.push(near.x, near.y + .3, near.z); size.push(1.1 + Math.sqrt(area) * 2.6); near = null; };
    for (let i = 0; aGlow && i < aGlow.count; i += 3) { // the models are plain lists of triangles, those of one lamp follow each other
      const g = aGlow.getX(i); if (!g) continue;
      const a = va.fromBufferAttribute(position, i).clone(), b = vb.fromBufferAttribute(position, i + 1).clone().sub(a), c = vb.fromBufferAttribute(position, i + 2).clone().sub(a);
      a.addScaledVector(b, 1 / 3).addScaledVector(c, 1 / 3);
      if (!near || g !== last || near.distanceTo(a) > .85) { close(); near = a.clone(); last = g; area = 0; tone.push(color.getX(i), color.getY(i), color.getZ(i), .04 + .3 * g * g); }
      near.lerp(a, .15); area += b.cross(c).length() / 2;
      if (g > top) { top = g; n = 0; heart.set(0, 0, 0); hue.setRGB(0, 0, 0); }
      if (g === top) { n++; heart.add(a); hue.r += color.getX(i); hue.g += color.getY(i); hue.b += color.getZ(i); }
    }
    close();
    if (!n) return null;
    const halo = new THREE.BufferGeometry();
    halo.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); halo.setAttribute('aTone', new THREE.Float32BufferAttribute(tone, 4)); halo.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
    return { heart: heart.divideScalar(n), tone: hue.multiplyScalar(1 / n), halo };
  }
  const haloOf = uniforms => new THREE.ShaderMaterial({ uniforms, vertexShader: HALO_VERT, fragmentShader: HALO_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const seas = []; // the meshes of each depth, built on the first visit and kept
  const seaOf = level => seas[level] ??= LIFE[level].map((life, n) => creature(depthShapes(level).find(s => s.name === life.name), life, 16 - n * 3));
  function creature({ name, geometry }, life, salt, more) {
    if (!lit.has(geometry)) lit.set(geometry, lightsOf(geometry));
    const lights = lit.get(geometry);
    const own = { uMurk: U.uHaze, uSway: { value: new THREE.Vector3(...life.sway || [0, 0, 0]) }, uHeart: { value: new THREE.Vector4() }, uLamp: { value: lights?.tone || C.text }, uShine: { value: 1 }, uRim: { value: life.rim || 0 }, ...more };
    const mat = solid(0, { SEA: '' }, own); mat.transparent = true;
    const m = add('Deep-' + name, new THREE.Mesh(geometry, mat));
    if (lights) {
      const halo = new THREE.Points(lights.halo, haloOf(mat.uniforms));
      halo.name = 'Halo'; halo.frustumCulled = false; halo.renderOrder = 1; m.add(halo);
    }
    m.userData = { life, lights, salt }; m.visible = false;
    return m;
  }
  const marks = markSheet(8, { uAbyss: U.uAbyss });
  add('Marks', marks.mesh, 3);

  // ---------- board state ----------
  let board = null, field = null, cells = 0, cols = 1, rows = 1, turned = false;
  let time = 0, busy = 0, calm = calmQuery.matches, hovered = -1, pressed = -1;
  let boomAt = -1, boomCell = -1, waveAt = -1, ringX = 0, ringZ = 0, nopeAt = -1, nopeCell = -1;
  const f32 = () => new Float32Array(MAX);
  const X = f32(), Z = f32(), Y = f32(), inkX = f32(), inkZ = f32(), from = f32(), start = f32(), span = f32(), lift = f32(), flagAt = f32();
  const colOf = i => (turned ? Math.floor(i / board.w) : i % board.w);
  const rowOf = i => (turned ? board.w - 1 - i % board.w : Math.floor(i / board.w));
  const cellAt = (c, r) => (c < 0 || r < 0 || c >= cols || r >= rows ? -1 : turned ? c * board.w + board.w - 1 - r : r * board.w + c);
  const topOf = i => (field.open[i] ? -SINK[board.nums[i]] : 0);
  const hides = (n, d) => (n < 0 ? 0 : clamp((topOf(n) + d) / d, 0, 1));
  const wake = s => { busy = Math.max(busy, time + s); };

  function setBoard(b, f, { flag, rise } = {}) {
    board = b; field = f; cells = b.w * b.h;
    drawFlag(flagCanvas.getContext('2d'), flag, 0, 0, 260, 200); flagTex.needsUpdate = true;
    boomAt = waveAt = nopeAt = -1; U.uFly.value = 0; U.uBoom.value.w = U.uWave.value.w = 0;
    mines.mesh.count = chips.mesh.count = 0;
    layout();
    const o = b.start.length ? b.start[0] : 0;
    for (let i = 0; i < cells; i++) {
      flagAt[i] = -9; lift[i] = 0; start[i] = -9; span[i] = .5; from[i] = Y[i] = topOf(i);
      if (!rise || (f.open[i] && !b.nums[i])) continue;
      if (!calm) from[i] = Y[i] = -11;
      start[i] = time + (calm ? 0 : .3 * Math.hypot(X[i] - X[o], Z[i] - Z[o]) / Math.hypot(cols, rows) + .06 * chance(i, 1));
    }
    roseAt = rise ? time : -9; if (rise) setZoom(1);
    if (rise && diving && diveAt >= 0 && time - diveAt < .05) holdBoard();
    wake(1.2);
  }

  // ---------- where things are on screen ----------
  let W = 1, H = 1, tile = 30, midX = 0, midY = 0, eyeH = 40, eyeX = 0, eyeZ = 0, aimX = 0, aimZ = 0, driftX = 0, driftZ = 0, insets = null;
  // zoom: tile, midX and midY are what is on screen, fit, baseX and baseY the whole board. pan: the board point in the middle, goal: where zoom eases to
  let mag = 1, goal = 0, panX = 0, panZ = 0, fit = 30, baseX = 0, baseY = 0;
  // grain: the screen's own pixels. The board is laid out on them even when fewer are drawn, so it never moves when cap goes down.
  let grain = 1, cap = 2;
  const snap = n => Math.round(n * grain) / grain;
  function layout() {
    const l = insets?.left || 0, r = insets?.right || 0, t = insets?.top || 0, b = insets?.bottom || 0;
    const wide = W - l - r > H - t - b;
    if (board) {
      if (wide !== turned) [panX, panZ] = wide ? [panZ, -panX] : [-panZ, panX]; // the same tile stays in the middle
      turned = wide; cols = turned ? board.h : board.w; rows = turned ? board.w : board.h;
      for (let i = 0; i < cells; i++) { X[i] = colOf(i) - (cols - 1) / 2; Z[i] = rowOf(i) - (rows - 1) / 2; }
      tops.fill(-20); U.uGrid.value.set(cols, rows);
    } else if (wide) { cols = 18; rows = 12; } else { cols = 12; rows = 18; }
    fit = Math.max(4, Math.min((W - l - r) / (cols + EDGE * 2), (H - t - b) / (rows + EDGE * 2)));
    fit = Math.floor(fit * grain) / grain; // whole pixels: every gap equally wide
    baseX = snap(l + (W - l - r) / 2); baseY = snap(t + (H - t - b) / 2);
    const sx = W / 2 / fit, sz = H / 2 / fit;
    U.uSpan.value.set(sx, sz);
    zoomTo(mag);
    water.scale.set(sx * 9, 1, sz * 9);
    wake(.1);
  }
  // a crop of the same picture: the eye stays, so every line of sight does too. The board always covers the place it fills at 1.
  function zoomTo(m, x = panX, z = panZ) {
    const free = (1 - 1 / m) / 2;
    mag = m; tile = fit * m; U.uPx.value = tile * renderer.getPixelRatio(); snowU.uHalf.value.set(W, H).multiplyScalar(renderer.getPixelRatio() / 2);
    panX = clamp(x, -cols * free, cols * free); panZ = clamp(z, -rows * free, rows * free);
    midX = snap(baseX - panX * tile); midY = snap(baseY - panZ * tile);
  }
  function zoomBy(factor, clientX, clientY) {
    if (!(factor > 0)) return;
    const box = canvas.getBoundingClientRect(), m = clamp(mag * factor, 1, ZOOM), k = 1 / tile - 1 / (fit * m);
    touched = true; goal = 0; zoomTo(m, panX + (clientX - box.left - baseX) * k, panZ + (clientY - box.top - baseY) * k);
  }
  const panBy = (dx, dy) => { touched = true; zoomTo(mag, panX - dx / tile, panZ - dy / tile); };
  function setZoom(m) { touched = true; goal = clamp(+m || 1, 1, ZOOM); if (calmQuery.matches) zoomTo(goal); }
  function glide(dt, cursor) {
    if (goal) { const m = lerp(goal, mag, Math.exp(-dt * 9)); if (Math.abs(m - goal) < .002) { zoomTo(goal); goal = 0; } else zoomTo(m); }
    if (cursor < 0 || cursor >= cells || mag === 1) return;
    const k = calm ? 1 : 1 - Math.exp(-dt * 10), pull = (v, pan, n) => { const room = Math.max(n / 2 / mag - 1, 0); return lerp(pan, clamp(pan, v - room, v + room), k); };
    zoomTo(mag, pull(X[cursor], panX, cols), pull(Z[cursor], panZ, rows)); // the keyboard cursor stays in sight, with half a tile around it
  }
  function resize(to) {
    if (to) insets = to;
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    grain = Math.min(devicePixelRatio || 1, 2); const ratio = Math.min(grain, cap);
    const changed = w !== W || h !== H || ratio !== renderer.getPixelRatio();
    W = w; H = h;
    if (changed) { renderer.setPixelRatio(ratio); renderer.setSize(W, H, false); }
    layout();
    if (changed && board) paint(); // setSize wipes the canvas after this frame was drawn: without this it flashes black
  }
  function aim(dt) {
    eyeH = look.height * Math.max(cols, rows);
    const k = 1 - Math.exp(-dt * 3);
    driftX += ((calm ? 0 : aimX) - driftX) * k; driftZ += ((calm ? 0 : aimZ) - driftZ) * k;
    eyeX = driftX * eyeH * .045; eyeZ = eyeH * look.lean + driftZ * eyeH * .035;
    const jolt = boomAt < 0 || calm ? 0 : Math.exp(-(time - boomAt) * 7) * .3;
    const jx = Math.sin(time * 71) * jolt, jz = Math.sin(time * 93 + 1) * jolt;
    const near = eyeH * .5, s = near / eyeH;
    camera.position.set(eyeX, eyeH, eyeZ);
    camera.projectionMatrix.makePerspective((-midX / tile + jx - eyeX) * s, ((W - midX) / tile + jx - eyeX) * s,
      (midY / tile + jz + eyeZ) * s, ((midY - H) / tile + jz + eyeZ) * s, near, eyeH - FLOOR + 6, camera.coordinateSystem);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    U.uEye.value = eyeH; U.uUnder.value.set(eyeX, eyeZ);
  }
  const place = e => { if (e.pointerType === 'mouse') { aimX = clamp(e.clientX / innerWidth * 2 - 1, -1, 1); aimZ = clamp(e.clientY / innerHeight * 2 - 1, -1, 1); } };
  addEventListener('pointermove', place);

  // follow the line of sight down from the tile tops until it meets a top or a wall
  function pick(clientX, clientY) {
    if (!board) return -1;
    const box = canvas.getBoundingClientRect();
    const x = (clientX - box.left - midX) / tile, z = (clientY - box.top - midY) / tile;
    const dx = (x - eyeX) / eyeH, dz = (z - eyeZ) / eyeH, gx = x + cols / 2, gz = z + rows / 2; // d: sideways travel per unit down
    let c = Math.floor(gx), r = Math.floor(gz), depth = 0, last = -1;
    for (;;) {
      const i = cellAt(c, r), floor = i < 0 ? BASE : -topOf(i);
      if (i >= 0) { last = i; if (floor <= depth) return i; } // on its top, or into its wall
      const nx = dx ? ((dx > 0 ? c + 1 : c) - gx) / dx : Infinity, nz = dz ? ((dz > 0 ? r + 1 : r) - gz) / dz : Infinity;
      depth = Math.min(nx, nz);
      if (floor <= depth) return last;
      if (nx < nz) c += Math.sign(dx); else r += Math.sign(dz);
    }
  }
  // the part of a tile, ledge or hole that can be seen past its neighbours
  function rectOf(i) {
    const box = canvas.getBoundingClientRect(), y = topOf(i), c = colOf(i), r = rowOf(i);
    const at = (v, eye, h) => eye + (v - eye) * eyeH / (eyeH - h);
    const side = (nc, nr, v, eye, far) => {
      const n = cellAt(nc, nr), h = n < 0 ? y : Math.max(y, topOf(n));
      return far ? Math.min(at(v, eye, y), at(v, eye, h)) : Math.max(at(v, eye, y), at(v, eye, h));
    };
    const x0 = side(c - 1, r, X[i] - .5, eyeX), x1 = side(c + 1, r, X[i] + .5, eyeX, true), z0 = side(c, r - 1, Z[i] - .5, eyeZ), z1 = side(c, r + 1, Z[i] + .5, eyeZ, true);
    return { x: box.left + midX + x0 * tile, y: box.top + midY + z0 * tile, w: (x1 - x0) * tile, h: (z1 - z0) * tile };
  }
  function move(i, dx, dy) {
    return cellAt(clamp(colOf(i) + dx, 0, cols - 1), clamp(rowOf(i) + dy, 0, rows - 1));
  }

  // ---------- events ----------
  function onEvent(ev, f) {
    if (!board) return;
    field = f; touched = true;
    switch (ev.type) {
      case 'open':
        if (!ev.cells.length) break;
        ringX = X[ev.from ?? ev.cells[0].i]; ringZ = Z[ev.from ?? ev.cells[0].i]; // a clear wave starts at the last tile opened
        stirAt[stirs] = time; stirBy[stirs] = Math.min(1, .45 + ev.cells.length * .03); U.uStir.value[stirs].set(ringX, ringZ, 0, 0); stirs = (stirs + 1) % STIRS;
        for (const { i, d = 0 } of ev.cells) {
          from[i] = Y[i]; start[i] = time + (calm ? 0 : Math.min(d * .024, .42)); span[i] = board.nums[i] ? .26 : .55;
        }
        wake(1.3); break;
      case 'flag': flagAt[ev.i] = time; wake(.4); break;
      case 'nope': nopeAt = time; nopeCell = ev.i; wake(.4); break;
      case 'clear': waveAt = time; wake(2); break;
      case 'boom':
        boomAt = time; boomCell = ev.i ?? board.mines.indexOf(1); ringX = X[boomCell]; ringZ = Z[boomCell]; wake(1.6); // which mine got a rival is not known
        chips.mesh.count = calm ? 0 : CHIPS;
    }
  }

  // ---------- one frame of the board ----------
  // straight up: position, width, height
  function stand({ M, F }, k, x, y, z, s, sy, fade) {
    const o = k * 16;
    M[o] = M[o + 10] = s; M[o + 5] = sy; M[o + 1] = M[o + 2] = M[o + 4] = M[o + 6] = M[o + 8] = M[o + 9] = 0;
    M[o + 12] = x; M[o + 13] = y; M[o + 14] = z; M[o + 15] = 1; F[k] = fade;
  }
  const hide = (set, k) => stand(set, k, 0, 0, 0, 0, 0, 1);
  function tint({ K }, k, r, g, b) { K[k * 3] = r; K[k * 3 + 1] = g; K[k * 3 + 2] = b; }
  const sent = (set) => { set.mesh.instanceMatrix.needsUpdate = set.mesh.instanceColor.needsUpdate = set.mesh.geometry.attributes.aFade.needsUpdate = true; };

  // thrown outward by the blast, then dragged down by the water. Leaves the pose in m4.
  function thrown(i, y0, seed, weight) {
    const dx = X[i] - ringX, dz = Z[i] - ringZ, r = Math.hypot(dx, dz) || .01;
    const t = Math.max(0, time - boomAt - Math.min(r * .02, .38)), push = weight * 7 / (1.6 + r * .55), a = chance(i, seed) * 6.283;
    const go = 1 - Math.exp(-4 * t), away = push * go * (.7 + .6 * chance(i, seed + 1));
    const ux = dx / r * .85 + Math.cos(a) * .3, uz = dz / r * .85 + Math.sin(a) * .3;
    va.set(X[i] + ux * away, y0 + go * push * (.7 + 1.3 * chance(i, seed + 2)) - 15 * t * t, Z[i] + uz * away);
    quat.setFromAxisAngle(axis.set(uz + .001, (chance(i, seed + 3) - .5) * .8, -ux).normalize(), go * push * (.35 + .6 * chance(i, seed + 4)) + t * 1.5 * weight);
    return m4.compose(va, quat, vb.set(1, 1, 1));
  }

  function drawFlagAt(i, n, y, posed, fade) {
    const k = clamp((time - flagAt[i]) / .22, 0, 1), up = field.flags?.[i], s = up ? (calm ? 1 : lerp(.55, 1, back(k))) : 1 - k;
    if (!up && k >= 1) return n;
    if (posed) { m4.toArray(poles.M, n * 16); poles.F[n] = fade; }
    else { // nudged against the perspective, so it never leans over a neighbour's digit
      const z = Z[i] - (Z[i] - eyeH * look.lean) / eyeH * .5 + .04, g = FLAG * (calm ? 1 : s);
      stand(poles, n, X[i] - X[i] / eyeH * .5, y + (calm ? 0 : up ? 1.6 * (1 - k) ** 2 : k * .8), z, g, g, calm ? Math.max(fade, up ? 1 - k : k) : 0);
    }
    for (let j = n * 16; j < n * 16 + 16; j++) cloths.M[j] = poles.M[j];
    cloths.F[n] = poles.F[n];
    return n + 1;
  }

  function drawCells(dt, hover, press) {
    const blown = boomAt >= 0, since = time - boomAt, fadeOut = blown && calm ? clamp(since / .5, 0, 1) : 0;
    const waved = waveAt >= 0 ? (time - waveAt) * 17 : -1;
    const asks = press >= 0 && field.open[press] ? press : -1, askC = colOf(asks), askR = rowOf(asks); // a pressed number dips the tiles it touches
    let flags = 0;
    for (let i = 0; i < cells; i++) {
      const open = field.open[i], num = board.nums[i], k = clamp((time - start[i]) / span[i], 0, 1), waiting = open && time < start[i];
      const asked = asks >= 0 && !open && Math.abs(colOf(i) - askC) < 2 && Math.abs(rowOf(i) - askR) < 2;
      const want = blown ? 0 : asked ? -.12 : i === press ? (open ? 0 : -.14) : i === hover && !open ? .08 : 0;
      lift[i] += clamp(want - lift[i], -dt * 1.6, dt * 1.6);
      let y = calm ? (num || !open ? topOf(i) : 0) : waiting ? from[i] : open && !num && from[i] > -5 ? from[i] - 13 * k * (.3 + .7 * k) : lerp(from[i], topOf(i), from[i] < -5 ? back(k) : out3(k));
      if (open && !num && k >= 1) y = -20;
      let x = X[i];
      const nope = nopeAt >= 0 && i === nopeCell ? Math.max(0, 1 - (time - nopeAt) / .3) : 0;
      if (waved >= 0 && !calm) { const w = Math.hypot(X[i] - ringX, Z[i] - ringZ) - waved; y += .3 * Math.exp(-w * w * .6); }
      if (!calm) x += Math.sin((time - nopeAt) * 55) * .09 * nope;
      Y[i] = y; y += lift[i];
      tops[(rowOf(i) + 1) * SIDE + colOf(i) + 1] = open && !num ? Math.max(y, -20) : y;

      if (from[i] < -5 && time < start[i] && !calm) { hide(tiles, i); hide(tiles, MAX + i); hide(ledges, i); hide(digits, i); continue; } // still down there
      const s = from[i] < -5 && !calm ? Math.min(k * 4, 1) : 1;
      const asLedge = open && num && !waiting, asTile = !open || waiting || (!num && k < 1);
      const glow = (1 + (chance(i, 9) - .5) * .1) * (i === hover ? (open ? 1.25 : 1.55) : 1) * (i === press && !open ? .82 : asked ? 1.35 : 1) * (1 + nope * .5);
      const fade = Math.max(fadeOut, calm ? (open && !num ? k : asTile && !open ? 1 - k : 0) : 0);
      tint(tiles, i, glow, glow, glow); tint(tiles, MAX + i, 1, 1, 1);

      if (blown && !calm) {
        if (asTile && !(open && !num)) {
          thrown(i, y, 20, 1).toArray(tiles.M, i * 16); tiles.F[i] = clamp(since * 1.4 - .75, 0, 1);
          flags = drawFlagAt(i, flags, y, true, tiles.F[i]);
        } else hide(tiles, i);
        hide(tiles, MAX + i);
        if (asLedge) {
          const f = clamp(since * 1.4 - .6, 0, 1);
          thrown(i, y, 40, .6).toArray(ledges.M, i * 16); ledges.F[i] = f;
          m4.toArray(digits.M, i * 16); ink.array[i * 2 + 1] = Math.min(ink.array[i * 2 + 1], clamp(1 - since * 3, 0, 1));
        }
        continue;
      }
      if (asTile) {
        stand(tiles, i, x, y, Z[i], s, s, fade);
        const sinking = open && !waiting; // a falling tile leaves its column behind to fade
        if (sinking) hide(tiles, MAX + i); else stand(tiles, MAX + i, x, y - .35, Z[i], s, s * (BASE - .35) / .55, fade);
        if (!open) flags = drawFlagAt(i, flags, y, false, clamp(fadeOut * 4, 0, 1));
      } else hide(tiles, i);
      if (asLedge) {
        const d = -topOf(i), fresh = clamp((time - start[i]) / .1, 0, 1), g = glow * lerp(2.2, 2.35 - d, k); // shallow ledges catch more light
        stand(ledges, i, x, y, Z[i], s, s, Math.max(fadeOut, calm ? 1 - fresh : 0)); tint(ledges, i, g, g, g);
        stand(tiles, MAX + i, x, y - .02, Z[i], s, s * (BASE - d - .02) / .55, fadeOut);
        // a taller neighbour hides part of the ledge: the digit moves to the middle of the rest
        const q = d / eyeH * .5, c = colOf(i), r = rowOf(i), dx = X[i] * q, dz = (Z[i] - eyeH * look.lean) * q, ease = k < 1 ? 1 : 1 - Math.exp(-dt * 14);
        inkX[i] += (dx * hides(cellAt(c - Math.sign(dx), r), d) - inkX[i]) * ease; inkZ[i] += (dz * hides(cellAt(c, r - Math.sign(dz)), d) - inkZ[i]) * ease;
        stand(digits, i, x + inkX[i], y + .015, Z[i] + inkZ[i], 1, 1, 0);
        const risen = from[i] < -5 ? clamp(k * 3 - 2, 0, 1) : fresh;
        ink.array[i * 2] = num - 1; ink.array[i * 2 + 1] = risen * (1 - fadeOut); INK[num].toArray(digits.K, i * 3);
      } else { hide(ledges, i); hide(digits, i); if (!asTile) hide(tiles, MAX + i); }
    }
    poles.mesh.count = cloths.mesh.count = flags;
    for (let i = cells; i < MAX; i++) { hide(tiles, i); hide(tiles, MAX + i); hide(ledges, i); hide(digits, i); }
    if (blown) drawBlast(since);
    ink.needsUpdate = topsTex.needsUpdate = true;
    sent(tiles); sent(ledges); sent(digits); sent(poles); sent(cloths);
  }

  function drawBlast(since) {
    let n = 0;
    for (let i = 0; i < cells; i++) if (board.mines[i]) {
      const hit = i === boomCell, wait = hit ? 0 : .06 + Math.hypot(X[i] - ringX, Z[i] - ringZ) * .02;
      const t = Math.max(0, since - wait), s = calm ? 1 : back(clamp(t / .16, 0, 1)) * (hit ? 1.5 * (1 - clamp(since * 5 - .6, 0, 1)) : 1);
      const down = calm ? 0 : Math.max(0, t - .28);
      stand(mines, n, X[i], (calm ? .2 : -.1 + s * .3) - 16 * down * down, Z[i], Math.max(s, 0), Math.max(s, 0), calm ? Math.max(1 - since * 6, clamp(since * 2 - 1, 0, 1)) : clamp(since * 1.5 - 1, 0, 1));
      const c = hit ? 1.5 : 1;
      tint(mines, n++, c, c, c);
    }
    mines.mesh.count = n; sent(mines);
    if (calm) return;
    for (let i = 0; i < CHIPS; i++) {
      const a = chance(i, 1) * 6.283, v = 2 + 9 * chance(i, 2), go = 1 - Math.exp(-3.5 * since), s = (.1 + .2 * chance(i, 3)) * clamp(1.6 - since * 1.5, 0, 1);
      va.set(ringX + Math.cos(a) * v * go, go * (2 + 9 * chance(i, 4)) - 12 * since * since, ringZ + Math.sin(a) * v * go);
      m4.compose(va, quat.setFromAxisAngle(axis.set(Math.cos(i), 1, Math.sin(i)).normalize(), since * 9 + i), vb.set(s, s * .6, s)).toArray(chips.M, i * 16);
      const c = i % 3 ? C.chip : C.mine, g = i % 3 ? 1 : 1.3;
      tint(chips, i, c.r * g, c.g * g, c.b * g);
    }
    sent(chips);
  }

  // ---------- the slow life below ----------
  let depth = 1, shown = 1, cameAt = 0, diveAt = -1, diving = false, swapped = true, hoist = 0, flowing = 0, drift = 0, roseAt = -9, stirs = 0;
  const stirAt = new Float32Array(STIRS).fill(-9), stirBy = new Float32Array(STIRS);
  seaOf(1);

  // a depth of its own water, light and creatures. dive = fall there, else it fades over
  function setDepth(level, { dive = false } = {}) {
    level = clamp(Math.round(level) || 1, 1, 5);
    dive &&= !calmQuery.matches;
    if (level === depth && !dive) return;
    depth = level; seaOf(level); (window.requestIdleCallback || setTimeout)(() => gone || rareOf(level)); // built ahead, so a sighting never costs a frame
    KEYS.forEach((k, n) => { const v = U[k].value; if (v.isColor) was[n].copy(v); else was[n] = v; });
    diveAt = time; diving = dive; swapped = false;
    if (dive && time - roseAt < .05) holdBoard(); // the board was set a moment ago: it rises after the fall too
  }
  function holdBoard() {
    for (let i = 0; i < cells; i++) if (start[i] > -9) start[i] += HOLD;
    roseAt = -9; wake(HOLD + 1.2);
  }
  function changeDepth(dt) {
    U.uRush.value = 0;
    if (diveAt < 0) return;
    const k = clamp((time - diveAt) / (diving ? DIVE : FADE), 0, 1), blend = smooth(k), to = depths[depth];
    for (let n = 0; n < KEYS.length; n++) {
      const u = U[KEYS[n]];
      if (to[n].isColor) u.value.lerpColors(was[n], to[n], blend); else u.value = lerp(was[n], to[n], blend);
    }
    if (k >= .5 && !swapped) { for (const m of seas[shown]) m.visible = false; shown = depth; cameAt = diveAt; swapped = true; if (rare !== rares[depth]) leave(); }
    const half = k < .5 ? k * 2 : 2 - k * 2; // the old ones rise past and are gone halfway, then the new ones come up out of the dark
    U.uAway.value = smooth(half); hoist = !diving ? 0 : k < .5 ? 9 * half * half : -11 * half * half;
    if (diving) { U.uRush.value = Math.sin(k * Math.PI) ** 2; U.uFall.value += dt * U.uRush.value * 1.3; }
    if (k >= 1) diveAt = -1;
  }

  function drawDeep() {
    const { x: sx, y: sz } = U.uSpan.value, t = calm ? 20 : time - cameAt, wide = sx > sz, big = shown === 1 ? 1 : eyeH / 47;
    const quarter = wide ? 0 : -Math.PI / 2, glow = U.uFlow.value;
    let lamps = 0;
    for (const m of seas[shown]) {
      const { life, lights, salt } = m.userData, at = life.at, u = m.material.uniforms;
      if (at) {
        const reach = (eyeH - at[2]) / eyeH;
        m.visible = true;
        m.position.set(at[0] * sx * reach, at[2] + Math.sin(t * .23 + at[0]) * .4, at[1] * sz * reach);
        m.rotation.set(Math.sin(t * .19) * .05, at[3] + Math.sin(t * .11 + at[1]) * .06 + (shown === 1 ? 0 : quarter), 0); m.scale.setScalar(at[4] * big);
      } else {
        const beat = life.beat ? Math.sin(t * life.beat + salt) : 0, lap = (t + (life.head || 0) + beat * .12) / life.lap, n = Math.floor(lap), k = (lap - n) * 1.7 - .1, dir = n % 2 ? -1 : 1;
        const go = (k * 2 - 1) * (Math.max(sx, sz) + life.far) * 1.35, side = (chance(n, salt) - .5) * 1.1 * Math.min(sx, sz) + Math.sin(k * 5) * 1.6;
        const course = quarter + (dir < 0 ? Math.PI : 0) + (chance(n, salt + 1) - .5) * (life.off || 0);
        m.visible = k < 1.1 && !(calm && shown < 3);
        m.position.set(Math.cos(course) * go + (wide ? 0 : side), life.y, -Math.sin(course) * go + (wide ? side : 0));
        m.rotation.set(Math.sin(t * .7) * .06, course - Math.cos(k * 5) * .1 * dir, Math.sin(t * .8) * .05);
        m.scale.set(1 + beat * .05, 1, 1 - beat * .09).multiplyScalar(life.size * big);
      }
      m.position.y += hoist;
      u.uShine.value = .9 + .14 * Math.sin(t * .9 + salt) + glow * .25;
      u.uHeart.value.w = 0;
      if (!life.lamp || !m.visible) continue;
      // its light falls on its own skin, and on the murk behind it as the eye sees it
      m.updateMatrixWorld(); va.copy(lights.heart).applyMatrix4(m.matrixWorld);
      u.uHeart.value.set(va.x, va.y + .8, va.z, 6 * u.uShine.value);
      const s = (eyeH - FLOOR) / (eyeH - va.y), r = life.lamp * big;
      U.uLamps.value[lamps].set(eyeX + (va.x - eyeX) * s, eyeZ + (va.z - eyeZ) * s, 1 / (r * r), .09 * u.uShine.value * (1 - U.uAway.value));
      U.uLampC.value[lamps++].copy(lights.tone);
    }
    while (lamps < LAMPS) U.uLamps.value[lamps++].w = 0;
  }

  // ---------- something rare ----------
  const rares = []; // one mesh per depth, kept
  let rare = null, rareAt = 0, aside = 0;
  const rareOf = level => rares[level] ??= creature(rareShape(level), RARE[level], 0, { uMurk: { value: .05 }, uLamp: U.uGlow, uRim: { value: .5 }, uAway: { value: 0 } });
  function leave() { if (rare) rare.visible = false; rare = null; U.uRare.value.z = 0; }
  function sighting(level) {
    const next = rareOf(clamp(Math.round(level) || 1, 1, 5));
    if (rare === next) return; // already on its way
    leave(); rare = next; rareAt = time; aside = cols > rows ? panZ : panX; // under the part of the board I am zoomed in on
  }
  function drawRare() {
    if (!rare) return;
    const t = time - rareAt, k = t / CROSS;
    if (k >= 1) return leave();
    const { x: sx, y: sz } = U.uSpan.value, wide = sx > sz, { min, max } = rare.geometry.boundingBox, u = rare.material.uniforms, { life } = rare.userData, big = eyeH / 47;
    const size = life.size / Math.max(max.x - min.x, max.z - min.z) * big, y = -BASE - 1 - max.y * size, deep = (eyeH - y) / eyeH; // just clear of the columns
    // x, z: where it is on screen, in tiles, then the same spot further down the line of sight
    const go = calm ? 0 : (k * 2 - 1) * (Math.max(sx, sz) + max.x * size + Math.abs(wide ? W / 2 - baseX : H / 2 - baseY) / fit), side = aside + (calm ? 0 : Math.sin(k * 5) * .8);
    const x = wide ? go : side, z = wide ? side : go, px = eyeX + (x - eyeX) * deep, pz = eyeZ + (z - eyeZ) * deep;
    const here = (calm ? smooth(clamp(Math.min(t, CROSS - t) / 1.2, 0, 1)) : 1) * (1 - U.uAway.value), beat = life.beat && !calm ? Math.sin(t * life.beat) : 0;
    rare.visible = true; u.uAway.value = 1 - here;
    rare.position.set(px, y + hoist, pz);
    rare.rotation.set(calm ? 0 : Math.sin(t * 1.3) * .07, (wide ? 0 : -Math.PI / 2) - (calm ? 0 : Math.cos(k * 5) * .07), 0);
    rare.scale.set(1 + beat * .07, 1, 1 - beat * .1).multiplyScalar(size);
    u.uHeart.value.set(px, y + 7 * big, pz, life.lit * here);
    const s = (eyeH - FLOOR) / (eyeH - y), r = life.size * .5 * big, l = life.size * .4 * big, w = (max.z - min.z) * size * .5;
    U.uLamps.value[LAMPS - 1].set(eyeX + (px - eyeX) * s, eyeZ + (pz - eyeZ) * s, 1 / (r * r), .12 * here); U.uLampC.value[LAMPS - 1].copy(U.uGlow.value); // it stands out against its own light
    U.uRare.value.set(x, z, .3 * here); U.uReach.value.set(1 / (wide ? l * l : w * w), 1 / (wide ? w * w : l * l));
  }

  // quick clean opens: the water runs a little faster and brighter, and every open sends a ring of light through it
  function drawFlow(dt, flow) {
    flowing += (clamp(+flow || 0, 0, 1) - flowing) * (1 - Math.exp(-dt * 3));
    drift += dt * (1 + flowing * 4);
    U.uFlow.value = flowing; U.uDrift.value = calm ? 20 : drift;
    for (let n = 0; n < STIRS; n++) {
      const s = U.uStir.value[n], k = (time - stirAt[n]) / 1.7;
      s.z = (time - stirAt[n]) * 8; s.w = k < 1 && !calm ? stirBy[n] * (1 - k) * Math.min(1, U.uAlive.value * .7 + flowing) : 0;
    }
  }

  // ---------- how often, and how well ----------
  let touched = false, cursorWas = -1, held = 0, due = 0, firstAt = 0, drawnAt = 0, spent = 0, frames = 0, even = 0, simpler = false;
  // Called on every refresh of the screen. A skipped call hands its dt to the next picture; anything the player did is drawn at once.
  function draw({ dt = 0, hover = -1, press = -1, cursor = -1, flow = 0 } = {}) {
    dt = clamp(dt || 0, 0, .1); held = Math.min(held + dt, .1); due -= dt;
    if (dt && dt < FAST && due > .002 && !touched && hover === hovered && press === pressed && cursor === cursorWas) return;
    due = clamp(due, -FRAME, 0) + FRAME; touched = false; cursorWas = cursor;
    if (auto) measure();
    paint(held, hover, press, cursor, flow); held = 0;
  }
  // An even 30 a second is a browser holding back (iPhone low power mode), or a phone that copes: both keep the sharp picture.
  function measure() {
    const now = performance.now(), gap = now - drawnAt;
    firstAt ||= now; drawnAt = now;
    if (document.hidden || gap > 250 || now - firstAt < 1000) return;
    spent += gap; frames++; if (gap > 31 && gap < 36) even++;
    if (spent < 1500) return;
    if (spent / frames > 24 && even < frames * .9) lower();
    spent = frames = even = 0;
  }
  // one step down, for good. Only ever right before a paint: a new pixel ratio wipes the canvas.
  function lower() {
    const ratio = renderer.getPixelRatio();
    if (ratio > 1) { cap = ratio > 1.5 ? 1.5 : 1; renderer.setPixelRatio(cap); zoomTo(mag); } else simpler = true;
  }

  function paint(dt = 0, hover = -1, press = -1, cursor = -1, flow = 0) {
    if (simpler) U.uRich.value = Math.max(0, U.uRich.value - dt); // the extras fade out over a second
    calm = calmQuery.matches;
    time += dt; U.uT.value = calm ? 20 : time;
    glide(dt, cursor); aim(dt); changeDepth(dt); drawFlow(dt, flow); drawDeep(); drawRare();
    water.material = rare || U.uAlive.value + U.uRush.value + flowing > .01 ? living : plain;
    snowGeo.setDrawRange(0, Math.round((SNOW + GLOWING * Math.min(1, U.uAlive.value + U.uRush.value)) * (.4 + .6 * U.uRich.value)));
    const since = time - boomAt, blast = boomAt >= 0;
    U.uFly.value = blast && !calm ? clamp(since * 8, 0, 1) : 0;
    U.uBoom.value.set(ringX, 1.2, ringZ, blast && !calm ? 7 * Math.exp(-since * 5) : 0);
    if (waveAt >= 0) {
      const k = (time - waveAt) / 1.8;
      U.uWave.value.set(ringX, ringZ, calm ? 0 : (time - waveAt) * 17, k < 1 && !calm ? 1 - k : 0);
    }
    if (board) {
      if (hover !== hovered || press !== pressed) { hovered = hover; pressed = press; wake(.3); }
      if (time <= busy || !dt) drawCells(dt, hover, press);
      if (blast && !calm) {
        const k = clamp(since / .75, 0, 1), f = clamp(since / .2, 0, 1);
        marks.push(1, ringX, .3, ringZ, 1 + 15 * out3(k), lerp(.86, .985, out3(k)), .42 * (1 - k), C.text);
        marks.push(0, ringX, .3, ringZ, .6 + 2.6 * out3(f), .8, .95 * (1 - f * f), C.mine);
      }
      if (cursor >= 0 && cursor < cells && !blast) marks.push(2, X[cursor], .02, Z[cursor], .66 + (calm ? 0 : Math.sin(time * 4) * .02), Math.max(.075, 1.4 / tile), 1, C.text);
    }
    marks.flush();
    renderer.render(scene, camera);
  }

  // both shaders the first dive needs are built now, not in the middle of it
  const warm = new THREE.Group(); warm.add(new THREE.Mesh(water.geometry, living), new THREE.Points(snowGeo, haloOf({ ...U, uSway: { value: axis }, uShine: { value: 1 } })));
  renderer.compile(warm, camera, scene);

  resize();
  window.scene = scene; window.__renderer__ = renderer; window.__THREE_CAMERA__ = camera;

  return {
    setBoard, setDepth, sighting, onEvent, draw, resize, pick, move, rectOf, zoomBy, panBy, setZoom, zoom: () => mag,
    dispose() {
      gone = true;
      removeEventListener('pointermove', place);
      for (const m of [...seas, ...rares].flat().filter(Boolean)) { scene.remove(m); m.traverse(o => { o.material.dispose(); o.geometry.dispose(); }); } // models.js keeps the arrays, this only frees the GPU
      scene.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); if (o.isInstancedMesh) o.dispose(); });
      plain.dispose(); for (const o of warm.children) o.material.dispose();
      topsTex.dispose(); flagTex.dispose(); digitTex.dispose();
      renderer.dispose();
      delete window.scene; delete window.__renderer__; delete window.__THREE_CAMERA__;
    },
  };
}
