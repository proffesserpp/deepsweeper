// A flag is a player's identity: cloth on the 3D board, square badge everywhere else.
// Every emblem differs in shape, so colour is never the only cue.
const INK = '#0c151b', PAPER = '#f4fafb';

export const FLAGS = [
  { id: 'sun', name: 'Sunny', color: '#ffc233' },
  { id: 'tide', name: 'Tide', color: '#2f7bea' },
  { id: 'fin', name: 'Fin', color: '#35c46f' },
  { id: 'nova', name: 'Nova', color: '#9460f0' },
  { id: 'bubble', name: 'Bubble', color: '#ff82cf' },
  { id: 'frost', name: 'Frost', color: '#e8f1f3' },
  { id: 'dock', name: 'Dock', color: '#3fdbe0' },
  { id: 'moon', name: 'Moon', color: '#414a9e' },
];

// Drawn around (0,0) in a box from -1 to 1.
const poly = (c, pts) => { c.beginPath(); for (const [x, y] of pts) c.lineTo(x, y); c.closePath(); c.fill(); };
const disc = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); };

const EMBLEMS = {
  sun: c => disc(c, 0, 0, .74),
  tide: c => {
    c.lineWidth = .44; c.lineJoin = c.lineCap = 'round';
    for (const y of [-.44, .44]) {
      c.beginPath(); c.moveTo(-.86, y + .16);
      c.lineTo(-.43, y - .2); c.lineTo(0, y + .16); c.lineTo(.43, y - .2); c.lineTo(.86, y + .16); c.stroke();
    }
  },
  fin: c => { // shark fin, sat a little low so its bounding box sits centred
    c.translate(0, .05); c.beginPath(); c.moveTo(-.95, .72);
    c.quadraticCurveTo(-.5, -.7, .55, -.92);
    c.quadraticCurveTo(.2, -.1, .9, .72);
    c.closePath(); c.fill();
  },
  nova: c => poly(c, [[0, -1], [.3, -.3], [1, 0], [.3, .3], [0, 1], [-.3, .3], [-1, 0], [-.3, -.3]]),
  bubble: c => { c.lineWidth = .42; c.beginPath(); c.arc(0, 0, .66, 0, Math.PI * 2); c.stroke(); },
  frost: c => {
    c.lineWidth = .46; c.lineCap = 'round';
    c.beginPath(); c.moveTo(-.64, -.64); c.lineTo(.64, .64); c.moveTo(.64, -.64); c.lineTo(-.64, .64); c.stroke();
  },
  dock: c => { c.fillRect(-.9, -.9, .9, .9); c.fillRect(0, 0, .9, .9); },
  moon: c => { // the crescent's bulk is on the left: shift right to centre its box
    c.translate(.22, 0); c.beginPath();
    c.arc(0, 0, .9, Math.PI * .34, Math.PI * 1.66);
    c.bezierCurveTo(-.15, -.45, -.15, .45, .9 * Math.cos(Math.PI * .34), .9 * Math.sin(Math.PI * .34));
    c.fill();
  },
};
const LIGHT_EMBLEM = new Set(['tide', 'nova', 'moon']);

const find = id => FLAGS.find(f => f.id === id) || FLAGS[0];

export function drawFlag(ctx, id, x, y, w, h) {
  const flag = find(id);
  ctx.save();
  ctx.fillStyle = flag.color;
  ctx.fillRect(x, y, w, h);
  const light = ctx.createLinearGradient(x, y, x + w, y + h);
  light.addColorStop(0, 'rgb(255 255 255 / .22)'); light.addColorStop(.5, 'rgb(255 255 255 / 0)'); light.addColorStop(1, 'rgb(0 0 0 / .24)');
  ctx.fillStyle = light;
  ctx.fillRect(x, y, w, h);
  const r = Math.min(w, h) * .38;
  ctx.translate(x + w / 2, y + h / 2);
  ctx.scale(r, r);
  ctx.fillStyle = ctx.strokeStyle = LIGHT_EMBLEM.has(flag.id) ? PAPER : INK;
  EMBLEMS[flag.id](ctx);
  ctx.restore();
}

const cache = new Map();
export function flagImage(id, px) {
  const key = find(id).id + px;
  if (!cache.has(key)) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = px;
    const ctx = canvas.getContext('2d');
    ctx.beginPath();
    ctx.roundRect?.(0, 0, px, px, px * .22);
    if (ctx.roundRect) ctx.clip();
    drawFlag(ctx, id, 0, 0, px, px);
    // enamel pin edge: lit from the upper left, shaded lower right
    const lw = Math.max(1, px * .03), e = ctx.createLinearGradient(0, 0, px, px);
    e.addColorStop(0, 'rgb(255 255 255 / .8)'); e.addColorStop(.45, 'rgb(255 255 255 / .08)');
    e.addColorStop(.55, 'rgb(0 0 0 / .08)'); e.addColorStop(1, 'rgb(0 0 0 / .45)');
    ctx.beginPath(); ctx.roundRect?.(lw / 2, lw / 2, px - lw, px - lw, Math.max(0, px * .22 - lw / 2));
    ctx.strokeStyle = e; ctx.lineWidth = lw; ctx.stroke();
    cache.set(key, canvas.toDataURL());
  }
  return cache.get(key);
}
