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
  'If a 1\'s closed tiles all touch a 2, and the 2 has one more closed tile, that tile is a mine.',
  'A 0 opens every tile around it, so one good tap can clear a whole area.',
  'Flag a mine before you forget it. Hold a tile on a phone, or right-click on a laptop.',
  'Tap a number whose flags already match it to open the rest of its neighbours in one go.',
  'Corners and edges touch fewer tiles, so their numbers are easier to read.',
  'Once you have flagged every mine, anything still closed is safe to open.',
  'Every board can be solved without guessing, so when you feel stuck, look again at pairs of numbers.',
  'Your board starts with a patch already open, so you are never guessing on the first move.',
  'Careful with wrong flags. Tap a number that counts one and it can open a real mine.',
  'Check the edge of your open area first. Most of the easy moves are right next to what you cleared.',
  'On a phone, pinch to zoom in on the board. Pinch back out to see all of it.',
  'Press 1 to 8 for a quick reaction. Everyone in the room sees it.',
  'A refresh keeps your seat in the room, so you can jump straight back in.',
  'The daily dive is one board a day, the same for everyone. Beat the clock.',
  'Keep an eye out for sightings. About one race in three has one, 12 to 40 seconds in.',
  'If the host leaves, a friend takes over the room. The race goes on from where it was.',
  'Got a friend\'s link? Race their ghost on the daily dive, then try to beat it.',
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
  host: [(n) => `${n} is hosting now.`],
  matchpoint: [
    (n) => `${n} is one win away.`,
    (n) => `${n} needs one more win.`,
    (n) => `One more win and ${n} takes it.`,
  ],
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

// index = level - 1. Real animals: only facts we are sure of.
export const SIGHTINGS = [
  { name: 'Orca', line: 'Orcas hunt in family pods, and each pod has calls of its own.' },
  { name: 'Giant Pacific octopus', line: 'Giant Pacific octopuses have three hearts and blue blood.' },
  { name: 'Sperm whale', line: 'Sperm whales can hold their breath for over an hour on a deep dive.' },
  { name: 'Lost diver', line: 'A brass helmet suit is still walking the seabed, so give it room.' },
  { name: 'Leviathan', line: 'Something huge and eel-like turns under the board, then slips away.' },
];

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pad2 = (n) => String(n).padStart(2, '0');
const fmtTime = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${pad2(s % 60)}`;
};
// Junk, NaN and huge values all become a small safe count.
const count = (v) => {
  const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(Math.max(Math.floor(n), 0), 99999999) : 0;
};
const pct = (v) => Math.min(count(v), 100);

// value: untouched = clean races, sprint = ms, photo = pct, boom = booms, steady = booms per race,
// stubborn = attempts, deep = pct, diver = races.
export function awardLine(kind, value) {
  switch (kind) {
    case 'untouched': return { title: 'Untouched', line: `Cleared ${plural(count(value), 'race')} with not one boom.` };
    case 'sprint': return { title: 'Sprint', line: `Fastest clear of the match: ${fmtTime(count(value))}.` };
    case 'photo': return { title: 'So close', line: `Lost a race at ${pct(value)}%. The next one is yours.` };
    case 'boom': return { title: 'Brave hands', line: `${plural(count(value), 'boom')}. Brave, and you kept going.` };
    case 'steady': return { title: 'Steady hand', line: `Fewest booms of anyone: ${Math.round((Number.isFinite(value) ? Math.min(Math.max(value, 0), 99) : 0) * 10) / 10} a race.` };
    case 'stubborn': return { title: 'Never gave up', line: `${count(value)} attempts at one race, and you stayed in.` };
    case 'deep': return { title: 'Deep reach', line: `Got ${pct(value)}% of the way through a board.` };
    case 'diver': return { title: 'Regular diver', line: `${plural(count(value), 'race')} on the dive. Thanks for coming down.` };
    default: return { title: 'Diver', line: 'Good to have you on the dive.' };
  }
}
