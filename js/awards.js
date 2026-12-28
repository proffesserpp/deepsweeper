// Match awards: one line per player after a match. Pure, no DOM.
// race(runners) is called once per finished race; list(roster) on the podium.

// Rarest first. Each of these at most once; deep and diver repeat.
const MATCH_ORDER = ['sprint', 'stubborn', 'boom', 'photo', 'steady', 'untouched']

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const clampPct = v => Math.min(100, Math.max(0, num(v)))
const idOk = id => typeof id === 'string' && id.length > 0 && id.length <= 64

const fresh = () => ({ races: 0, booms: 0, clears: 0, cleanClears: 0, bestMs: 0, maxK: 0, bestPct: 0, photoPct: 0 })

export function createAwards() {
  let stats = new Map()

  const get = id => {
    if (!stats.has(id)) stats.set(id, fresh())
    return stats.get(id)
  }

  function race(runners) {
    if (!Array.isArray(runners)) return
    const seen = new Set()
    for (const r of runners) {
      if (!r || typeof r !== 'object' || !idOk(r.id) || seen.has(r.id)) continue
      seen.add(r.id)
      const k = Math.max(1, Math.floor(num(r.k, 1)))
      const ms = Math.max(0, num(r.ms))
      const pct = clampPct(r.pct)
      const s = get(r.id)
      s.races++
      s.booms += k - 1
      s.maxK = Math.max(s.maxK, k)
      s.bestPct = Math.max(s.bestPct, pct)
      if (ms > 0) {
        s.clears++
        if (k === 1) s.cleanClears++
        s.bestMs = s.bestMs > 0 ? Math.min(s.bestMs, ms) : ms
      } else if (r.gone !== true && pct >= 90) {
        s.photoPct = Math.max(s.photoPct, pct) // lost at 90% or more; someone who left did not lose
      }
    }
  }

  // Merge the stats of an old id into a new one (reconnects keep the seat).
  function rename(oldId, newId) {
    if (!idOk(oldId) || !idOk(newId) || oldId === newId || !stats.has(oldId)) return
    const a = stats.get(oldId), b = get(newId)
    b.races += a.races
    b.booms += a.booms
    b.clears += a.clears
    b.cleanClears += a.cleanClears
    b.bestMs = b.bestMs > 0 && a.bestMs > 0 ? Math.min(a.bestMs, b.bestMs) : Math.max(a.bestMs, b.bestMs)
    b.maxK = Math.max(a.maxK, b.maxK)
    b.bestPct = Math.max(a.bestPct, b.bestPct)
    b.photoPct = Math.max(a.photoPct, b.photoPct)
    stats.delete(oldId)
  }

  function reset() {
    stats = new Map()
  }

  // Candidates per kind: [score, value] ranked best first; ties keep roster order.
  const candidates = {
    sprint: s => s.bestMs > 0 && [s.bestMs, s.bestMs],                     // fastest clear
    stubborn: s => s.maxK >= 3 && [-s.maxK, s.maxK],                       // most attempts in one race
    boom: s => s.booms >= 4 && [-s.booms, s.booms],                        // most booms
    photo: s => s.photoPct > 0 && [-s.photoPct, Math.round(s.photoPct)],   // lost at 90%+
    steady: s => s.races >= 2 && [s.booms / s.races, Math.round((s.booms / s.races) * 100) / 100], // fewest booms per race
    untouched: s => s.cleanClears >= 1 && [-s.cleanClears, s.cleanClears], // boomless clears
  }

  function list(roster) {
    if (!Array.isArray(roster)) return []
    const order = []
    const ids = new Set()
    for (const m of roster) {
      const id = typeof m === 'string' ? m : m && m.id
      if (!idOk(id) || ids.has(id)) continue
      ids.add(id)
      order.push(id)
    }
    const rank = new Map(order.map((id, i) => [id, i]))
    const raced = order.filter(id => stats.has(id) && stats.get(id).races > 0)

    // Per kind, the eligible people, best first, roster order on ties.
    const cands = {}, vals = {}
    for (const kind of MATCH_ORDER) {
      const list = []
      for (const id of raced) {
        const c = candidates[kind](stats.get(id))
        if (c) list.push({ id, score: c[0], value: c[1] })
      }
      list.sort((a, b) => a.score - b.score || rank.get(a.id) - rank.get(b.id))
      cands[kind] = list.map(x => x.id)
      vals[kind] = new Map(list.map(x => [x.id, x.value]))
    }

    // Maximum matching, kinds in order: a person can give up a kind for someone else (augmenting
    // path), so nobody keeps an award that another player could only get that way. Sprint is
    // never moved: it is the fastest clear, not just any clear.
    const holder = new Map() // id -> kind
    const held = new Map()   // kind -> id
    function place(kind, seen) {
      for (const id of cands[kind]) {
        if (seen.has(id)) continue
        seen.add(id)
        const other = holder.get(id)
        if (other === undefined || (other !== 'sprint' && place(other, seen))) {
          holder.set(id, kind)
          held.set(kind, id)
          return true
        }
      }
      return false
    }
    for (const kind of MATCH_ORDER) place(kind, new Set())

    const out = []
    for (const kind of MATCH_ORDER) {
      const id = held.get(kind)
      if (id !== undefined) out.push([id, kind, vals[kind].get(id)])
    }

    // Everyone else who raced: deep if they reached any tile, otherwise the diver fallback.
    for (const id of raced) {
      if (holder.has(id)) continue
      const s = stats.get(id)
      out.push(s.bestPct > 0 ? [id, 'deep', Math.round(s.bestPct)] : [id, 'diver', s.races])
    }

    // Sort into final order: rarest and most flattering first, then roster order.
    const kindRank = new Map(['sprint', 'stubborn', 'boom', 'photo', 'steady', 'untouched', 'deep', 'diver'].map((k, i) => [k, i]))
    out.sort((a, b) => kindRank.get(a[1]) - kindRank.get(b[1]) || rank.get(a[0]) - rank.get(b[0]))
    return out
  }

  return { reset, race, rename, list }
}
