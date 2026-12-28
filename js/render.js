// The board: thick dark tiles over deep water. The plane of the tile tops (y = 0) is a window that never
// moves on screen; only what lies below it shifts when the eye drifts, so nothing slides under a click.
import * as THREE from '../vendor/three.module.min.js';
import { SIZES } from './board.js';
import { tileGeometry, ledgeGeometry, mineGeometry, poleGeometry, clothGeometry, deepShapes } from './models.js';
import { drawFlag } from './flags.js';

const MAX = Math.max(...Object.values(SIZES).map(s => s.w * s.h)), SIDE = 32; // SIDE: height map, board plus a border
const BASE = 1.7;                                               // how far the columns under the tiles reach down
const SINK = [BASE, 1.02, .82, .65, .52, .42, .35, .3, .26];    // ledge depth by number, a 0 is open to the bottom
const EDGE = .18;                                               // free space around the board, in tiles
const FLOOR = -34, FLAG = .9;
const WATER = '#0b222b', LIGHT = '#2f8a9c';                      // the deep and the daylight that reaches it

const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const lerp = (a, b, k) => a + (b - a) * k;
const out3 = k => 1 - (1 - k) ** 3;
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
const DITHER = 'gl_FragColor.rgb += (hash(gl_FragCoord.xy) - .5) / 200.;'; // dark ramps band without it

const SOLID_VERT = `
attribute float aFade; uniform float uT;
varying vec3 vP, vN, vC; varying vec2 vUv2; varying float vFade;
void main() {
  mat4 m = modelMatrix; vC = vec3(1.); vFade = 0.;
  vec3 p = position;
  #ifdef CLOTH
    vUv2 = uv; p.y += sin(uv.x * 5. - uT * 3.2 + instanceMatrix[3].x * 2.) * .035 * uv.x;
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
uniform sampler2D uTops, uMap; uniform vec2 uGrid; uniform vec3 uSun, uWater, uGlint, uEdge, uMine, uClear; uniform vec4 uBoom, uWave;
uniform float uMurk, uFly, uT;
varying vec3 vP, vN, vC; varying vec2 vUv2; varying float vFade;
${NOISE}
${WEB}
float top(vec2 c) { return texelFetch(uTops, ivec2(clamp(c, vec2(0.), uGrid + 1.)), 0).r; }
void main() {
  vec3 N = normalize(vN), c = vC;
  #ifdef CLOTH
    c = texture2D(uMap, vUv2).rgb; float wall = 0.; N = N.y < 0. ? -N : N;
  #else
    float wall = 1. - smoothstep(.0, .3, N.y);
  #endif
  float lit = max(dot(N, uSun), 0.), shadow = 0., close = 0., glint = 0.;
  #ifdef BOARD
    // the board is a height map, so shade and shadow need no shadow pass: look two cells toward the light
    vec2 g = vP.xz + N.xz * .09 + uGrid * .5 + 1., id = floor(g), f = g - id;
    vec2 dir = uSun.xz / uSun.y, s = sign(dir), t = mix(f, 1. - f, step(0., dir)) / abs(dir);
    float over = max(top(id + (t.x < t.y ? vec2(s.x, 0.) : vec2(0., s.y))) - min(t.x, t.y), top(id + s) - max(t.x, t.y)) - vP.y;
    shadow = smoothstep(0., .3, over) * (1. - uFly);
    vec4 h = vec4(top(id - vec2(1., 0.)), top(id + vec2(1., 0.)), top(id - vec2(0., 1.)), top(id + vec2(0., 1.))) - vP.y;
    vec4 e = vec4(f.x, 1. - f.x, f.y, 1. - f.y);
    close = min(dot(clamp(h, 0., 1.) * exp(-e * e * 16.), vec4(.55)), .7) * (1. - wall);
    close = max(close, wall * .55 * exp(-max(vP.y - top(id), 0.) * 4.)) * (1. - uFly);
glint = web(vP.xz * .16 + 7., uT * 2.2) * lit * (1. - shadow);
  #endif
  vec3 col = c * (.42 + wall * 3.4 + .78 * lit * (1. - shadow)) * (1. - close);
  col += uGlint * glint * .24;
  #ifndef CLOTH
    float tilt = dot(N.xz, normalize(uSun.xz)) * N.y;
    col = col * (1. + min(tilt, 0.) * .5) + uEdge * smoothstep(.04, .4, tilt) * .6 * (1. - shadow);
  #endif
  vec3 b = uBoom.xyz - vP; float d2 = dot(b, b);
  col += uMine * uBoom.w * (.25 + .75 * max(dot(N, b) / sqrt(d2 + .01), 0.)) / (1. + d2 * .22);
  float w = length(vP.xz - uWave.xy) - uWave.z;
  col += uClear * uWave.w * exp(-w * w * .5) * N.y * .5 * step(-3., vP.y);
  col = mix(col, uWater, max(1. - exp(min(vP.y, 0.) * uMurk * (1. + wall * 2.2)), vFade));
  gl_FragColor = vec4(col, 1.);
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
uniform float uT; uniform vec2 uSpan; uniform vec3 uWater, uAbyss, uGlint; varying vec2 vP;
${NOISE}
${WEB}
void main() {
  vec2 v = vP / uSpan;
  float pool = exp(-dot(v + vec2(.35, .45), v + vec2(.35, .45)) * .9);
  vec3 c = mix(uAbyss, uWater, .35 + .65 * pool);
  c += uGlint * (web(vP * .055, uT) * .2 + .05) * (.25 + pool);
  gl_FragColor = vec4(c, 1.);
  #include <colorspace_fragment>
  ${DITHER}
}`;

const SNOW_VERT = `
uniform float uT, uPx, uEye; uniform vec2 uSpan; attribute vec4 aSeed; varying float vA;
void main() {
  float y = -2. - 26. * fract(aSeed.y - uT * (.004 + .006 * aSeed.w));
  vec2 p = fract(aSeed.xz + uT * vec2(.0022, -.0013) * (aSeed.w - .3)) * 2. - 1.;
  p = p * uSpan * 1.25 + vec2(sin(uT * .3 + aSeed.w * 40.), cos(uT * .23 + aSeed.x * 40.)) * .35;
  vec4 mv = viewMatrix * vec4(p.x, y, p.y, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(uPx * (.05 + .09 * aSeed.w * aSeed.w) * uEye / -mv.z, 1.5);
  vA = smoothstep(-28., -20., y) * smoothstep(-2., -5., y) * (.25 + .6 * aSeed.w);
}`;
const SNOW_FRAG = `
uniform vec3 uColor; varying float vA;
void main() {
  float a = vA * smoothstep(1., .35, length(gl_PointCoord * 2. - 1.));
  gl_FragColor = vec4(uColor, a);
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

export function createRenderer(canvas) {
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
  const C = { mine: token('--mine'), clear: token('--clear'), text: token('--text'), abyss: token('--abyss'), edge: token('--stroke-strong'), chip: token('--stroke') };

  // ---------- shared uniforms: one object each, so every material follows ----------
  const tops = new Float32Array(SIDE * SIDE).fill(-20);
  const topsTex = new THREE.DataTexture(tops, SIDE, SIDE, THREE.RedFormat, THREE.FloatType); topsTex.needsUpdate = true;
  const U = {
    uT: { value: 0 }, uTops: { value: topsTex }, uGrid: { value: new THREE.Vector2(1, 1) }, uSun: { value: new THREE.Vector3(-.42, 1, -.55).normalize() },
    uWater: { value: new THREE.Color(WATER) }, uAbyss: { value: C.abyss }, uGlint: { value: new THREE.Color(LIGHT) }, uEdge: { value: C.edge }, uMine: { value: C.mine }, uClear: { value: C.clear },
    uBoom: { value: new THREE.Vector4(0, 0, 0, 0) }, uWave: { value: new THREE.Vector4(0, 0, 0, 0) }, uFly: { value: 0 }, uSpan: { value: new THREE.Vector2(10, 10) },
  };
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
  const water = add('Water', new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: { uT: U.uT, uSpan: U.uSpan, uWater: U.uWater, uAbyss: U.uAbyss, uGlint: U.uGlint }, vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, depthWrite: false,
  })), -1);
  water.position.y = FLOOR;
  const SNOW = 240, snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(SNOW * 3), 3));
  snowGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(Float32Array.from({ length: SNOW * 4 }, (_, i) => chance(i, 5)), 4));
  const snowU = { uT: U.uT, uSpan: U.uSpan, uPx: { value: 30 }, uEye: { value: 40 }, uColor: { value: C.edge } };
  add('Snow', new THREE.Points(snowGeo, new THREE.ShaderMaterial({ uniforms: snowU, vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, transparent: true, depthWrite: false })), 1);
  const shapeMat = solid(.09, {});
  const shapes = deepShapes().map(({ name, geometry }) => add('Deep-' + name, new THREE.Mesh(geometry, shapeMat)));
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
    wake(1.2);
  }

  // ---------- where things are on screen ----------
  let W = 1, H = 1, tile = 30, midX = 0, midY = 0, eyeH = 40, eyeX = 0, eyeZ = 0, aimX = 0, aimZ = 0, driftX = 0, driftZ = 0, insets = null;
  function layout() {
    const l = insets?.left || 0, r = insets?.right || 0, t = insets?.top || 0, b = insets?.bottom || 0;
    const wide = W - l - r > H - t - b;
    if (board) {
      turned = wide; cols = turned ? board.h : board.w; rows = turned ? board.w : board.h;
      for (let i = 0; i < cells; i++) { X[i] = colOf(i) - (cols - 1) / 2; Z[i] = rowOf(i) - (rows - 1) / 2; }
      tops.fill(-20); U.uGrid.value.set(cols, rows);
    } else if (wide) { cols = 18; rows = 12; } else { cols = 12; rows = 18; }
    const snap = n => Math.round(n * renderer.getPixelRatio()) / renderer.getPixelRatio();
    tile = Math.max(4, Math.min((W - l - r) / (cols + EDGE * 2), (H - t - b) / (rows + EDGE * 2)));
    tile = Math.floor(tile * renderer.getPixelRatio()) / renderer.getPixelRatio(); // whole pixels: every gap equally wide
    midX = snap(l + (W - l - r) / 2); midY = snap(t + (H - t - b) / 2);
    const sx = W / 2 / tile, sz = H / 2 / tile;
    U.uSpan.value.set(sx, sz);
    snowU.uPx.value = tile * renderer.getPixelRatio();
    water.scale.set(sx * 9, 1, sz * 9);
    wake(.1);
  }
  function resize(to) {
    if (to) insets = to;
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight, ratio = Math.min(devicePixelRatio || 1, 2);
    const changed = w !== W || h !== H || ratio !== renderer.getPixelRatio();
    W = w; H = h;
    if (changed) { renderer.setPixelRatio(ratio); renderer.setSize(W, H, false); }
    layout();
    if (changed && board) draw(); // setSize wipes the canvas after this frame was drawn: without this it flashes black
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
    snowU.uEye.value = eyeH;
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
    field = f;
    switch (ev.type) {
      case 'open':
        ringX = X[ev.from]; ringZ = Z[ev.from]; // a clear wave starts at the last tile opened
        for (const { i, d } of ev.cells) {
          from[i] = Y[i]; start[i] = time + (calm ? 0 : Math.min(d * .024, .42)); span[i] = board.nums[i] ? .26 : .55;
        }
        wake(1.3); break;
      case 'flag': flagAt[ev.i] = time; wake(.4); break;
      case 'nope': nopeAt = time; nopeCell = ev.i; wake(.4); break;
      case 'clear': waveAt = time; wake(2); break;
      case 'boom':
        boomAt = time; boomCell = ev.i; ringX = X[ev.i]; ringZ = Z[ev.i]; wake(1.6);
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
    const k = clamp((time - flagAt[i]) / .22, 0, 1), up = field.flags[i], s = up ? (calm ? 1 : lerp(.55, 1, back(k))) : 1 - k;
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
    let flags = 0;
    for (let i = 0; i < cells; i++) {
      const open = field.open[i], num = board.nums[i], k = clamp((time - start[i]) / span[i], 0, 1), waiting = open && time < start[i];
      const want = blown ? 0 : i === press ? (open ? 0 : -.14) : i === hover && !open ? .08 : 0;
      lift[i] += clamp(want - lift[i], -dt * 1.6, dt * 1.6);
      let y = calm ? (num || !open ? topOf(i) : 0) : waiting ? from[i] : open && !num && from[i] > -5 ? from[i] - 13 * k * (.3 + .7 * k) : lerp(from[i], topOf(i), from[i] < -5 ? back(k) : out3(k));
      if (open && !num && k >= 1) y = -20;
      let x = X[i];
      const nope = nopeAt >= 0 && i === nopeCell ? Math.max(0, 1 - (time - nopeAt) / .3) : 0;
      if (waved >= 0 && !calm) { const w = Math.hypot(X[i] - ringX, Z[i] - ringZ) - waved; y += .3 * Math.exp(-w * w * .6); }
      if (!calm) x += Math.sin((time - nopeAt) * 55) * .09 * nope;
      Y[i] = y; y += lift[i];
      tops[(rowOf(i) + 1) * SIDE + colOf(i) + 1] = open && !num ? Math.max(y, -20) : y;

      const asLedge = open && num && !waiting, asTile = !open || waiting || (!num && k < 1);
      const glow = (1 + (chance(i, 9) - .5) * .1) * (i === hover ? (open ? 1.25 : 1.55) : 1) * (i === press && !open ? .82 : 1) * (1 + nope * .5);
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
        stand(tiles, i, x, y, Z[i], 1, 1, fade);
        const sinking = open && !waiting; // a falling tile leaves its column behind to fade
        if (sinking) hide(tiles, MAX + i); else stand(tiles, MAX + i, x, y - .35, Z[i], 1, (BASE - .35) / .55, fade);
        if (!open) flags = drawFlagAt(i, flags, y, false, clamp(fadeOut * 4, 0, 1));
      } else hide(tiles, i);
      if (asLedge) {
        const d = -topOf(i), fresh = clamp((time - start[i]) / .1, 0, 1), g = glow * lerp(2.2, 2.35 - d, k); // shallow ledges catch more light
        stand(ledges, i, x, y, Z[i], 1, 1, Math.max(fadeOut, calm ? 1 - fresh : 0)); tint(ledges, i, g, g, g);
        stand(tiles, MAX + i, x, y - .02, Z[i], 1, (BASE - d - .02) / .55, fadeOut);
        // a taller neighbour hides part of the ledge: the digit moves to the middle of the rest
        const s = d / eyeH * .5, c = colOf(i), r = rowOf(i), dx = X[i] * s, dz = (Z[i] - eyeH * look.lean) * s, ease = k < 1 ? 1 : 1 - Math.exp(-dt * 14);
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
  // where the still ones lie, in half screens from the middle: x, z, depth, turn, size
  const LAIR = { 'Deep-moored-mines': [.82, -.62, -14, .5, .85], 'Deep-wreck': [-.75, .7, -22, .7, 1.1], 'Deep-bridge': [.72, .75, -24, -.35, 1.2] };
  function drawDeep() {
    const { x: sx, y: sz } = U.uSpan.value, t = calm ? 20 : time;
    for (const m of shapes) {
      const at = LAIR[m.name], reach = at ? (eyeH - at[2]) / eyeH : 1;
      if (at) {
        m.position.set(at[0] * sx * reach, at[2] + Math.sin(t * .23 + at[0]) * .4, at[1] * sz * reach);
        m.rotation.set(Math.sin(t * .19) * .05, at[3] + Math.sin(t * .11 + at[1]) * .06, 0); m.scale.setScalar(at[4]);
      } else { // the whale crosses along the long side of the screen, then stays away for a while
        const lap = t / 46, n = Math.floor(lap), k = (lap - n) * 1.7 - .1, dir = n % 2 ? -1 : 1, long = Math.max(sx, sz) + 9, across = (chance(n, 7) - .5) * 1.1 * Math.min(sx, sz);
        const go = (k * 2 - 1) * dir * long * 1.35, side = across + Math.sin(k * 5) * 1.6;
        m.visible = k < 1.1 && !calm;
        m.position.set(sx > sz ? go : side, -13, sx > sz ? side : go);
        m.rotation.set(Math.sin(t * .7) * .06, (sx > sz ? 0 : -Math.PI / 2) + (dir < 0 ? Math.PI : 0) - Math.cos(k * 5) * .1 * dir, Math.sin(t * .8) * .05); m.scale.setScalar(.95);
      }
    }
  }

  function draw({ dt = 0, hover = -1, press = -1, cursor = -1 } = {}) {
    dt = clamp(dt || 0, 0, .1);
    calm = calmQuery.matches;
    time += dt; U.uT.value = calm ? 20 : time;
    aim(dt);
    drawDeep();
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

  resize();
  window.scene = scene; window.__renderer__ = renderer; window.__THREE_CAMERA__ = camera;

  return {
    setBoard, onEvent, draw, resize, pick, move, rectOf,
    dispose() {
      gone = true;
      removeEventListener('pointermove', place);
      for (const m of shapes) scene.remove(m); // their geometry belongs to models.js
      shapeMat.dispose();
      scene.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); if (o.isInstancedMesh) o.dispose(); });
      topsTex.dispose(); flagTex.dispose(); digitTex.dispose();
      renderer.dispose();
      delete window.scene; delete window.__renderer__; delete window.__THREE_CAMERA__;
    },
  };
}
