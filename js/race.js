// The referee. Pure: no DOM, no timers, no Math.random; `now` in ms comes from the caller. See SPEC.md.
import { createAwards } from './awards.js'
import { SIZES, makeBoard, createField, progress, packOpen, unpackOpen } from './board.js'
import { createBot } from './bots.js'
import { BOT_NAMES, BOT_SAYS, REACTIONS } from './content.js'
import { FLAGS } from './flags.js'
import { lock, isLock, isVoice } from './seat.js'

export const MAX_PLAYERS = 8, WINS = 3, COUNTDOWN = 3000, GRACE = 1200, OVER = 7000, RESTART = 1500
const TRUST = 2000, BOT_STEP = 100
const SAY_GAP = 1500, BOT_QUIET = 4000
const AWAY = 45000
const SETTLE = 6000, HOLD = 4000 // after a takeover: how long nobody is called away, and how long results wait for reports
const list = v => Array.isArray(v) ? v : []
const int = (v, lo, hi) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : lo
const isSay = v => Array.isArray(v) && v.length === 2 && Number.isInteger(v[0]) && v[0] >= 0 && v[0] < REACTIONS.length && Number.isSafeInteger(v[1]) && v[1] > 0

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

// The members of a View another host made. main.js has cleaned it; nothing in here may throw anyway.
function readRoster(view) {
  const out = []
  for (const p of list(view?.roster).slice(0, MAX_PLAYERS)) {
    if (typeof p?.id !== 'string' || !p.id || p.id.length > 64 || out.some(m => m.id === p.id)) continue
    const m = { id: p.id, name: cleanName(p.name), flag: cleanFlag(p.flag), bot: [0, 1, 2].includes(p.bot) ? p.bot : null, wins: int(p.wins, 0, WINS), say: isSay(p.say) ? [...p.say] : null }
    if (m.bot === null && p.away === true) m.away = true
    if (m.bot === null && isLock(p.lock) && !out.some(o => o.lock === p.lock)) m.lock = p.lock
    if (m.bot === null && !m.away && isVoice(p.voice) && !out.some(o => o.voice === p.voice)) m.voice = p.voice
    out.push(m)
  }
  return out
}

// from = { view, at, past }: carry on the game of a host that is gone. See ROUND4.md, section B.
export function createHost(me, from) {
  let size = 'medium', screen = 'lobby', race = null, races = 0, dive = 0, botCount = 0, friends = new Map()
  let mine = null, botSpoke = -Infinity
  const roster = [{ id: me.id, name: cleanName(me.name), flag: cleanFlag(me.flag), bot: null, wins: 0, say: null }]
  const picks = new Map([[me.id, roster[0].flag]]) // the flag each person asked for; the roster has the one they got
  let asked = roster[0].flag, took, shown = null // took = time of the first tick; shown = the awards of a podium taken over
  const waiting = new Set() // after a takeover: ids of people who were here and have not reported to me yet
  const unsure = new Set() // after a takeover: ids whose sayBase is not known yet
  const spoke = new Map() // id -> when their last say was taken
  const away = new Map() // id of a person who dropped -> when their seat is freed (null until a tick dates it)
  const spent = new Set() // locks that were opened: a key works once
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
    for (const map of [away, sayBase, picks, spoke, waiting, unsure]) map.delete(id)
    if (race) race.runners = race.runners.filter(r => r.id !== id)
  }

  // The same person under a new id: everything they had follows.
  function rekey(m, id, say) {
    const old = m.id, base = sayBase.get(old) ?? 0, count = m.say?.[1] ?? 0
    for (const map of [picks, spoke]) if (map.has(old)) map.set(id, map.get(old))
    // a page that was not reloaded resends its last say; that one must not play again
    if (unsure.has(old) && isSay(say)) unsure.add(id)
    else sayBase.set(id, say?.[1] === count - base ? base : count)
    for (const map of [away, sayBase, picks, spoke, waiting, unsure]) map.delete(old)
    const r = runner(old)
    if (r) { r.id = id; r.gone = false }
    if (race?.winner === old) race.winner = id
    awards.rename(old, id)
    shown &&= shown.map(a => a[0] === old ? [id, a[1], a[2]] : a)
    m.id = id
    delete m.away
    retired.add(old)
    friends.delete(old)
    inbox.delete(old)
  }

  // The lock on a seat is in every View; the secret that opens it is only ever told to the host, once.
  const claim = (m, l) => { if (isLock(l) && !spent.has(l) && !roster.some(o => o.lock === l)) m.lock = l }
  // Where to call somebody who is in the voice chat. Nobody gets an id that is already another's.
  const speak = (m, v) => { if (isVoice(v) && !roster.some(o => o !== m && o.voice === v)) m.voice = v; else delete m.voice }
  function opened(d) {
    const locks = list(d.keys).slice(0, 2).filter(k => typeof k === 'string' && k.length <= 64).map(lock)
    return roster.slice(1).find(m => m.lock && locks.includes(m.lock))
  }

  // Brings the roster in line with who is connected.
  function sync() {
    for (const [id, d] of friends) {
      const m = !member(id) && opened(d)
      if (!m) continue
      rekey(m, id, d.say)
      spent.add(m.lock)
      delete m.lock // the loop below gives the seat the newcomer's own
    }
    for (const m of [...roster.slice(1)]) {
      if (m.bot !== null) continue
      const d = friends.get(m.id), r = runner(m.id)
      if (d) {
        m.name = cleanName(d.name); picks.set(m.id, cleanFlag(d.flag))
        away.delete(m.id)
        waiting.delete(m.id)
        delete m.away
        if (r) r.gone = false
        claim(m, d.lock)
        speak(m, d.voice)
      } else if (!waiting.has(m.id)) {
        if (!away.has(m.id)) away.set(m.id, null)
        m.away = true
        delete m.voice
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
      const m = { id, name: cleanName(d.name), flag: null, bot: null, wins: 0, say: null }
      claim(m, d.lock)
      speak(m, d.voice)
      roster.splice(at < 0 ? roster.length : at, 0, m)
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
      const d = m.id === me.id ? mine : friends.get(m.id)
      if (!d) continue
      const say = isSay(d.say) ? d.say : null, count = m.say?.[1] ?? 0
      // after a takeover: a counter behind the View's started over once; another word than the last one is new
      if (unsure.delete(m.id)) sayBase.set(m.id, say ? Math.max(0, count - say[1] + (say[0] !== m.say?.[0])) : count)
      if (!say) continue
      const n = say[1] + (sayBase.get(m.id) ?? 0)
      if (n <= count || now - spoke.get(m.id) < SAY_GAP) continue
      m.say = [say[0], n]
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
        id: m.id, k: 1, open, pct: 0, ms: 0, place: 0, gone: false, salt: i,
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
    if (rep.n !== race.n) return
    // The first report after a takeover may tell of a clear, or of many booms, that no host was there to see.
    const { since } = r, seen = now - race.at
    delete r.since
    if (!Number.isInteger(rep.k) || rep.k < r.k || (since === undefined && rep.k > r.k + 5)) return
    // every boom costs RESTART ms; without this a junk k makes us build and keep a new board each tick
    if (rep.k > 6 + seen / RESTART) return
    if (typeof rep.open !== 'string' || rep.open.length > 100) return
    const board = boardFor(rep.k)
    const open = unpackOpen(rep.open, board)
    if (!open) return
    r.k = rep.k; r.open = rep.open
    r.pct = Math.floor(progress(board, open) * 100)
    if (board.mines.every((mine, i) => mine || open[i])) {
      cleared(r, Number.isFinite(rep.ms) ? Math.min(seen + TRUST, Math.max((since ?? seen) - TRUST, rep.ms)) : seen, now)
    }
  }

  function show(r) {
    const { k, board, field } = r.bot
    r.k = k; r.open = packOpen(field.open)
    r.pct = Math.floor(progress(board, field.open) * 100)
  }

  // A bot plays the same moves at the same race time on every machine, so it can be brought to any moment.
  function rebuild(r, ms) {
    r.bot = createBot(size, race.seed, member(r.id).bot, r.salt)
    r.bot.tick(ms)
    show(r)
  }

  // Race time at which the bots stop. On the BOT_STEP grid, like their times, so every host gets the same ones.
  const botEnd = () => Math.floor((GRACE + Math.min(...race.runners.map(r => r.ms || Infinity))) / BOT_STEP) * BOT_STEP

  // Small steps, so a host tab that ticks rarely still times the bots properly.
  function runBots(now) {
    const bots = race.runners.filter(r => r.bot), elapsed = now - race.at
    if (!bots.length) return
    if (race.botT > botEnd()) { // a faster clear came in late: take back what they did after the end
      race.botT = botEnd()
      for (const r of bots) if (!r.ms || r.ms > race.botT) { r.ms = 0; rebuild(r, race.botT) }
    }
    while (race.botT < Math.min(elapsed, botEnd())) {
      race.botT = Math.min(elapsed, Math.floor(race.botT / BOT_STEP + 1) * BOT_STEP)
      for (const r of bots) {
        if (r.ms) continue
        const was = r.k
        r.bot.tick(race.botT)
        show(r)
        const pick = (race.seed >>> 8) + r.k + roster.findIndex(m => m.id === r.id)
        if (!r.bot.field.left) {
          const ms = Math.ceil(race.botT / BOT_STEP) * BOT_STEP
          cleared(r, ms, Math.max(now, race.at + ms))
          botSay(r.id, 'clear', pick, now)
        } else if (r.k > was && pick % 2) botSay(r.id, 'boom', pick >> 1, now) // every other boom is plenty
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

  // Right after a takeover people are still on their way to me: no start and no result without them.
  const held = now => now < took + HOLD && race.runners.some(r => waiting.has(r.id))
  // Only after a takeover: a host who only watches, and everybody in the race has gone.
  const deserted = now => race.runners.every(r => r.gone && away.get(r.id) && now >= away.get(r.id) - AWAY + SETTLE)

  function advance(now) {
    if (screen !== 'race') return inbox.clear()
    if (race.phase === 'countdown') {
      // go starts when it is announced, so a late tick gives nobody a head start
      if (now - race.at >= COUNTDOWN && !held(now)) { race.phase = 'go'; race.at = now }
    } else if (race.phase === 'go') {
      for (const [id, rep] of inbox) {
        const r = runner(id)
        if (r && !r.bot && !r.ms) judge(r, rep, now)
      }
      runBots(now)
      if (race.graceEnd) { if (now >= race.graceEnd && !held(now)) finish(now) }
      else if (deserted(now)) startRace(now, nextSeed(race.seed, race.n))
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
    if (screen === 'podium') v.awards = shown?.filter(a => member(a[0])) ?? awards.list(roster)
    return v
  }

  // The stats of every finished race of this match, from the last View of each.
  function recount(views) {
    const races = new Map()
    for (const v of views) {
      const r = v?.race
      if (r?.phase === 'over' && Number.isInteger(r.n) && r.n > race.n - race.dive && r.n <= race.n) races.set(r.n, v)
    }
    let before = []
    // Somebody who came back has another id in the next View. A lock changes with the id, so the name has to do.
    const follow = people => {
      const fresh = people.filter(m => m.bot === null && !before.some(o => o.id === m.id))
      for (const o of before) {
        if (o.bot !== null || people.some(m => m.id === o.id)) continue
        const same = fresh.filter(m => m.name === o.name && m.wins >= o.wins), m = same.find(m => m.flag === o.flag) ?? same[0]
        if (m) { awards.rename(o.id, m.id); fresh.splice(fresh.indexOf(m), 1) }
      }
      before = people
    }
    for (const [, v] of [...races].sort((a, b) => a[0] - b[0])) { follow(readRoster(v)); awards.race(v.race.runners) }
    follow(roster)
  }

  function resume({ view, at, past }) {
    at = Number.isFinite(at) ? at : 0
    const people = readRoster(view), self = people.find(m => m.id === me.id), lost = people[0]
    if (self) Object.assign(roster[0], self, { name: roster[0].name, bot: null })
    delete roster[0].away
    if (lost && lost !== self && lost.bot === null) { lost.away = true; delete lost.voice }
    const rank = m => m.bot !== null ? 2 : m === lost ? 1 : 0
    roster.push(...people.filter(m => m !== self).sort((a, b) => rank(a) - rank(b)).slice(0, MAX_PLAYERS - 1))
    for (const m of roster) {
      if (m.bot !== null) { botCount = Math.max(botCount, Number(/^bot(\d{1,6})$/.exec(m.id)?.[1] ?? 0)); continue }
      picks.set(m.id, m.flag)
      unsure.add(m.id)
      if (m.away) away.set(m.id, null); else waiting.add(m.id)
    }
    dealFlags()
    botSpoke = at
    if (typeof view?.size === 'string' && Object.hasOwn(SIZES, view.size)) size = view.size
    // a lobby does not tell how many races there were; a number nobody has seen keeps the next one from passing for an old one
    races = int(at, 0, 1e8)

    const r = view?.race
    if (!['race', 'podium'].includes(view?.screen) || !['countdown', 'go', 'over'].includes(r?.phase)) return
    const { phase } = r, seed = int(r.seed, 0, 2 ** 32 - 1), whole = { countdown: COUNTDOWN, go: 36e5, over: OVER }[phase]
    const t = int(r.t, 0, whole), board = makeBoard(size, seed, 1), start = packOpen(createField(board).open)
    screen = view.screen
    races = int(r.n, 1, 1e9)
    dive = int(r.dive, 1, 1e9)
    race = {
      n: races, dive, talked: phase === 'over', seed, phase, at: at - (phase === 'go' ? t : whole - t),
      winner: member(r.winner) ? r.winner : null, graceEnd: 0, botT: 0, boards: new Map([[1, board]]), runners: [],
    }
    // The order stays: a bot's place in it is its salt.
    list(r.runners).slice(0, MAX_PLAYERS).forEach((x, salt) => {
      const m = member(x?.id)
      if (!m || runner(m.id)) return
      race.runners.push({
        id: m.id, k: int(x.k, 1, 999), open: typeof x.open === 'string' && x.open.length === start.length ? x.open : start,
        pct: int(x.pct, 0, 100), ms: int(x.ms, 0, 36e5), place: int(x.place, 0, MAX_PLAYERS), gone: !!m.away, salt, bot: null,
        ...(phase === 'go' && m.bot === null && { since: t }),
      })
    })
    if (phase !== 'over') {
      const first = Math.min(...race.runners.map(r => r.ms || Infinity))
      if (first < Infinity) race.graceEnd = race.at + first + GRACE
      race.botT = phase === 'go' ? Math.min(t, botEnd()) : 0
      // t is rounded: one more ms, so that no bot is behind what everybody saw
      for (const r of race.runners) if (member(r.id).bot !== null) rebuild(r, Math.min(race.botT + 1, botEnd()))
    }
    recount([...list(past), view])
    const given = list(view.awards).filter(a => Array.isArray(a) && member(a[0]) && typeof a[1] === 'string' && a[1].length <= 12 && Number.isFinite(a[2]))
    if (screen === 'podium' && given.length) shown = given.slice(0, MAX_PLAYERS)
  }
  if (from) resume(from)

  return {
    setMe({ name, flag }) {
      roster[0].name = cleanName(name)
      // after a takeover I keep the flag I had: being first now is no reason to take somebody's
      if (cleanFlag(flag) !== asked) picks.set(me.id, asked = cleanFlag(flag))
      dealFlags()
    },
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
    report(rep) { if (rep) { mine = rep; inbox.set(me.id, rep); waiting.delete(me.id); claim(roster[0], rep.lock); speak(roster[0], rep.voice) } },
    start(now, seed) {
      if (screen === 'race') return
      for (const m of roster) m.wins = 0
      dive = 0
      shown = null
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
    tick(now) {
      took ??= now
      if (waiting.size && now >= took + SETTLE) { waiting.clear(); sync() }
      hear(now); advance(now); expire(now)
      return view(now)
    },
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
  const was = prev.roster[0]?.id, host = view.roster[0]?.id
  const moved = host !== was && prev.roster.some(m => m.id === host && m.bot == null)
  if (moved) add('host', host)
  for (const id of after) if (!before.has(id)) add('joined', id)
  const said = new Map(prev.roster.map(m => [m.id, m.say?.[1] ?? 0]))
  for (const m of view.roster) if (m.say && said.has(m.id) && m.say[1] > said.get(m.id)) add('say', m.id, { i: m.say[0] })
  // a new id under the same name is somebody back in their seat, not one out and one in
  const back = m => view.roster.some(x => !before.has(x.id) && x.name === m.name)
  for (const m of prev.roster) if (!after.has(m.id) && !(moved && m.id === was) && !back(m) && !a?.runners.some(r => r.id === m.id && r.gone)) add('left', m.id)
  if (!b) return out
  const same = a?.n === b.n
  if (same) {
    const old = new Map(a.runners.map(r => [r.id, r]))
    for (const r of b.runners) {
      const o = old.get(r.id)
      if (!o) continue
      if (r.gone && !o.gone && !(moved && r.id === was)) add('left', r.id)
      if (r.k > o.k) add('boom', r.id)
      if (r.ms && !o.ms) add('cleared', r.id)
      else if (!r.ms) {
        if (r.pct >= 90 && o.pct < 90) add('close', r.id)
        else if (r.pct >= 50 && o.pct < 50) add('half', r.id)
      }
    }
    const led = leader(prev)
    let now = b.runners.find(r => r.id === led && !r.gone) ?? null
    for (const r of b.runners) if (!r.gone && r.pct > 10 && (!now || r.pct > now.pct)) now = r
    leaders.set(view, now?.id ?? null)
    if (now && now.id !== led && now.pct > 10 && b.phase === 'go') add('lead', now.id)
  }
  if (b.phase === 'over' && b.winner && !(same && a.phase === 'over')) add('win', b.winner)
  return out
}
