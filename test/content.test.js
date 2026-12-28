import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOT_NAMES, TIPS, callout } from '../js/content.js';

const TYPES = ['boom', 'lead', 'half', 'close', 'cleared', 'win', 'left', 'joined'];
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

test('tips: 10+, unique, one short sentence each', () => {
  assert.ok(TIPS.length >= 10);
  assert.equal(new Set(TIPS).size, TIPS.length);
  for (const t of TIPS) {
    assert.equal(typeof t, 'string');
    assert.ok(t.length > 10 && t.length <= 160, t);
    assert.match(t, /[.!?]$/);
  }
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
