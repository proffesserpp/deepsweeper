import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOT_NAMES, TIPS, DEPTHS, REACTIONS, BOT_SAYS, callout, coachLine, SIGHTINGS, awardLine } from '../js/content.js';

const TYPES = ['boom', 'lead', 'half', 'close', 'cleared', 'win', 'left', 'joined', 'matchpoint', 'host'];
const LONG = 'Steel Bridge';
const IDS = Array.from({ length: 40 }, (_, i) => `p${i}${'abcdefgh'[i % 8]}`);

test('bot names: 16+, unique, max 12 characters', () => {
  assert.ok(BOT_NAMES.length >= 16);
  assert.equal(new Set(BOT_NAMES).size, BOT_NAMES.length);
  for (const n of BOT_NAMES) {
    assert.equal(typeof n, 'string');
    assert.ok(n.length >= 1 && n.length <= 12, n);
  }
});

test('tips: 10 to 19, unique, one short sentence each, under 110 characters', () => {
  assert.ok(TIPS.length >= 10 && TIPS.length <= 19, `${TIPS.length}`);
  assert.equal(new Set(TIPS).size, TIPS.length);
  for (const t of TIPS) {
    assert.equal(typeof t, 'string');
    assert.ok(t.length > 10 && t.length < 110, `${t} (${t.length})`);
    assert.match(t, /[.!?]$/);
    assert.doesNotMatch(t, /—/);
    assert.doesNotMatch(t, /\p{Extended_Pictographic}/u);
  }
});

test('tips: cover pinch, reactions 1 to 8, the seat on refresh, the daily dive, sightings, host and ghosts', () => {
  const has = (re) => TIPS.some((t) => re.test(t));
  assert.ok(has(/pinch/i));
  assert.ok(has(/1 to 8/));
  assert.ok(has(/refresh/i));
  assert.ok(has(/daily dive/i));
  assert.ok(has(/sighting/i));
  assert.ok(has(/host leaves/i));
  assert.ok(has(/ghost/i));
});

test('tips: none says the host has to keep the game open', () => {
  for (const t of TIPS) assert.doesNotMatch(t, /host.*(keep|stay|open)|(keep|stay).*open/i, t);
});

test('callout host: "X is hosting now."', () => {
  assert.equal(callout({ type: 'host', id: 'p1' }, () => 'Kai'), 'Kai is hosting now.');
});

test('callout names the right player for every type', () => {
  for (const type of TYPES) {
    for (const id of IDS) {
      const s = callout({ type, id }, (x) => (x === id ? LONG : 'Nobody'));
      assert.ok(s && s.includes(LONG), `${type} ${id}: ${s}`);
      assert.ok(!s.includes('Nobody'));
    }
  }
});

test('callout stays within 42 characters with a 12-character name', () => {
  for (const type of TYPES) {
    for (const id of IDS) {
      const s = callout({ type, id }, () => LONG);
      assert.ok(s.length <= 42, `${s} (${s.length})`);
    }
  }
});

test('boom and lead have at least 3 variants', () => {
  for (const type of ['boom', 'lead']) {
    const seen = new Set(IDS.map((id) => callout({ type, id }, () => 'Ann')));
    assert.ok(seen.size >= 3, `${type}: ${seen.size}`);
  }
});

test('unknown type, missing event or unnamed player gives null', () => {
  assert.equal(callout({ type: 'nope', id: 'a' }, () => 'Ann'), null);
  assert.equal(callout(null, () => 'Ann'), null);
  assert.equal(callout({ type: 'win', id: 'a' }, () => undefined), null);
  assert.equal(callout({ type: '__proto__', id: 'a' }, () => 'Ann'), null);
});

test('same event always gives the same line', () => {
  assert.equal(callout({ type: 'lead', id: 'xyz' }, () => 'Ann'), callout({ type: 'lead', id: 'xyz' }, () => 'Ann'));
});

test('depths: 5 in order, names and metres rise', () => {
  assert.equal(DEPTHS.length, 5);
  assert.deepEqual(DEPTHS.map((d) => d.name), ['Shallows', 'Twilight', 'Midnight', 'Abyss', 'Trench']);
  assert.deepEqual(DEPTHS.map((d) => d.metres), [20, 200, 1000, 4000, 10000]);
});

test('reactions: 8 unique, friendly, max 10 characters', () => {
  assert.equal(REACTIONS.length, 8);
  assert.equal(new Set(REACTIONS).size, 8);
  for (const r of REACTIONS) {
    assert.equal(typeof r, 'string');
    assert.ok(r.length >= 1 && r.length <= 10, r);
    assert.doesNotMatch(r, /[—\p{Extended_Pictographic}]/u);
  }
});

test('bot says: valid indexes into REACTIONS for boom, clear and over', () => {
  for (const kind of ['boom', 'clear', 'over']) {
    const list = BOT_SAYS[kind];
    assert.ok(Array.isArray(list) && list.length >= 1, kind);
    for (const i of list) assert.ok(Number.isInteger(i) && i >= 0 && i < REACTIONS.length, `${kind} ${i}`);
  }
});

test('coachLine: a plain sentence for every kind, short, no em dash', () => {
  const kinds = ['flag', 'one', 'pair', 'chain', 'guess'];
  const seen = new Set();
  for (const kind of kinds) {
    const s = coachLine({ kind, tile: 3, cells: [1, 2], tiles: [4] });
    assert.equal(typeof s, 'string');
    assert.ok(s.length > 10 && s.length <= 100, `${kind}: ${s}`);
    assert.match(s, /^[A-Z].*[.!?]$/);
    assert.doesNotMatch(s, /—/);
    seen.add(s);
  }
  assert.equal(seen.size, kinds.length);
});

test('coachLine: the flag line says a wrong flag opened the mine, the guess line says nothing proved it', () => {
  assert.match(coachLine({ kind: 'flag', cells: [1] }), /flag here was wrong/);
  assert.match(coachLine({ kind: 'guess', cells: [] }), /Nothing proved/);
});

test('coachLine: tolerates junk and unknown kinds', () => {
  for (const e of [null, undefined, {}, { kind: '__proto__' }, { kind: 'constructor' }, { kind: 'nope' }]) {
    const s = coachLine(e);
    assert.equal(typeof s, 'string');
    assert.ok(s.length > 0);
  }
});

test('matchpoint: names the player, three variants', () => {
  const seen = new Set(IDS.map((id) => callout({ type: 'matchpoint', id }, () => 'Ann')));
  assert.ok(seen.size >= 3, `${seen.size}`);
  for (const s of seen) assert.match(s, /^Ann .*\.$|^One more win and Ann takes it\.$/);
});

test('sightings: 5 entries in level order, one short plain sentence each', () => {
  assert.equal(SIGHTINGS.length, 5);
  assert.deepEqual(SIGHTINGS.map((s) => s.name), ['Orca', 'Giant Pacific octopus', 'Sperm whale', 'Lost diver', 'Leviathan']);
  for (const s of SIGHTINGS) {
    assert.equal(typeof s.line, 'string');
    assert.ok(s.line.length <= 70, `${s.line} (${s.line.length})`);
    assert.match(s.line, /[.!?]$/);
    assert.equal((s.line.match(/[.!?]/g) || []).length, 1, s.line);
    assert.doesNotMatch(s.line, /—/);
    assert.doesNotMatch(s.line, /\p{Extended_Pictographic}/u);
  }
});

test('awardLine: every kind has a title up to 16 and a line up to 60', () => {
  const kinds = ['untouched', 'sprint', 'photo', 'boom', 'steady', 'stubborn', 'deep', 'diver'];
  const values = [0, 1, 2, 4, 12, 67000, 90, 999999, 1e300];
  for (const kind of kinds) {
    for (const v of values) {
      const a = awardLine(kind, v);
      assert.ok(a.title.length >= 1 && a.title.length <= 16, `${kind} title: ${a.title}`);
      assert.ok(a.line.length >= 1 && a.line.length <= 60, `${kind} ${v}: ${a.line}`);
      assert.match(a.line, /[.!?]$/);
      assert.doesNotMatch(a.line, /—/);
      assert.doesNotMatch(a.line, /\p{Extended_Pictographic}/u);
    }
  }
});

test('awardLine: sprint formats ms like 1:07', () => {
  assert.match(awardLine('sprint', 67000).line, /1:07/);
  assert.match(awardLine('sprint', 5000).line, /0:05/);
});

test('awardLine: steady carries booms per race, stubborn counts attempts', () => {
  assert.match(awardLine('steady', 1.33).line, /1\.3 a race/);
  assert.match(awardLine('steady', 0).line, / 0 a race/);
  assert.match(awardLine('stubborn', 5).line, /^5 attempts/);
});

test('awardLine: junk values and unknown kinds never throw and stay short', () => {
  const junk = [null, undefined, NaN, -5, '12', 'x', {}, [], Symbol('s'), Infinity];
  for (const kind of ['untouched', 'sprint', 'photo', 'boom', 'steady', 'stubborn', 'deep', 'diver']) {
    for (const v of junk) {
      const a = awardLine(kind, v);
      assert.ok(a.title.length <= 16 && a.line.length <= 60, `${kind} ${String(v)}`);
    }
  }
  for (const kind of [undefined, null, '__proto__', 'constructor', 'nope']) {
    const a = awardLine(kind, 3);
    assert.equal(typeof a.title, 'string');
    assert.ok(a.title.length <= 16 && a.line.length <= 60 && a.line.length > 0);
  }
});

test('coachLine has its own words when only the mine counter proves it', () => {
  for (const kind of ['chain', 'guess']) {
    const line = coachLine({ kind, tile: 1, cells: [], tiles: [1, 2] });
    assert.match(line, /mines left/);
    assert.notEqual(line, coachLine({ kind, tile: 1, cells: [3], tiles: [1, 2] }));
  }
});
