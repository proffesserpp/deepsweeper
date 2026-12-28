// Reads a boom back to the player: what gave the mine away, or the sure move they missed.
// Works from open numbers and the mine counter only. board.mines is read for the wrong flag case alone.
import { SIZES, neighbors } from './board.js';

// A rule says "`need` mines among `tiles`". Every open number is one. So is the mine counter: cell -1, all closed tiles.
const NOTHING = { need: 0, tiles: [] };
const isCounter = (rule) => rule.cell < 0;
const spots = (rules) => [...new Set(rules.flatMap((r) => r.tiles))];

// What the known tiles leave of a rule.
const rest = (rule, know) => ({ rule, tiles: rule.tiles.filter((t) => !know[t]), need: rule.need - rule.tiles.filter((t) => know[t] === 2).length });

// Everything that follows one or two rules at a time, in rounds, so each tile gets a shortest way there.
// Returns the proof per tile: { v: 1 safe | 2 mine, round, used: the rules of its last step }.
function solve(rules, counter, size) {
  const know = new Uint8Array(size), proofs = [];
  for (let round = 1; ; round++) {
    const left = rules.map((r) => rest(r, know)).filter((r) => r.tiles.length), at = [], found = new Map();
    // If a needs as many more mines than b as a has tiles of its own, those are all mines and b's own are safe.
    const compare = (a, b) => {
      const own = a.tiles.filter((t) => !b.tiles.includes(t));
      if (a.need - b.need !== own.length) return;
      const used = [a.rule, b.rule].filter(Boolean), size = used.length * 1000 + spots(used).length;
      const learn = (t, v) => { if (!(found.get(t)?.size <= size)) found.set(t, { v, round, used, size }); };
      for (const t of own) learn(t, 2);
      for (const t of b.tiles) if (!a.tiles.includes(t)) learn(t, 1);
    };
    const both = (a, b) => { compare(a, b); compare(b, a); };
    for (const a of left) {
      both(a, NOTHING);
      for (const b of new Set(a.tiles.flatMap((t) => at[t] ?? []))) both(a, b);
      for (const t of a.tiles) (at[t] ??= []).push(a);
    }
    if (!found.size) {
      const all = rest(counter, know);
      for (const a of [NOTHING, ...left]) both(all, a);
    }
    if (!found.size) return { proofs, know };
    for (const [t, proof] of found) { proofs[t] = proof; know[t] = proof.v; }
  }
}

// Can tile t be a mine (1) or safe (0) with all these rules kept? Exact: walks outward from t and
// keeps each different state of the rules once, with a bit set of the mine totals that lead there.
function fits(rules, t, mine) {
  const counter = rules.find((r) => isCounter(r.rule)), numbers = rules.filter((r) => r !== counter);
  const at = new Map(), order = [t], seen = new Set(order), ready = new Set();
  numbers.forEach((r, n) => { for (const c of r.tiles) at.set(c, [...(at.get(c) ?? []), n]); });
  const reach = (c) => {
    for (const n of at.get(c) ?? []) if (!ready.has(n)) {
      ready.add(n);
      for (const o of numbers[n].tiles) if (!seen.has(o)) { seen.add(o); order.push(o); }
    }
  };
  const open = numbers.map((r) => r.tiles.length);
  let states = new Map([[String.fromCharCode(...numbers.map((r) => r.need)), 1n]]);
  const place = (c, choices) => {
    const mineIn = at.get(c) ?? [], next = new Map();
    for (const n of mineIn) open[n]--;
    for (const [key, totals] of states) for (const m of choices) {
      const needs = Array.from(key, (ch) => ch.charCodeAt(0));
      if (!mineIn.every((n) => (needs[n] -= m) >= 0 && needs[n] <= open[n])) continue;
      const k = String.fromCharCode(...needs);
      next.set(k, (next.get(k) ?? 0n) | (totals << BigInt(m)));
    }
    states = next;
  };
  for (let q = 0; states.size; q++) {
    if (q === order.length) {
      const other = [...at.keys()].find((c) => !seen.has(c));
      if (other === undefined) break;
      seen.add(other);
      order.push(other);
    }
    reach(order[q]);
    place(order[q], order[q] === t ? [mine] : [0, 1]);
  }
  if (!states.size || !counter) return states.size > 0;
  // tiles no number touches take the mines that are left over
  const [totals] = states.values(), spare = counter.tiles.length - seen.size;
  for (let s = Math.max(0, counter.need - spare); s <= counter.need; s++) if (totals >> BigInt(s) & 1n) return true;
  return false;
}

// Drops every rule the proof does without, the mine counter first.
function needed(rules, t, v) {
  const lean = [...rules].sort((a, b) => a.rule.cell - b.rule.cell);
  for (const r of [...lean]) {
    const less = lean.filter((o) => o !== r);
    if (!fits(less, t, v === 1 ? 1 : 0)) lean.splice(lean.indexOf(r), 1);
  }
  return lean.map((r) => r.rule);
}

// Called right after a boom on mine i, field as act() left it.
// Returns { kind, tile, cells: the numbers, tiles: the closed tiles they talk about }. `cells` is empty when it takes the mine counter.
export function explain(board, { open, flags }, i) {
  const rules = [], closed = [...open.keys()].filter((t) => !open[t]);
  open.forEach((o, cell) => {
    const tiles = o ? neighbors(board, cell).filter((t) => !open[t]) : [];
    if (tiles.length) rules.push({ cell, need: board.nums[cell], tiles });
  });
  const counter = { cell: -1, need: SIZES[board.size].mines, tiles: closed };
  const { proofs, know } = solve(rules, counter, open.length);
  const show = (kind, tile, used) => ({ kind, tile, cells: used.some(isCounter) ? [] : used.map((r) => r.cell), tiles: spots(used) });

  // Numbers whose tap would have opened exactly this mine. A mine without a flag beside a full count means one of the flags is wrong.
  const chorded = rules.filter((r) => r.tiles.filter((t) => flags[t]).length === r.need && r.tiles.find((t) => board.mines[t] && !flags[t]) === i);
  const wrong = chorded.flatMap((r) => r.tiles.filter((t) => flags[t] && !board.mines[t]).map((tile) => {
    const seen = proofs[tile]?.round === 1 && !proofs[tile].used.some(isCounter);
    return { tile, used: seen ? proofs[tile].used : [r], size: seen ? proofs[tile].size : 1e6 + r.need };
  })).sort((a, b) => a.size - b.size)[0];
  if (wrong) return show('flag', wrong.tile, wrong.used);

  const proof = proofs[i];
  if (proof) return show(proof.round > 1 || proof.used.some(isCounter) ? 'chain' : ['one', 'pair'][proof.used.length - 1], i, proof.used);

  // Rare: only three or more numbers taken together settle it.
  const left = [...rules, counter].map((r) => rest(r, know)).filter((r) => r.tiles.length);
  if (!fits(left, i, 0)) return show('chain', i, needed(left, i, 2));

  // A board is solvable from its start, so while tiles are left at least one is provably safe.
  const far = (t) => Math.max(Math.abs(t % board.w - i % board.w), Math.abs(Math.floor(t / board.w) - Math.floor(i / board.w)));
  const [tile] = closed.filter((t) => know[t] === 1).sort((a, b) => far(a) - far(b) || proofs[a].round - proofs[b].round || proofs[a].size - proofs[b].size);
  const used = new Set(), trail = new Set([tile]);
  for (const t of trail) for (const r of proofs[t].used) {
    used.add(r);
    for (const o of r.tiles) if (proofs[o]?.round < proofs[t].round) trail.add(o);
  }
  return show('guess', tile, needed([...used].map((r) => rest(r, [])), tile, 1));
}
