// Voice: chill, short, a little cocky. Never mean about anyone.

export const BOT_NAMES = [
  'Drizzle', 'Mossy Pete', 'Rain Check', 'Sellwood', 'Hawthorne', 'Alder St',
  'PDX Gremlin', 'Fog Machine', 'Mt Tabor', 'Powell Pal', 'Burnside', 'Moss Ghost',
  'Steel Bridge', 'Cafe Cat', 'Gorge Gal', 'Bridgetown', 'Rose City', 'Eastside',
];

export const DEPTHS = [
  { name: 'Shallows', metres: 20 },
  { name: 'Twilight', metres: 200 },
  { name: 'Midnight', metres: 1000 },
  { name: 'Abyss', metres: 4000 },
  { name: 'Trench', metres: 10000 },
];

export const REACTIONS = ['gg', 'bruh', 'cooked', 'clutch', 'no way', 'nice', 'oof', 'lol'];

// Indexes into REACTIONS.
export const BOT_SAYS = { boom: [1, 2, 6], clear: [3, 5, 0], over: [0, 5, 7] };

export const TIPS = [
  'The number on a tile counts the mines in the eight tiles touching it.',
  'A 1 with only one closed tile next to it means that tile is a mine.',
  'If every closed tile next to a 1 is also next to a 2, the 2 needs one more mine, so its extra closed tile is one.',
  'A 0 opens every tile around it, so one good tap can clear a whole area.',
  'Flag a mine before you forget it. Hold a tile on a phone, or right-click on a laptop.',
  'Tap a number whose flags already match it to open the rest of its neighbours in one go.',
  'Corners and edges touch fewer tiles, so their numbers are easier to read.',
  'Once you have flagged every mine, anything still closed is safe to open.',
  'Every board can be solved without guessing, so when you feel stuck, look again at pairs of numbers.',
  'Your board starts with a patch already open, so you are never guessing on the first move.',
  'Careful with wrong flags. Tap a number that counts one and it can open a real mine.',
  'Check the edge of your open area first. Most of the easy moves are right next to what you cleared.',
];

const LINES = {
  boom: [
    (n) => `${n} hit a mine. Fresh board.`,
    (n) => `${n} hit a mine, back to zero.`,
    (n) => `Oof, ${n} hit a mine. New board.`,
  ],
  lead: [
    (n) => `${n} is pulling ahead.`,
    (n) => `${n} took the lead.`,
    (n) => `${n} is out front now.`,
  ],
  half: [(n) => `${n} is halfway there.`],
  close: [(n) => `${n} is almost there.`],
  cleared: [(n) => `${n} cleared the board.`],
  win: [(n) => `${n} wins the race.`],
  left: [(n) => `${n} dipped out.`],
  joined: [(n) => `${n} joined the dive.`],
};

// e: { kind, tile, cells, tiles } from explain(). Only the kind is read: the numbers are not known here.
const COACH = {
  flag: 'A flag here was wrong, so a number looked finished when it was not.',
  one: 'This number has as many mines left as closed tiles, so this tile is one of them.',
  pair: 'These two numbers share closed tiles, and together they prove this one is a mine.',
  chain: 'It takes a few steps of numbers to prove this mine. The last step is shown.',
  guess: 'Nothing proved that mine yet. The green tile was a sure one, and the ringed numbers show why.',
};

export function coachLine(e) {
  // no numbers to ring: it took the count of mines left on the whole board
  if (e?.cells?.length === 0 && e.kind !== 'flag') return e.kind === 'guess' ? 'Nothing proved that mine yet. Counting the mines left made the green tile a sure one.' : 'Count the mines left on the whole board. That is what proves this one.';
  return Object.hasOwn(COACH, e?.kind) ? COACH[e.kind] : COACH.guess;
}

// ev: { type, id } from raceEvents. Variant is picked from the id, so the same event always reads the same.
export function callout(ev, nameOf) {
  if (!ev || !Object.hasOwn(LINES, ev.type)) return null;
  const name = nameOf(ev.id);
  if (!name) return null;
  const lines = LINES[ev.type];
  const pick = [...String(ev.id)].reduce((a, c) => a + c.charCodeAt(0), 0) % lines.length;
  return lines[pick](name);
}
