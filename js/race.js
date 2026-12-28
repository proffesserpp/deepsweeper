// The referee. Pure: no DOM, no timers, no Math.random; `now` in ms comes from the caller. See SPEC.md.
import { createAwards } from './awards.js'
import { SIZES, makeBoard, createField, progress, packOpen, unpackOpen } from './board.js'
import { createBot } from './bots.js'
import { BOT_NAMES, BOT_SAYS, REACTIONS } from './content.js'
import { FLAGS } from './flags.js'

export const MAX_PLAYERS = 8, WINS = 3, COUNTDOWN = 3000, GRACE = 1200, OVER = 7000, RESTART = 1500
const TRUST = 2000, BOT_STEP = 100
const SAY_GAP = 1500, BOT_QUIET = 4000
const AWAY = 45000
const isSeat = v => typeof v === 'string' && /^[a-z0-9]{16,32}$/.test(v)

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
  let size = 'medium', screen = 'lobby', race = null, races = 0, dive = 0, botCount = 0, friends = new Map()
  let mine = null, botSpoke = -Infinity
  const roster = [{ id: me.id, name: cleanName(me.name), flag: cleanFlag(me.flag), bot: null, wins: 0, say: null }]
  const picks = new Map([[me.id, roster[0].flag]]) // the flag each person asked for; the roster has the one they got
  const spoke = new Map() // id -> when their last say was taken
  const away = new Map() // id of a person who dropped -> when their seat is freed (null until a tick dates it)
  const seats = new Map() // id -> that person's secret. Kept off the roster so it can never reach a View.
  const retired = new Set() // ids whose seat moved to a newer one; never listened to again
  const sayBase = new Map() // id -> added to their say counter, which starts over after a refresh
  const awards = createAwards()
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
    for (const map of [away, seats, sayBase, picks, spoke]) map.delete(id)
    if (race) race.runners = race.runners.filter(r => r.id !== id)
  }

  // The same person under a new id: everything they had follows.
  function rekey(m, id, say) {
    const old = m.id, base = sayBase.get(old) ?? 0, count = m.say?.[1] ?? 0
    for (const map of [seats, picks, spoke]) if (map.has(old)) map.set(id, map.get(old))
    // a page that was not reloaded resends its last say; that one must not play again
    sayBase.set(id, say?.[1] === count - base ? base : count)
    for (const map of [away, seats, sayBase, picks, spoke]) map.delete(old)
    const r = runner(old)
    if (r) { r.id = id; r.gone = false }
    if (race?.winner === old) race.winner = id
    awards.rename(old, id)
    m.id = id
    delete m.away
    retired.add(old)
    friends.delete(old)
    inbox.delete(old)
  }

  const seatHolder = seat => roster.find(m => seats.get(m.id) === seat)
  const claim = (id, seat) => { if (isSeat(seat) && !seatHolder(seat)) seats.set(id, seat) }

  // Brings the roster in line with who is connected.
  function sync() {
    for (const [id, d] of friends) {
      const m = !member(id) && isSeat(d.seat) && seatHolder(d.seat)
      if (m) rekey(m, id, d.say)
    }
    for (const m of [...roster.slice(1)]) {
      if (m.bot !== null) continue
      const d = friends.get(m.id), r = runner(m.id)
      if (d) {
        m.name = cleanName(d.name); picks.set(m.id, cleanFlag(d.flag))
        away.delete(m.id)
        delete m.away
        if (r) r.gone = false
        claim(m.id, d.seat)
      } else {
        if (!away.has(m.id)) away.set(m.id, null)
        m.away = true
        if (r) r.gone = true
      }
    }
    for (const [id, d] of friends) {
      if (member(id)) continue
      if (roster.length >= MAX_PLAYERS) {
        // the last bot makes room, then the last away person, but never one that just won
        const spare = m => m.wins < WINS && m.id !== race?.winner && !runner(m.id)?.ms
        const out = roster.findLast(m => m.bot !== null && spare(m)) ?? roster.findLast(m => m.away && spare(m))
        if (!out) continue
        remove(out.id)
      }
      const at = roster.findIndex(m => m.bot !== null)
      picks.set(id, cleanFlag(d.flag))
      claim(id, d.seat)
      roster.splice(at < 0 ? roster.length : at, 0, { id, name: cleanName(d.name), flag: null, bot: null, wins: 0, say: null })
    }
    dealFlags()
  }

  // No two alike: picks go to people in roster order, then whoever lost out, then bots keep or move.
  function dealFlags() {
    const used = new Set(), rest = []
    const take = (m, f) => { m.flag = f; used.add(f) }
    for (const m of roster) {
      if (m.bot !== null) continue
      if (used.has(picks.get(m.id))) rest.push(m); else take(m, picks.get(m.id))
    }
    // those who can keep their current flag do so before anyone is handed a new one
    for (const m of roster) if (m.bot !== null) rest.push(m)
    const keep = rest.filter(m => m.flag && !used.has(m.flag) && used.add(m.flag))
    for (const m of rest) if (!keep.includes(m)) take(m, FLAGS.find(f => !used.has(f.id)).id)
  }

  // A say is [index into REACTIONS, counter]. Taken when the counter rises, at most one per SAY_GAP.
  // Reports repeat, so a too-early one is taken once the gap has passed.
  function hear(now) {
    for (const m of roster) {
      if (m.bot !== null) continue
      const say = (m.id === me.id ? mine : friends.get(m.id))?.say
      if (!Array.isArray(say) || say.length !== 2) continue
      const i = say[0], n = say[1] + (sayBase.get(m.id) ?? 0)
      if (!Number.isInteger(i) || i < 0 || i >= REACTIONS.length || !Number.isSafeInteger(say[1]) || say[1] <= 0) continue
      if (n <= (m.say?.[1] ?? 0) || now - spoke.get(m.id) < SAY_GAP) continue
      m.say = [i, n]
      spoke.set(m.id, now)
    }
  }

  // One bot at a time. The phrase comes from the race's own numbers, so it replays the same.
  function botSay(id, kind, pick, now) {
    const m = member(id)
    if (!m || now - botSpoke < BOT_QUIET) return false
    m.say = [BOT_SAYS[kind][pick % BOT_SAYS[kind].length], (m.say?.[1] ?? 0) + 1]
    botSpoke = now
    return true
  }

  // A dropped person's seat lasts AWAY ms, and always to the end of a race they are in.
  function expire(now) {
    let freed = false
    for (const [id, until] of away) {
      if (until === null) away.set(id, now + AWAY)
      else if (now >= until && !(screen === 'race' && runner(id)) && !(screen === 'podium' && member(id).wins >= WINS)) {
        remove(id)
        freed = true
      }
    }
    if (freed) sync() // somebody may have been waiting for the room
  }

  function startRace(now, seed) {
    race = null
    sync()
    inbox.clear()
    const board = makeBoard(size, seed, 1), open = packOpen(createField(board).open)
    race = {
      n: ++races, dive: ++dive, talked: false, seed, phase: 'countdown', at: now, winner: null, graceEnd: 0, botT: 0, boards: new Map([[1, board]]),
      runners: roster.filter(m => !m.away).map((m, i) => ({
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
    // every boom costs RESTART ms; without this a junk k makes us build and keep a new board each tick
    if (rep.k > 6 + (now - race.at) / RESTART) return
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
        const was = r.k
        r.bot.tick(race.botT)
        const { k, board, field } = r.bot
        r.k = k; r.open = packOpen(field.open)
        r.pct = Math.floor(progress(board, field.open) * 100)
        const pick = (race.seed >>> 8) + k + roster.findIndex(m => m.id === r.id)
        if (!field.left) {
          cleared(r, race.botT, now); first = Math.min(first, r.ms)
          botSay(r.id, 'clear', pick, now)
        } else if (k > was && pick % 2) botSay(r.id, 'boom', pick >> 1, now) // every other boom is plenty
      }
    }
  }

  function finish(now) {
    const order = race.runners.toSorted((a, b) => (a.ms || Infinity) - (b.ms || Infinity) || b.pct - a.pct)
    order.forEach((r, i) => { r.place = i + 1 })
    race.winner = order[0].id
    member(race.winner).wins++
    awards.race(race.runners)
    race.phase = 'over'
    race.at = now
  }

  function advance(now) {
    if (screen !== 'race') return inbox.clear()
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
    } else if (now - race.at < OVER) {
      // one bot has the last word, as soon as the bots have been quiet long enough
      const bots = race.runners.filter(r => r.bot)
      if (!race.talked && bots.length) {
        const pick = (race.seed >>> 8) + race.n
        race.talked = botSay(bots[pick % bots.length].id, 'over', pick, now)
      }
    } else {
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
        n: race.n, dive: race.dive, seed: race.seed, phase: race.phase, t: Math.round(t), winner: race.winner,
        runners: race.runners.map(({ id, k, open, pct, ms, place, gone }) => ({ id, k, open, pct, ms, place, gone })),
      }
    }
    const v = { v: 1, screen, size, roster: roster.map(m => ({ ...m })), race: r }
    if (screen === 'podium') v.awards = awards.list(roster)
    return v
  }

  return {
    setMe({ name, flag }) { roster[0].name = cleanName(name); picks.set(me.id, cleanFlag(flag)); dealFlags() },
    setSize(s) { if (screen === 'lobby' && Object.hasOwn(SIZES, s)) size = s },
    addBot() {
      if (screen !== 'lobby' || roster.length >= MAX_PLAYERS) return
      const used = new Set(roster.map(m => m.name))
      let i = offset + botCount
      for (let tries = 0; used.has(cleanName(BOT_NAMES[i % BOT_NAMES.length])) && tries < BOT_NAMES.length; tries++) i++
      roster.push({
        id: 'bot' + ++botCount, name: cleanName(BOT_NAMES[i % BOT_NAMES.length]),
        flag: null, bot: 0, wins: 0, say: null,
      })
      dealFlags()
    },
    cycleBot(id) { const m = member(id); if (screen === 'lobby' && m && m.bot !== null) m.bot = (m.bot + 1) % 3 },
    removeBot(id) { if (screen === 'lobby' && typeof member(id)?.bot === 'number') { remove(id); sync() } },
    peers(map) {
      friends = new Map()
      for (const [id, d] of map) {
        if (!d || typeof d !== 'object' || id === me.id || retired.has(id) || (member(id) && member(id).bot !== null)) continue
        friends.set(id, d)
        inbox.set(id, d)
      }
      sync()
    },
    report(rep) { if (rep) { mine = rep; inbox.set(me.id, rep) } },
    start(now, seed) {
      if (screen === 'race') return
      for (const m of roster) m.wins = 0
      dive = 0
      awards.reset()
      startRace(now, seed >>> 0)
    },
    toLobby() {
      screen = 'lobby'
      race = null
      for (const m of roster) m.wins = 0
      sync()
      inbox.clear()
    },
    tick(now) { hear(now); advance(now); expire(now); return view(now) },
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
  const add = (type, id, more) => out.push({ type, id, ...more })
  const a = prev.race, b = view.race
  const before = new Set(prev.roster.map(m => m.id)), after = new Set(view.roster.map(m => m.id))
  for (const id of after) if (!before.has(id)) add('joined', id)
  const said = new Map(prev.roster.map(m => [m.id, m.say?.[1] ?? 0]))
  for (const m of view.roster) if (m.say && said.has(m.id) && m.say[1] > said.get(m.id)) add('say', m.id, { i: m.say[0] })
  // a new id under the same name is somebody back in their seat, not one out and one in
  const back = m => view.roster.some(x => !before.has(x.id) && x.name === m.name)
  for (const m of prev.roster) if (!after.has(m.id) && !back(m) && !a?.runners.some(r => r.id === m.id && r.gone)) add('left', m.id)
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
