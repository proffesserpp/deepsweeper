// The referee. Pure: no DOM, no timers, no Math.random; `now` in ms comes from the caller. See SPEC.md.
import { SIZES, makeBoard, createField, progress, packOpen, unpackOpen } from './board.js'
import { createBot } from './bots.js'
import { BOT_NAMES } from './content.js'
import { FLAGS } from './flags.js'

export const MAX_PLAYERS = 8, WINS = 3, COUNTDOWN = 3000, GRACE = 1200, OVER = 7000, RESTART = 1500
const TRUST = 2000, BOT_STEP = 100

// Capped in UTF-16 units and free of control characters and lone surrogates, so the View stays small.
function cleanName(v) {
  if (typeof v !== 'string') return 'Player'
  let out = ''
  for (const c of v.slice(0, 200).trim()) {
    if (/[\p{Cc}\p{Cs}]/u.test(c)) continue
    if (out.length + c.length > 12) break
    out += c
  }
  return out.trim() || 'Player'
}
const cleanFlag = v => FLAGS.some(f => f.id === v) ? v : FLAGS[0].id
const nextSeed = (seed, n) => Math.imul(seed ^ n, 0x9E3779B1) + 0x6D2B79F5 >>> 0

export function createHost(me) {
  let size = 'medium', screen = 'lobby', race = null, races = 0, botCount = 0, friends = new Map()
  const roster = [{ id: me.id, name: cleanName(me.name), flag: cleanFlag(me.flag), bot: null, wins: 0 }]
  const gone = new Set() // ids of people who left but stay listed until the next race
  const inbox = new Map() // id -> latest Report, judged at the next tick because only tick knows the time
  const offset = [...String(me.id)].reduce((a, c) => a + c.charCodeAt(0), 0)

  const member = id => roster.find(m => m.id === id)
  const runner = id => race?.runners.find(r => r.id === id)
  // cached: a junk report must not cost a board generation every time it arrives
  function boardFor(k) {
    if (!race.boards.has(k)) race.boards.set(k, makeBoard(size, race.seed, k))
    return race.boards.get(k)
  }

  function remove(id) {
    roster.splice(roster.findIndex(m => m.id === id), 1)
    gone.delete(id)
    if (race) race.runners = race.runners.filter(r => r.id !== id)
  }

  // Brings the roster in line with who is connected.
  function sync() {
    for (const m of [...roster.slice(1)]) {
      if (m.bot !== null) continue
      const d = friends.get(m.id), r = runner(m.id)
      if (d) {
        m.name = cleanName(d.name); m.flag = cleanFlag(d.flag)
        gone.delete(m.id)
        if (r) r.gone = false
      } else if (r) {
        gone.add(m.id)
        r.gone = true
      } else remove(m.id)
    }
    for (const [id, d] of friends) {
      if (member(id)) continue
      if (roster.length >= MAX_PLAYERS) {
        // the last bot makes room, but never the one that just won
        const bot = roster.findLast(m => m.bot !== null && m.wins < WINS && m.id !== race?.winner && !runner(m.id)?.ms)
        if (!bot) continue
        remove(bot.id)
      }
      const at = roster.findIndex(m => m.bot !== null)
      roster.splice(at < 0 ? roster.length : at, 0, { id, name: cleanName(d.name), flag: cleanFlag(d.flag), bot: null, wins: 0 })
    }
  }

  function clearOut() {
    for (const id of [...gone]) remove(id)
    sync()
    inbox.clear()
  }

  function startRace(now, seed) {
    race = null
    clearOut()
    const board = makeBoard(size, seed, 1), open = packOpen(createField(board).open)
    race = {
      n: ++races, seed, phase: 'countdown', at: now, winner: null, graceEnd: 0, botT: 0, boards: new Map([[1, board]]),
      runners: roster.map((m, i) => ({
        id: m.id, k: 1, open, pct: 0, ms: 0, place: 0, gone: false,
        bot: m.bot === null ? null : createBot(size, seed, m.bot, i),
      })),
    }
    screen = 'race'
  }

  function cleared(r, ms, now) {
    r.ms = Math.max(1, Math.round(ms))
    r.pct = 100
    race.graceEnd ||= now + GRACE
  }

  // A Report from another machine: all of it is checked before any of it is believed.
  function judge(r, rep, now) {
    if (rep.n !== race.n || !Number.isInteger(rep.k) || rep.k < r.k || rep.k > r.k + 5) return
    if (typeof rep.open !== 'string' || rep.open.length > 100) return
    const board = boardFor(rep.k)
    const open = unpackOpen(rep.open, board)
    if (!open) return
    r.k = rep.k; r.open = rep.open
    r.pct = Math.floor(progress(board, open) * 100)
    if (board.mines.every((mine, i) => mine || open[i])) {
      const seen = now - race.at
      cleared(r, Number.isFinite(rep.ms) ? Math.min(seen + TRUST, Math.max(seen - TRUST, rep.ms)) : seen, now)
    }
  }

  // Small steps, so a host tab that ticks rarely still times the bots properly.
  function runBots(now) {
    const bots = race.runners.filter(r => r.bot), elapsed = now - race.at
    let first = Math.min(...race.runners.filter(r => r.ms).map(r => r.ms))
    while (race.botT < elapsed && race.botT < first + GRACE) {
      race.botT = Math.min(elapsed, race.botT + BOT_STEP)
      for (const r of bots) {
        if (r.ms) continue
        r.bot.tick(race.botT)
        const { k, board, field } = r.bot
        r.k = k; r.open = packOpen(field.open)
        r.pct = Math.floor(progress(board, field.open) * 100)
        if (!field.left) { cleared(r, race.botT, now); first = Math.min(first, r.ms) }
      }
    }
  }

  function finish(now) {
    const order = race.runners.toSorted((a, b) => (a.ms || Infinity) - (b.ms || Infinity) || b.pct - a.pct)
    order.forEach((r, i) => { r.place = i + 1 })
    race.winner = order[0].id
    member(race.winner).wins++
    race.phase = 'over'
    race.at = now
  }

  function advance(now) {
    if (screen !== 'race') return
    if (race.phase === 'countdown') {
      // go starts when it is announced, so a late tick gives nobody a head start
      if (now - race.at >= COUNTDOWN) { race.phase = 'go'; race.at = now }
    } else if (race.phase === 'go') {
      for (const [id, rep] of inbox) {
        const r = runner(id)
        if (r && !r.bot && !r.ms) judge(r, rep, now)
      }
      runBots(now)
      if (race.graceEnd && now >= race.graceEnd) finish(now)
    } else if (now - race.at >= OVER) {
      if (roster.some(m => m.wins >= WINS)) screen = 'podium'
      else startRace(now, nextSeed(race.seed, race.n))
    }
    inbox.clear()
  }

  function view(now) {
    let r = null
    if (race) {
      const left = race.phase === 'countdown' ? COUNTDOWN : OVER
      const t = race.phase === 'go' ? now - race.at : screen === 'podium' ? 0 : Math.max(0, left - (now - race.at))
      r = {
        n: race.n, seed: race.seed, phase: race.phase, t: Math.round(t), winner: race.winner,
        runners: race.runners.map(({ id, k, open, pct, ms, place, gone }) => ({ id, k, open, pct, ms, place, gone })),
      }
    }
    return { v: 1, screen, size, roster: roster.map(m => ({ ...m })), race: r }
  }

  return {
    setMe({ name, flag }) { roster[0].name = cleanName(name); roster[0].flag = cleanFlag(flag) },
    setSize(s) { if (screen === 'lobby' && Object.hasOwn(SIZES, s)) size = s },
    addBot() {
      if (screen !== 'lobby' || roster.length >= MAX_PLAYERS) return
      const used = new Set(roster.map(m => m.name)), flags = new Set(roster.map(m => m.flag))
      let i = offset + botCount
      for (let tries = 0; used.has(cleanName(BOT_NAMES[i % BOT_NAMES.length])) && tries < BOT_NAMES.length; tries++) i++
      roster.push({
        id: 'bot' + ++botCount, name: cleanName(BOT_NAMES[i % BOT_NAMES.length]),
        flag: (FLAGS.find(f => !flags.has(f.id)) ?? FLAGS[0]).id, bot: 0, wins: 0,
      })
    },
    cycleBot(id) { const m = member(id); if (screen === 'lobby' && m && m.bot !== null) m.bot = (m.bot + 1) % 3 },
    removeBot(id) { if (screen === 'lobby' && typeof member(id)?.bot === 'number') { remove(id); sync() } },
    peers(map) {
      friends = new Map()
      for (const [id, d] of map) {
        if (!d || typeof d !== 'object' || id === me.id || (member(id) && member(id).bot !== null)) continue
        friends.set(id, d)
        inbox.set(id, d)
      }
      sync()
    },
    report(rep) { if (rep) inbox.set(me.id, rep) },
    start(now, seed) {
      if (screen === 'race') return
      for (const m of roster) m.wins = 0
      startRace(now, seed >>> 0)
    },
    toLobby() {
      screen = 'lobby'
      race = null
      for (const m of roster) m.wins = 0
      clearOut()
    },
    tick(now) { advance(now); return view(now) },
  }
}

// Who is ahead: whoever led before keeps it until somebody is strictly further.
const leaders = new WeakMap()
function leader(view) {
  if (leaders.has(view)) return leaders.get(view)
  let best = null
  for (const r of view.race?.runners ?? []) if (!r.gone && r.pct > 10 && (!best || r.pct > best.pct)) best = r
  return best?.id ?? null
}

export function raceEvents(prev, view) {
  const out = []
  if (!prev) return out
  const add = (type, id) => out.push({ type, id })
  const a = prev.race, b = view.race
  const before = new Set(prev.roster.map(m => m.id)), after = new Set(view.roster.map(m => m.id))
  for (const id of after) if (!before.has(id)) add('joined', id)
  for (const id of before) if (!after.has(id) && !a?.runners.some(r => r.id === id && r.gone)) add('left', id)
  if (!b) return out
  const same = a?.n === b.n
  if (same) {
    const old = new Map(a.runners.map(r => [r.id, r]))
    for (const r of b.runners) {
      const o = old.get(r.id)
      if (!o) continue
      if (r.gone && !o.gone) add('left', r.id)
      if (r.k > o.k) add('boom', r.id)
      if (r.ms && !o.ms) add('cleared', r.id)
      else if (!r.ms) {
        if (r.pct >= 90 && o.pct < 90) add('close', r.id)
        else if (r.pct >= 50 && o.pct < 50) add('half', r.id)
      }
    }
    const was = leader(prev)
    let now = b.runners.find(r => r.id === was && !r.gone) ?? null
    for (const r of b.runners) if (!r.gone && r.pct > 10 && (!now || r.pct > now.pct)) now = r
    leaders.set(view, now?.id ?? null)
    if (now && now.id !== was && now.pct > 10 && b.phase === 'go') add('lead', now.id)
  }
  if (b.phase === 'over' && b.winner && !(same && a.phase === 'over')) add('win', b.winner)
  return out
}
