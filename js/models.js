// Everything 3D, built from primitives with vertex colours. Geometry only: the renderer owns
// materials (vertexColors: true) and instancing. All cached at module level.
import * as THREE from '../vendor/three.module.min.js';

const once = fn => { let v; return () => v ??= fn(); };
const color = new THREE.Color();

function toGeometry(pos, nor, col, uv) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

// parts: [geometry, hex, position?, rotation?, scale?]; merged into one non-indexed geometry
function bake(parts) {
  const pos = [], nor = [], col = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const p = new THREE.Vector3(), s = new THREE.Vector3();
  for (const [src, hex, at = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1]] of parts) {
    const g = src.index ? src.toNonIndexed() : src.clone();
    g.applyMatrix4(m.compose(p.set(...at), q.setFromEuler(e.set(...rot)), s.set(...scale)));
    color.set(hex);
    for (const v of g.attributes.position.array) pos.push(v);
    for (const v of g.attributes.normal.array) nor.push(v);
    for (let i = 0; i < g.attributes.position.count; i++) col.push(color.r, color.g, color.b);
    g.dispose();
    src.dispose();
  }
  return toGeometry(pos, nor, col);
}

// rotation that turns +Y onto the direction a -> b
const UP = new THREE.Vector3(0, 1, 0);
function rod(a, b, r0, r1, sides, hex, open = false) {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = d.length();
  const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
  return [new THREE.CylinderGeometry(r1, r0, len, sides, 1, open), hex,
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [e.x, e.y, e.z]];
}

// A square slab with cut corners: flat top, soft bevel (tilted vertex normals), dark sides. 44 triangles.
function slab({ size, cut, bevel, height, top, edge, side }) {
  const h = size / 2;
  const outline = (r, c) => [[r - c, -r], [r, -r + c], [r, r - c], [r - c, r], [-r + c, r], [-r, r - c], [-r, -r + c], [-r + c, -r]];
  const inner = outline(h - bevel, cut * .7), outer = outline(h, cut);
  const pos = [], nor = [], col = [];
  const vert = (p, y, n, hex) => {
    color.set(hex);
    pos.push(p[0], y, p[1]); nor.push(...n); col.push(color.r, color.g, color.b);
  };
  const out = (p, tilt) => {
    const l = Math.hypot(p[0], p[1]);
    return [p[0] / l * Math.sin(tilt), Math.cos(tilt), p[1] / l * Math.sin(tilt)];
  };
  for (let i = 1; i < 7; i++) {
    for (const k of [0, i + 1, i]) vert(inner[k], 0, [0, 1, 0], top);
    for (const k of [0, i, i + 1]) vert(outer[k], -height, [0, -1, 0], side);
  }
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    // one outward normal per face keeps the sides flat; the bevel rolls from nearly up to nearly out
    const mid = [outer[i][0] + outer[j][0], outer[i][1] + outer[j][1]];
    const a = out(mid, .35), b = out(mid, 1.15), s = out(mid, Math.PI / 2);
    const I = [inner[i], 0, a, edge], J = [inner[j], 0, a, edge];
    const O = [outer[i], -bevel, b, edge], P = [outer[j], -bevel, b, edge];
    for (const v of [I, J, P, I, P, O]) vert(...v);
    const T = [outer[i], -bevel, s, side], U = [outer[j], -bevel, s, side];
    const B = [outer[i], -height, s, side], C = [outer[j], -height, s, side];
    for (const v of [T, U, C, T, C, B]) vert(...v);
  }
  return toGeometry(pos, nor, col);
}

export const tileGeometry = once(() =>
  slab({ size: .92, cut: .11, bevel: .075, height: .55, top: '#2d4654', edge: '#466777', side: '#14242e' }));

export const ledgeGeometry = once(() =>
  slab({ size: .94, cut: .07, bevel: .035, height: .14, top: '#172731', edge: '#294250', side: '#0d171e' }));

// Centred on its own origin; horns reach radius 0.38, so lift it about 0.25 above what it sits on.
export const mineGeometry = once(() => {
  const CORAL = '#ff6b4a', BODY = '#35464f', STEEL = '#869ca8';
  const parts = [[new THREE.SphereGeometry(.265, 16, 10), BODY]];
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, c = Math.cos(a), s = Math.sin(a);
    const at = (r, y = 0) => [c * r, y, s * r];
    // the four straight horns are longer than the diagonals, like the classic icon
    const tip = i % 2 ? .355 : .385;
    parts.push(rod(at(.22), at(tip - .07), .084, .07, 6, STEEL, true));
    parts.push(rod(at(tip - .075), at(tip), .078, .062, 6, CORAL));
  }
  parts.push(rod([0, .22, 0], [0, .3, 0], .12, .095, 10, STEEL));
  parts.push(rod([0, .29, 0], [0, .335, 0], .072, .052, 10, CORAL));
  // painted glint, upper left as seen from above
  parts.push([new THREE.OctahedronGeometry(.048, 1), '#eaf3f4', [-.13, .232, -.12], [0, 0, 0], [1, .45, 1]]);
  return bake(parts);
});

// Flag: the foot is at the origin, the pole leans towards -z (screen up) and the cloth flies to +x,
// tipped so it faces mostly up. Cloth width : height = 1.3 (draw the texture at that ratio).
const FOOT = [-.25, .04, .31];
const LEAN = [0, .6, -.8];
const along = (t, x = 0) => [FOOT[0] + x, FOOT[1] + LEAN[1] * t, FOOT[2] + LEAN[2] * t];

export const poleGeometry = once(() => bake([
  rod([FOOT[0], 0, FOOT[2]], [FOOT[0], .055, FOOT[2]], .13, .105, 10, '#5f7f8f'),
  rod(along(0), along(.92), .034, .03, 6, '#dce9ec', true),
  [new THREE.OctahedronGeometry(.055, 1), '#eaf3f4', along(.94)],
]));

export const clothGeometry = once(() => {
  const W = .7, H = .54, TOP = .9, NX = 6;
  const normal = [0, -LEAN[2], LEAN[1]];
  const point = (i, j) => { // i: hoist -> fly, j: 0 bottom, 1 top
    const u = i / NX, wave = Math.sin(u * Math.PI * 2) * .035 * u;
    const p = along(TOP - H * (1 - j), .02 + u * W);
    const slope = (Math.sin(u * Math.PI * 2) + u * Math.PI * 2 * Math.cos(u * Math.PI * 2)) * .035 / W;
    const l = Math.hypot(slope, 1);
    return {
      p: p.map((v, k) => v + normal[k] * wave),
      n: [-slope / l, normal[1] / l, normal[2] / l],
      uv: [u, j],
    };
  };
  const pos = [], nor = [], col = [], uv = [];
  const push = (v, sign) => {
    pos.push(...v.p); nor.push(...v.n.map(c => c * sign)); col.push(1, 1, 1); uv.push(...v.uv);
  };
  for (let i = 0; i < NX; i++) {
    const a = point(i, 0), b = point(i + 1, 0), c = point(i + 1, 1), d = point(i, 1);
    for (const v of [a, b, c, a, c, d]) push(v, 1);
    for (const v of [a, c, b, a, d, c]) push(v, -1); // back face, so any material side works
  }
  return toGeometry(pos, nor, col, uv);
});

// ---- the deep ----

// lighter towards the top, so the silhouettes keep some form even unlit
function shade(geo, low = '#0b2029', high = '#2a5563') {
  const { position, color: col } = geo.attributes;
  const { min, max } = geo.boundingBox;
  const a = new THREE.Color(low), b = new THREE.Color(high);
  for (let i = 0; i < position.count; i++) {
    color.lerpColors(a, b, (position.getY(i) - min.y) / (max.y - min.y || 1));
    col.setXYZ(i, color.r, color.g, color.b);
  }
  return geo;
}

// a flat plate with the given outline in x/z, from y down to y - depth
function plate(outline, y, depth) {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.rotateX(Math.PI / 2);
  g.translate(0, y, 0);
  return [g, '#000000'];
}
const box = (w, h, d, at, rot) => [new THREE.BoxGeometry(w, h, d), '#000000', at, rot];
const beam = (a, b, r, sides = 4) => rod(a, b, r, r, sides, '#000000', true);

function mooredMines() {
  const parts = [];
  for (const [x, y, z, r] of [[-3.6, 0, 1.4, 1.35], [1.2, .8, -2.4, 1.7], [4.2, -.6, 2.6, 1.05]]) {
    parts.push([new THREE.IcosahedronGeometry(r, 1), '#000000', [x, y, z]]);
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      parts.push(rod([x + Math.cos(a) * r * .8, y, z + Math.sin(a) * r * .8],
        [x + Math.cos(a) * r * 1.55, y, z + Math.sin(a) * r * 1.55], r * .2, r * .1, 4, '#000000'));
    }
    // chain sagging off to one side, so it shows from above
    for (let i = 0; i < 7; i++) {
      parts.push([new THREE.TorusGeometry(.28, .09, 3, 6), '#000000',
        [x + .1 * i * i * .5 + r * .6, y - r - i * .5, z + i * .42 + r * .5], [i % 2 ? 1.2 : .3, i % 2 * 1.4, .5]]);
    }
  }
  return shade(bake(parts));
}

function whale() {
  // [x, half width, half height, lift] from nose to tail stock
  const rings = [[6, .5, .35, 0], [5, 1.35, .9, 0], [3, 1.9, 1.35, 0], [.5, 1.75, 1.25, 0], [-2.2, 1.05, .8, .1], [-4.4, .45, .42, .35], [-5.6, .26, .25, .55]];
  const N = 10, pos = [];
  const at = (i, k) => {
    const [x, w, h, lift] = rings[i], a = k / N * Math.PI * 2;
    return [x, lift + Math.sin(a) * h, Math.cos(a) * w];
  };
  for (let k = 0; k < N; k++) {
    for (let i = 0; i < rings.length - 1; i++) {
      pos.push(...at(i, k), ...at(i + 1, k), ...at(i + 1, k + 1), ...at(i, k), ...at(i + 1, k + 1), ...at(i, k + 1));
    }
    pos.push(6.5, 0, 0, ...at(0, k), ...at(0, k + 1));
  }
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  body.computeVertexNormals();
  const parts = [[body, '#000000'],
    plate([[-5.2, 0], [-6.4, 1], [-7.4, 2.7], [-6.9, .7], [-6.6, 0], [-6.9, -.7], [-7.4, -2.7], [-6.4, -1]], .7, .2)];
  for (const s of [1, -1]) parts.push(plate([[3.2, s * 1.5], [1.6, s * 3.2], [-.6, s * 4.3], [1.2, s * 1.6]], -.45, .22));
  return shade(bake(parts));
}

function wreck() {
  // a freighter broken in two
  const bow = [[6.5, 0], [4.6, 1.35], [1.9, 1.7], [.7, 1.65], [1.4, .7], [.5, 0], [1.3, -.8], [.8, -1.65], [4.6, -1.35]];
  const stern = [[-.4, 1.6], [-4.8, 1.55], [-6, .8], [-6, -.8], [-4.8, -1.55], [-.7, -1.6], [-.1, -.6], [-.9, .2]];
  const move = (outline) => outline.map(([x, z]) => [x, z + .7 + x * .12]);
  const parts = [plate(bow, 0, 1.4), plate(move(stern), -.3, 1.4)];
  parts.push(box(2.2, 1, 2.2, [-4, .2, .2], [0, -.12, 0]), box(1.3, .7, 1.5, [-4.1, 1, .2], [0, -.12, 0]));
  parts.push(rod([-2.4, -.2, .4], [-2.4, 1.5, .5], .55, .48, 8, '#000000'));
  parts.push(beam([3, 0, 0], [3.4, 1.4, 2.9], .14), beam([3.2, .8, 1.3], [3.3, .8, .2], .1));
  for (const [x, z] of [[2.2, -.1], [3.9, -.05], [-1.3, .55]]) parts.push(box(1.1, .25, 1.5, [x, .05, z], [0, x * .04, 0]));
  return shade(bake(parts));
}

function sunkenBridge() {
  // two gothic towers and a deck with its middle span gone: a nod to the St. Johns.
  // It lies on its side, so the view from above gets the skyline.
  const parts = [];
  for (const x of [-4, 4]) {
    for (const z of [-1.3, 1.3]) {
      parts.push(rod([x, -2, z], [x, 2.6, z], .42, .28, 4, '#000000'));
      parts.push(rod([x, 2.6, z], [x, 3.6, z], .3, 0, 4, '#000000'));
    }
    parts.push(box(.4, .35, 2.6, [x, 2.2, 0]), box(.4, .35, 2.6, [x, 1, 0]));
  }
  parts.push(box(3.4, .3, 2.2, [-6, -.2, 0]), box(3.4, .3, 2.2, [6, -.2, 0]), box(2.6, .3, 2.2, [-2.6, -.2, 0]),
    box(2.2, .3, 2.2, [2.8, -.2, 0]), box(2.4, .3, 2.2, [.5, -1.6, .9], [.25, .5, -.3]));
  for (const z of [-1.3, 1.3]) {
    const cable = [[-7.6, -.1], [-4, 2.6], [-2, .7], [-.4, -.4]];
    const other = [[7.6, -.1], [4, 2.6], [2, .7], [1.3, -.6]];
    for (const line of [cable, other]) {
      for (let i = 0; i < line.length - 1; i++) parts.push(beam([line[i][0], line[i][1], z], [line[i + 1][0], line[i + 1][1], z], .11));
      parts.push(beam([line[2][0], line[2][1], z], [line[2][0], -.2, z], .07));
    }
  }
  const geo = bake(parts);
  geo.rotateX(-1.15);
  geo.center();
  return shade(geo);
}

// Each spans roughly 10-16 units, long axis along x, centred near the origin. Scale and place freely.
export const deepShapes = once(() => [
  { name: 'moored-mines', geometry: mooredMines() },
  { name: 'whale', geometry: whale() },
  { name: 'wreck', geometry: wreck() },
  { name: 'bridge', geometry: sunkenBridge() },
]);
