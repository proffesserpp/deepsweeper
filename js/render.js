// The board: thick dark tiles over deep water. The plane of the tile tops (y = 0) is a window that never
// moves on screen; only what lies below it shifts when the eye drifts, so nothing slides under a click.
import * as THREE from '../vendor/three.module.min.js';
import { SIZES } from './board.js';
import { tileGeometry, ledgeGeometry, mineGeometry, poleGeometry, clothGeometry, depthShapes, rareShape, fishGeometry, shardGeometry } from './models.js';
import { FLAGS, drawFlag } from './flags.js';
import { LIFE, CROSS, RARE, SCHOOL, FISH, SWIM, pose } from './life.js';

const MAX = Math.max(...Object.values(SIZES).map(s => s.w * s.h)), SIDE = 32; // SIDE: height map, board plus a border
const BASE = 1.7;                                               // how far the columns under the tiles reach down
const SINK = [BASE, 1.02, .82, .65, .52, .42, .35, .3, .26];    // ledge depth by number, a 0 is open to the bottom
const EDGE = .18;                                               // free space around the board, in tiles
const FLOOR = -34, FLAG = .9, ZOOM = 2.4;
const DIVE = 2.4, FADE = .8, HOLD = .8, PART = .22;              // seconds: the descent, a plain change of depth, when the water brakes us and the board rises, how long the wave runs that takes the old board apart

// Five depths, keyed by the uniform they set. uGlint is daylight, uGlow the light of living things.
// uSky: how much day gets down here, uMist: milky light on the floor, uAlive: share of the plankton that glows, uHaze: fog on the big shapes.
// Each is built from a stone of its own. uStone: its colour, uFloor: what lies open, uOre: what sits in its hollows or along its veins and uPit how much of it,
// uVein: what shines in the veins, uRough and uGloss: from raw to polished, uBelow: light from the deep on the walls of the holes.
const DEEP = [null,
  { uWater: '#0b222b', uGlint: '#2f8a9c', uAbyss: '--abyss', uEdge: '--stroke-strong', uGlow: '#9fe8ea', uSky: 1, uMist: 0, uAlive: 0, uHaze: .09,
    uStone: '#2d4654', uFloor: '#263c48', uOre: '#000000', uPit: 0, uVein: '#000000', uRough: .32, uGloss: .5, uBelow: '#000000' },
  { uWater: '#0a1f49', uGlint: '#3f7fd0', uAbyss: '#040a1a', uEdge: '#6f90b4', uGlow: '#a9d4ff', uSky: .7, uMist: .008, uAlive: .16, uHaze: .075,
    uStone: '#34475c', uFloor: '#1c2f48', uOre: '#5e3917', uPit: .8, uVein: '#000000', uRough: .22, uGloss: .85, uBelow: '#080f18' },
  { uWater: '#111138', uGlint: '#5a5fc8', uAbyss: '#04040c', uEdge: '#7a74b4', uGlow: '#86dcf2', uSky: .2, uMist: .012, uAlive: .75, uHaze: .075,
    uStone: '#3d3156', uFloor: '#24244a', uOre: '#1a1636', uPit: .55, uVein: '#3a7a99', uRough: .3, uGloss: .5, uBelow: '#1a2a30' },
  { uWater: '#150e0a', uGlint: '#8a6238', uAbyss: '#050302', uEdge: '#8f7a66', uGlow: '#ffcf94', uSky: .1, uMist: .004, uAlive: .4, uHaze: .08,
    uStone: '#2e2b2a', uFloor: '#1d1917', uOre: '#030202', uPit: .95, uVein: '#bf610f', uRough: .45, uGloss: .42, uBelow: '#5e2c08' },
  { uWater: '#031711', uGlint: '#2f8066', uAbyss: '#000303', uEdge: '#7fae9d', uGlow: '#a6f2cf', uSky: .04, uMist: .022, uAlive: .6, uHaze: .055,
    uStone: '#0f3527', uFloor: '#16332a', uOre: '#2f6352', uPit: .45, uVein: '#6a9d89', uRough: .05, uGloss: .55, uBelow: '#16241e' },
];
// How the net of fine lines in the grain picture lies on the stone: across and along (tiles to pictures), how far it is drawn out. All 0: it is not cut into the stone, it is daylight that wanders over it.
const WEAVE = [null, [0, 0, 0], [0, 0, 0], [.42, .24, 1], [.26, .1, 1], [.2, .3, .3]], SLATE = '#2d4654'; // SLATE: the colour models.js gives a tile, the others are made from it
// One camera for the whole game: every screen is a place around the board, and the way between two places is always swum. 'race' is the view the
// player plays in, all zeros. tilt and turn: how we lean over the board, low: how far down the screen it lies, close: how near, wide: how strong the perspective, veil: how much of what is
// far dissolves in the water, from and to: where that begins and ends (1 = as far as the middle of the board), dark: calm around the middle, air: snow and light on our side of the board, light: how much day falls in from above, however deep it is, swell: how far the board breathes.
const POSES = {
  race: { tilt: 0, turn: 0, low: 0, close: 0, wide: 0, veil: 0, from: 1, to: 1.6, dark: 0, air: 0, light: 0, swell: 0 },
  menu: { tilt: .36, turn: -.07, low: 0, close: .12, wide: .4, veil: 1, from: 1, to: 1.45, dark: 0, air: 1, light: 0, swell: 1 },
  lobby: { tilt: .22, turn: .04, low: 0, close: .03, wide: .3, veil: .9, from: 1, to: 1.5, dark: 0, air: .7, light: 0, swell: .8 },
  over: { tilt: 0, turn: 0, low: 0, close: 0, wide: 0, veil: 0, from: 1, to: 1.6, dark: .62, air: 0, light: 0, swell: 0 },
  podium: { tilt: .56, turn: .06, low: .22, close: -.56, wide: .3, veil: .8, from: .5, to: 1.3, dark: .3, air: 1, light: .7, swell: 1 },
};
const PACE = 15, BLAST = 27, BUBBLES = 22;                        // tiles per second: the light of a clear, the pressure of a boom (at least)
// The boom, in seconds: the hit mine holds its breath, everything goes, and THUD later the gas bubble falls in on itself, just as the word lands (style.css, #big.boom).
const STUN = .07, THUD = .43, CHAIN = .12, SPARKS = 90, SPLINTERS = 3, SHARDS = 4; // CHAIN: how long another mine swells before it goes off too, with so many splinters. SHARDS: pieces of each of the three kinds the hit tile breaks into
const DEAL = 26;                                                  // tiles per second: the ring on which a board is dealt after a dive
const HIT = .08;                                                 // seconds until the pole of a flag hits the stone
// An opened stone: PUSH is the shove it gets, PULL what draws it down. A number knocks on the bottom and gives once. A 0 drops through, no faster than SLOW, and tumbles into the dark. Tiles and seconds.
const PUSH = 2.5, PULL = 100, SLOW = 19, TIP = .42, SHRINK = .18; // TIP: how far it leans (radians), SHRINK: how much smaller it looks down there. Perspective alone gives 2 %, and nobody would see it fall
const FRAME = 1 / 60, FAST = 1 / 80;                              // seconds: about 60 pictures a second, on screens quicker than 80 Hz
const LAMPS = 7, STIRS = 3;                                      // must match the shaders

const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const lerp = (a, b, k) => a + (b - a) * k;
const out3 = k => 1 - (1 - k) ** 3;
const smooth = k => k * k * (3 - 2 * k);
const fallTime = deep => (Math.sqrt(PUSH * PUSH + 2 * PULL * Math.max(deep, 0)) - PUSH) / PULL;
const dip = (t, at) => Math.max(0, 1 - Math.abs(t - at) / .09);
const back = k => 1 + 1.9 * (k - 1) ** 3 + .9 * (k - 1) ** 2;   // a small overshoot
const chance = (i, k) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); }; // per tile, stable

const DOWN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2), turnQ = new THREE.Quaternion(), euler = new THREE.Euler();
const AHEAD = new THREE.Vector3(0, 0, 1), m4 = new THREE.Matrix4(), quat = new THREE.Quaternion(), axis = new THREE.Vector3(), va = new THREE.Vector3(), vb = new THREE.Vector3();

// ---------- shaders ----------
const SUN = new THREE.Vector3(-.42, 1, -.55).normalize(), LEE = `vec2(${[SUN.x, SUN.z].map(v => (v / Math.hypot(SUN.x, SUN.z)).toFixed(5))})`; // the way the light comes from: the upper left
const NOISE = 'float hash(vec2 p) { return fract(52.9829 * fract(dot(p, vec2(.06711, .00584)))); }';
// daylight folded by the waves far above
const WEB = `uniform sampler2D uGrain;
float web(vec2 p, float t) { return texture2D(uGrain, p + .04 * sin(p.yx * 9. + t * vec2(.17, -.13)) + t * vec2(.0024, .0015)).r; }`;
// rings of light that run out through the water from the last tiles opened
const STIR = `uniform vec4 uStir[3];
float stir(vec2 p) { float s = 0.; for (int i = 0; i < 3; i++) if (uStir[i].w > 0.) { float r = length(p - uStir[i].xy) - uStir[i].z; s += uStir[i].w * exp(-r * r * .3); } return s; }`;
const DITHER = 'gl_FragColor.rgb += (hash(gl_FragCoord.xy) - .5) / 200.;'; // dark ramps band without it

const SOLID_VERT = `
attribute float aFade; uniform float uT; uniform vec3 uVeil;
#ifdef SEA
  attribute float aGlow; uniform float uLit; varying float vGlow;
  ${SWIM}
#endif
#ifdef BOARD
  uniform vec2 uCut[32]; uniform vec3 uWeave; flat varying vec3 vOwn; varying vec2 vAt; varying vec4 vLay; varying vec3 vHalf;
#endif
varying vec3 vP, vN, vC; varying vec2 vUv2; varying float vFade;
void main() {
  mat4 m = modelMatrix; vC = vec3(1.); vFade = 0.;
  vec3 p = position;
  #ifdef CLOTH
    vUv2 = uv; p.y += sin(uv.x * 5. - uT * 3.2 + instanceMatrix[3].x * 2.) * .035 * uv.x;
  #endif
  #ifdef BOARD
    vAt = p.xz; vec4 own = fract(sin(float(gl_InstanceID) * vec4(12.9898, 78.233, 37.719, 93.989)) * 4375.85); vOwn = vec3(own.zw * .05 - .025, max(-aFade, 0.)); // below 0: it has let go, and stays the stone it was on the way down
    vec2 cut = uCut[int(own.x * 32.)]; // each stone lies its own way, and none has more in it than the next
  #endif
  #ifdef SEA
    float own = 0.; vGlow = aGlow;
    #ifdef FISH
      own = float(gl_InstanceID) * 2.4; vGlow = uLit * step(.05, abs(p.z)) * step(-.25, p.x) * step(abs(p.z), .13) * (.8 + .2 * sin(uT + own)); // a line of light along each flank
    #endif
    p = swim(p, own);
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
  #ifdef BOARD
    vHalf = normalize(vec3(${SUN.toArray()}) + normalize(cameraPosition - vP));
    // where to look in the grain picture: for the stone, and for the net of lines, which is part of the stone or daylight that wanders over it
    vec2 q = vP.xz * .052;
    vLay = vec4(vAt * .4 + cut, uWeave.z > 0. ? vec2(dot(vAt, uWeave.xy), dot(vAt, vec2(-uWeave.y, uWeave.x)) * uWeave.z) + cut : q + .04 * sin(q.yx * 9. + uT * vec2(.34, -.26)) + uT * vec2(.0048, .003));
  #endif
  vec4 seen = viewMatrix * w; vFade = max(vFade, uVeil.x * smoothstep(uVeil.y, uVeil.z, -seen.z));
  gl_Position = projectionMatrix * seen;
}`;
const SOLID_FRAG = `
uniform sampler2D uTops, uMap, uGrain; uniform vec2 uGrid; uniform vec3 uSun, uWater, uFar, uGlint, uEdge, uBoomC, uWaveC; uniform vec4 uBoom, uWave, uHeart;
uniform vec3 uStone, uFloor, uOre, uVein, uBelow, uWeave, uGlow, uLamp; uniform vec2 uWaveK; uniform float uMurk, uFly, uT, uAlive, uFlow, uSky, uAway, uShine, uRim, uNet, uPit, uRough, uGloss; uniform vec3 uRare; uniform vec2 uReach;
varying vec3 vP, vN, vC; varying vec2 vUv2; varying float vFade;
#ifdef SEA
  varying float vGlow;
#endif
#ifdef BOARD
  flat varying vec3 vOwn; varying vec2 vAt; varying vec4 vLay; varying vec3 vHalf;
#endif
${NOISE}
${STIR}
float top(vec2 c) { return texelFetch(uTops, ivec2(clamp(c, vec2(0.), uGrid + 1.)), 0).r; }
void main() {
  vec3 face = normalize(vN), N = face, c = vC;
  #ifdef CLOTH
    c = texture2D(uMap, vUv2).rgb; float wall = 0.; N = N.y < 0. ? -N : N;
  #else
    float wall = 1. - smoothstep(.0, .3, N.y);
  #endif
  #ifdef SEA
    c *= (.4 + .6 * uSky) * (1. - min(vGlow * 4., .85));
  #endif
  float shadow = 0., close = 0., glint = 0., high = 1., wet = 0., vein = 0.;
  #ifdef BOARD
    // stone: grain and small tilts of its own, but only up in the light. What lies open is smooth, dark and further down.
    high = max(smoothstep(-.3, -.1, vP.y), max(uFly, vOwn.z)) * (1. - wall);
    vec4 stone = texture2D(uGrain, vLay.xy);
    vec2 bump = (stone.yz - .5) * uRough * (.3 + high) + vOwn.xy * high;
    N = normalize(N + vec3(bump.x, 0., bump.y));
    c *= mix(uFloor, uStone, max(high, wall)) * (1. + high * (.02 + (stone.a - .5) * .22 + dot(vAt, ${LEE}) * .72 * uGloss));
    float net = uNet > 0. ? uNet * texture2D(uGrain, vLay.zw).r : 0.;
    if (uWeave.z > 0.) { c = mix(c, uOre, uPit * smoothstep(0., .3, net) * high); vein = smoothstep(.3, 1., net) * smoothstep(.3, .75, stone.a) * high; }
    else {
      glint = net;
      if (uPit > 0.) { vec2 r = vAt * vAt; c = mix(c, uOre, uPit * smoothstep(.5, .3, stone.a - 4. * dot(r, r) + .06) * high); } // rust: in the hollows, and along the rim
    }
  #endif
  float lit = max(dot(N, uSun), 0.);
  #ifdef BOARD
    wet = max(dot(N, vHalf), 0.); wet *= wet; wet *= wet; wet *= wet; wet *= wet; wet *= wet; wet *= wet;
    // the board is a height map, so shade and shadow need no shadow pass: look two cells toward the light
    if (vP.y < -.02 || wall > 0.) { // most of the board is closed tops, with nothing above them
    vec2 g = vP.xz + N.xz * .09 + uGrid * .5 + 1., id = floor(g), f = g - id;
    vec2 dir = uSun.xz / uSun.y, s = sign(dir), t = mix(f, 1. - f, step(0., dir)) / abs(dir);
    float over = max(top(id + (t.x < t.y ? vec2(s.x, 0.) : vec2(0., s.y))) - min(t.x, t.y), top(id + s) - max(t.x, t.y)) - vP.y;
    shadow = smoothstep(0., .3, over) * (1. - uFly);
    vec4 h = vec4(top(id - vec2(1., 0.)), top(id + vec2(1., 0.)), top(id - vec2(0., 1.)), top(id + vec2(0., 1.))) - vP.y;
    vec4 e = vec4(f.x, 1. - f.x, f.y, 1. - f.y);
    close = min(dot(clamp(h, 0., 1.) * exp(-e * e * 16.), vec4(.55)), .7) * (1. - wall);
    if (wall > 0.) close = max(close, wall * .55 * exp(-max(vP.y - top(id), 0.) * 4.));
    close *= 1. - uFly;
    }
    glint *= lit * (1. - shadow) * (.2 + .8 * high); // little of it on the ledges, where the digits are
  #endif
  vec3 col = c * (.42 + wall * 3.4 + .78 * lit * (1. - shadow)) * (1. - close);
  col += uGlint * glint * (.3 + 1.2 * wet) * uSky * uSky;
  #ifndef CLOTH
    float tilt = dot(face.xz, ${LEE}) * N.y;
    col = col * (1. + min(tilt, 0.) * .8) + uEdge * (smoothstep(.04, .4, tilt) * .6 * (.35 + .65 * high) + wet * high * uGloss) * (1. - shadow);
    #ifdef BOARD
      col += uVein * vein + uBelow * max(-tilt, 0.); // where no day comes down, the deep lights the stones from below
    #endif
  #endif
  if (uBoom.w > 0.) { vec3 b = uBoom.xyz - vP; float d2 = dot(b, b); col += uBoomC * uBoom.w * (.2 + .8 * max(dot(N, b) / sqrt(d2 + .01), 0.)) / (1. + d2 * .42); }
  if (uWave.w > 0.) { float w = length(vP.xz - uWave.xy) - uWave.z; col += uWaveC * uWave.w * exp(-w * w * uWaveK.x) * mix(uWaveK.y, 1., high) * N.y * .5 * step(-3., vP.y); }
  col = mix(mix(col, uWater, 1. - exp(min(vP.y, 0.) * uMurk * (1. + wall * 2.2))), uFar, vFade);
  float a = 1.;
  #ifdef BOARD
    // living light from below finds the walls of the holes
    if (wall > .01 && uAlive + uFlow + uRare.z > .001) {
      vec2 q = vP.xz - uRare.xy; // the rare one lights the gaps it passes under
      col += wall * smoothstep(.15, -1.5, vP.y) * (1. - uFly) * (uBelow + uGlow * (uFlow * .03 + min(stir(vP.xz), 1.) * .22 + uRare.z * exp(-dot(q * q, uReach))));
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
uniform vec3 uVeil; attribute vec2 aInk; varying vec2 vQ; varying vec3 vC; varying float vA;
void main() {
  vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.), seen = viewMatrix * w;
  vQ = vec2((uv.x + aInk.x) / 8., uv.y); vC = instanceColor; vA = aInk.y * smoothstep(-4., -1.3, w.y) * (1. - uVeil.x * smoothstep(uVeil.y, uVeil.z, -seen.z));
  gl_Position = projectionMatrix * seen;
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
uniform float uT, uDrift, uSky, uMist, uFlow, uRush, uFall, uRich; uniform vec2 uSpan, uUnder; uniform vec3 uWater, uAbyss, uGlint, uGlow, uWaveC, uLampC[7]; uniform vec4 uWave, uLamps[7]; uniform vec2 uWaveK; varying vec2 vP;
${NOISE}
${WEB}
${STIR}
void main() {
  vec2 v = vP / uSpan;
  float pool = exp(-dot(v + vec2(.35, .45), v + vec2(.35, .45)) * .9);
  float cloud = uRich > 0. ? texture2D(uGrain, vP * .0035 + uDrift * vec2(.0011, -.0007)).a : 0., haze = uRich * smoothstep(.25, .8, cloud); // clouds of milky water, so that no corner is ever black
  vec3 c = mix(uAbyss, uWater, .42 + .58 * pool * uSky) + mix(uGlow, uGlint, .75) * (.006 + .04 * haze) * (.45 + .55 * uSky);
  float waves = uRich > 0. ? uRich * web(vP * .021, uDrift) : 0.;
  c += uGlint * (waves * .2 * (1. + uFlow) + .05) * (.2 + pool) * uSky;
  c *= 1. - min(dot(v, v) * (.035 + .012 * sin(uT * .21)), .3); // the edges are darker, and that breathes
  if (uWave.w > 0.) { float w = length(vP * .6 - uWave.xy) - uWave.z; c += uWaveC * uWave.w * exp(-w * w * uWaveK.x * .5) * .1; }
  #ifdef LIVING
  c += uGlow * uMist * (.25 + uRich * smoothstep(.4, .85, cloud)) * (1. + uFlow * .8);
  c += uGlow * stir(vP * .6) * .05;
  for (int i = 0; i < 7; i++) if (uLamps[i].w > 0.) { vec2 d = vP - uLamps[i].xy; float r = dot(d, d) * uLamps[i].z; c += uLampC[i] * uLamps[i].w * exp(-r) / (1. + r * 4.); }
  // falling: layers of water open up from the point right below the eye
  if (uRush * uRich > .001) for (int i = 0; i < 3; i++) {
    float f = fract(uFall * .8 + float(i) / 3.);
    c += (uGlint * .085 + uGlow * .02) * web((vP - uUnder) * .16 * exp2(-f * 4.) + float(i) * .3, uT) * sin(f * 3.1416) * uRush * uRich;
  }
  #endif
  gl_FragColor = vec4(c, 1.);
  #include <colorspace_fragment>
  ${DITHER}
}`;

// While falling every flake becomes a streak along its path on screen and passes the board towards the eye.
const SNOW_VERT = `
uniform float uAir, uParty, uT, uDrift, uPx, uEye, uAlive, uFlow, uRush, uFall; uniform vec2 uSpan, uHalf; attribute vec4 aSeed; varying vec3 vK; varying vec2 vDir;
${STIR}
void main() {
  float high = -2. + max(max(uRush, uAir), uParty * .5) * uEye * .42, y = high - (high + 28.) * fract(aSeed.y - uDrift * (.004 + .006 * aSeed.w) - uFall * (.5 + .5 * aSeed.w));
  vec2 p = fract(aSeed.xz + uDrift * vec2(.0022, -.0013) * (aSeed.w - .3)) * 2. - 1.;
  p = p * uSpan * 1.25 + vec2(sin(uT * .3 + aSeed.w * 40.), cos(uT * .23 + aSeed.x * 40.)) * .35;
  vec4 mv = viewMatrix * vec4(p.x, y, p.y, 1.), back = mv; back.z -= uRush * (3. + 9. * aSeed.w);
  gl_Position = projectionMatrix * mv; back = projectionMatrix * back;
  vec2 d = (gl_Position.xy / gl_Position.w - back.xy / back.w) * uHalf;
  float live = step(fract(aSeed.x * 7.13 + aSeed.w * 3.71), max(uAlive, uParty * .8)), woke = min(stir(p), 1.);
  float size = max(uPx * (.05 + .09 * aSeed.w * aSeed.w) * uEye / -mv.z, 1.5) * + uPx * live * (.12 + .2 * pow(aSeed.w, 6.)) * uEye / -mv.z + uPx * woke * .12, len = min(length(d), 7. * uPx);
  size *= 1. - .6 * uRush; gl_PointSize = size + len; vDir = len > .1 ? normalize(d) : vec2(1., 0.);
  gl_Position.xy -= vDir * len * .5 / uHalf * gl_Position.w;
  float twinkle = .6 + .4 * sin(uT * (.4 + aSeed.x) + aSeed.z * 40.);
  vK = vec3(smoothstep(-28., -20., y) * smoothstep(high, high - 3., y) * mix(.25 + .6 * aSeed.w, twinkle * (.75 + uFlow * .5) + woke, max(live, woke * .8)), max(live, woke), len / (size + len));
}`;
const SNOW_FRAG = `
uniform vec3 uColor, uGlow, uPartyC; uniform float uParty, uStage; varying vec3 vK; varying vec2 vDir;
void main() {
  vec2 q = gl_PointCoord * 2. - 1.; q.y = -q.y;
  float along = dot(q, vDir), r = length(vec2(max(abs(along) - vK.z, 0.), q.x * vDir.y - q.y * vDir.x)) / (1. - vK.z), soft = max(1. - r, 0.), tail = mix(1., .5 + .5 * along, vK.z);
  gl_FragColor = vec4(mix(uColor, mix(uGlow, uPartyC, max(uParty * .8, uStage)), vK.y), min(vK.x * tail * tail * mix(smoothstep(1., .35, r), soft * soft * .6 + smoothstep(.36, .16, r) * .8, vK.y), 1.));
  #include <colorspace_fragment>
}`;

// Shafts of daylight: long soft blades that hang from the surface along the light and sway. position: across -1..1 and along 0..1; aAt: where, how wide, which one
const SHAFT_VERT = `
uniform float uT, uAir, uEye, uStage; uniform vec2 uSpan; uniform vec3 uSun; attribute vec4 aAt; varying vec3 vK;
void main() {
  float s = aAt.w * 6.283, tall = mix(-3., uEye * .5, uAir);
  vec3 down = normalize(-uSun + vec3(sin(uT * .17 + s), 0., cos(uT * .13 + s * 2.)) * .05);
  vec3 p = vec3(aAt.x * uSpan.x, tall, (aAt.y - uAir * 1.7) * uSpan.y) + down * position.y * (tall + 34.) * 1.2;
  p.xz += down.xz / down.y * (tall + 3.); // whatever its length, it goes through the same place in the board
  p += normalize(cross(down, cameraPosition - p)) * position.x * aAt.z * (1. + position.y + uAir);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
  if (uStage > 0.) { // on the podium they swing together into one fan of light that falls on the winner
    float a = (aAt.x * .5 + .06 * sin(uT * .23 + s)) * .8, w = .05 + .05 * aAt.z;
    vec2 at = vec2(a * (.25 + position.y * 1.15) + position.x * w * (.35 + 1.5 * position.y), 1.25 - 2.1 * position.y);
    gl_Position = mix(gl_Position, vec4(at, -.5, 1.) * gl_Position.w, uStage);
  }
  float y = position.y; vK = vec3(position.x, y, (.55 + .45 * sin(uT * .29 + s * 3.)) * (.7 + .3 * sin(uT * .67 + s)));
}`;
const SHAFT_FRAG = `
uniform vec3 uGlint, uPartyC; uniform float uShafts, uStage; varying vec3 vK;
void main() {
  float a = 1. - vK.x * vK.x;
  gl_FragColor = vec4(mix(uGlint, uPartyC * .5 + uGlint * .4, uStage), a * a * smoothstep(0., .3, vK.y) * smoothstep(1., .45, vK.y) * vK.z * uShafts);
  #include <colorspace_fragment>
}`;

// a soft halo around every light a creature carries: small additive sprites instead of a bloom pass
const HALO_VERT = `
uniform float uT, uPx, uEye; ${SWIM} attribute vec4 aTone; attribute float aSize; varying vec4 vTone;
void main() {
  vec3 p = swim(position, 0.);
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

// flat pooled marks: 0 disc, 1 ring, 2 rounded square outline with a dark casing (the keyboard cursor), 3 soft cloud, 4 bubble, 5 fire, 6 pressure front, 7 light that breaks out round a tile
const MARK_VERT = `
attribute vec4 iA, iB; attribute vec3 iC; varying vec2 vQ; varying vec3 vC, vK;
void main() {
  vQ = position.xy; vC = iC; vK = vec3(iA.w, iB.yz);
  gl_Position = projectionMatrix * viewMatrix * vec4(iA.x + position.x * iB.x, iA.y, iA.z - position.y * iB.x * iB.w, 1.);
}`;
const MARK_FRAG = `
uniform vec3 uAbyss, uHot; uniform sampler2D uGrain; varying vec2 vQ; varying vec3 vC, vK;
void main() {
  float r = length(vQ), w = fwidth(r) + .001, a; vec3 c = vC;
  if (vK.x < .5) a = 1. - smoothstep(vK.y, 1., r);
  else if (vK.x < 1.5) a = smoothstep(vK.y - w, vK.y, r) * (1. - smoothstep(1. - w, 1., r));
  else if (vK.x > 6.5) { // uneven, as a crack is. vK.y: a number of its own
    vec2 q = abs(vQ); float d = length(max(q - .62, 0.)) + min(max(q.x, q.y), .62) - .75;
    a = min(exp(-d * d * (d > 0. ? 260. : 700.)) * smoothstep(.3, .62, texture2D(uGrain, vQ * .2 + vK.y).a), 1.); c = mix(vC, vec3(1.), a * a * .35);
  }
  else if (vK.x > 5.5) { a = smoothstep(vK.y, 1., r); a = a * a * a * (1. - smoothstep(1. - w, 1., r)); } // a pressure front: sharp outside, soft inside
  else if (vK.x > 4.5) { // fire that burns out into silt. vK.y: a whole number to tell them apart, plus the age from 0 to 1
    float age = fract(vK.y); vec2 q = vQ * (.3 - .1 * age) + floor(vK.y) * .37;
    float n = texture2D(uGrain, q).a * .6 + texture2D(uGrain, q * 2.3 + .4).a * .4, vein = texture2D(uGrain, q * 3.1 + (n - .5) * .25 - age * .2).r;
    float edge = r + (n - .5) * 1.1, heat = 1.25 - age * 2.1 - edge * .75 + min(vein, .7) * .35;
    c = mix(mix(uAbyss, vC, .16), vC, smoothstep(.05, .35, heat)); c = mix(c, uHot, smoothstep(.35, .62, heat)); c = mix(c, vec3(1.), smoothstep(.62, .95, heat));
    a = (1. - smoothstep(.5, .92, edge)) * (1. - smoothstep(.95, 1., r)) * smoothstep(age * 1.3 - .5, age * 1.3 - .1, 1.1 - n) * (1. - smoothstep(.6, 1., age));
  }
  else if (vK.x > 3.5) a = (1. - smoothstep(1. - w, 1., r)) * (.12 + .6 * smoothstep(.6, .95, r)) + .9 * (1. - smoothstep(.12, .26, length(vQ - vec2(-.38, .42))));
  else if (vK.x > 2.5) { a = max(1. - r * r, 0.); a = min(a * a * (1. + vK.y), 1.); }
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
    push(kind, x, y, z, size, inner, alpha, c, flat = 1) {
      if (n >= max || alpha <= 0) return;
      const o = n++ * F;
      data[o] = x; data[o + 1] = y; data[o + 2] = z; data[o + 3] = kind; data[o + 4] = size; data[o + 5] = inner; data[o + 6] = alpha; data[o + 7] = flat;
      data[o + 8] = c.r; data[o + 9] = c.g; data[o + 10] = c.b;
    },
    flush() { geo.instanceCount = n; buf.needsUpdate = n > 0; mesh.visible = n > 0; n = 0; },
  };
}

// One small picture that repeats without a seam, made here once: r caustics, g and b the slope of worn stone, a its tone.
// The caustics are real ones: rays of light bent by a rippled surface and counted where they land.
function bakeGrain(N = 256) {
  const px = new Uint8Array(N * N * 4), light = new Float32Array(N * N), high = new Float32Array(N * N), R = N * 2, at = (x, y) => (y & N - 1) * N + (x & N - 1);
  const waves = [[1, 2, 1], [-2, 1, .9], [3, 1, .62], [-1, 3, .6], [2, -4, .42], [5, 2, .32], [-4, -5, .24], [6, -5, .16]].map(([x, y, a], n) => ({ x, y, bend: Float32Array.from({ length: R }, (_, i) => Math.cos(i / R * 6.2832 + n * 2.4) * a * N * .0095) }));
  for (let y = 0; y < R; y++) for (let x = 0; x < R; x++) {
    let u = x / 2, v = y / 2;
    for (const w of waves) { const b = w.bend[(w.x * x + w.y * y) & R - 1]; u += b * w.x; v += b * w.y; }
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    light[at(i, j)] += (1 - a) * (1 - b); light[at(i + 1, j)] += a * (1 - b); light[at(i, j + 1)] += (1 - a) * b; light[at(i + 1, j + 1)] += a * b;
  }
  const bent = Float32Array.from({ length: N }, (_, i) => 5 * Math.sin(i / N * 6.2832 * 3) + 3 * Math.sin(i / N * 6.2832 * 7 + 1));
  for (const [cells, amp, salt] of [[8, .6, 1], [16, .42, 2], [32, .26, 3], [64, .1, 4], [128, .03, 5]]) {
    const grid = Float32Array.from({ length: cells * cells }, (_, i) => chance(i, salt)), node = (x, y) => grid[(y & cells - 1) * cells + (x & cells - 1)], step = N / cells;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const p = (x + bent[y] + bent[x + y & N - 1]) / step, q = (y + bent[x] - bent[x - y & N - 1]) / step, i = Math.floor(p), j = Math.floor(q), a = smooth(p - i), b = smooth(q - j); // bent, or the grid shows
      const v = lerp(lerp(node(i, j), node(i + 1, j), a), lerp(node(i, j + 1), node(i + 1, j + 1), a), b);
      high[y * N + x] += amp * (cells === 32 ? -(Math.max(0, v - .72) * 5) : v); // the middle size are pits, not bumps
    }
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, o = i * 4, blur = (light[i] * 2 + light[at(x + 1, y)] + light[at(x - 1, y)] + light[at(x, y + 1)] + light[at(x, y - 1)]) / 6;
    px[o] = 255 * clamp((blur - 2.2) / 14, 0, 1) ** .8;
    px[o + 1] = 127.5 + 127 * clamp((high[at(x + 1, y)] - high[at(x - 1, y)]) * 2.6, -1, 1);
    px[o + 2] = 127.5 + 127 * clamp((high[at(x, y + 1)] - high[at(x, y - 1)]) * 2.6, -1, 1);
    px[o + 3] = 255 * clamp(high[i] / .95, 0, 1);
  }
  const tex = new THREE.DataTexture(px, N, N, THREE.RGBAFormat); tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapNearestFilter; tex.generateMipmaps = true; tex.needsUpdate = true;
  return tex;
}

function paintDigits(canvas) {
  const P = canvas.height, g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, P);
  g.font = `800 ${P * .6}px Unbounded, Onest, system-ui, sans-serif`;
  g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = '#fff';
  for (let n = 1; n < 9; n++) {
    const b = g.measureText(n), w = b.actualBoundingBoxLeft + b.actualBoundingBoxRight, h = b.actualBoundingBoxAscent + b.actualBoundingBoxDescent;
    const sy = P * .62 / h, sx = Math.min(sy, P * .66 / w); // same height for all, wide ones squeezed a little
    g.setTransform(sx, 0, 0, sy, (n - .5) * P - (w / 2 - b.actualBoundingBoxLeft) * sx, P / 2 + (h / 2 - b.actualBoundingBoxDescent) * sy);
    g.fillText(n, 0, 0);
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
}

// Where in the grain picture the stones of a depth are cut from: 32 places that hold the same amount of rust or veins, so that no closed tile ever looks special.
function cutStones(px, [u, v, w], N = 256) {
  const at = (x, y, c) => px[((y * N & N - 1) * N + (x * N & N - 1)) * 4 + c] / 255, step = (a, b, x) => smooth(clamp((x - a) / (b - a), 0, 1)), all = [];
  for (let n = 0; n < 256; n++) {
    const p = chance(n, 21), q = chance(n, 22); let much = 0;
    for (let y = -.4; y < .45; y += .1) for (let x = -.4; x < .45; x += .1) {
      const tone = at(p + x * .4, q + y * .4, 3), net = w ? at(p + x * u + y * v, q + (y * u - x * v) * w, 0) : 0;
      much += w ? step(.3, 1, net) * step(.3, .75, tone) + .1 * step(0, .3, net) : step(.5, .3, tone);
    }
    all.push([much, p, q]);
  }
  return all.sort((a, b) => a[0] - b[0]).slice(112, 144).map(([, p, q]) => new THREE.Vector2(p, q));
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

  const css = getComputedStyle(document.documentElement), probe = document.createElement('canvas').getContext('2d');
  const token = name => {
    probe.fillStyle = '#fff'; probe.fillStyle = css.getPropertyValue(name).trim(); // an unusable value leaves the white
    return new THREE.Color(probe.fillStyle);
  };
  const INK = [null, 1, 2, 3, 4, 5, 6, 7, 8].map(n => n && token('--n' + n));
  const C = { shock: token('--mine').lerp(token('--text'), .55), silt: new THREE.Color('#4d5a5c'), dust: new THREE.Color('#8fa5aa'), mine: token('--mine'), hot: token('--n5'), clear: token('--clear'), text: token('--text'), chip: token('--stroke') };

  // ---------- shared uniforms: one object each, so every material follows ----------
  const tops = new Float32Array(SIDE * SIDE).fill(-20);
  const topsTex = new THREE.DataTexture(tops, SIDE, SIDE, THREE.RedFormat, THREE.FloatType); topsTex.needsUpdate = true;
  const U = {
    uT: { value: 0 }, uTops: { value: topsTex }, uGrain: { value: bakeGrain() }, uGrid: { value: new THREE.Vector2(1, 1) }, uSun: { value: SUN.clone() },
    uBoomC: { value: C.mine.clone() }, uWaveC: { value: C.clear.clone() }, uWaveK: { value: new THREE.Vector2(.5, 1) },
    uBoom: { value: new THREE.Vector4(0, 0, 0, 0) }, uWave: { value: new THREE.Vector4(0, 0, 0, 0) }, uFly: { value: 0 }, uSpan: { value: new THREE.Vector2(10, 10) },
    uPx: { value: 30 }, uEye: { value: 40 }, uDrift: { value: 0 }, uFlow: { value: 0 }, uRush: { value: 0 }, uFall: { value: 0 }, uUnder: { value: new THREE.Vector2() }, uAway: { value: 0 }, uFar: { value: new THREE.Color() }, uRich: { value: 1 }, uNet: { value: 1 }, uWeave: { value: new THREE.Vector3() }, uCut: { value: null }, uRare: { value: new THREE.Vector3() }, uReach: { value: new THREE.Vector2() },
    uVeil: { value: new THREE.Vector3(0, 1, 2) }, uAir: { value: 0 }, uParty: { value: 0 }, uStage: { value: 0 }, uShafts: { value: 0 },
    uStir: { value: Array.from({ length: STIRS }, () => new THREE.Vector4()) },
    uLamps: { value: Array.from({ length: LAMPS }, () => new THREE.Vector4()) }, uLampC: { value: Array.from({ length: LAMPS }, () => new THREE.Color()) },
  };
  const KEYS = Object.keys(DEEP[1]);
  const cuts = [], cutOf = d => cuts[d] ??= cutStones(U.uGrain.value.image.data, WEAVE[d]); U.uCut.value = cutOf(1);
  const slate = new THREE.Color(SLATE), over = c => c.setRGB(c.r / slate.r, c.g / slate.g, c.b / slate.b);
  const depths = DEEP.map(d => d && KEYS.map(k => (typeof d[k] === 'number' ? d[k] : d[k][0] === '-' ? token(d[k]) : k === 'uStone' || k === 'uFloor' ? over(new THREE.Color(d[k])) : new THREE.Color(d[k]))));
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
  const FLAGPOLE = [poles, cloths];
  const CHIPS = SPARKS + SPLINTERS * Math.max(...Object.values(SIZES).map(s => s.mines)), chip = new THREE.OctahedronGeometry(.5, 0);
  chip.setAttribute('color', new THREE.BufferAttribute(new Float32Array(chip.attributes.position.count * 3).fill(1), 3));
  const chips = many('Chips', chip, looseMat, CHIPS); chip.dispose();

  const shardMat = solid(.55, {}); shardMat.transparent = true; // so that they are drawn after the fire, in front of it
  const shards = [0, 1, 2].map(k => many('Shards' + k, shardGeometry(k), shardMat, SHARDS, 4));
  const digitCanvas = document.createElement('canvas'); digitCanvas.width = 2048; digitCanvas.height = 256;
  paintDigits(digitCanvas);
  const digitTex = new THREE.CanvasTexture(digitCanvas); digitTex.anisotropy = 4;
  let gone = false;
  document.fonts?.load('800 100px Unbounded', '12345678').then(() => { if (!gone) { paintDigits(digitCanvas); digitTex.needsUpdate = true; } }, () => {});
  const digits = many('Digits', new THREE.PlaneGeometry(.92, .92).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: { uMap: { value: digitTex }, uVeil: U.uVeil }, vertexShader: DIGIT_VERT, fragmentShader: DIGIT_FRAG, transparent: true, depthWrite: false,
  }), MAX, 2);
  const ink = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2), 2).setUsage(THREE.DynamicDrawUsage);
  digits.mesh.geometry.setAttribute('aInk', ink);

  // ---------- the deep ----------
  // two kinds of water: plain daylight, and with everything that lives, glows and rushes past. The second costs twice as much.
  const waterOf = defines => new THREE.ShaderMaterial({ uniforms: U, defines, vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, depthWrite: false });
  const plain = waterOf({}), living = waterOf({ LIVING: '' });
  const water = add('Water', new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), plain), .5); // after the tiles: most of the floor is hidden, so most of it costs nothing
  water.position.y = FLOOR; water.scale.setScalar(900); // seen at an angle it has to reach the dark
  const SNOW = 240, GLOWING = 220, snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((SNOW + GLOWING) * 3), 3));
  snowGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(Float32Array.from({ length: (SNOW + GLOWING) * 4 }, (_, i) => chance(i, 5)), 4));
  const snowU = { ...U, uHalf: { value: new THREE.Vector2(1, 1) }, uColor: U.uEdge, uPartyC: { value: C.clear.clone() } };
  add('Snow', new THREE.Points(snowGeo, new THREE.ShaderMaterial({ uniforms: snowU, vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, transparent: true, depthWrite: false })), 1);
  const SHAFTS = 9, shaftGeo = new THREE.BufferGeometry(), blade = [], hang = [];
  for (let i = 0; i < SHAFTS; i++) for (const [x, y] of [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]]) {
    blade.push(x, y, 0); hang.push(-1.5 + 3 * (i + chance(i, 31) * .8) / SHAFTS, -.9 + 1.1 * chance(i, 32), .5 + 1.3 * chance(i, 33), chance(i, 34));
  }
  shaftGeo.setAttribute('position', new THREE.Float32BufferAttribute(blade, 3)); shaftGeo.setAttribute('aAt', new THREE.Float32BufferAttribute(hang, 4));
  const shafts = add('Shafts', new THREE.Mesh(shaftGeo, new THREE.ShaderMaterial({ uniforms: snowU, vertexShader: SHAFT_VERT, fragmentShader: SHAFT_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending })), .8);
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
    const own = { uMurk: U.uHaze, uSway: { value: new THREE.Vector3(...life.sway || [0, 0, 0]) }, uMove: { value: new THREE.Vector4(life.move || 0, life.beat || 0, salt) }, uHeart: { value: new THREE.Vector4() }, uLamp: { value: lights?.tone || C.text }, uShine: { value: 1 }, uRim: { value: life.rim || 0 }, ...more };
    const mat = solid(0, { SEA: '' }, own); mat.transparent = true;
    const m = add('Deep-' + name, new THREE.Mesh(geometry, mat));
    if (lights) {
      const halo = new THREE.Points(lights.halo, haloOf(mat.uniforms));
      halo.name = 'Halo'; halo.frustumCulled = false; halo.renderOrder = 1; m.add(halo);
    }
    m.userData = { life, lights, salt }; m.visible = false;
    return m;
  }
  const fishU = { uMurk: U.uHaze, uSway: { value: new THREE.Vector3(-.42, 4.5, 10) }, uMove: { value: new THREE.Vector4() }, uHeart: { value: new THREE.Vector4() }, uLamp: { value: C.text }, uShine: { value: 1.5 }, uRim: { value: 0 }, uLit: { value: 0 } };
  const fishes = many('Fish', fishGeometry(), solid(0, { SEA: '', FISH: '' }, fishU), FISH, .1); fishes.mesh.material.transparent = true;
  const marks = markSheet(240, { uAbyss: U.uAbyss, uHot: { value: C.hot }, uGrain: U.uGrain });
  add('Marks', marks.mesh, 3);

  // ---------- board state ----------
  const airX = new Float32Array(BUBBLES), airZ = new Float32Array(BUBBLES), airAt = new Float32Array(BUBBLES).fill(-9); let airs = 0; // bubbles: where from, since when
  let board = null, field = null, cells = 0, cols = 1, rows = 1, turned = false;
  let time = 0, busy = 0, calm = calmQuery.matches, hovered = -1, pressed = -1;
  let boomAt = -1, boomCell = -1, rush = BLAST, waveAt = -1, pace = PACE, ringX = 0, ringZ = 0, nopeAt = -1, nopeCell = -1;
  const f32 = () => new Float32Array(MAX);
  const X = f32(), Z = f32(), Y = f32(), inkX = f32(), inkZ = f32(), from = f32(), start = f32(), span = f32(), lift = f32(), trail = f32(), flagAt = f32(), breath = f32(), rate = f32(), tipX = f32(), tipZ = f32(), shook = f32(), shookX = f32(), shookZ = f32(); // rate: how fast lift changes, tip: which way a stone tips when it lets go, shook: when the stone next to it knocks, and where that is, breath: when a finished number lights up, trail: light left behind by the pointer, below 0 the shadow of a fish
  const flagCell = new Int16Array(MAX); // which stone the n-th flag stands on
  const colOf = i => (turned ? Math.floor(i / board.w) : i % board.w);
  const rowOf = i => (turned ? board.w - 1 - i % board.w : Math.floor(i / board.w));
  const cellAt = (c, r) => (c < 0 || r < 0 || c >= cols || r >= rows ? -1 : turned ? c * board.w + board.w - 1 - r : r * board.w + c);
  const topOf = i => (field.open[i] ? -SINK[board.nums[i]] : 0);
  const hides = (n, d) => (n < 0 ? 0 : clamp((topOf(n) + d) / d, 0, 1));
  const wake = s => { busy = Math.max(busy, time + s); };

  function setBoard(b, f, { flag, rise } = {}) {
    drawFlag(flagCanvas.getContext('2d'), flag, 0, 0, 260, 200); flagTex.needsUpdate = true;
    const leaving = rise && board && boomAt < 0 && !calm; if (leaving) partWith(); else if (!rise) old.at = -9;
    board = b; field = f; cells = b.w * b.h; waited = 0;
    boomAt = waveAt = nopeAt = ring.at = -1; U.uFly.value = 0; U.uBoom.value.w = U.uWave.value.w = 0; if (flag) setGlow(flag);
    mines.mesh.count = chips.mesh.count = 0;
    layout();
    const o = b.start.length ? b.start[0] : 0;
    for (let i = 0; i < cells; i++) {
      flagAt[i] = breath[i] = shook[i] = -9; lift[i] = rate[i] = 0; start[i] = -9; span[i] = .5; from[i] = Y[i] = topOf(i);
      if (!rise || (f.open[i] && !b.nums[i])) continue;
      if (!calm) from[i] = Y[i] = -11;
      start[i] = time + (calm ? 0 : .3 * Math.hypot(X[i] - X[o], Z[i] - Z[o]) / Math.hypot(cols, rows) + .06 * chance(i, 1));
    }
    roseAt = rise ? time : -9; if (rise) setZoom(1);
    if (leaving) letGo(PART);
    if (rise && diving && diveAt >= 0 && time - diveAt < .05) holdBoard();
    wake(1.2);
  }

  // ---------- where things are on screen ----------
  const eye = new THREE.Vector3(0, 40, 0); // where the camera really is; eyeX, eyeH, eyeZ are its place in a race, which pick() works with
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
  // ---------- the camera's way from screen to screen ----------
  // Whatever differs from where the camera belongs is kept as an offset that a critically damped spring takes to exactly 0, so it can be called back at any moment.
  const AXES = Object.keys(POSES.race), LAG = [...AXES, 'tile', 'midX', 'midY'], off = {}, speed = {}, cam = { ...POSES.race };
  for (const k of LAG) off[k] = speed[k] = 0;
  let place = null, placeAt = -9, moving = false, shifted = null; // place: the scene asked for, null = nobody ever called setScene
  function setScene(name, { flag } = {}) {
    if (flag) setGlow(flag);
    if (!POSES[name] || name === place) return;
    const first = !place, next = POSES[name]; place = name; placeAt = time;
    for (const k of AXES) off[k] = first ? 0 : cam[k] - next[k];
    moving = true; wake(1.5);
  }
  function arrive() { for (const k of LAG) off[k] = speed[k] = 0; moving = false; }
  function follow(dt) {
    if (shifted) { // the free part of the screen changed: on a screen change the board glides over instead of jumping
      const s = shifted; shifted = null;
      if (place && !calm && (place !== 'race' || time - placeAt < .5)) { off.tile += s.tile - tile; off.midX += s.midX - midX; off.midY += s.midY - midY; moving = true; }
    }
    if (moving) {
      const w = 5.6, e = Math.exp(-w * dt); let rest = 0;
      for (const k of LAG) {
        const x = off[k], v = speed[k], q = v + w * x;
        off[k] = (x + q * dt) * e; speed[k] = (v - w * q * dt) * e;
        rest = Math.max(rest, (Math.abs(off[k]) + Math.abs(speed[k])) / (k.startsWith('mid') ? 400 : k === 'tile' ? 20 : 1));
      }
      if (calm || rest < .0008) arrive();
    }
    const at = POSES[place || 'race']; for (const k of AXES) cam[k] = at[k] + off[k];
  }
  function resize(to) {
    if (to) insets = to;
    const old = { tile, midX, midY };
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    grain = Math.min(devicePixelRatio || 1, 2); const ratio = Math.min(grain, cap);
    const changed = w !== W || h !== H || ratio !== renderer.getPixelRatio();
    W = w; H = h;
    if (changed) { renderer.setPixelRatio(ratio); renderer.setSize(W, H, false); }
    layout();
    if (changed) shifted = null; else if (old.tile !== tile || old.midX !== midX || old.midY !== midY) shifted ??= old;
    if (changed && board) paint(); // setSize wipes the canvas after this frame was drawn: without this it flashes black
  }
  function aim(dt) {
    eyeH = look.height * Math.max(cols, rows);
    const k = 1 - Math.exp(-dt * 3);
    driftX += ((calm ? 0 : aimX) - driftX) * k; driftZ += ((calm ? 0 : aimZ) - driftZ) * k;
    eyeX = driftX * eyeH * .045; eyeZ = eyeH * look.lean + driftZ * eyeH * .035;
    const bang = time - boomAt - STUN, hitBy = (at, k) => (bang < at ? 0 : Math.exp((at - bang) * k)), jolts = boomAt >= 0 && !calm;
    const jolt = jolts ? .42 * hitBy(0, 7) + .16 * hitBy(THUD, 9) : 0, punch = jolts ? 1 + (bang < 0 ? .035 * (1 + bang / STUN) : .035 * hitBy(0, 5) + .015 * hitBy(THUD, 7)) : 1;
    const jx = Math.sin(time * 71) * jolt, jz = Math.sin(time * 93 + 1) * jolt;
    follow(dt);
    const away = moving || POSES[place]?.air > 0, lens = 1 - cam.wide, high = eyeH * lens, back = eyeZ * lens, t = (tile + off.tile) * punch, mx = midX + off.midX, my = midY + off.midY + cam.low * H; // in a race lens is exactly 1 and every offset 0
    const near = high * (away ? .12 : old.up && old.at >= 0 ? .05 : .5), s = near / high;
    camera.position.set(eyeX, high, back); camera.quaternion.copy(DOWN);
    camera.projectionMatrix.makePerspective((-mx / t + jx - eyeX) * s, ((W - mx) / t + jx - eyeX) * s,
      (my / t + jz + back) * s, ((my - H) / t + jz + back) * s, near, away ? 400 : eyeH - FLOOR + 6, camera.coordinateSystem);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    if (away) { // swing around the middle of the board: it stays where it is on screen
      turnQ.setFromEuler(euler.set(cam.tilt, cam.turn, 0, 'YXZ'));
      camera.position.applyQuaternion(turnQ).divideScalar(Math.max(1 + cam.close, .2)); camera.quaternion.premultiply(turnQ);
    }
    eye.copy(camera.position);
    U.uEye.value = away ? eye.length() : eyeH; U.uUnder.value.set(eye.x, eye.z);
    U.uVeil.value.set(cam.veil, cam.from * U.uEye.value, cam.to * U.uEye.value); U.uAir.value = cam.air;
  }
  // the wake of the pointer, and what a tap does to the water, on every screen but the race
  const hand = { x: 0, y: 0, moved: 0, near: false, tapAt: -9, tapX: 0, tapZ: 0 };
  function under(clientX, clientY) { // the point of the board below a point of the screen, however the camera hangs
    va.set(clientX / W * 2 - 1, 1 - clientY / H * 2, .5).unproject(camera).sub(eye);
    return va.multiplyScalar(-eye.y / Math.min(va.y, -1e-4)).add(eye);
  }
  function tap(e) {
    if (calm || !place || !POSES[place].swell) return;
    const { x, z } = under(e.clientX, e.clientY); hand.tapAt = time; hand.tapX = x; hand.tapZ = z;
    stirUp(x, z, .8); scare(x, z, 11, 3.5);
  }
  addEventListener('pointerdown', tap);
  const steer = e => { if (e.pointerType === 'mouse') { hand.moved += Math.hypot(e.clientX - hand.x, e.clientY - hand.y); hand.x = e.clientX; hand.y = e.clientY; hand.near = true; aimX = clamp(e.clientX / innerWidth * 2 - 1, -1, 1); aimZ = clamp(e.clientY / innerHeight * 2 - 1, -1, 1); } };
  addEventListener('pointermove', steer);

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

  // ---------- light that runs through the water ----------
  // One ring at a time: a countdown beat, a clear, a boom, the winner. pace: tiles per second, last: seconds until it is gone, wide: how thick, low: how much of it falls on open numbers.
  const ring = { at: -1, x: 0, z: 0, pace: 1, last: 1, power: 0 }, glowC = snowU.uPartyC.value;
  const setGlow = flag => { // the flag's colour as light: as bright for the darkest flag as for the others
    const f = FLAGS.find(f => f.id === flag); if (!f) return;
    glowC.set(f.color); glowC.multiplyScalar(1 / Math.max(glowC.r, glowC.g, glowC.b)).lerp(C.text, .12);
  };
  function sendRing(x, z, color, { pace = 17, last = 1.8, power = 1, wide = 1, low = 1 } = {}) {
    if (calmQuery.matches) return;
    Object.assign(ring, { at: time, x, z, pace, last, power }); U.uWaveC.value.copy(color); U.uWaveK.value.set(.5 / (wide * wide), low);
  }
  function drawRing() {
    const t = time - ring.at, k = ring.at < 0 ? 1 : t / ring.last;
    if (k >= 1 || calm) { ring.at = -1; U.uWave.value.w = 0; } else U.uWave.value.set(ring.x, ring.z, t * ring.pace, ring.power * (1 - k) * Math.min(1, t * 6));
  }
  // One beat: something heavy lands on the middle of the board. The stones that lie there answer with a low ripple, a quick one when it is a hard blow, so that the board is still again at once.
  const beat = { at: -9, power: 0, pace: 1 };
  function pulse(strength = 1) {
    const hard = clamp(+strength || 0, 0, 2), pace = 13 + 9 * hard; if (!hard || calmQuery.matches) return;
    Object.assign(beat, { at: time, power: hard, pace }); wake(1);
    if (ring.at < 0 || time - ring.at > .4 || ring.pace !== DEAL) sendRing(0, 0, U.uGlow.value, { pace, last: 1.1, power: .7 * Math.min(hard, 1.1), wide: 1.6, low: .1 }); // the ring on which a new board is dealt runs on
  }
  // The end of a dive: the water brakes us, and a ring runs out from where the first stones rise.
  function brake() {
    brakeAt = -9; if (!board || calm) return;
    const o = board.start[0] ?? 0; sendRing(X[o], Z[o], U.uGlow.value, { pace: DEAL, last: 1.1, power: 1, wide: 1.8, low: .3 });
    speed.close += .35; moving = true;
  }
  // wait: ms until the winner lands. Until then the light holds its breath, then everything answers at once.
  function celebrate({ flag, wait = 0 } = {}) { if (flag) setGlow(flag); const calm = calmQuery.matches, late = calm ? 0 : Math.max(0, +wait || 0) / 1000; rings = 3; ringAt = time + late; partyAt = calm ? -9 : ringAt; cheer(7 + late); }
  // plankton that wakes in the flag's colour and rises
  let cheerTo = -9, rings = 0, ringAt = 0, partyAt = -9; // partyAt: when the winner lands
  const cheer = s => { cheerTo = Math.max(cheerTo, time + s); };
  function drawCheer(dt) {
    U.uParty.value = clamp(U.uParty.value + dt * (calm || time >= cheerTo ? -.6 : time < partyAt ? -2.4 : 3.5), (time < cheerTo ? .25 : .6) * cam.light, 1); U.uFall.value += dt * U.uParty.value * .2;
    if (brakeAt > 0 && time >= brakeAt) brake();
    if (rings === 3 && time >= ringAt) { scare(0, 0, 18, 12); wake(1); }
    if (rings && time >= ringAt) { rings--; ringAt = time + .9; sendRing(0, 0, glowC, { pace: 12, last: 2.4, power: rings === 2 ? 1 + U.uStage.value : 1, wide: 2.6 }); hand.tapAt = time; hand.tapX = hand.tapZ = 0; } // and the stones jump with it
  }

  // ---------- events ----------
  function onEvent(ev, f) {
    if (!board) return;
    field = f; touched = true; beat.at = -9; // whoever plays has a still board
    if (moving && place === 'race') arrive(); // played before we were there: the picture has to agree with pick() at once
    switch (ev.type) {
      case 'open':
        if (!ev.cells.length) break;
        ringX = X[ev.from ?? ev.cells[0].i]; ringZ = Z[ev.from ?? ev.cells[0].i]; // a clear wave starts at the last tile opened
        stirUp(ringX, ringZ, Math.min(1, .45 + ev.cells.length * .03));
        for (const { i, d = 0 } of ev.cells) {
          from[i] = Y[i]; start[i] = time + (calm ? 0 : Math.min(d * .024, .42)); span[i] = board.nums[i] ? .26 : .65;
          loosen(i);
        }
        if (ev.cells.length > 9) { // a big one sends its light over the board and lets go of some air
          sendRing(ringX, ringZ, U.uGlow.value, { pace: 38, last: .6, power: Math.min(.7, .3 + ev.cells.length * .01), wide: 1.5, low: .12 });
          const holes = ev.cells.filter(c => !board.nums[c.i]);
          for (let n = 0; n < Math.min(12, 3 + holes.length / 4) && holes.length; n++) { const { i } = holes[Math.floor(chance(n, time) * holes.length)]; blow(X[i], Z[i], start[i] + .12 + n * .05); }
        } else for (let n = 0; n < 3; n++) blow(ringX, ringZ, time + .06 + n * .07);
        finish(ev.cells); if (!moving) scare(ringX, ringZ, 6 + ev.cells.length * .1, 3); wake(1.3); break;
      case 'flag':
        flagAt[ev.i] = time; if (f.flags[ev.i]) planted(ev.i); else if (!calm) rate[ev.i] += 7; // rid of the pole the stone comes up
        finish([ev]); wake(.9); break;
      case 'nope': nopeAt = time; nopeCell = ev.i; wake(.4); break;
      case 'clear': // big: main.js may ask for more at the end of a match
        waveAt = time; scare(ringX, ringZ, 14, 14); pace = Math.max(PACE, Math.hypot(Math.abs(ringX) + cols / 2, Math.abs(ringZ) + rows / 2) / 1.2); // over the largest board in the same time
        sendRing(ringX, ringZ, glowC, { pace, last: ev.big ? 2.4 : 1.9, power: ev.big ? 1.5 : 1.1, wide: ev.big ? 3 : 1.8 });
        for (let i = 0; i < cells; i++) if (!f.open[i] && !f.flags?.[i]) { flagAt[i] = time + (calm ? 0 : Math.hypot(X[i] - ringX, Z[i] - ringZ) / pace); planted(i); } // every mine that is left gets its flag as the wave comes by
        cheer(ev.big ? 5 : 2.2); if (ev.big) { rings = 2; ringAt = time + .9; } wake(2.2); break;
      case 'boom':
        boomAt = time; boomCell = ev.i ?? board.mines.indexOf(1); ringX = X[boomCell]; ringZ = Z[boomCell]; scare(ringX, ringZ, 26, 16); wake(1.6); // which mine got a rival is not known
        rush = Math.max(BLAST, Math.hypot(Math.abs(ringX) + cols / 2, Math.abs(ringZ) + rows / 2) / .55); // from a corner of a large board it has to be quicker to reach everybody in time
        sendRing(ringX, ringZ, C.shock, { pace: rush, last: .95, power: .9, wide: 1.2 }); ring.at += STUN;
        chips.mesh.count = calm ? 0 : CHIPS;
    }
  }

  // A stone that lets go tips towards the open side, or on with the wave, and what stays closed right beside it feels the knock.
  function loosen(i) {
    let x = (X[i] - ringX) * .3, z = (Z[i] - ringZ) * .3; const at = start[i] + (board.nums[i] ? fallTime(from[i] + SINK[board.nums[i]]) : .05);
    for (let q = 0; q < 9; q++) {
      const a = q % 3 - 1, b = Math.floor(q / 3) - 1, n = cellAt(colOf(i) + a, rowOf(i) + b); if (n < 0 || field.open[n]) continue;
      x -= a; z -= b;
      if (shook[n] < time || at < shook[n]) { shook[n] = at; shookX[n] = -a; shookZ[n] = -b; }
    }
    const l = Math.hypot(x, z); if (l < .01) { x = chance(i, 3) - .5; z = .5; }
    const k = 1 / (l || Math.hypot(x, z)); tipX[i] = x * k; tipZ[i] = z * k;
  }
  const planted = i => { shook[i] = flagAt[i] + HIT; shookX[i] = -1.4; shookZ[i] = 1.8; }; // the stone gives below the foot of the pole
  // where an opened stone is, t seconds after it let go. y: height, tip: how far it leans, size: as it looks from up here, deep: 0 to 1, how much of the way down is done
  const fell = { y: 0, tip: 0, size: 1, deep: 0 };
  function fall(i, t) {
    const num = board.nums[i], quick = (SLOW - PUSH) / PULL, a = Math.min(t, quick), y = from[i] - PUSH * t - PULL * (num ? t * t / 2 : a * a / 2 + (t - a) * quick);
    if (!num) { fell.y = y; fell.tip = 2.6 * t; fell.size = 1 - SHRINK * Math.min(t * 6, 1); fell.deep = Math.min(t * 5, 1); return; }
    const rest = -SINK[num], way = from[i] - rest, q = t - fallTime(way);
    if (q < 0) { const k = fell.deep = clamp((from[i] - y) / way, 0, 1); fell.y = y; fell.tip = TIP * Math.sin(k * 1.57); fell.size = 1 - SHRINK * k; return; }
    const calms = Math.exp(-24 * q); fell.deep = 1; fell.y = rest - .22 * calms * Math.sin(34 * q); fell.tip = TIP * Math.exp(-36 * q) * Math.cos(40 * q); fell.size = 1 - SHRINK * calms * Math.cos(16 * q);
  }
  const blow = (x, z, at) => { airX[airs] = x; airZ[airs] = z; airAt[airs] = at; airs = (airs + 1) % BUBBLES; };
  // A number whose mines are all flagged and that has nothing left to open is finished: one soft breath of light, once. Only looks at what the player sees.
  function finish(changed) {
    for (const { i } of changed) for (let q = 0; q < 9; q++) {
      const n = cellAt(colOf(i) + q % 3 - 1, rowOf(i) + Math.floor(q / 3) - 1); if (n < 0 || !field.open[n] || !board.nums[n]) continue;
      let shut = 0, flagged = 0;
      for (let p = 0; p < 9; p++) { const m = cellAt(colOf(n) + p % 3 - 1, rowOf(n) + Math.floor(p / 3) - 1); if (m >= 0 && !field.open[m]) { shut++; flagged += field.flags?.[m] ? 1 : 0; } }
      if (shut !== flagged || flagged !== board.nums[n]) breath[n] = -9; else if (breath[n] < 0) breath[n] = Math.max(time, start[n]) + .2 + .04 * Math.hypot(X[n] - X[i], Z[n] - Z[i]);
    }
  }

  function drawAir() {
    for (let n = 0; n < BUBBLES; n++) {
      const t = time - airAt[n], k = t / (1 + .5 * chance(n, 61)); if (k <= 0 || k >= 1 || calm || !extra) continue;
      marks.push(4, airX[n] + Math.sin(t * 5 + n) * .14 + (chance(n, 62) - .5) * .5, -1 + 5 * k, airZ[n] + Math.cos(t * 4 + n * 2) * .1 - k * .3, (.05 + .1 * chance(n, 63)) * (.7 + .5 * k), 0, .7 * Math.min(1, k * 6) * Math.min(1, (1 - k) * 4), U.uGlow.value);
    }
  }
  // calm, dark water behind the words in the middle of the screen, and the light above the board, which stumbles when a mine goes off
  const shade = new THREE.Color(); let gloom = 0, day = 1;
  function drawGloom(dt) {
    const since = time - boomAt, blown = boomAt >= 0, over = waveAt >= 0 && time - waveAt > .35, want = blown ? (calm || since > .34 ? .8 : 0) : over ? .4 : 0; // after a clear the numbers have gone quiet by themselves
    gloom = lerp(want, gloom, Math.exp(-dt * (want ? 9 : 5)));
    const l = insets?.left || 0, r = insets?.right || 0, t = insets?.top || 0, b = insets?.bottom || 0, w = (W - l - r) / 2 / tile, h = (H - t - b) / 2 / tile;
    if (cam.dark > .01) marks.push(3, panX, .3, panZ, w * 1.25, .6, cam.dark, U.uAbyss.value, h / w * 1.1);
    if (gloom > .01) marks.push(3, panX, .3, panZ, Math.min(w * 1.2, 9.5 * fit / tile), .15, gloom * (1 - cam.dark), shade.copy(U.uAbyss.value).lerp(U.uWater.value, .3), .55);
    const low = !blown ? 1 : calm ? .7 : 1 - clamp(since * 25, 0, 1) * (.3 + .4 * Math.exp(Math.min(0, STUN - since) * 5)) - .25 * dip(since, STUN + THUD);
    day = blown ? low : lerp(1, day, Math.exp(-dt * 4)); U.uSun.value.copy(SUN).multiplyScalar(day);
  }

  // ---------- one frame of the board ----------
  // straight up, or as the swell leans it: position, width, height
  const crackC = new THREE.Color(); let leanX = 0, leanZ = 0;
  function stand({ M, F }, k, x, y, z, s, sy, fade) {
    const o = k * 16;
    M[o] = M[o + 10] = s; M[o + 5] = sy; M[o + 1] = leanX * s; M[o + 4] = -leanX * sy; M[o + 6] = -leanZ * sy; M[o + 9] = leanZ * s; M[o + 2] = M[o + 8] = 0;
    M[o + 12] = x; M[o + 13] = y; M[o + 14] = z; M[o + 15] = 1; F[k] = fade;
  }
  const hide = (set, k) => stand(set, k, 0, 0, 0, 0, 0, 1);
  // the same, turned by an angle around a level axis: the side towards x, z (a direction of length 1) goes down
  function roll({ M, F }, k, x, y, z, s, dx, dz, angle, fade) {
    const o = k * 16, c = Math.cos(angle), n = Math.sin(angle) * s, u = (1 - c) * s;
    M[o] = c * s + u * dz * dz; M[o + 1] = -n * dx; M[o + 2] = M[o + 8] = -u * dx * dz; M[o + 4] = n * dx; M[o + 5] = c * s; M[o + 6] = n * dz; M[o + 9] = -n * dz; M[o + 10] = c * s + u * dx * dx;
    M[o + 3] = M[o + 7] = M[o + 11] = 0; M[o + 12] = x; M[o + 13] = y; M[o + 14] = z; M[o + 15] = 1; F[k] = fade;
  }
  function tint({ K }, k, r, g, b) { K[k * 3] = r; K[k * 3 + 1] = g; K[k * 3 + 2] = b; }
  const sent = (set) => { set.mesh.instanceMatrix.needsUpdate = set.mesh.instanceColor.needsUpdate = set.mesh.geometry.attributes.aFade.needsUpdate = true; };

  // thrown outward by the blast, then dragged down by the water. Leaves the pose in m4.
  function thrown(i, y0, seed, weight) {
    const dx = X[i] - ringX, dz = Z[i] - ringZ, r = Math.hypot(dx, dz) || .01;
    const t = Math.max(0, time - boomAt - STUN - r / rush), push = weight * 7.5 / (1.5 + r * .42), a = chance(i, seed) * 6.283, late = Math.max(0, t - .2);
    const go = 1 - Math.exp(-3.4 * t), suck = t && .17 * Math.exp(-(((t - THUD) / .13) ** 2)), away = push * (go - suck) * (.7 + .6 * chance(i, seed + 1));
    const up = go * weight * 15 * Math.exp(-r * .32) * chance(i, seed + 5);
    const ux = dx / r * .85 + Math.cos(a) * .3, uz = dz / r * .85 + Math.sin(a) * .3;
    va.set(X[i] + ux * away, y0 + up + go * push * (.6 + 1.1 * chance(i, seed + 2)) - 7.5 * late * late, Z[i] + uz * away);
    quat.setFromAxisAngle(axis.set(uz + .001, (chance(i, seed + 3) - .5) * .8, -ux).normalize(), go * push * (.3 + .5 * chance(i, seed + 4)) + t * .5 * weight);
    return m4.compose(va, quat, vb.set(1, 1, 1));
  }

  function drawFlagAt(i, n, y, posed, fade) {
    // planted: the pole comes down on the stone and quivers, the cloth cracks open and settles, silt puffs up. Pulled out: a jerk, and away along the pole, the cloth behind.
    const t = time - flagAt[i], own = field.flags?.[i], up = own || waveAt >= 0, hit = t - HIT;
    if (!own && (up ? t < 0 : calm || t > .17)) return n;
    const foot = -.23, sole = .31; // where the cloth hangs on the pole, where the pole stands on the stone
    let g = FLAG, cloth = 1, sway = 0, whip = 0;
    if (posed) { m4.toArray(poles.M, n * 16); poles.F[n] = fade; }
    else { // nudged against the perspective, so it never leans over a neighbour's digit
      let z = Z[i] - (Z[i] - eyeH * look.lean) / eyeH * .5 + .04;
      if (!calm && !up) {
        const pull = clamp(t / .17, 0, 1); sway = .45 * Math.sin(Math.min(t / .05, 1) * 1.57) * (1 - pull); cloth = 1 - .7 * clamp(t / .07, 0, 1); whip = .9 * clamp(t / .05, 0, 1);
        y += 1.4 * pull * pull; z -= .55 * pull * pull; g *= 1 - clamp(t / .17 * 3 - 2, 0, 1) ** 2;
      } else if (!calm && hit < 0) { const k = (t / HIT) ** 2; y += 1.7 * (1 - k); g *= 1.4 - .4 * k; cloth = .12; whip = -.8; }
      else if (!calm && hit < .6) { sway = .36 * Math.exp(-22 * hit) * Math.sin(48 * hit); cloth = 1 - .88 * Math.exp(-26 * hit) * Math.cos(26 * hit); whip = -.8 * Math.exp(-18 * hit) * Math.cos(28 * hit); }
      if (waveAt >= 0 && !calm) { // bows to the wave of a clear and swings back
        const dx = X[i] - ringX, dz = Z[i] - ringZ, d = Math.hypot(dx, dz) || 1, s = Math.max(0, time - waveAt - d / pace), bow = .9 * Math.exp(-5 * s) * Math.sin(10 * s) / d;
        leanX -= dx * bow; leanZ -= dz * bow;
      }
      stand(poles, n, X[i] - X[i] / eyeH * .5, y, z, g, g, calm ? fade : 0);
      const puff = calm || !extra || !own && up ? 1 : (t - (up ? HIT : .02)) / .5; // silt from under the foot
      if (puff > 0 && puff < 1) for (let q = 0; q < 4; q++) { const a = q * 1.7 + i, d = .1 + .34 * out3(puff); marks.push(3, X[i] - .24 + Math.cos(a) * d, .1, Z[i] + .3 + Math.sin(a) * d * .7, .1 + .22 * out3(puff), .3, (up ? .6 : .4) * (1 - puff) ** 1.5, C.dust); }
    }
    for (let j = n * 16; j < n * 16 + 16; j++) cloths.M[j] = poles.M[j];
    flagCell[n] = i;
    if (!posed) { // the top of the pole sways about its foot, the free end of the cloth whips up and down the screen
      const o = n * 16; for (const { M } of FLAGPOLE) { M[o + 8] -= sway * g; M[o + 12] += sway * g * sole; }
      const M = cloths.M; M[o] *= cloth; M[o + 1] *= cloth; M[o + 2] = whip * g * cloth; M[o + 12] += foot * g * (1 - cloth); M[o + 14] -= foot * whip * g * cloth;
    }
    cloths.F[n] = poles.F[n];
    return n + 1;
  }

  function drawCells(dt, hover, press) {
    const blown = boomAt >= 0, since = time - boomAt, fadeOut = blown && calm ? clamp(since / .5, 0, 1) : 0;
    const waved = waveAt >= 0 ? (time - waveAt) * pace : -1;
    const asks = press >= 0 && field.open[press] ? press : -1, askC = colOf(asks), askR = rowOf(asks); // a pressed number dips the tiles it touches
    const swell = calm ? 0 : cam.swell, cool = Math.exp(-dt * 1.4), tapped = time - hand.tapAt, push = clamp(hand.moved / tile * .5, 0, 1) + (hand.near ? .3 : 0);
    if (swell > .01 && hand.near) under(hand.x, hand.y);
    const handX = va.x, handZ = va.z; hand.moved *= Math.exp(-dt * 6);
    crackC.copy(U.uGlow.value).lerp(U.uGlint.value, .4);
    // one spring for hover, press and the crest of a wave, solved exactly: it goes 6 % too far, once
    const sd = 24, sc = 21.4, se = Math.exp(-sc * dt), sn = Math.sin(sd * dt) / sd, co = Math.cos(sd * dt), s00 = se * (co + sc * sn), s01 = se * sn, s10 = -se * sn * (sd * sd + sc * sc), s11 = se * (co - sc * sn);
    const beaten = !calm && time - beat.at < 1.2 ? (time - beat.at) * beat.pace : -1, thump = beat.power * .3 * Math.exp(-2.2 * (time - beat.at));
    let flags = 0;
    for (let i = 0; i < cells; i++) {
      const open = field.open[i], num = board.nums[i], k = clamp((time - start[i]) / span[i], 0, 1), waiting = open && time < start[i];
      const asked = asks >= 0 && !open && Math.abs(colOf(i) - askC) < 2 && Math.abs(rowOf(i) - askR) < 2;
      const t = time - start[i], ahead = waiting && !calm ? clamp(1 + t / .13, 0, 1) : 0, falls = open && !waiting && !calm && k < 1 && from[i] > -5 && from[i] > topOf(i); // ahead: the crest of the wave comes by
      const want = blown ? 0 : ahead ? .3 * smooth(ahead) : asked ? -.12 : i === press ? (open ? 0 : -.14) : i === hover && !open ? .1 : 0;
      if (want || lift[i] || rate[i]) {
        const x = lift[i] - want, v = rate[i]; lift[i] = want + x * s00 + v * s01; rate[i] = x * s10 + v * s11;
        if (!want && Math.abs(lift[i]) + Math.abs(rate[i]) < 1e-4) lift[i] = rate[i] = 0;
      }
      if (falls) fall(i, t);
      let y = calm ? topOf(i) : waiting ? from[i] : from[i] < -5 || open && num && !falls ? lerp(from[i], topOf(i), back(k)) : falls ? fell.y : topOf(i);
      if (open && !num && (calm || k >= 1)) y = -20;
      let x = X[i];
      const nope = nopeAt >= 0 && i === nopeCell ? Math.max(0, 1 - (time - nopeAt) / .3) : 0;
      let done = 0; // 1 once the wave of a clear has gone by: the numbers go quiet, the stones on the mines keep some of its light
      if (waved >= 0) {
        const w = Math.hypot(X[i] - ringX, Z[i] - ringZ) - waved; done = calm ? clamp((time - waveAt) * 2, 0, 1) : clamp(-w / 7, 0, 1);
        if (!calm) { y += .3 * Math.exp(-w * w * .6); if (!open && done > 0 && done < 1) marks.push(7, x, .03, Z[i], .64, chance(i, 41), .9 * (1 - done), glowC); }
      }
      if (!calm) x += Math.sin((time - nopeAt) * 55) * .09 * nope;
      const crack = calm || blown || !open || from[i] < -5 || t > .2 ? 0 : t < 0 ? Math.max(0, 1 + t / .05) : Math.exp(-20 * t), sigh = calm ? 0 : Math.sin(Math.PI * clamp((time - breath[i]) / .75, 0, 1)) * (breath[i] > 0 ? 1 : 0);
      Y[i] = y; y += lift[i];
      if (crack > .03 && extra) marks.push(7, x, .03, Z[i], .64, chance(i, 41), .5 * crack, crackC);
      let crest = 0;
      if (swell > .001) {
        const a = X[i] * .42 + Z[i] * .2 - time * 1.05, b = Z[i] * .47 - X[i] * .15 - time * .7;
        crest = swell * (.22 * Math.sin(a) + .16 * Math.sin(b)); y += crest; leanX = swell * (.13 * Math.cos(a) - .03 * Math.cos(b)); leanZ = swell * (.06 * Math.cos(a) + .1 * Math.cos(b));
        if (hand.near) trail[i] = Math.max(trail[i], push * Math.exp(-((X[i] - handX) ** 2 + (Z[i] - handZ) ** 2) * .35));
        if (tapped < 2.5) { const w = Math.hypot(X[i] - hand.tapX, Z[i] - hand.tapZ) - tapped * 11, p = Math.exp(-w * w * .5 - tapped * 1.5); y += .5 * p * swell; trail[i] = Math.max(trail[i], p); }
        y += .4 * swell * Math.max(trail[i], 0);
      } else leanX = leanZ = 0;
      let size = 1 + .28 * lift[i];
      const knock = calm || open ? 0 : time - shook[i];
      if (knock > 0 && knock < .3) { const q = Math.exp(-15 * knock) * Math.sin(30 * knock), hard = Math.max(Math.abs(shookX[i]), Math.abs(shookZ[i])); y -= .16 * hard * q; size -= .05 * hard * q; leanX -= shookX[i] * .1 * q; leanZ -= shookZ[i] * .1 * q; }
      if (beaten >= 0 && !blown && !(from[i] < -5 && k < 1)) {
        const d = Math.hypot(X[i], Z[i]) || 1, w = d - beaten, q = thump * Math.exp(-w * w * .35) * (open ? .5 : 1); if (q > .001) { y += q; size += .3 * q; leanX -= X[i] / d * w * q * .7; leanZ -= Z[i] / d * w * q * .7; }
      }
      trail[i] *= cool;
      tops[(rowOf(i) + 1) * SIDE + colOf(i) + 1] = open && !num ? Math.max(y, -20) : y;

      if (from[i] < -5 && time < start[i] && !calm) { hide(tiles, i); hide(tiles, MAX + i); hide(ledges, i); hide(digits, i); continue; } // still down there
      const s = (from[i] < -5 && !calm ? Math.min(k * 4, 1) : 1) * (falls ? fell.size : size);
      const falling = falls && !blown && num && fell.deep < 1, asLedge = open && num && !waiting, asTile = !open || waiting || falling || (!num && k < 1 && !calm); // it falls as the stone it was and is a ledge from the knock on
      const glow = (1 + (chance(i, 9) - .5) * .1) * (i === hover ? (open ? 1.25 : 1.75) : 1) * (1 + crest * .7) * (1 + .22 * sigh) * (i === press && !open ? .82 : asked ? 1.35 : 1) * (1 + nope * .5) * (open && !calm && t < .4 && from[i] > -5 ? 1 + .7 * (waiting ? ahead * ahead : Math.exp(-(num ? 26 : 9) * t)) : 1); // the wave lights it up before it lets go
      const wet = swell * trail[i], safe = open ? 0 : .5 * done; tint(tiles, i, glow * (1 + (wet > 0 ? .5 : .8) * wet) * (1 + glowC.r * safe), glow * (1 + (wet > 0 ? 1.5 : .8) * wet) * (1 + glowC.g * safe), glow * (1 + (wet > 0 ? 1.7 : .8) * wet) * (1 + glowC.b * safe)); tint(tiles, MAX + i, 1, 1, 1);

      if (blown && !calm) {
        if (i === boomCell) { // swells, glows, and is gone
          const s = since < STUN ? 1 + .3 * since / STUN : 0; stand(tiles, i, x, y + .1, Z[i], s, s, 0); tint(tiles, i, 3, 2.4, 1.8);
        } else if (asTile && !(open && !num)) {
          thrown(i, y, 20, 1).toArray(tiles.M, i * 16); tiles.F[i] = clamp(since * 1.7 - 1.35, 0, 1);
          flags = drawFlagAt(i, flags, y, true, tiles.F[i]);
        } else hide(tiles, i);
        hide(tiles, MAX + i);
        if (asLedge) {
          const f = clamp(since * 1.7 - 1.2, 0, 1);
          thrown(i, y, 40, .6).toArray(ledges.M, i * 16); ledges.F[i] = f;
          m4.toArray(digits.M, i * 16); ink.array[i * 2 + 1] = Math.min(ink.array[i * 2 + 1], clamp(1 - since * 3, 0, 1));
        }
        continue;
      }
      if (falls) {
        roll(tiles, i, x, y, Z[i], s, tipX[i], tipZ[i], fell.tip, num ? fell.deep ** 3 - 1 : -1); leanX = -tipX[i] * fell.tip; leanZ = -tipZ[i] * fell.tip;
        if (num && fell.deep === 1 && extra) marks.push(7, x, y, Z[i], .63, chance(i, 42), .45 * Math.exp(20 * (fallTime(from[i] - topOf(i)) - t)), C.dust); // the knock
        if (falling) { const g = 1 - fell.deep * (1 - .335 * (2.35 + topOf(i))); for (let q = i * 3; q < i * 3 + 3; q++) tiles.K[q] *= g; } // ends in the colour of the ledge that takes over
        else if (num) hide(tiles, i);
        if (!num) hide(tiles, MAX + i);
      } else if (asTile) {
        stand(tiles, i, x, y, Z[i], s, s, fadeOut);
        if (open && !waiting) hide(tiles, MAX + i); else stand(tiles, MAX + i, x, y - .35, Z[i], s, s * (BASE - .35) / .55, fadeOut);
        if (!open) flags = drawFlagAt(i, flags, y, false, clamp(fadeOut * 4, 0, 1));
      } else hide(tiles, i);
      if (asLedge) {
        const d = -topOf(i), fresh = calm ? 1 : clamp(t / .03 - .6, 0, 1), sits = falls ? fell.deep : 1, g = glow * (2.35 - d) * (1 + .7 * Math.max(wet, 0)) * (1 - .4 * done); // shallow ledges catch more light
        if (falling) hide(ledges, i); else stand(ledges, i, x, y, Z[i], s, s, fadeOut); tint(ledges, i, g, g, g);
        stand(tiles, MAX + i, x, y - (falling ? .35 : .02), Z[i], s, s * (BASE - d - .02) / .55, fadeOut);
        // a taller neighbour hides part of the ledge: the digit moves to the middle of the rest
        const q = d / eyeH * .5, c = colOf(i), r = rowOf(i), dx = X[i] * q, dz = (Z[i] - eyeH * look.lean) * q, ease = k < 1 ? 1 : 1 - Math.exp(-dt * 14);
        inkX[i] += (dx * hides(cellAt(c - Math.sign(dx), r), d) - inkX[i]) * ease; inkZ[i] += (dz * hides(cellAt(c, r - Math.sign(dz)), d) - inkZ[i]) * ease;
        const pop = (falls ? (1 + s) / 2 : s) * (1 + .06 * sigh), ix = inkX[i] * sits, iz = inkZ[i] * sits; stand(digits, i, x + ix, y + .015 + ix * leanX + iz * leanZ, Z[i] + iz, pop, pop, 0); // on the ledge, however it leans
        const risen = from[i] < -5 ? clamp(k * 3 - 2, 0, 1) : fresh;
        ink.array[i * 2] = num - 1; ink.array[i * 2 + 1] = risen * (1 - fadeOut) * (1 - .62 * done); const hue = INK[num], pale = .45 * sigh; tint(digits, i, lerp(hue.r, 1, pale), lerp(hue.g, 1, pale), lerp(hue.b, 1, pale));
      } else { hide(ledges, i); hide(digits, i); if (!asTile) hide(tiles, MAX + i); }
    }
    poles.mesh.count = cloths.mesh.count = flags; leanX = leanZ = 0;
    for (let i = cells; i < MAX; i++) { hide(tiles, i); hide(tiles, MAX + i); hide(ledges, i); hide(digits, i); }
    if (blown) drawBlast(since);
    ink.needsUpdate = topsTex.needsUpdate = true;
    sent(tiles); sent(ledges); sent(digits); sent(poles); sent(cloths);
  }

  // a hot splinter: stretched along its way while it is fast, stone again when it has slowed down
  function fling(k, x, z, t, reach, size) {
    const a = chance(k, 1) * 6.283, fast = Math.exp(-5 * t), far = reach * (.25 + .75 * chance(k, 2)) * (1 - fast), s = t > 0 ? size * (.5 + chance(k, 3)) * clamp(1.7 - t * 1.7, 0, 1) : 0;
    axis.set(Math.cos(a), .3 + 1.2 * chance(k, 4), Math.sin(a)).normalize();
    va.set(x + axis.x * far, .4 + axis.y * far - 5 * t * t, z + axis.z * far);
    m4.compose(va, quat.setFromUnitVectors(AHEAD, axis), vb.set(s * .5, s * .5, s * (1 + 5 * fast))).toArray(chips.M, k * 16);
    const h = clamp(fast * 1.6, 0, 1), c = shade.copy(C.chip).lerp(C.mine, Math.min(1, h * 2)).lerp(C.hot, Math.max(0, h * 2 - 1)), g = 1 + 1.8 * h;
    tint(chips, k, c.r * g, c.g * g, c.b * g);
  }

  // the stone that lay on the mine, in pieces: the big ones fly high and slow, still glowing on the way up
  function shatter(bang, fade) {
    const rock = U.uStone.value;
    for (let k = 0; k < 3; k++) for (let j = 0; j < SHARDS; j++) {
      const q = k * SHARDS + j, a = q * 2.4 + chance(q, 11), t = Math.max(bang, 0), go = 1 - Math.exp(-3 * t), late = Math.max(0, t - .25), near = .12 + .26 * chance(q, 12), far = near + (1.8 + 5.5 * chance(q, 13)) * go;
      va.set(ringX + Math.cos(a) * far, go * (4 + 10 * chance(q, 14)) - 8 * late * late, ringZ + Math.sin(a) * far);
      quat.setFromAxisAngle(axis.set(Math.sin(a), chance(q, 15) - .5, -Math.cos(a)).normalize(), go * (3 + 5 * chance(q, 16)) + t);
      const z = bang > 0 ? 1.4 + 1.1 * chance(q, 17) : 0, h = Math.exp(-3.2 * t);
      m4.compose(va, quat, vb.set(z, z, z)).toArray(shards[k].M, j * 16); shards[k].F[j] = fade; tint(shards[k], j, rock.r * (1 + 5 * h), rock.g * (1 + 2.2 * h), rock.b * (1 + .9 * h));
    }
    for (const set of shards) sent(set);
  }

  function drawBlast(since) {
    const bang = since - STUN; let n = 0;
    if (!calm) shatter(bang, clamp(since * 1.7 - 1.35, 0, 1));
    if (!calm) for (let k = 0; k < SPARKS; k++) fling(k, ringX, ringZ, bang, 11, .3);
    for (let i = 0; i < cells; i++) if (board.mines[i]) {
      const hit = i === boomCell;
      if (calm) stand(mines, n, X[i], .2, Z[i], 1, 1, Math.max(1 - since * 6, clamp(since * 2 - 1, 0, 1)));
      else {
        // the pressure lays the others bare, then they go off too: a chain that runs outwards
        const wait = Math.hypot(X[i] - ringX, Z[i] - ringZ) / rush + .04, t = hit ? since : bang - wait, pop = hit ? bang : t - CHAIN - .32 * chance(i, 71);
        const s = hit ? 1.5 * clamp(since / STUN, 0, 1) : t > 0 ? back(clamp(t / .14, 0, 1)) * (1 + .35 * clamp(1 + pop * 9, 0, 1)) : 0, g = hit ? 2.4 : 1 + 2.2 * clamp(1 + pop * 9, 0, 1);
        stand(mines, n, X[i], .3, Z[i], pop > 0 ? 0 : s, pop > 0 ? 0 : s, 0); tint(mines, n, g, g * .85, g * .7);
        for (let j = 0; j < SPLINTERS; j++) fling(SPARKS + n * SPLINTERS + j, X[i], Z[i], hit ? 0 : pop, 4, .22);
        if (!hit) {
          if (pop > 0 && pop < .55 && (extra || i & 1)) { // a slow phone gets half of the fires
            if (pop < .12) marks.push(3, X[i], .3, Z[i], 1.7, .5, .6 * (1 - pop / .12), C.mine);
            marks.push(5, X[i], .3, Z[i], .5 + 1.2 * out3(clamp(pop / .3, 0, 1)), 1 + i % 23 + pop / .56, 1, C.mine);
          }
        }
      }
      if (calm) tint(mines, n, 1, 1, 1);
      n++;
    }
    mines.mesh.count = n; sent(mines);
    if (calm) return;
    chips.mesh.count = SPARKS + n * SPLINTERS; sent(chips);
  }

  // what the blast does to the water: a flash, the fire, the pressure front, then silt and gas
  function drawFire(since) {
    const bang = since - STUN;
    if (bang < 0) return marks.push(3, ringX, .3, ringZ, 1 + 2 * since / STUN, 1, .9, C.text);
    const go = 1 - Math.exp(-2.6 * bang), thin = clamp(bang * 5, 0, 1) * clamp(2.6 - since * 1.6, 0, 1);
    for (let i = 0; i < 9 * extra; i++) { // silt hangs in the water where it happened
      const a = i * 2.4 + chance(i, 51), d = (.4 + 3.4 * chance(i, 52)) * go;
      marks.push(3, ringX + Math.cos(a) * d, .3, ringZ + Math.sin(a) * d, .7 + (1.6 + 1.6 * chance(i, 53)) * go, 0, .34 * thin, C.silt);
    }
    if (bang < 1) marks.push(5, ringX, .3, ringZ, 1.2 + 4.6 * out3(clamp(bang / .5, 0, 1)), bang, 1, C.mine);
    marks.push(3, ringX, .3, ringZ, 7.5, .2, .55 * Math.exp(-bang * 13), shade.copy(C.text).lerp(C.hot, .4));
    for (const [at, pace, much] of [[0, rush, .6], [THUD, 18, .3]]) {
      const t = bang - at; if (t > 0) marks.push(6, ringX, .3, ringZ, .5 + t * pace, .72, much * Math.max(0, 1 - t / .6), C.text);
    }
    for (let i = 0; i < 14 * extra; i++) { // the gas that is left goes up
      const k = (bang - THUD * (.5 + .7 * chance(i, 81))) / (.5 + .4 * chance(i, 82)); if (k <= 0 || k >= 1) continue;
      const a = i * 2.4, d = (.4 + 2.6 * chance(i, 83)) * (.5 + k);
      marks.push(4, ringX + Math.cos(a) * d + Math.sin(k * 9 + i) * .15, .5 + 6 * k, ringZ + Math.sin(a) * d - k * 1.4, (.12 + .3 * chance(i, 84)) * (.6 + .6 * k), 0, .8 * Math.min(1, k * 6) * Math.min(1, (1 - k) * 4), U.uGlow.value);
    }
  }

  // ---------- the slow life below ----------
  let waited = 0, brakeAt = -9; // waited: how long the new board was held back for the old one, brakeAt: when a dive ends
  let depth = 1, shown = 1, cameAt = 0, diveAt = -1, diving = false, swapped = true, hoist = 0, flowing = 0, drift = 0, roseAt = -9, stirs = 0, lines = 1;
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
  function holdBoard() { // there is time during a countdown: the board is dealt out in one slow wave from the opening
    roseAt = -9; for (let i = 0; i < cells; i++) if (start[i] > -9) { start[i] = time + waited + (start[i] - time - waited) * 3.4; span[i] = .56; }
    letGo(HOLD - waited); wake(HOLD + 1.6); brakeAt = time + HOLD;
    if (time - old.at < .05) { old.up = true; old.last = PART * 1.6 + .1 + RISE; for (let i = 0; i < old.n; i++) oldAt[i] *= 1.6; }
  }
  function letGo(wait) { // the new board waits for the old one
    for (let i = 0; i < cells; i++) if (start[i] > -9) start[i] += wait;
    waited += wait; wake(wait + 1.2);
  }
  // The board that was here, taken apart: a wave from where I pressed, or from the last tile opened, lets go of one stone after the other, each with its column, number and flag.
  // They tumble into the dark, or, when we are the ones who fall, they stay behind: up past the eye, and round it.
  const RISE = .95, old = { at: -9, last: 0, up: false, n: 0, cols: 0, rows: 0 }, oldX = f32(), oldY = f32(), oldZ = f32(), oldAt = f32(), way0 = new Float32Array(MAX * 13);
  const olds = [tiles, ledges, digits, poles, cloths].map((of, n) => {
    const size = n ? MAX : MAX * 2, set = many('Old' + of.mesh.name, of.mesh.geometry, of.mesh.material, size, of.mesh.renderOrder); set.mesh.visible = false;
    return { ...set, of, stood: new Float32Array(size * 16), hue: new Float32Array(size * 3), cell: new Int16Array(size), ink: set.mesh.geometry.attributes.aInk, dark: new Float32Array(size) };
  });
  function partWith() {
    if (time - old.at < PART + .1) return; // the last one is still leaving, and this one has not come up yet
    const tapped = time - hand.tapAt < 1, ox = tapped ? hand.tapX : ringX, oz = tapped ? hand.tapZ : ringZ; let near = 1e9, far = 0;
    for (let i = 0; i < cells; i++) { oldX[i] = X[i]; oldY[i] = Math.max(Y[i], -BASE); oldZ[i] = Z[i]; const d = oldAt[i] = Math.hypot(X[i] - ox, Z[i] - oz); near = Math.min(near, d); far = Math.max(far, d); }
    for (let i = 0; i < cells; i++) oldAt[i] = PART * (oldAt[i] - near) / (far - near || 1) + .05 * chance(i, 6);
    Object.assign(old, { at: time, last: PART + .75, up: false, n: cells, cols, rows });
    for (const set of olds) {
      const { of, stood, hue, cell, dark } = set, many = of === poles || of === cloths ? of.mesh.count : of === tiles ? MAX * 2 : MAX; let n = 0;
      for (let k = 0; k < many; k++) {
        const i = of === poles || of === cloths ? flagCell[k] : k % MAX; if (i >= cells || !of.M[k * 16] && !of.M[k * 16 + 5]) continue;
        for (let j = 0; j < 16; j++) stood[n * 16 + j] = of.M[k * 16 + j];
        for (let j = 0; j < 3; j++) hue[n * 3 + j] = of.K[k * 3 + j];
        cell[n] = i; set.F[n] = of === tiles && k < MAX ? -1 : 0; if (set.ink) { set.ink.array[n * 2] = ink.array[k * 2]; dark[n] = ink.array[k * 2 + 1]; }
        n++;
      }
      set.mesh.count = n; set.mesh.visible = n > 0;
    }
  }
  function drawOld() {
    if (old.at < 0) return;
    const t = time - old.at, same = old.cols === cols && old.rows === rows;
    if (calm || t > old.last) { old.at = -9; for (const { mesh } of olds) mesh.visible = false; return; }
    for (let i = 0; i < old.n; i++) { // how each stone has turned (0 to 8, by columns), where it is (9 to 11), how much light the wave leaves on it (12)
      const q = t - oldAt[i], x = oldX[i] - eye.x, z = oldZ[i] - eye.z, r = Math.hypot(x, z) || 1, a = chance(i, 7) * 6.283, o = i * 13; let y = 0, out = 0, turn = 0, s = 1;
      const lit = q < 0 ? clamp(1 + q / .1, 0, 1) : Math.exp(-5 * q);
      if (q < 0) y = .3 * smooth(lit);
      else if (old.up) { const k = Math.min(q / RISE, 1); y = .3 + 1.02 * k * k * eye.y; out = Math.max(0, 6 - r) * k * k; turn = 1.1 * q * (.5 + chance(i, 8)); s = 1 - .4 * k * k; }
      else { const quick = .2, b = Math.min(q, quick); y = .3 - PULL * .6 * (b * b / 2 + (q - b) * quick); turn = 3 * q * (.4 + chance(i, 8)); }
      const ax = Math.cos(a), az = Math.sin(a), c = Math.cos(turn) * s, n = Math.sin(turn) * s, u = s - c;
      way0[o] = c + u * az * az; way0[o + 1] = -n * ax; way0[o + 2] = way0[o + 6] = -u * ax * az; way0[o + 3] = n * ax; way0[o + 4] = c; way0[o + 5] = n * az; way0[o + 7] = -n * az; way0[o + 8] = c + u * ax * ax;
      way0[o + 9] = oldX[i] + x / r * out; way0[o + 10] = oldY[i] + y; way0[o + 11] = oldZ[i] + z / r * out; way0[o + 12] = lit;
      if (same) { const e = Math.round(oldZ[i] + (rows - 1) / 2 + 1) * SIDE + Math.round(oldX[i] + (cols - 1) / 2) + 1, h = oldY[i] + y; if (h < .5 && h > tops[e]) tops[e] = h; } // they still throw their shadows
    }
    for (const { mesh, M, K, F, stood, hue, cell, ink, dark } of olds) {
      for (let k = 0; k < mesh.count; k++) {
        const i = cell[k], o = i * 13, m = k * 16, w = way0, x = stood[m + 12] - oldX[i], y = stood[m + 13] - oldY[i], z = stood[m + 14] - oldZ[i], up = clamp((w[o + 10] / eye.y - .1) * 2, 0, 1), g = 1 + .7 * w[o + 12];
        for (let c = 0; c < 12; c += 4) { const a = stood[m + c], b = stood[m + c + 1], d = stood[m + c + 2]; M[m + c] = w[o] * a + w[o + 3] * b + w[o + 6] * d; M[m + c + 1] = w[o + 1] * a + w[o + 4] * b + w[o + 7] * d; M[m + c + 2] = w[o + 2] * a + w[o + 5] * b + w[o + 8] * d; }
        M[m + 12] = w[o + 9] + w[o] * x + w[o + 3] * y + w[o + 6] * z; M[m + 13] = w[o + 10] + w[o + 1] * x + w[o + 4] * y + w[o + 7] * z; M[m + 14] = w[o + 11] + w[o + 2] * x + w[o + 5] * y + w[o + 8] * z; M[m + 15] = 1;
        tint({ K }, k, hue[k * 3] * g, hue[k * 3 + 1] * g, hue[k * 3 + 2] * g);
        if (up > 0) F[k] = up * .9; // what comes near the eye takes the colour of the water
        if (ink) ink.array[k * 2 + 1] = dark[k] * (1 - up);
      }
      sent({ mesh }); if (ink) ink.needsUpdate = true;
    }
    topsTex.needsUpdate = true;
  }
  function changeDepth(dt) {
    U.uRush.value = 0;
    const weave = WEAVE[depth], same = weave.every((v, n) => v === U.uWeave.value.getComponent(n)); // the old lines leave the stone before the new ones come
    lines = clamp(lines + dt * (same ? 2.5 : -2.5), 0, 1); if (!lines) { U.uWeave.value.fromArray(weave); U.uCut.value = cutOf(depth); }
    U.uNet.value = lines * U.uRich.value;
    if (diveAt < 0) return;
    const k = clamp((time - diveAt) / (diving ? DIVE : FADE), 0, 1), blend = smooth(k), to = depths[depth];
    for (let n = 0; n < KEYS.length; n++) {
      const u = U[KEYS[n]];
      if (to[n].isColor) u.value.lerpColors(was[n], to[n], blend); else u.value = lerp(was[n], to[n], blend);
    }
    const turn = diving ? HOLD / DIVE : .5;
    if (k >= turn && !swapped) { for (const m of seas[shown]) m.visible = false; shown = depth; cameAt = diveAt; swapped = true; if (rare !== rares[depth]) leave(); }
    const half = k < turn ? k / turn : (1 - k) / (1 - turn); // the old ones are gone before the new ones come up out of the dark
    U.uAway.value = smooth(half); hoist = 0;
    if (diving) { // the old shapes rise past us, faster and faster, until the water brakes us and the new ones come to rest below
      const t = time - diveAt; hoist = k < turn ? 34 * half * half : -13 * half ** 3; if (k < turn) U.uAway.value = smooth(clamp(half * 2 - 1, 0, 1));
      U.uRush.value = smooth(clamp(t / .5, 0, 1)) * (1 - smooth(clamp((t - HOLD) / .7, 0, 1))); U.uFall.value += dt * U.uRush.value * 1.6;
    }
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
        m.visible = wide || !life.wide;
        m.position.set(at[0] * sx * reach, at[2] + Math.sin(t * .23 + at[0]) * .4, at[1] * sz * reach);
        m.rotation.set(Math.sin(t * .19) * .05, at[3] + Math.sin(t * .11 + at[1]) * .06 + (shown === 1 ? 0 : quarter), 0); m.scale.setScalar(at[4] * big);
      } else {
        const beat = life.beat ? Math.sin(t * life.beat + salt) : 0, lap = (t + (life.head || 0) + beat * .12) / life.lap, n = Math.floor(lap), k = (lap - n) * 1.7 - .1, dir = n % 2 ? -1 : 1;
        const go = (k * 2 - 1) * (Math.max(sx, sz) + life.far) * 1.35, side = (chance(n, salt) - .5) * 1.1 * Math.min(sx, sz) + Math.sin(k * 5) * 1.6;
        const course = quarter + (dir < 0 ? Math.PI : 0) + (chance(n, salt + 1) - .5) * (life.off || 0);
        m.visible = k < 1.1 && !(calm && shown < 3);
        m.position.set(Math.cos(course) * go + (wide ? 0 : side), life.y, -Math.sin(course) * go + (wide ? side : 0));
        pose(m, t, k, course, dir, beat, life.size * big);
      }
      m.position.y += hoist;
      u.uShine.value = .9 + .14 * Math.sin(t * .9 + salt) + glow * .25;
      u.uHeart.value.w = 0;
      if (!life.lamp || !m.visible) continue;
      // its light falls on its own skin, and on the murk behind it as the eye sees it
      m.updateMatrixWorld(); va.copy(lights.heart).applyMatrix4(m.matrixWorld);
      u.uHeart.value.set(va.x, va.y + .8, va.z, 6 * u.uShine.value);
      const s = (eye.y - FLOOR) / (eye.y - va.y), r = life.lamp * big;
      U.uLamps.value[lamps].set(eye.x + (va.x - eye.x) * s, eye.z + (va.z - eye.z) * s, 1 / (r * r), .09 * u.uShine.value * (1 - U.uAway.value));
      U.uLampC.value[lamps++].copy(lights.tone);
    }
    while (lamps < LAMPS) U.uLamps.value[lamps++].w = 0;
  }

  // ---------- the school ----------
  // Every fish follows the same way a little later than the one before it, on its own side of it, held by a soft spring: so they turn one after the
  // other, and a fright is only a push. Outside a race the way leads over the stones and back below them, in a race it stays below.
  const pos = new Float32Array(FISH * 3), vel = new Float32Array(FISH * 3), nose = new Float32Array(FISH * 3), goalWas = new Float32Array(FISH * 3), way = new THREE.Vector3();
  let swum = 1.2, above = 0, fear = 0, schoolOf = 0, seaX = 10, seaZ = 10; // sea: half of what is free on screen, in tiles
  function route(s, y) {
    const wide = seaX > seaZ, up = Math.sin(s), u = Math.cos(s) * ((wide ? seaX : seaZ) + 3), v = (Math.sin(s * .5 + .6) * .42 + up * .34) * (wide ? seaZ : seaX) + Math.sin(s * 3) * 1.1;
    way.set(wide ? u : v, lerp(y + up * 1.4, up > 0 ? up * 3 : up * 1.4 - up * y, above), wide ? v : -u);
    const stage = U.uStage.value; return stage ? way.lerp(va.set(Math.cos(s) * seaX * .72, 5 + Math.sin(s * 2) * 1.5, -up * seaZ * .55 - seaZ * .15), stage) : way; // round the winner
  }
  // away from here: x, z, how hard, how far it is felt
  function scare(x, z, push, reach) {
    if (calm) return;
    fear = Math.max(fear, Math.min(1, push / 14));
    for (let i = 0; i < FISH; i++) {
      const o = i * 3, dx = pos[o] - x + chance(i, 91) - .5, dz = pos[o + 2] - z + chance(i, 92) - .5, d = Math.hypot(dx, dz) || 1, p = push * Math.exp(-d / reach) / d;
      vel[o] += dx * p; vel[o + 2] += dz * p; vel[o + 1] -= push * Math.exp(-d / reach) * .15;
    }
  }
  function drawFish(dt) {
    const { n, size, pace, y, loose, hue, lit } = SCHOOL[shown], count = Math.round(n * extra), step = Math.max(dt, .001);
    const far = 2 * fit * Math.max(1 + cam.close, .2); seaX = (W - (insets?.left || 0) - (insets?.right || 0)) / far; seaZ = (H - (insets?.top || 0) - (insets?.bottom || 0)) / far;
    const free = place && POSES[place].air > 0, fresh = schoolOf !== shown || calm;
    above += ((free ? 1 : 0) - above) * (calm ? 1 : 1 - Math.exp(-dt * (free ? 1.2 : 6))); fear *= Math.exp(-dt * .9);
    fishU.uMove.value.w += dt * 9 * fear; // tails beat faster in a fright
    if (fresh) { schoolOf = shown; fishU.uLit.value = lit; shade.set(hue); for (let i = 0; i < FISH; i++) { const g = .75 + .5 * chance(i, 93); tint(fishes, i, shade.r * g, shade.g * g, shade.b * g); } }
    const turn = pace / (Math.max(seaX, seaZ) + 3); if (!calm) swum += dt * turn * (1 + flowing + fear);
    const w = lerp(1.9, .55, fear), k = 1 - Math.exp(-dt * 7);
    for (let i = 0; i < count; i++) {
      const o = i * 3, late = chance(i, 94) ** 1.4 * 7 * loose, side = (chance(i, 95) + chance(i, 96) - 1) * 4.2 * loose, t = calm ? 20 : time, at = (calm ? .9 : swum) + (i % 3 ? 0 : 2.8) - late * turn / pace * 1.2;
      route(at, y); // every third one belongs to a smaller group on the other side of the way
      const gx = way.x + (seaX > seaZ ? 0 : side) + Math.sin(t * .6 + i) * .35, gy = way.y + (chance(i, 97) - .5) * 1.8 * loose * (1 - .6 * above), gz = way.z + (seaX > seaZ ? side : 0) + Math.cos(t * .5 + i * 2) * .35;
      const goal = [gx, gy, gz]; let v2 = 0;
      for (let a = 0; a < 3; a++) {
        const q = o + a, pull = fresh ? 0 : (goal[a] - goalWas[q]) / step;
        if (fresh) { pos[q] = goal[a]; vel[q] = 0; } else { vel[q] += (w * w * (goal[a] - pos[q]) + 2 * w * (clamp(pull, -9, 9) - vel[q])) * dt; pos[q] += vel[q] * dt; }
        goalWas[q] = goal[a]; v2 += vel[q] * vel[q];
      }
      const v = Math.sqrt(v2); let fx, fy, fz;
      if (v > .05) { fx = nose[o] + (vel[o] / v - nose[o]) * k; fy = nose[o + 1] + (vel[o + 1] / v * .6 - nose[o + 1]) * k; fz = nose[o + 2] + (vel[o + 2] / v - nose[o + 2]) * k; }
      else { const { x, z } = way; route(at + .02, y); fx = way.x - x; fy = 0; fz = way.z - z; }
      const l = Math.hypot(fx, fy, fz) || 1; fx /= l; fy /= l; fz /= l;
      nose[o] = fx; nose[o + 1] = fy; nose[o + 2] = fz;
      // x along the body, then a roll that runs through the school and lets the flanks flash
      const h = Math.hypot(fx, fz) || 1, rx = -fz / h, rz = fx / h, ux = -fy * rz, uy = fx * rz - fz * rx, uz = fy * rx;
      const roll = .55 * Math.sin(t * 1.3 - late * .5) + (chance(i, 98) - .5) * .5, c = Math.cos(roll), s = Math.sin(roll), z = size * (.72 + .5 * chance(i, 99)) * (1 + .45 * U.uStage.value), M = fishes.M, m = i * 16;
      M[m] = fx * z; M[m + 1] = fy * z; M[m + 2] = fz * z; M[m + 3] = 0;
      M[m + 4] = (ux * c + rx * s) * z; M[m + 5] = uy * c * z; M[m + 6] = (uz * c + rz * s) * z; M[m + 7] = 0;
      M[m + 8] = (rx * c - ux * s) * z; M[m + 9] = -uy * s * z; M[m + 10] = (rz * c - uz * s) * z; M[m + 11] = 0;
      M[m + 12] = pos[o]; M[m + 13] = pos[o + 1] + hoist; M[m + 14] = pos[o + 2]; M[m + 15] = 1;
      let dark = 0;
      if (board && pos[o + 1] > .2) { const c = cellAt(Math.round(pos[o] + .4 * pos[o + 1] + (cols - 1) / 2), Math.round(pos[o + 2] + .5 * pos[o + 1] + (rows - 1) / 2)); if (c >= 0) trail[c] += (-.55 - trail[c]) * k; } // its shadow on the stones
      else if (board && !free) { // below closed tiles it goes dark, or it would sparkle through the gaps between them while somebody thinks
        const d = eyeH / (eyeH - pos[o + 1]), c = cellAt(Math.round(eyeX + (pos[o] - eyeX) * d + (cols - 1) / 2), Math.round(eyeZ + (pos[o + 2] - eyeZ) * d + (rows - 1) / 2)); if (c >= 0 && !field.open[c]) dark = 1;
      }
      fishes.F[i] += (dark - fishes.F[i]) * k;
    }
    fishes.mesh.count = count; fishes.mesh.visible = count > 0; sent(fishes);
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
    if (calm) { rare.rotation.set(0, wide ? 0 : -Math.PI / 2, 0); rare.scale.setScalar(size); } else { pose(rare, t, k, wide ? 0 : -Math.PI / 2, 1, beat, size); rare.position.y -= Math.abs(Math.sin(rare.rotation.x)) * max.z * size + Math.max(0, rare.rotation.z * max.x) * size * .5; } // when it banks its fins stay below the columns
    u.uHeart.value.set(px, y + 7 * big, pz, life.lit * here);
    const s = (eyeH - FLOOR) / (eyeH - y), r = life.size * .5 * big, l = life.size * .4 * big, w = (max.z - min.z) * size * .5;
    U.uLamps.value[LAMPS - 1].set(eyeX + (px - eyeX) * s, eyeZ + (pz - eyeZ) * s, 1 / (r * r), .12 * here); U.uLampC.value[LAMPS - 1].copy(U.uGlow.value); // it stands out against its own light
    U.uRare.value.set(x, z, .3 * here); U.uReach.value.set(1 / (wide ? l * l : w * w), 1 / (wide ? w * w : l * l));
  }

  function stirUp(x, z, much) { stirAt[stirs] = time; stirBy[stirs] = much; U.uStir.value[stirs].set(x, z, 0, 0); stirs = (stirs + 1) % STIRS; }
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
  let touched = false, cursorWas = -1, held = 0, due = 0, firstAt = 0, drawnAt = 0, spent = 0, frames = 0, even = 0, simpler = false, plainer = false, extra = 1;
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
  // One step down, for good. The first one also takes the shafts, silt and bubbles; the caustics and half the snow go last. Only ever right before a paint: a new pixel ratio wipes the canvas.
  function lower() {
    const ratio = renderer.getPixelRatio();
    if (ratio > 1) { cap = ratio > 1.5 ? 1.5 : 1; renderer.setPixelRatio(cap); zoomTo(mag); } else simpler = plainer;
    plainer = true;
  }

  function paint(dt = 0, hover = -1, press = -1, cursor = -1, flow = 0) {
    if (plainer) extra = Math.max(0, extra - dt);
    if (simpler) U.uRich.value = Math.max(0, U.uRich.value - dt); // the extras fade out over a second
    calm = calmQuery.matches;
    time += dt; U.uT.value = calm ? 20 : time;
    glide(dt, cursor); aim(dt); changeDepth(dt); drawFlow(dt, flow); drawDeep(); drawFish(dt); drawRare();
    U.uFar.value.copy(U.uWater.value).lerp(U.uGlint.value, .05 * U.uSky.value + .02); // what fades into the distance takes the colour the water has there
    water.material = rare || U.uAlive.value + U.uRush.value + flowing > .01 ? living : plain;
    snowGeo.setDrawRange(0, Math.round((SNOW + GLOWING * Math.min(1, U.uAlive.value + U.uRush.value + U.uParty.value)) * (.4 + .6 * U.uRich.value)));
    const since = time - boomAt, blast = boomAt >= 0;
    const bang = since - STUN;
    for (const { mesh } of shards) mesh.visible = blast && !calm;
    U.uFly.value = blast && !calm ? clamp(bang * 8, 0, 1) : 0;
    U.uBoom.value.set(ringX, 1.2, ringZ, !blast || calm ? 0 : bang < 0 ? 4 * since / STUN : 11 * Math.exp(-bang * 6)); // white hot, then coral
    if (blast) U.uBoomC.value.copy(C.text).lerp(C.hot, clamp(bang * 9, 0, 1)).lerp(C.mine, clamp(bang * 5, 0, 1));
    drawCheer(dt); drawRing();
    if (board) {
      if (hover !== hovered || press !== pressed) { hovered = hover; pressed = press; wake(.3); }
      if (time <= busy || !dt || cam.swell > .001) drawCells(dt, hover, press);
      drawOld();
      if (blast && !calm) drawFire(since);
      if (cursor >= 0 && cursor < cells && !blast) marks.push(2, X[cursor], .02, Z[cursor], .66 + (calm ? 0 : Math.sin(time * 4) * .02), Math.max(.075, 1.4 / tile), 1, C.text);
    }
    U.uStage.value = clamp(cam.light / POSES.podium.light, 0, 1); U.uShafts.value = .3 * Math.max(U.uSky.value, cam.light) * extra * (1 + cam.air * .5) * (1 + U.uStage.value * (time < partyAt ? -.7 : 1.4 * Math.exp((partyAt - time) * .9) + Math.exp((partyAt - time) * 5))); shafts.visible = U.uShafts.value > .01;
    drawAir(); drawGloom(dt);
    marks.flush();
    renderer.render(scene, camera);
  }

  // the shaders the first dive and the first boom need are built now, not in the middle of them
  const warm = new THREE.Group(); warm.add(new THREE.Mesh(water.geometry, living), new THREE.Mesh(marks.mesh.geometry, marks.mesh.material), new THREE.Points(snowGeo, haloOf({ ...U, uSway: { value: axis }, uMove: { value: new THREE.Vector4() }, uShine: { value: 1 } })));
  for (const o of [warm, shards[0].mesh]) renderer.compile(o, camera, scene);

  resize();
  window.scene = scene; window.__renderer__ = renderer; window.__THREE_CAMERA__ = camera;

  return {
    setBoard, setDepth, setScene, pulse, celebrate, sighting, onEvent, draw, resize, pick, move, rectOf, zoomBy, panBy, setZoom, zoom: () => mag,
    dispose() {
      gone = true;
      removeEventListener('pointermove', steer); removeEventListener('pointerdown', tap);
      for (const m of [...seas, ...rares].flat().filter(Boolean)) { scene.remove(m); m.traverse(o => { o.material.dispose(); o.geometry.dispose(); }); } // models.js keeps the arrays, this only frees the GPU
      scene.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); if (o.isInstancedMesh) o.dispose(); });
      plain.dispose(); for (const o of warm.children) o.material.dispose();
      topsTex.dispose(); U.uGrain.value.dispose(); flagTex.dispose(); digitTex.dispose();
      renderer.dispose();
      delete window.scene; delete window.__renderer__; delete window.__THREE_CAMERA__;
    },
  };
}
