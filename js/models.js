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

// parts: [geometry, hex, position?, rotation?, scale?, glow?]; merged into one non-indexed geometry
function bake(parts) {
  const pos = [], nor = [], col = [], lit = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const p = new THREE.Vector3(), s = new THREE.Vector3();
  for (const [src, hex, at = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1], glow = 0] of parts) {
    const g = src.index ? src.toNonIndexed() : src.clone();
    g.applyMatrix4(m.compose(p.set(...at), q.setFromEuler(e.set(...rot)), s.set(...scale)));
    color.set(hex);
    for (const v of g.attributes.position.array) pos.push(v);
    for (const v of g.attributes.normal.array) nor.push(v);
    for (let i = 0; i < g.attributes.position.count; i++) col.push(color.r, color.g, color.b), lit.push(glow);
    g.dispose();
    src.dispose();
  }
  const geo = toGeometry(pos, nor, col);
  if (lit.some(Boolean)) geo.setAttribute('aGlow', new THREE.Float32BufferAttribute(lit, 1));
  return geo;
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

// A square slab with cut corners: flat top, bevel, dark sides. 44 triangles.
// lip: colour along the top edge. chip: how deep each corner of the break line sits (x bevel) and how far it is pulled in,
// for a hewn edge; the four sides still reach size / 2 and the flat top stays as it is.
function slab({ size, cut, bevel, height, top, lip, edge, side, chip = [] }) {
  const h = size / 2;
  const outline = (r, c) => [[r - c, -r], [r, -r + c], [r, r - c], [r - c, r], [-r + c, r], [-r, r - c], [-r, -r + c], [-r + c, -r]];
  const inner = outline(h - bevel, cut * .7);
  const outer = outline(h, cut).map(([x, z], i) => { const [deep = 1, pull = 0] = chip[i] ?? []; return [x * (1 - pull), -bevel * deep, z * (1 - pull)]; });
  const pos = [], nor = [], col = [];
  const vert = (p, n, hex) => {
    color.set(hex);
    pos.push(...p); nor.push(...n); col.push(color.r, color.g, color.b);
  };
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  // every bevel triangle gets its own true normal, so each facet catches the light by itself
  const facet = (...v) => {
    a.set(...v[0][0]); b.set(...v[1][0]).sub(a); c.set(...v[2][0]).sub(a);
    const n = b.cross(c).normalize().toArray();
    for (const [p, hex] of v) vert(p, n, hex);
  };
  const up = i => [inner[i][0], 0, inner[i][1]];
  for (let i = 1; i < 7; i++) {
    for (const k of [0, i + 1, i]) vert(up(k), [0, 1, 0], top);
    for (const k of [0, i, i + 1]) vert([outer[k][0], -height, outer[k][2]], [0, -1, 0], side);
  }
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8, O = outer[i], P = outer[j];
    facet([up(i), lip], [up(j), lip], [P, edge]);
    facet([up(i), lip], [P, edge], [O, edge]);
    const x = O[0] + P[0], z = O[2] + P[2], l = Math.hypot(x, z), s = [x / l, 0, z / l];
    const B = [O[0], -height, O[2]], C = [P[0], -height, P[2]];
    for (const p of [O, P, C, O, C, B]) vert(p, s, side);
  }
  return toGeometry(pos, nor, col);
}

export const tileGeometry = once(() => slab({ size: .92, cut: .11, bevel: .075, height: .55,
  top: '#2d4654', lip: '#537888', edge: '#3d5c6c', side: '#14242e',
  chip: [[1], [.82], [1.3, .015], [1], [1.22, .012], [.8], [1.08], [1.32, .017]] }));

export const ledgeGeometry = once(() =>
  slab({ size: .94, cut: .07, bevel: .035, height: .14, top: '#172731', lip: '#2f4a59', edge: '#243b47', side: '#0d171e' }));

// Centred on its own origin; horns reach radius 0.38, so lift it about 0.25 above what it sits on.
export const mineGeometry = once(() => {
  const CORAL = '#ff6b4a', BODY = '#3c505b', STEEL = '#93abb8';
  const IRON = '#26333b';
  // twenty-sided times four: flat plates that each catch the light, every third one a shade darker
  const hull = new THREE.IcosahedronGeometry(.265, 1), parts = [];
  const plates = hull.attributes.position.array;
  for (const [hex, keep] of [[BODY, i => i % 3], [IRON, i => !(i % 3)]]) {
    const some = [], nor = [];
    for (let i = 0; i < 80; i++) if (keep(i)) {
      some.push(...plates.slice(i * 9, i * 9 + 9));
      nor.push(...hull.attributes.normal.array.slice(i * 9, i * 9 + 9));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(some, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    parts.push([g, hex]);
  }
  hull.dispose();
  // the welded seam round its waist
  parts.push([new THREE.TorusGeometry(.262, .02, 3, 14), STEEL, [0, 0, 0], [Math.PI / 2, 0, 0]]);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, c = Math.cos(a), s = Math.sin(a);
    const at = (r, y = 0) => [c * r, y, s * r];
    // the four straight horns are longer than the diagonals, like the classic icon; few and fat, so they hold at 20 px
    const tip = i % 2 ? .35 : .39;
    parts.push(rod(at(.23), at(.28), .08, .074, 6, STEEL));
    parts.push(rod(at(.272), at(tip), .084, i % 2 ? .046 : .05, 6, CORAL));
  }
  parts.push(rod([0, .22, 0], [0, .29, 0], .125, .1, 8, STEEL));
  parts.push(rod([0, .28, 0], [0, .33, 0], .082, .06, 8, CORAL));
  // painted glint, upper left as seen from above
  parts.push([new THREE.OctahedronGeometry(.062, 0), '#f4fbfc', [-.135, .232, -.125], [0, 0, 0], [1, .45, 1]]);
  return bake(parts);
});

// flat triangles [a, b, c, colour], each with its own true normal; colour is a hex, or one hex per corner
function facets(list) {
  const pos = [], nor = [], col = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const [p, q, r, hex] of list) {
    a.set(...p); b.set(...q).sub(a); c.set(...r).sub(a);
    const n = b.cross(c).normalize().toArray();
    [p, q, r].forEach((v, i) => {
      color.set(Array.isArray(hex) ? hex[i] : hex);
      pos.push(...v); nor.push(...n); col.push(color.r, color.g, color.b);
    });
  }
  return toGeometry(pos, nor, col);
}
// a fin has no thickness, so it is wound both ways
const both = (a, b, c, hex) => [[a, b, c, hex], [a, c, b, Array.isArray(hex) ? [hex[0], hex[2], hex[1]] : hex]];

// One small fish, 1 long, nose towards +x, belly down, centred on its origin. Pale greys only: the renderer tints and bends it.
// 40 triangles: a diamond-section body with its shoulder far forward, then fins that show from above and from the side.
export const fishGeometry = once(() => {
  const BACK = '#8fa4ad', FLANK = '#c9d8dd', BELLY = '#eef6f7', FIN = '#a9bdc4';
  // k: 0 right flank, 1 back, 2 left flank, 3 belly
  const ring = (x, w, h) => [[x, 0, w], [x, h, 0], [x, 0, -w], [x, -h * .8, 0]];
  const hues = [FLANK, BACK, FLANK, BELLY];
  const rings = [ring(.34, .075, .085), ring(.08, .108, .125), ring(-.2, .052, .066)];
  const nose = [.5, -.005, 0], stock = [-.33, 0, 0], list = [];
  for (let k = 0; k < 4; k++) {
    const j = (k + 1) % 4, H = hues[k], J = hues[j];
    list.push([nose, rings[0][k], rings[0][j], [FLANK, H, J]]);
    for (let i = 0; i < 2; i++) {
      const A = rings[i], B = rings[i + 1];
      list.push([A[k], B[k], B[j], [H, H, J]], [A[k], B[j], A[j], [H, J, J]]);
    }
    list.push([stock, rings[2][j], rings[2][k], [FIN, J, H]]);
  }
  for (const s of [1, -1]) {
    // forked tail: the lobes lean out to the sides, so the fork is there from above too
    const tip = [-.5, s * .15, s * .1], notch = [-.405, 0, 0], root = [-.29, s * .018, 0];
    list.push(...both(root, tip, notch, [FLANK, BACK, FIN]), ...both(stock, notch, [-.37, -s * .02, 0], FIN));
    // swept pectoral fin
    list.push(...both([.23, -.03, s * .08], [-.01, -.075, s * .23], [.08, -.03, s * .09], [FLANK, FIN, FLANK]));
    // eye
    list.push([[.405, .028, s * .044], [.35, .052, s * .062], [.352, .012, s * .075], '#31434c']);
    if (s < 0) { const t = list.at(-1); [t[1], t[2]] = [t[2], t[1]]; }
  }
  list.push(...both([.17, .1, 0], [-.09, .215, 0], [-.1, .09, 0], [BACK, FIN, BACK]));
  return facets(list);
});

// A tile broken by its mine: three chunks, each centred on its own origin, about .3 across. The flat slate top of
// the tile stays on each; what broke is dark, leans in and ends ragged below.
// outline: corners [x, z, thickness, pull] by rising angle; edge: how many of the first sides were the tile's own rim
const CHUNKS = [
  { edge: 2, outline: [[.15, -.09, .17, .1], [.14, .08, .15, .06], [.06, .15, .19, .12], [-.16, .03, .11, .38], [-.05, -.14, .13, .3]] },
  { edge: 1, outline: [[.19, -.02, .14, .1], [.03, .11, .17, .32], [-.13, .1, .12, .12], [-.15, -.05, .16, .08], [.02, -.11, .1, .4]] },
  { edge: 0, outline: [[.13, .02, .15, .28], [-.01, .14, .11, .42], [-.14, .02, .18, .2], [-.04, -.12, .13, .35], [.09, -.1, .09, .15]] },
];
const shardCache = [];
export const shardGeometry = k => shardCache[k] ??= (() => {
  const { outline, edge } = CHUNKS[k], n = outline.length, list = [];
  const top = outline.map(([x, z]) => [x, .07, z]);
  const low = outline.map(([x, z, deep, pull]) => [x * (1 - pull), .07 - deep, z * (1 - pull)]);
  for (let i = 1; i < n - 1; i++) {
    list.push([top[0], top[i + 1], top[i], '#2d4654'], [low[0], low[i], low[i + 1], '#0d171e']);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [hi, lo] = i < edge ? ['#537888', '#3d5c6c'] : ['#1d323d', '#0d171e'];
    list.push([top[i], top[j], low[j], [hi, hi, lo]], [top[i], low[j], low[i], [hi, lo, lo]]);
  }
  return facets(list);
})();

// Flag: the foot is at the origin, the pole leans towards -z (screen up) and the cloth flies to +x,
// tipped so it faces mostly up. Cloth width : height = 1.3 (draw the texture at that ratio).
const FOOT = [-.25, .04, .31];
const LEAN = [0, .6, -.8];
const along = (t, x = 0) => [FOOT[0] + x, FOOT[1] + LEAN[1] * t, FOOT[2] + LEAN[2] * t];

export const poleGeometry = once(() => bake([
  // a dark foot with a bright collar, so the pole stands on the tile instead of lying on it
  rod([FOOT[0], 0, FOOT[2]], [FOOT[0], .05, FOOT[2]], .14, .12, 8, '#13232c'),
  rod([FOOT[0], .05, FOOT[2]], [FOOT[0], .09, FOOT[2]], .092, .065, 8, '#8fb0bf'),
  rod(along(0), along(.92), .044, .038, 6, '#eef7f8', true),
  [new THREE.OctahedronGeometry(.068, 1), '#f4fbfc', along(.95)],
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

// lighter towards the top, so the silhouettes keep some form even unlit; a part with a colour of its own keeps it
function shade(geo, low = '#0b2029', high = '#2a5563') {
  if (!geo.attributes.aGlow) geo.setAttribute('aGlow', new THREE.Float32BufferAttribute(geo.attributes.position.count, 1));
  const { position, color: col, aGlow } = geo.attributes;
  const { min, max } = geo.boundingBox;
  const a = new THREE.Color(low), b = new THREE.Color(high);
  for (let i = 0; i < position.count; i++) {
    if (aGlow.getX(i) || col.getX(i) + col.getY(i) + col.getZ(i)) continue;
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
// paint seen from above: flat strips along the points [x, z] at height y, two triangles a piece
const paint = (pts, y, w, hex) => pts.slice(1).map(([x, z], i) => {
  const dx = x - pts[i][0], dz = z - pts[i][1];
  return [new THREE.PlaneGeometry(Math.hypot(dx, dz), w).rotateX(-Math.PI / 2), hex, [x - dx / 2, y, z - dz / 2], [0, -Math.atan2(dz, dx), 0]];
});
const beam = (a, b, r, sides = 4) => rod(a, b, r, r, sides, '#000000', true);

// a tapering limb through the points
const limb = (pts, r0, r1, sides = 4) => pts.slice(1).map((b, i) => {
  const r = k => r0 + (r1 - r0) * k / (pts.length - 1);
  return rod(pts[i], b, r(i), r(i + 1), sides, '#000000', true);
});

// one piece of scenery for each depth, to make the place
// boulders and two sea fans, for the wreck in the shallows to have run onto
const reef = () => [
  ...[[-7.6, 2.6, 1.5], [-6.2, 3.9, 1], [-8.8, 3.8, .8], [-4.6, 3.5, .6], [6.8, -2.8, 1.3], [8.2, -1.8, .9], [5.4, -3.5, .7], [8.4, -3.6, .5], [.2, 4.2, .9], [1.6, 4.9, .55]]
    .map(([x, z, r], i) => [new THREE.IcosahedronGeometry(r, 0), '#000000', [x, r * .5 - 1.4, z], [i, i * 2.1, i * .7], [1.25, .7, 1]]),
  ...[[-7, 1.6, 1], [7.4, -4, -1]].flatMap(([x, z, s]) => [-1.1, -.55, 0, .55, 1.1].flatMap(a =>
    limb([[x, -.4, z], [x + Math.sin(a) * 1.2, 0, z - s * Math.cos(a) * 1.1], [x + Math.sin(a * 1.3) * 2.2, .3, z - s * Math.cos(a) * 2]], .2, .07, 3))),
];

// the keel and ribs of a wooden hull that has lost its planks
const ribs = (cx, y, cz) => [
  box(9.4, .35, .5, [cx, y, cz]),
  ...Array.from({ length: 7 }, (_, i) => {
    const x = cx - 4 + i * 1.3, w = 2.5 - Math.abs(i - 3) * .28;
    return [-1, 1].flatMap(s => (i === 4 && s > 0) || (i === 1 && s < 0) ? [] : // two have broken away
      limb([[x, y, cz], [x, y + .2, cz + s * w * .7], [x + .1, y + 1, cz + s * w], [x + .2, y + 2.1, cz + s * w * .85]], .26, .1, 3));
  }).flat(),
  box(.35, 2.4, .5, [cx + 4.9, y + 1, cz], [0, 0, -.35]),
];

// a great anchor and the run of its chain
const anchor = (x, y, z) => [
  box(4.6, .4, .5, [x, y, z]), box(.4, .4, 3, [x - 1.8, y + .1, z]),
  [new THREE.TorusGeometry(.55, .16, 4, 10), '#000000', [x - 2.8, y, z], [Math.PI / 2, 0, 0]],
  ...[-1, 1].flatMap(s => [
    ...limb([[x + 2.2, y, z], [x + 1.9, y, z + s * 1.2], [x + .8, y, z + s * 2]], .36, .2, 4),
    plate([[x + 1.5, z + s * 1.7], [x - .2, z + s * 2.2], [x + .9, z + s * 2.7]], y + .15, .3),
  ]),
  ...Array.from({ length: 6 }, (_, i) => [new THREE.TorusGeometry(.34, .1, 3, 6), '#000000',
    [x - 3.5 - i * .55, y - .1, z + Math.sin(i * .55) * 1.6], [i % 2 ? .35 : Math.PI / 2, 0, -Math.cos(i * .55) * .8]]),
];

// thin stone needles round the ruins, a few with something alight at the foot
const spires = () => [
  ...[[-10.2, -1, 3.2, .8], [-9.3, .4, 2, .55], [-11.1, .5, 1.6, .5], [-9.6, -2.4, 1.3, .4], [10.6, 4.4, 2.6, .7], [11.4, 3.2, 1.5, .45], [-2.4, -6.4, 1.8, .55], [-1.3, -6.9, 1.1, .4]]
    .map(([x, z, h, r], i) => rod([x, -.6, z], [x + (i % 3 - 1) * .4, h * .65, z + (i % 2 - .5) * .5], r, 0, 5, '#000000')),
  ...[[-9.5, -.3], [-10.7, -1.9], [10.8, 3.8], [-1.9, -6]].map(([x, z]) => orb(.2, [x, -.2, z], '#8fe3cc', .7)),
];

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
    for (let i = 0; i < 6; i++) {
      parts.push([new THREE.TorusGeometry(.28, .09, 3, 6), '#000000',
        [x + .1 * i * i * .5 + r * .6, y - r - i * .5, z + i * .42 + r * .5], [i % 2 ? 1.2 : .3, i % 2 * 1.4, .5]]);
    }
  }
  return shade(bake(parts));
}

// a body of rings [x, half width, half height, lift?], listed from the nose (at x = nose) to the tail
function loft(rings, nose, N = 10) {
  const pos = [];
  const at = (i, k) => {
    const [x, w, h, lift = 0] = rings[i], a = k / N * Math.PI * 2;
    return [x, lift + Math.sin(a) * h, Math.cos(a) * w];
  };
  for (let k = 0; k < N; k++) {
    for (let i = 0; i < rings.length - 1; i++) {
      pos.push(...at(i, k), ...at(i + 1, k), ...at(i + 1, k + 1), ...at(i, k), ...at(i + 1, k + 1), ...at(i, k + 1));
    }
    pos.push(nose, rings[0][3] ?? 0, 0, ...at(0, k), ...at(0, k + 1));
  }
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  body.computeVertexNormals();
  return body;
}

function whale() {
  // a humpback: a broad knobbed head, very long pale-edged flippers and flukes with a ragged, notched edge
  const body = loft([[6, .75, .3], [5, 1.4, .75], [3, 1.85, 1.3], [.5, 1.7, 1.25], [-2.2, 1, .8, .1], [-4.4, .42, .42, .35], [-5.6, .24, .25, .55]], 6.6);
  const parts = [[body, '#000000'],
    plate([[-5.3, .15], [-6.1, 1.1], [-6.9, 2.4], [-7.8, 3.3], [-7.3, 2.3], [-7.4, 1.6], [-7, 1.1], [-7.05, .5], [-6.55, 0],
      [-7.05, -.5], [-7, -1.1], [-7.4, -1.6], [-7.3, -2.3], [-7.8, -3.3], [-6.9, -2.4], [-6.1, -1.1], [-5.3, -.15]], .7, .2),
    plate([[-2.6, 0], [-3.7, .2], [-3.4, -.05]], 1.35, .15)];
  for (const s of [1, -1]) {
    const flipper = [[3.4, s * 1.5], [2.9, s * 2.5], [2.3, s * 2.9], [1.9, s * 3.7], [1.1, s * 4], [.4, s * 4.8], [-1.5, s * 5.6],
      [-1, s * 4.6], [.1, s * 3.4], [1, s * 2.4], [1.3, s * 1.5]];
    parts.push(plate(flipper, -.45, .22));
    parts.push(patch([[1.9, s * 3.55], [1.1, s * 3.85], [.4, s * 4.6], [-1.2, s * 5.35], [0, s * 4.1], [1, s * 3.2]], -.4, .05, '#42636e', .06));
    for (const [x, z, y] of [[5.9, .3, .32], [5.3, .75, .68], [4.6, 1.15, .86]]) parts.push([new THREE.OctahedronGeometry(.17), '#000000', [x, y, s * z]]);
  }
  return shade(bake(parts));
}

function wreck(lamps) {
  // a freighter broken in two
  const bow = [[6.5, 0], [4.6, 1.35], [1.9, 1.7], [.7, 1.65], [1.4, .7], [.5, 0], [1.3, -.8], [.8, -1.65], [4.6, -1.35]];
  const stern = [[-.4, 1.6], [-4.8, 1.55], [-6, .8], [-6, -.8], [-4.8, -1.55], [-.7, -1.6], [-.1, -.6], [-.9, .2]];
  const move = (outline) => outline.map(([x, z]) => [x, z + .7 + x * .12]);
  const parts = [plate(bow, 0, 1.4), plate(move(stern), -.3, 1.4)];
  parts.push(box(2.2, 1, 2.2, [-4, .2, .2], [0, -.12, 0]), box(1.3, .7, 1.5, [-4.1, 1, .2], [0, -.12, 0]));
  parts.push(rod([-2.4, -.2, .4], [-2.4, 1.5, .5], .55, .48, 8, '#000000'));
  parts.push(beam([3.2, .8, 1.3], [3.3, .8, .2], .1));
  for (const [x, z] of [[2.2, -.1], [3.9, -.05], [-1.3, .55]]) parts.push(box(1.1, .25, 1.5, [x, .05, z], [0, x * .04, 0]));
  // what is left of the paint: the rails round both halves, deck planks, a hatch, the funnel's ring
  const RAIL = '#79a7ae', PLANK = '#4a747c';
  parts.push(...paint([bow[3], bow[2], bow[1], bow[0], bow[8], bow[7]], .03, .26, RAIL), ...paint(move(stern.slice(0, 6)), -.27, .26, RAIL));
  for (const z of [-.7, 0, .7]) parts.push(...paint([[1.8, z], [4.9 - Math.abs(z), z]], .02, .1, PLANK));
  parts.push(...paint([[2.3, -.55], [3.3, -.55], [3.3, .45], [2.3, .45], [2.3, -.55]], .2, .14, RAIL));
  parts.push(...paint([[-5, .2], [-3, -.05]], 1.37, .3, RAIL));
  parts.push([new THREE.RingGeometry(.3, .62, 8).rotateX(-Math.PI / 2), '#8d6a5c', [-2.4, 1.52, .5]]);
  parts.push(rod([3, .05, 0], [3.4, 1.45, 2.9], .16, .1, 3, RAIL, true));
  // in the abyss things have grown along the rails, and they shine
  if (lamps) for (const [x, z] of [[5.6, .8], [4.4, 1.35], [3.2, 1.45], [2, 1.55], [-1, 2], [-2.2, 1.9], [-3.4, 1.75], [-4.6, 1.55], [5.6, -.8], [4.4, -1.3], [3.2, -1.4], [2, -1.5]])
    parts.push(orb(.17, [x, x > 0 ? .1 : -.2, z], '#8fe3cc', .8));
  parts.push(...(lamps ? anchor(9.5, -.8, 3.4) : reef()));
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

// ---- deeper ----
// Glowing vertices carry aGlow > 0 and their colour is the colour of the light.

const orb = (r, at, hex, glow = 0, scale) => [new THREE.IcosahedronGeometry(r, glow && r < .4 ? 0 : 1), hex, at, undefined, scale, glow];
const lamp = (w, h, d, at, hex, glow, rot) => [new THREE.BoxGeometry(w, h, d), hex, at, rot, undefined, glow];
const wave = (n, fn) => Array.from({ length: n + 1 }, (_, i) => fn(i / n));
const centred = parts => { const g = bake(parts); g.center(); return shade(g); };

function kelp() {
  // long fronds streaming from one holdfast towards +x, with broad leaves and small floats
  const parts = [orb(1.1, [-7, -1, 0], '#000000', 0, [1, .6, 1.3])];
  [[-5, 6, 0], [-2.2, 7.5, 1.7], [.4, 5, 3.2], [2.8, 7, .9], [5.2, 4.5, 2.4]].forEach(([spread, len, phase]) => {
    const at = t => [-7 + t * (len + 7), t * 1.2 - 1, spread * t + Math.sin(t * 9 + phase) * .9 * t];
    parts.push(...limb(wave(10, at), .24, .08));
    for (let i = 2; i <= 10; i++) {
      const [x, y, z] = at(i / 10), s = i % 2 ? 1 : -1;
      parts.push(plate([[x, z], [x + .5, z + s * .7], [x + 1.9, z + s * 1.15], [x + 1.1, z + s * .2]], y, .08));
      if (i % 3 === 1) parts.push(orb(.22, [x, y + .2, z], '#6fbf9a', .45));
    }
  });
  return centred(parts);
}

function streetcar() {
  // a Portland streetcar in three sections, still on a bit of track, its lights somehow on
  const parts = [];
  const nose = s => [[s * 4.4, 1.35], [s * 6, 1.2], [s * 7, .55], [s * 7, -.55], [s * 6, -1.2], [s * 4.4, -1.35]];
  for (const s of [1, -1]) {
    parts.push(plate(nose(s), 1, 2));
    parts.push(lamp(.18, .12, .5, [s * 6.95, 1.05, 0], '#ffd99a', 1), lamp(.6, .08, 1.7, [s * 5.9, 1.02, 0], '#ffd99a', .35));
  }
  parts.push(box(5.4, 2, 2.7, [0, 0, 0]), box(1.6, .2, 1.5, [-1.2, 1.1, 0]), box(1.2, .25, 1.2, [1.5, 1.1, 0]));
  for (const x of [-3.55, 3.55]) parts.push(box(1.7, 1.5, 2.1, [x, -.1, 0]));
  // the two rows of windows, just proud of the roof edge
  for (const x of [-6, -5.1, -2.1, -1.05, 0, 1.05, 2.1, 5.1, 6]) {
    for (const z of [-1, 1]) parts.push(lamp(.7, .1, .34, [x, 1.05, z * (Math.abs(x) > 5.5 ? .85 : 1.05)], '#ffd99a', .75));
  }
  // the pale edges and spine of the roof: without them only the windows are there
  const ROOF = '#8ab6bc';
  for (const s of [1, -1]) {
    parts.push(...paint([...nose(s), [s * 4.4, -1.35]].slice(0, 6), 1.02, .22, ROOF));
    parts.push(...paint([[s * 2.7, -1.32], [-s * 2.7, -1.32]].slice(0, 2).map(([x, z]) => [x, z * s]), 1.02, .24, ROOF));
    parts.push(...paint([[s * 2.9, 0], [s * 4.3, 0]], .67, .7, ROOF));
  }
  parts.push(...paint([[-2.3, 0], [2.3, 0]], 1.01, .5, '#44707c'));
  // pantograph
  const top = [-.2, 2.3, 0];
  for (const z of [-.9, .9]) parts.push(beam([.6, 1.1, 0], [-.2, 1.7, z], .08), beam([-.2, 1.7, z], top, .08), beam([-1, 1.1, 0], [-.2, 1.7, z], .08));
  parts.push(box(.2, .1, 2.6, top));
  for (const z of [-.95, .95]) parts.push(box(19, .14, .18, [.6, -1.15, z]));
  for (let x = -8.4; x <= 10; x += 1.15) if (Math.abs(x) > 7) parts.push(box(.3, .1, 2.7, [x, -1.25, 0]));
  // the ribs of an older wreck beside the line
  parts.push(...ribs(-2, -1.3, 5.6));
  // wider than life, or it reads as a stick from far above
  return shade(bake(parts).scale(1, 1, 1.35).center());
}

function jelly() {
  // bell to +x, tentacles trailing to -x, a glowing four leaf clover inside
  const parts = [[new THREE.SphereGeometry(3.2, 18, 6, 0, Math.PI * 2, 0, Math.PI / 2), '#000000', [3, 0, 0], undefined, [1, .55, 1]]];
  const dome = (a, r, up = .08) => [3 + Math.cos(a) * r, 1.76 * Math.sqrt(1 - (r / 3.2) ** 2) + up, Math.sin(a) * r];
  for (let i = 0; i < 8; i++) { // the canals run from the crown to the rim
    const a = i * Math.PI / 4;
    parts.push(rod(dome(a, 1.7), dome(a, 2.5), .09, .09, 3, '#837ad0', true), rod(dome(a, 2.5), dome(a, 3.1), .09, .09, 3, '#837ad0', true));
  }
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4;
    parts.push([new THREE.TorusGeometry(.6, .2, 3, 7, Math.PI * 1.4), '#b9a6ee', dome(a, 1.05, .12), [Math.PI / 2, 0, a - Math.PI * .7], undefined, .5]);
  }
  for (let i = 0; i < 16; i++) {
    const a = i * Math.PI / 8;
    parts.push(orb(.24, [3 + Math.cos(a) * 3.25, 0, Math.sin(a) * 3.25], '#8fd8ea', .7));
  }
  for (let i = 0; i < 7; i++) {
    const z = (i - 3) * .9, len = i % 2 ? 9.5 : 7;
    parts.push(...limb(wave(9, t => [1.2 - t * len, -.3 - t, z * (1 + t * .7) + Math.sin(t * 8 + i * 1.3) * .7 * t]), .2, .06, 3));
    parts.push(orb(.16, [1.2 - len, -1.3, z * 1.7 + Math.sin(8 + i * 1.3) * .7], '#b9a6ee', .7));
  }
  return centred(parts);
}

function squid() {
  // pointed mantle and arrow fin to +x, arms and two long clubbed tentacles to -x
  const parts = [[loft([[6, .45, .35], [4, 1.25, .9], [1.5, 1.45, 1], [-1.2, 1.15, .8]], 7.4), '#000000'],
    plate([[7.4, 0], [4.6, 3], [3.2, 0], [4.6, -3]], .1, .2),
    orb(1.15, [-2, 0, 0], '#000000', 0, [1.1, .7, 1])];
  for (const s of [-1, 1]) {
    parts.push(orb(.55, [-1.9, .55, s * .95], '#bfeef2', .65));
    for (let i = 0; i < 4; i++) {
      const spread = s * (.5 + i * 1.05);
      parts.push(...limb(wave(6, t => [-2.6 - t * (5.2 - i * .7), -t * .6, s * .4 + spread * t + Math.sin(t * 6 + i) * .5 * t]), .34, .07));
    }
    const tip = [-10.2, -.6, s * 2.2];
    parts.push(...limb(wave(7, t => [-2.6 - t * 7.6, -t * .6, s * (.2 + 2 * t + Math.sin(t * 3.14) * 1.6)]), .17, .14, 3));
    parts.push(orb(.6, tip, '#000000', 0, [2, .4, 1]), orb(.2, [-10.6, -.3, s * 2.2], '#7fe0d0', .9));
    for (const [x, z] of [[5, .5], [3.5, .9], [2, 1], [.5, .95], [-.8, .75]]) parts.push(orb(.16, [x, 1.02, s * z], '#7fe0d0', .75));
  }
  return centred(parts);
}

function angler() {
  // faces +x: round body, gaping jaw with teeth, and the lure held out ahead
  const parts = [[loft([[3.6, 2.3, 1], [2.2, 3.3, 1.9], [0, 3, 2], [-2.4, 1.6, 1.3], [-4.2, .5, .6]], 2.6, 12), '#000000'],
    plate([[-3.8, 0], [-6.8, 2.6], [-6, 0], [-6.8, -2.6]], .1, .2)];
  // underslung jaw, jutting past the upper lip
  const jaw = wave(10, t => { const a = (t - .5) * Math.PI; return [2.6 + Math.cos(a) * 2.6, -.5, Math.sin(a) * 2.7]; });
  parts.push(...limb(jaw, .4, .4));
  for (let i = 1; i < 10; i++) {
    const [x, , z] = jaw[i];
    parts.push(rod([x, -.4, z], [x - .5, 1.1, z * .88], .22, 0, 4, '#000000'));
    parts.at(-1).push(undefined, .2);
    parts.at(-1)[1] = '#8fb8b4';
  }
  for (const s of [-1, 1]) {
    parts.push(plate([[.4, s * 2.6], [-1, s * 4.9], [-2.6, s * 4.4], [-1.4, s * 2.3]], -.2, .2));
    parts.push(orb(.34, [2.5, 1.7, s * 1.5], '#d8f6c8', .65));
  }
  const rodLine = [[1, 1.9, 0], [2.6, 3.4, .5], [4.8, 3.8, 1.1], [6.8, 3, 1.1], [7.8, 2, .5]];
  parts.push(...limb(rodLine, .24, .1));
  parts.push(orb(.75, [7.9, 1.8, .4], '#d8ffd0', 1));
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3 + .3;
    parts.push(orb(.14, [7.9 + Math.cos(a) * 1.35, 1.6, .4 + Math.sin(a) * 1.35], '#d8ffd0', .6));
  }
  return centred(parts);
}

function vents() {
  // crooked black chimneys on a field of broken rock, hot mouths and cracks running out between them
  const parts = [];
  const hot = '#ff9a5c';
  const rock = (x, z, r, i) => [new THREE.IcosahedronGeometry(r, 0), '#000000', [x, -1.15, z], [i * .7, i * 2.3, i], [1.3, .45, 1]];
  [[-1.8, -.9, 1.7], [1.7, 1, 1.9], [-5.3, 1.2, 1.3], [-4.4, 3.6, .9], [5.2, 1.5, 1.2], [2.4, -3.7, 1.3], [5.2, -3.4, .8], [-4.2, -2.2, 1.1],
    [-1.4, 3.2, .8], [6.8, 3.4, .7], [-6.8, -.8, .8], [.6, -2.4, .7], [-7.4, 2.8, .5], [7.6, -.6, .55]]
    .forEach(([x, z, r], i) => parts.push(rock(x, z, r, i)));
  [[0, 0, 1.7, 3.6], [-3.6, 2, 1.15, 2.6], [3.6, 2.6, .9, 2], [3.4, -2, 1.25, 3], [-3, -3.3, .7, 1.6]].forEach(([x, z, r, h], n) => {
    const top = [x + .2, h, z + .15], mid = [x - .15 + (n % 2) * .5, h * .45, z - .1];
    parts.push(rod([x, -1.2, z], mid, r * 1.3, r * .7, 7, '#000000', true), rod(mid, top, r * .72, r * .46, 7, '#000000', true));
    // side spouts make the stump a chimney, not a cone
    parts.push(rod(mid, [x + r * 1.15 * (n % 2 ? 1 : -1), h * .72, z + r * .5], r * .34, r * .16, 5, '#000000', true));
    for (let k = 0; k < 4; k++) parts.push(rock(x + Math.cos(k * 1.9 + n) * r * 1.3, z + Math.sin(k * 1.9 + n) * r * 1.3, r * .4, k + n));
    parts.push([new THREE.TorusGeometry(r * .48, r * .15, 3, 9), hot, top, [Math.PI / 2, 0, 0], undefined, .75]);
    parts.push([new THREE.CircleGeometry(r * .34, 8), '#ffd29a', [top[0], h - .05, top[2]], [-Math.PI / 2, 0, 0], undefined, 1]);
  });
  for (const line of [[[.4, .6], [-1, 1], [-1.9, 2.2], [-3, 2], [-4.6, 2.5], [-6.2, 1.7]], [[.8, -.4], [1.6, -1.3], [3, -1.9], [3.9, -1.5], [5.4, -2.4], [7, -2]],
    [[.5, .8], [1.6, 2.4], [3, 2.3], [4, 3.6], [5.4, 4.3]], [[-.7, -.8], [-1, -2.3], [-2.6, -3], [-3.6, -2.8], [-5.6, -3.4]], [[-1.9, 2.2], [-1.6, 3.6], [-2.6, 4.6]]]) {
    parts.push(...limb(line.map(([x, z]) => [x, -.6, z]), .17, .04, 3).map(p => [p[0], hot, p[2], p[3], undefined, .55]));
  }
  // tube worms, in clumps
  [[-5.6, -1.6], [-2, 4.4], [6, .2], [1.2, -4.6], [6.4, -2.2], [-6, 3.2]].forEach(([x, z], n) => {
    for (let i = 0; i < 3; i++) {
      const a = i * 2.4 + n, tip = [x + Math.cos(a) * .55, .1 - (i % 2) * .25, z + Math.sin(a) * .55];
      parts.push(rod([x, -1, z], tip, .14, .1, 3, '#000000', true), orb(.17, tip, '#d8705e', .32));
    }
  });
  return centred(parts);
}

function sturgeon() {
  // Herman: snout to +x, barbels, three rows of bony plates, shark-like tail
  const rings = [[10, .7, .45], [8, 1.35, .9], [5.5, 2.3, 1.55], [1.5, 2.25, 1.6], [-3, 1.55, 1.15], [-7, .7, .7], [-9.2, .42, .45]];
  const parts = [[loft(rings, 13, 12), '#000000'],
    plate([[-8.6, .3], [-13.6, 3.9], [-11.6, .9], [-11.4, 0], [-12, -1.7], [-8.6, -.4]], .25, .25)];
  for (const s of [-1, 1]) {
    parts.push(plate([[5.2, s * 1.9], [3.6, s * 4.8], [2, s * 5], [2.8, s * 1.9]], -.4, .25));
    parts.push(plate([[-3, s * 1.2], [-5, s * 2.8], [-5.8, s * 2.5], [-4.8, s * .9]], -.4, .2));
    parts.push(orb(.3, [8.7, .75, s * .9], '#ffe2a8', .8));
    for (const [x, out] of [[10.4, .5], [10.9, .2]]) {
      parts.push(...limb([[x, -.2, s * out], [x + .5, -.4, s * (out + 1)], [x - .1, -.6, s * (out + 1.9)]], .13, .05, 3));
    }
  }
  // the plates: a ridge down the back and one along each flank, faintly lit
  const at = x => { const i = Math.max(1, rings.findIndex(r => r[0] < x)), a = rings[i - 1], b = rings[i], t = (x - a[0]) / (b[0] - a[0]); return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; };
  for (let x = 6.2; x > -8; x -= 1.6) {
    const [w, h] = at(x), r = .12 + w * .1;
    parts.push([new THREE.OctahedronGeometry(r), '#8fc7c4', [x, h, 0], undefined, [2, .7, .8], .24]);
    for (const s of [-1, 1]) parts.push([new THREE.OctahedronGeometry(r * .6), '#8fc7c4', [x - .8, h * .55, s * w * .86], undefined, [2, .8, .8], .14]);
  }
  for (const s of [-1, 1]) {
    // the gill cover: a bright crescent behind the head
    const gill = [[7.4, .25], [6.4, .75], [6.1, 1.2], [6.6, 1.65]].map(([x, up]) => { const [w, h] = at(x); return [x, Math.sin(up) * h + .08, s * Math.cos(up) * w]; });
    for (let i = 0; i < 3; i++) parts.push(rod(gill[i], gill[i + 1], .13, .13, 3, '#5e9396', true));
    const side = [6, 1.5, -3, -7].map(x => { const [w, h] = at(x); return [x, h * .34 + .06, s * w * .96]; });
    for (let i = 0; i < 3; i++) parts.push(rod(side[i], side[i + 1], .09, .07, 3, '#4c7f83', true));
  }
  return centred(parts);
}

function arches() {
  // a ruined arcade lying flat on the floor, so the arches show from above
  const parts = [];
  const PALE = '#41645b', stone = (a, b, i) => {
    const dx = b[0] - a[0], dz = b[1] - a[1];
    // block by block, lighter and darker in turn, with a joint between them
    return [box(Math.hypot(dx, dz) + .25, .8, .9, [(a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2], [0, -Math.atan2(dz, dx), 0]),
      ...paint([[a[0] + dx * .07, a[1] + dz * .07], [b[0] - dx * .07, b[1] - dz * .07]], .42 + i % 2 * .01, .66, i % 2 ? '#33524a' : PALE)];
  };
  [[-5.4, 7], [0, 7], [5.4, 3]].forEach(([cx, blocks]) => {
    // pointed gothic curve from the left springing over to the right, the last arch broken off
    const curve = [[-2.3, 1], [-2.25, -.9], [-1.8, -2.4], [-1, -3.5], [0, -4.3], [1, -3.5], [1.8, -2.4], [2.25, -.9], [2.3, 1]];
    for (let i = 0; i < blocks; i++) parts.push(...stone([cx + curve[i][0], curve[i][1]], [cx + curve[i + 1][0], curve[i + 1][1]], i));
  });
  for (const x of [-7.7, -3.1, -2.3, 2.3, 3.1]) parts.push(box(.9, .8, 3.4, [x, 0, 2.6]), box(1.4, 1, .6, [x, .1, 4.5]), ...paint([[x, 1], [x, 4.1]], .42, .5, '#33524a'), ...paint([[x - .65, 4.5], [x + .65, 4.5]], .62, .45, PALE));
  for (const [x, z, s, turn] of [[7.2, 0, 1.3, .4], [8.4, 2.2, 1, 1.1], [6, 3.4, .8, .2], [8, -2, .6, .8], [4.6, 4.8, 1.1, -.5], [-.2, 2.2, .7, .9]]) {
    parts.push(box(s * 1.4, s * .6, s, [x, -.2, z], [.1, turn, .15]));
  }
  for (const [x, z] of [[-5.4, -4.3], [0, -4.3], [-7.7, 1], [-2.7, 1], [2.7, 1]]) {
    parts.push(orb(.3, [x, .65, z], '#8fe3cc', .9));
  }
  for (let i = 0; i < 5; i++) parts.push(orb(.13, [-7 + i * 3.4, -.3, 5.6 + Math.sin(i * 4) * .5], '#8fe3cc', .5));
  parts.push(...spires());
  return centred(parts);
}

// Each spans roughly 10-16 units, long axis along x, centred near the origin. Scale and place freely.
export const deepShapes = once(() => [
  { name: 'moored-mines', geometry: mooredMines() },
  { name: 'whale', geometry: whale() },
  { name: 'wreck', geometry: wreck() },
  { name: 'bridge', geometry: sunkenBridge() },
]);

// Depth levels 1 (shallows) to 5 (trench). Every geometry has aGlow. Sturgeon is about 27 units long.
const DEPTH = {
  2: () => ({ kelp: kelp(), streetcar: streetcar(), whale: deepShapes()[1].geometry }),
  3: () => ({ jelly: jelly(), squid: squid() }),
  4: () => ({ angler: angler(), vents: vents(), wreck: wreck(true) }),
  5: () => ({ sturgeon: sturgeon(), arches: arches() }),
};
const depthCache = [];
export const depthShapes = level => depthCache[level] ??= level === 1 ? deepShapes()
  : Object.entries(DEPTH[level]()).map(([name, geometry]) => ({ name, geometry }));

// ---- rare sightings: one per level, same conventions; long axis on x, facing +x ----

// a flat patch on top of the body (lit, so the colour survives shade())
const patch = (outline, y, depth, hex, glow) => { const [g] = plate(outline, y, depth); return [g, hex, [0, 0, 0], undefined, undefined, glow]; };
// a vertical fin in the x/y plane, thin in z; outline in [x, y]
const fin = (outline, thick) => {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y))), { depth: thick, bevelEnabled: false });
  g.translate(0, 0, -thick / 2);
  return [g, '#000000'];
};

function orca() {
  const body = loft([[9.6, 1.1, 1.2], [7.4, 2.2, 2.25], [4, 2.75, 2.5], [-1, 2.6, 2.3], [-5.5, 1.5, 1.5], [-8.2, .7, .75], [-9.6, .35, .4, .1]], 10.2);
  const parts = [[body, '#000000'], fin([[1.4, 1.5], [-3.6, 1.5], [-2.4, 5.4]], .35),
    patch([[-2.6, 0], [-3.6, 1.5], [-5.8, 1.6], [-7.2, 0], [-5.8, -1.6], [-3.6, -1.5]], 1.95, .3, '#56696f', .08),
    plate([[-8.6, .5], [-12.2, 4.2], [-13, 3.3], [-10.8, 0], [-13, -3.3], [-12.2, -4.2], [-8.6, -.5]], .1, .3)];
  for (const s of [-1, 1]) {
    parts.push(plate([[4.6, s * 2.2], [2.8, s * 4.6], [.9, s * 4], [2.6, s * 2]], -.8, .25));
    // the white eye patch, just above each eye
    parts.push(orb(.45, [6.4, 1.2, s * 2], '#e9f1f3', .3, [1.4, .45, 1.1]));
  }
  return centred(parts);
}

function octopus() {
  // a bulb of a mantle, and eight arms fanned wide behind it, each curling in at the tip
  const parts = [orb(2.2, [3.6, .2, 0], '#000000', 0, [1.35, .9, 1]), orb(1.5, [1.4, 0, 0], '#000000', 0, [1, .7, 1.1]),
    orb(.34, [2.3, 1, 1.25], '#e4f7c9', .9), orb(.34, [2.3, 1, -1.25], '#e4f7c9', .9)];
  const arms = [-3.5, -2.5, -1.5, -.5, .5, 1.5, 2.5, 3.5].map(n => {
    const s = Math.sign(n), open = n * .5; // radians off the line straight back
    let x = .9, z = n * .36;
    return wave(20, t => {
      const to = Math.PI - open + s * (4.6 * t ** 3 - .45 * Math.sin(t * Math.PI)), step = (Math.abs(n) < 2 ? .52 : .42) * (1 - .35 * t);
      const at = [x, -.3 - .5 * Math.sin(t * Math.PI), z];
      x += Math.cos(to) * step; z += Math.sin(to) * step;
      return at;
    });
  });
  for (const arm of arms) {
    parts.push(...limb(arm, .55, .1, 5));
    for (let k = 3; k < 16; k += 3) parts.push(orb(.12, [arm[k][0], arm[k][1] + .5 - k * .02, arm[k][2]], '#9fe6d6', .6));
  }
  // the web between the roots of the arms
  const web = arms.map(a => [a[5][0], a[5][2]]);
  parts.push(plate([[1.4, 1.5], ...web.slice().reverse().flatMap((p, i) => (i < 7 ? [p, [p[0] * .5 + web[6 - i][0] * .5 + .8, (p[1] + web[6 - i][1]) * .45]] : [p])), [1.4, -1.5]], -.7, .2));
  return centred(parts);
}

function spermWhale() {
  // one body, blunt at the nose and widest there for a third of its length, wrinkled flanks, small fins, wide flukes
  const body = loft([[9.7, 1.9, 1.7], [9.2, 2.5, 2.3], [6, 2.7, 2.5], [3, 2.75, 2.4], [0, 2.5, 2.1], [-3.5, 1.7, 1.5], [-7, .85, .8], [-10, .4, .4], [-11.6, .22, .2]], 9.8, 12);
  const parts = [[body, '#000000'],
    plate([[-10.8, .4], [-12.4, 3.4], [-13.8, 3.6], [-12.7, 0], [-13.8, -3.6], [-12.4, -3.4], [-10.8, -.4]], .2, .25),
    orb(.35, [8.8, 2, -1.1], '#000000')]; // the blowhole sits far forward and to the left, only this whale has that
  for (let k = 0; k < 4; k++) parts.push(orb(.34 - k * .05, [-3.4 - k * 1.5, 1.6 - k * .28, 0], '#000000')); // knuckles instead of a back fin
  for (const s of [-1, 1]) {
    parts.push(plate([[3.4, s * 2.4], [2.4, s * 4.3], [.7, s * 4.1], [1.4, s * 2.2]], -1, .25));
    for (let k = 0; k < 3; k++) parts.push(rod([8 - k * .6, 1.7 - k * .35, s * (1.5 + k * .3)], [4.6 - k, 1.8 - k * .4, s * (1.7 + k * .3)], .07, .07, 3, '#000000', true)); // squid scars
  }
  return centred(parts);
}

function diver() {
  // an old brass helmet suit lying forward as if walking; the lamp on the helmet is lit
  const BRASS = '#a27d48', parts = [
    orb(1.95, [8.3, .1, 0], '#000000', 0, [1.05, 1, 1]),
    [new THREE.TorusGeometry(1.95, .22, 4, 14), BRASS, [6.5, 0, 0], [0, Math.PI / 2, 0], undefined, .2],
    orb(.5, [8.4, 2, 0], '#ffe2a0', 1),
    orb(.3, [9.9, .3, 1], '#ffd27a', .9), orb(.3, [9.9, .3, -1], '#ffd27a', .9),
    [loft([[6.4, 1.4, 1.3], [4.5, 2.5, 2.2], [1, 2.4, 2.1], [-2.5, 2, 1.8], [-5.2, 1.3, 1.2], [-6.6, .8, .8]], 6.7), '#000000'],
    box(1.8, .5, 2.6, [-.5, 2.5, 0]),
    ...limb([[6.3, -.9, 0], [3, -1.3, .6], [-1, -1.2, -.5], [-4, -1.3, .3]], .18, .14, 4),
  ];
  for (const s of [-1, 1]) {
    parts.push(...limb([[3.2, -.3, s * 2.2], [5.5, -.6, s * 3.9], [8, -.8, s * 4.2], [9.8, -.8, s * 3.6]], .75, .6, 5));
    parts.push(orb(.6, [10, -.8, s * 3.6], '#000000'));
    parts.push(...limb([[-4.8, -.3, s * 1.1], [-8, -.8, s * 1.3], [-10.8, -.9, s * 1.5], [-12.6, -1, s * 1.3]], .95, .75, 5));
    parts.push(box(2, 1.2, 1.7, [-13.2, -1, s * 1.3]));
  }
  return centred(parts);
}

function leviathan() {
  // a very long serpent: the body snakes from side to side, finned and crested, with a row of lights along the spine
  const at = t => [19 - t * 38, .4 * Math.sin(t * Math.PI * 4), Math.sin(t * Math.PI * 2.6) * 3.4 * (1 - .4 * t)];
  const pts = wave(60, at);
  const parts = limb(pts, 1.3, .1, 6);
  // wedge head with the jaws a little open
  parts.push([loft([[21.6, .75, .45], [19.8, 1.6, .9], [18.4, 1.45, 1]], 23.4, 8), '#000000']);
  for (const s of [-1, 1]) {
    parts.push(orb(.3, [20.9, .75, s * .85], '#d8fff8', 1));
    parts.push(...limb([[19.4, .2, s * 1.2], [17.6, .2, s * 2.9], [15.4, 0, s * 3.4], [13.4, 0, s * 3.1]], .28, .05, 3));
    parts.push(...limb([[22.6, 0, s * .4], [23.9, -.2, s * 1.5], [23.4, -.3, s * 2.7]], .13, .04, 3));
  }
  // fins in pairs, swept back, smaller towards the tail
  for (let i = 6; i < 52; i += 5) {
    const [x, y, z] = pts[i], [bx, , bz] = pts[i + 3], size = 1 - i / 70;
    const dx = bx - x, dz = bz - z, l = Math.hypot(dx, dz), tx = dx / l, tz = dz / l;
    for (const s of [-1, 1]) {
      const out = (back, side) => [x + tx * back * size - tz * s * side * size, z + tz * back * size + tx * s * side * size];
      parts.push(plate([out(-.6, .7), out(2.9, 3.2), out(1.5, 1.3), out(1.9, .5)], y - .2, .15));
    }
  }
  const [ex, ey, ez] = pts[60]; // the tail fin sits where the body ends
  parts.push(plate([[ex + 1, ez], [ex - 2.6, ez + 2.4], [ex - 1.4, ez], [ex - 2.6, ez - 2.4]], ey, .15));
  for (let i = 2; i < pts.length - 2; i += 2) parts.push(orb(.2, [pts[i][0], pts[i][1] + 1.35 - i * .019, pts[i][2]], '#a8fff0', 1));
  return centred(parts);
}

const RARE = [null,
  () => ({ name: 'orca', geometry: orca() }),
  () => ({ name: 'octopus', geometry: octopus() }),
  () => ({ name: 'sperm-whale', geometry: spermWhale() }),
  () => ({ name: 'diver', geometry: diver() }),
  () => ({ name: 'leviathan', geometry: leviathan() }),
];
const rareCache = [];
export const rareShape = level => rareCache[level] ??= RARE[level]();

// seen from above: an SVG path of the triangles (x over z, 1 decimal) and its viewBox string
export function silhouette(geometry) {
  const p = geometry.attributes.position.array, f = n => Math.round(n * 10) / 10;
  let d = '', x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < p.length; i += 9) {
    const a = [p[i], p[i + 2]]; let b = [p[i + 3], p[i + 5]], c = [p[i + 6], p[i + 8]];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(area) < .02) continue; // edge-on walls project to nothing: skip them to keep the path short
    if (area < 0) [b, c] = [c, b];      // all wound one way, or tops and undersides cancel out in the fill
    d += `M${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}L${f(c[0])} ${f(c[1])}Z`;
    for (const [x, z] of [a, b, c]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  }
  return { d, box: `${f(x0 - .5)} ${f(z0 - .5)} ${f(x1 - x0 + 1)} ${f(z1 - z0 + 1)}` };
}
