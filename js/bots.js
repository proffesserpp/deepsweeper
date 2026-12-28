import { makeBoard, createField, act, deduce, neighbors } from './board.js';

export const SKILLS = ['Chill', 'Steady', 'Cracked'];
const RESTART = 1500; // same as race.js, which imports this file
// Milliseconds, except slip (chance per move) and flags (how often they bother to plant one).
const TEMPO = [
  { tap: 1080, travel: 290, study: 8900, slip: 0.0075, flags: 0.6 },
  { tap: 920, travel: 240, study: 6600, slip: 0.0055, flags: 0.4 },
  { tap: 740, travel: 180, study: 4300, slip: 0.0035, flags: 0.15 },
];

export function createBot(size, seed, skill, salt) {
  const tempo = TEMPO[skill];
  let s = Math.imul(seed ^ salt, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b) ^ skill;
  const roll = () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return ((s ^ (s >>> 15)) >>> 0) / 4294967296;
  };
  const bot = { k: 0, board: null, field: null, tick };
  let next = 0, last = 0, plan = null;

  // Decides on the next move and how long a person would take over it.
  function think() {
    const { board, field } = bot, { safe, mines } = deduce(board, field), { w } = board;
    const isMine = new Set(mines);
    const far = (i) => Math.hypot((i % w) - (last % w), Math.floor(i / w) - Math.floor(last / w));
    const nearest = (cells, cost = far) => cells.reduce((best, i) => { const c = cost(i); return c < best.c ? { i, c } : best; }, { i: -1, c: Infinity }).i;
    // Obvious = one number next to it already has all its mines.
    const obvious = (i) => neighbors(board, i).some((n) => field.open[n] && neighbors(board, n).filter((m) => isMine.has(m)).length === board.nums[n]);

    const goal = nearest(safe, (i) => far(i) + (obvious(i) ? 0 : 6) + roll() * 1.5);
    const hard = !obvious(goal), loose = mines.filter((i) => !field.flags[i]);
    let wait = tempo.tap * (0.5 + roll()) + tempo.travel * far(goal);
    if (hard) wait += tempo.study * (0.4 + roll() * 1.2);
    else if (roll() < 0.15) wait += tempo.study * roll(); // looks around, loses the thread

    const near = nearest(loose);
    // The slip: taps the mine they had just worked out. Once bitten, more careful.
    if (near >= 0 && roll() < tempo.slip / bot.k * (hard ? 4 : 1)) plan = { type: 'open', i: near };
    else if (near >= 0 && far(near) < 2.5 && roll() < tempo.flags * 0.5) { plan = { type: 'flag', i: near }; wait *= 0.6; }
    else plan = { type: 'open', i: goal };
    next += wait;
  }

  function rise() {
    bot.k++;
    bot.board = makeBoard(size, seed, bot.k);
    bot.field = createField(bot.board);
    last = bot.board.start[0];
    next += tempo.tap + tempo.study * roll(); // takes in the new board first
    think();
  }

  function tick(ms) {
    while (bot.field.left && next <= ms) {
      if (bot.field.dead) { rise(); continue; }
      act(bot.board, bot.field, plan.type, plan.i);
      last = plan.i;
      if (bot.field.dead) next += RESTART;
      else if (bot.field.left) think();
    }
  }

  rise();
  return bot;
}
