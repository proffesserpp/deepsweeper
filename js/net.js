// One session API, two transports: the Claude `room` capability, or PeerJS. See SPEC.md and ROUND4.md.
//
// A line is my place at the service: a Peer, or a seat in the Claude room. It keeps its id until it is stopped.
// A session is what the game holds, on top of a line. It is always in one of these states:
//   live    publishing and hearing the others, as host or as client
//   lost    a client without a host: onClose was called, the line stays open, whoever connects to me waits
//   moving  handover() is looking for the next host: ends in a new live session on the same line, or dead
//   dead    closed, or replaced by the session that handover() or onMoved() handed out
// A live host that is alone or slept looks for a better host meanwhile (look), and follows it if there is one.
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'
const SILENCE = 8000, WAIT = 10000
const QUIET = 4000 // no word for this long: may be gone, does not count as a friend, and may be let in again
const ASK = 3000, TURN = 4000 // how long the old host, and then each heir, gets to answer
const HANDOVER = 25000, LOOK = 90000
const HOST_MAX = 4096, CLIENT_MAX = 1024 // largest message accepted from that side
const BAD_KEYS = ['__proto__', 'constructor', 'prototype']

export class NetError extends Error {
  constructor(code, message = code) { super(message); this.name = 'NetError'; this.code = code }
}

const makeCode = () => Array.from({ length: 4 }, () => LETTERS[Math.random() * LETTERS.length | 0]).join('')
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const pause = ms => new Promise(ok => setTimeout(ok, ms))

// Everything from another player goes through here: size cap, JSON, plain object, no prototype keys.
function parse(text, max) {
  if (typeof text !== 'string' || text.length > max) return null
  try {
    const v = JSON.parse(text, (k, x) => { if (BAD_KEYS.includes(k)) throw 0; return x })
    return isObj(v) && Number.isInteger(v.n) && isObj(v.d) ? v : null
  } catch { return null }
}

// A host's message also says who is talking: t = term, c = friends it hears, h = its id.
const fromHost = m => Number.isInteger(m.t) && m.t > 0 && m.t < 1e6 && Number.isInteger(m.c) && typeof m.h === 'string'

function within(promise, ms, code) {
  let timer
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new NetError(code)), ms) })])
    .finally(() => clearTimeout(timer))
}

let seq = 0 // one count for all my sessions, so a new host's first message never looks like an old one

// The transport-independent half.
// line = { id, code, send(text), read(), drop(id), hangUp(renew), stop(goodbye),
//          find(ids, ms, ok, signal) -> follow() or null, claim() -> 'free' | 'taken' | 'offline', host(term, people) }
function makeSession(line, isHost, term, known = []) {
  const { code, id: myId } = line
  let onState, onPeers, onClose, onMoved, lastState, lastError, movedTo
  let state = 'live', tick = Date.now(), hostAt = tick, alone = term === 1, seeking = new AbortController()
  const peers = new Map(), heard = new Map(), people = new Set(known) // heard: id -> when, people: everybody I ever had
  const friends = () => { let c = 0; for (const at of heard.values()) if (Date.now() - at < QUIET) c++; return c }
  const wrap = (d, more) => JSON.stringify(isHost ? { n: ++seq, t: term, c: friends(), h: myId, ...more, d } : { n: ++seq, d })

  const timer = setInterval(() => {
    const now = Date.now(), gap = now - tick
    tick = now
    if (gap > 3000) {
      // This page was frozen, so the silence was ours: don't blame the others. After a long sleep they have to speak up soon.
      hostAt = gap > SILENCE ? now - QUIET : now
      for (const id of heard.keys()) heard.set(id, hostAt)
    }
    line.read()
    if (state !== 'live') return
    if (!isHost) { if (now - hostAt > SILENCE) lose(); return }
    for (const [id, at] of heard) if (now - at > SILENCE) { line.drop(id); gone(id) }
    const was = alone
    alone = !friends()
    if (gap > SILENCE || alone && !was) look(gap > SILENCE)
  }, 1000)
  const hide = e => { if (!e.persisted) session.close() }
  addEventListener('pagehide', hide)

  function retire() {
    state = 'dead'
    clearInterval(timer)
    seeking.abort()
    removeEventListener('pagehide', hide)
  }
  function lose(left = false) {
    if (state !== 'live') return
    state = 'lost'
    clearInterval(timer)
    line.hangUp()
    if (isHost) { retire(); line.stop() }
    lastError = Object.assign(new NetError('lost'), { left })
    onClose?.(lastError)
  }
  function gone(id) {
    heard.delete(id)
    if (state === 'live' && peers.delete(id)) onPeers?.(new Map(peers))
  }

  // Two hosts must never last. Everybody ranks them alike: the one with friends, then the higher term, then the smaller id.
  const better = m => m.h !== myId && (!m.c !== !friends() ? m.c > 0 : m.t !== term ? m.t > term : m.h < myId)
  async function look(slept) {
    seeking.abort()
    const { signal } = seeking = new AbortController()
    await pause(ASK)
    if (signal.aborted || friends() && !slept) return
    const follow = await line.find([...people], LOOK, better, signal)
    if (!follow) return
    retire()
    movedTo = follow()
    onMoved?.(movedTo)
  }

  async function handover(ids) {
    if (isHost || state !== 'live' && state !== 'lost') throw new NetError('lost')
    state = 'moving'
    clearInterval(timer)
    let left = lastError?.left, asked = false // asked: the old host had its time to answer
    line.hangUp(!left)
    const { signal } = seeking, until = Date.now() + HANDOVER
    const order = ids.includes(myId) ? ids : [...ids, myId], rest = order.filter(id => id !== myId)
    for (let i = 0; !signal.aborted && Date.now() < until;) {
      const heir = order[i % order.length], mine = heir === myId
      if (!mine || !asked && !left) {
        const follow = await line.find(mine ? rest : [heir], mine ? ASK : left || asked ? TURN : ASK + TURN, m => m.t >= term, signal)
        if (follow) { retire(); return follow() }
        asked = true
      }
      if (mine) {
        const seat = signal.aborted ? 'offline' : await line.claim()
        if (signal.aborted) break
        if (seat === 'free' || seat === 'taken' && asked) { retire(); return line.host(term + 1, rest) }
        if (seat === 'taken') { left = false; continue } // somebody holds the room already: ask them first
        await pause(1000)
      }
      i++
    }
    session.close()
    throw new NetError('lost')
  }

  const session = {
    code, isHost, myId,
    publish(obj) {
      if (state !== 'live') return
      const text = wrap(obj)
      if (text.length > (isHost ? HOST_MAX : CLIENT_MAX)) return console.warn('net: message too big, dropped', text.length)
      line.send(text)
    },
    onState(cb) { onState = cb; if (lastState) cb(lastState) },
    onPeers(cb) { onPeers = cb; if (peers.size) cb(new Map(peers)) },
    onClose(cb) { onClose = cb; if (lastError) cb(lastError) },
    onMoved(cb) { onMoved = cb; if (movedTo) cb(movedTo) },
    handover,
    close() {
      if (state === 'dead') return
      retire()
      line.stop(isHost && wrap({}, { bye: true }))
    },
  }
  return {
    session, isHost, lose, gone,
    get live() { return state === 'live' },
    ids: () => [...peers.keys()],
    state(d) { if (state !== 'live') return; hostAt = Date.now(); lastState = d; onState?.(d) },
    peer(id, d) {
      if (state !== 'live') return
      heard.set(id, Date.now())
      people.delete(id); people.add(id)
      if (people.size > 16) people.delete(people.values().next().value)
      peers.set(id, d)
      onPeers?.(new Map(peers))
    },
  }
}

// ---------- Claude room ----------

const HOST_SETTLE = 2000 // other peers arrive over a second or two after joining
const others = list => list.filter(p => !p.sameTab && p.kind !== 'agent')
const hosting = p => p.presence?.host === true // a client says { host: false, to: the host it follows }

async function roomLine(code) {
  const ns = await within(Promise.resolve(window.claude.use('room')), WAIT, 'unavailable').catch(() => null)
  if (!ns) throw new NetError('unavailable')
  let r, on, up, down = false, back = 0, stopped = false // on: the session on this line, up: the host it follows
  const marks = new Map() // peer id -> { n, at, msg } of their last message; at stays 0 until I have seen it change
  const set = patch => { try { Promise.resolve(r?.presence(patch)).catch(() => {}) } catch {} }
  const leave = room => { try { Promise.resolve(room?.leave()).catch(() => {}) } catch {} }
  const mine = p => !hosting(p) && p.presence?.to === line.id
  const connected = () => !!r && r.connected?.() !== false

  // Also the way back in after the platform has ended the room for me; my id stays the same.
  async function enter() {
    const joining = Promise.resolve(ns.join('sweep-' + code.toLowerCase()))
    let room
    try { room = await within(joining, WAIT, 'timeout') } catch (e) {
      joining.then(leave, () => {})
      throw new NetError(e?.code === 'timeout' ? 'timeout' : 'unavailable')
    }
    if (stopped) return leave(room)
    r = room
    r.onPeers(read, () => { if (r === room) { r = null; on?.lose() } })
    r.onConnection?.(yes => { if (down) back = Date.now(); down = !yes }, () => {})
  }

  // Only what moved since the last time counts as a message.
  function take(p) {
    const box = p.presence?.s, was = marks.get(p.peer)
    if (!box || box.n === was?.n) return null
    const msg = parse(JSON.stringify(box), hosting(p) ? HOST_MAX : CLIENT_MAX)
    if (msg) marks.set(p.peer, { n: msg.n, at: was ? Date.now() : 0, msg })
    return msg
  }
  function read() {
    if (!r) return
    const here = others(r.peers())
    for (const p of here) {
      const msg = take(p)
      if (!msg || !on?.live) continue
      if (on.isHost) { if (mine(p)) on.peer(p.peer, msg.d) }
      else if (p.peer === up && hosting(p) && fromHost(msg)) on.state(msg.d)
    }
    for (const id of marks.keys()) if (!here.some(p => p.peer === id)) marks.delete(id)
    if (!on?.live) return
    if (on.isHost) { for (const id of on.ids()) if (!here.some(p => p.peer === id && mine(p))) on.gone(id) }
    else {
      const p = here.find(q => q.peer === up)
      // Not in the list is as good as a goodbye, unless the list itself is only just coming back.
      if (p ? !hosting(p) : connected() && Date.now() - back > 3000) on.lose(!p)
    }
  }

  const line = {
    code, id: null, read,
    send: text => set({ host: on.isHost, to: on.isHost ? null : up, s: JSON.parse(text) }),
    drop() {}, hangUp() {},
    stop() { stopped = true; leave(r) },
    // The host with the highest term that is really talking. While I host myself anybody in the room will do, as with a code.
    async find(ids, ms, ok, signal) {
      for (let until = Date.now() + ms; !signal.aborted && Date.now() < until; await pause(100)) {
        if (!r) { await enter().catch(() => pause(1000)); continue }
        if (on?.isHost && !connected()) until = Date.now() + ms // cut off, there is nobody to look for yet
        read()
        const [best] = others(r.peers()).filter(p => hosting(p) && (!ids || ids.includes(p.peer) || p.peer === up || on?.isHost))
          .map(p => ({ id: p.peer, ...marks.get(p.peer) }))
          .filter(h => h.msg && fromHost(h.msg) && Date.now() - h.at < QUIET && ok(h.msg))
          .sort((a, b) => b.msg.t - a.msg.t)
        if (best) return () => {
          up = best.id
          set({ host: false })
          on = makeSession(line, false, best.msg.t)
          on.state(best.msg.d)
          return on.session
        }
      }
      return null
    },
    async claim() {
      if (!connected()) return 'offline'
      return others(r.peers()).some(hosting) ? 'taken' : 'free'
    },
    host(term, people) {
      on = makeSession(line, true, term, people)
      set({ host: true })
      read()
      return on.session
    },
  }

  try {
    await enter()
    for (const until = Date.now() + WAIT; !line.id; await pause(50)) {
      if (!r) throw new NetError('unavailable')
      if (Date.now() > until) throw new NetError('timeout')
      line.id = r.peers().find(p => p.sameTab)?.peer
    }
  } catch (e) { line.stop(); throw e }
  return line
}

async function roomHost() {
  for (let tries = 0; tries < 4; tries++) {
    const line = await roomLine(makeCode())
    await pause(HOST_SETTLE)
    const seat = await line.claim()
    if (seat === 'free') return line.host(1)
    line.stop() // that code has a host already, or I was cut off
  }
  throw new NetError('unavailable')
}

async function roomJoin(code) {
  const deadline = Date.now() + WAIT - 500
  const line = await roomLine(code)
  const follow = await line.find(null, deadline - Date.now(), () => true, new AbortController().signal)
  if (follow) return follow()
  line.stop()
  throw new NetError('not_found')
}

// ---------- PeerJS ----------

// The two front doors of a room, by its code. The host has the first. After a host died in silence the broker keeps the
// first for it up to 90 s; until then its heir also answers the second.
const doors = code => [`deep-sweep-v1-${code}`, `deep-sweep-v1-${code}-2`]
const HEAD = 2500 // the first door's start on the second, so that nobody lures a newcomer away from a living host
const BACKLOG = 16 * 1024 // skip a send rather than queue stale state behind a slow link
const MAX_CONNS = 24      // 7 players, plus room for calls that wait and for the ones who get told "room is full"
const MAX_CALLS = 3       // of those, how many may wait under one id
const RATE = 60, BURST = 120 // messages per second accepted from one peer

let loading
export function loadPeer() {
  if (window.Peer) return Promise.resolve()
  return loading ??= new Promise((ok, no) => {
    const el = document.createElement('script')
    el.src = new URL('../vendor/peerjs.min.js', import.meta.url).href
    el.onload = () => ok()
    el.onerror = () => { loading = null; el.remove(); no(new NetError('unavailable')) }
    document.head.append(el)
  })
}

export function openPeer(id, ms = WAIT) {
  return new Promise((ok, no) => {
    const peer = new window.Peer(id, { debug: 0, ...globalThis.SWEEP_PEER_OPTS })
    const timer = setTimeout(() => done(new NetError('unavailable')), ms)
    const done = err => {
      clearTimeout(timer)
      peer.off('open', opened); peer.off('error', failed)
      if (err) { peer.destroy(); no(err) } else ok(peer)
    }
    const opened = () => done()
    const failed = e => done(new NetError('unavailable', e.type))
    peer.on('error', () => {}) // later errors are handled through 'disconnected' and connection close
    peer.on('open', opened)
    peer.on('error', failed)
  })
}

// Losing the broker doesn't touch open data channels; keep retrying, while the id is wanted, so new players can still join.
export function keepBroker(peer, wanted = () => true) {
  let timer, delay = 1000
  peer.on('open', () => { delay = 1000 })
  peer.on('disconnected', () => {
    clearTimeout(timer)
    if (peer.destroyed || !wanted()) return
    timer = setTimeout(() => { if (wanted()) wake(peer) }, delay)
    delay = Math.min(delay * 2, 10000)
  })
  return () => { clearTimeout(timer); peer.destroy(); clearTimeout(timer) }
}
const wake = peer => { if (!peer.destroyed && peer.disconnected) peer.reconnect() }
// Not peer.open: a broker that still knows me does not say "open" again when I reconnect.
const online = peer => !peer.disconnected && peer.socket._socket?.readyState === 1

function sendTo(conn, text) {
  if (conn.open && !(conn.dataChannel?.bufferedAmount > BACKLOG)) conn.send(text)
}

// Rate limit, parse, and drop anything older than what we already have (delivery is unordered).
function receiver(max) {
  let tokens = BURST, last = Date.now(), n = -Infinity
  return data => {
    const now = Date.now()
    tokens = Math.min(BURST, tokens + (now - last) * RATE / 1000)
    last = now
    if (tokens < 1) return null
    tokens--
    const msg = parse(data, max)
    if (!msg || msg.n <= n) return null
    n = msg.n
    return msg
  }
}

// Connect to id and wait for its first word as a host: { conn, take, msg }. Anybody who is not a host says nothing.
function dial(peer, id, ms, signal) {
  return new Promise((ok, no) => {
    const take = receiver(HOST_MAX)
    let conn
    const end = (err, msg) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cut)
      peer.off('error', failed)
      for (const [ev, fn] of on) conn?.off(ev, fn)
      if (err) { conn?.close(); no(err) } else ok({ conn, take, msg })
    }
    const cut = () => end(new NetError('unavailable'))
    const failed = e => {
      if (e.type !== 'peer-unavailable') cut()
      else if (e.message.endsWith(' ' + id)) end(new NetError('not_found')) // else it is about another call
    }
    const on = [['error', cut], ['close', cut], ['data', data => { const msg = take(data); if (msg && fromHost(msg) && !msg.bye) end(null, msg) }]]
    const timer = setTimeout(() => end(new NetError('timeout')), ms)
    signal?.addEventListener('abort', cut)
    if (signal?.aborted) return cut()
    peer.on('error', failed)
    conn = peer.connect(id, { reliable: false, serialization: 'raw' })
    for (const [ev, fn] of on) conn?.on(ev, fn)
  })
}

function peerLine(peer, code) {
  const [FRONT, SIDE] = doors(code)
  // on: the session on this line, up: my connection to the host I follow, front and side: the Peers at the doors I hold
  let on, up, stopped = false, front = peer.id === FRONT ? peer : null, side = null
  const stops = [keepBroker(peer)]
  const conns = new Set() // { id, conn, at } of everybody who connected to me
  const voices = new Map() // id -> the one of those that speaks for that player

  // All Peers of a host feed this. A connection waits until its owner speaks and I host; if that takes too long it is closed.
  // So a client needs no rule of its own: it never answers, and if it becomes the host the early callers are already here.
  function accept(conn) {
    const id = conn.peer, c = { id, conn, at: Date.now() }, take = receiver(CLIENT_MAX)
    // 'raw' means we get the string as sent, so the size cap applies before any decoding.
    // Ids go into every View, so one that is no plain broker id (36 characters) could push it over HOST_MAX.
    if (conn.serialization !== 'raw' || !/^[\w-]{8,36}$/.test(id) || id === line.id || conns.size >= MAX_CONNS) return conn.close()
    const waiting = [...conns].filter(o => o.id === id && o !== voices.get(id))
    if (waiting.length >= MAX_CALLS) hang(waiting[0])
    conns.add(c)
    conn.on('data', data => {
      const msg = on?.isHost && conns.has(c) && take(data)
      if (!msg) return
      const old = voices.get(id)
      // A live id is never replaced: ids are public, so a second claim on one is somebody else's.
      if (old && old !== c && Date.now() - old.at < QUIET) return hang(c)
      voices.set(id, c)
      if (old && old !== c) hang(old)
      c.at = Date.now()
      on.peer(id, msg.d)
    })
    conn.on('close', () => hang(c))
    conn.on('error', () => hang(c))
    setTimeout(() => { if (voices.get(id) !== c) hang(c) }, SILENCE)
  }
  function hang(c) {
    if (!conns.delete(c)) return
    c.conn.close()
    if (voices.get(c.id) === c) { voices.delete(c.id); on.gone(c.id) }
  }
  peer.on('connection', accept)

  async function open(door) {
    const p = await openPeer(door, ASK)
    if (stopped) { p.destroy(); throw new NetError('lost') }
    stops.push(keepBroker(p, () => p === front || p === side))
    p.on('connection', accept)
    return p
  }

  const line = {
    code, id: peer.id,
    read() {},
    send(text) { if (on.isHost) for (const { conn } of conns) sendTo(conn, text); else sendTo(up, text) },
    drop(id) {
      const c = voices.get(id)
      if (c && Date.now() - c.at >= QUIET) hang(c) // else they have just come back on a new connection
    },
    // Silence often means that my network changed under me, and then the broker can't hear me either: renew that line too.
    hangUp(renew) {
      up?.close()
      if (renew) { peer.disconnect(); peer.reconnect() }
    },
    stop(goodbye) {
      if (stopped) return
      stopped = true
      if (goodbye) line.send(goodbye) // out before the connections close
      for (const stop of stops) stop()
    },
    follow({ conn, take, msg }) {
      up = conn
      const s = on = makeSession(line, false, msg.t)
      conn.on('data', data => {
        const m = take(data)
        if (m?.bye) s.lose(true); else if (m) s.state(m.d)
      })
      conn.on('close', () => s.lose())
      conn.on('error', () => s.lose())
      s.state(msg.d)
      if (!conn.open) s.lose()
      return s.session
    },
    // Call the room by its code, and these people by their ids, again and again, until one answers as a host that is ok.
    async find(ids, ms, ok, signal) {
      const ac = new AbortController(), stop = () => ac.abort()
      signal.addEventListener('abort', stop)
      // A host looks around from a new Peer: its own ids belong to its game, and the old front door must be freed.
      let from = on.isHost ? null : peer
      while (!from && !ac.signal.aborted) from = await openPeer(undefined).catch(() => pause(ASK))
      const next = from === peer ? line : from && peerLine(from, code)
      const timer = setTimeout(stop, ms)
      const call = async (id, patience) => {
        for (;;) {
          const began = Date.now()
          wake(from)
          const link = online(from) && !(id === FRONT && front && online(front)) && await dial(from, id, patience, ac.signal).catch(() => null)
          if (link && !ac.signal.aborted && ok(link.msg)) return link
          if (link) link.conn.close()
          await pause(Math.max(100, began + 1000 - Date.now()))
          if (ac.signal.aborted) throw 0
        }
      }
      const link = !ac.signal.aborted && await Promise.any([call(FRONT, ASK), ...ids.map(id => call(id, Math.min(ms, SILENCE)))]).catch(() => null)
      const found = link && !signal.aborted
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      stop()
      if (!found) { link?.conn?.close(); if (next !== line) next?.stop(); return null }
      return () => { if (next !== line) line.stop(); return next.follow(link) }
    },
    // The broker's answer also tells whether I am the one who is offline.
    async claim() {
      try { front = await open(FRONT) } catch (e) { return e.message === 'unavailable-id' ? 'taken' : 'offline' }
      return 'free'
    },
    host(term, people) {
      on = makeSession(line, true, term, people)
      ;(async () => {
        while (!front && !stopped) {
          side ??= await open(SIDE).catch(() => null)
          await pause(2000)
          if (!stopped) await line.claim()
        }
        // Leave the second door to the next heir, once those who are just coming through it are in. They stay connected.
        await pause(ASK)
        const old = side
        side = null
        old?.disconnect()
      })()
      return on.session
    },
  }
  return line
}

async function peerHost() {
  await within(loadPeer(), WAIT, 'unavailable')
  for (let tries = 0; ; tries++) {
    const code = makeCode()
    try { return peerLine(await openPeer(doors(code)[0]), code).host(1) } catch (e) {
      if (e.message !== 'unavailable-id' || tries >= 5) throw e
    }
  }
}

async function peerJoin(code) {
  const deadline = Date.now() + WAIT - 200
  await within(loadPeer(), WAIT, 'unavailable')
  const peer = await openPeer(undefined), line = peerLine(peer, code)
  const [front, side] = doors(code), ac = new AbortController(), began = Date.now()
  const call = door => dial(peer, door, Math.max(0, deadline - Date.now()), ac.signal)
  // Once in a while a connection fails for no reason, so the first door gets a second try.
  const first = call(front).catch(e => { if (e.code !== 'unavailable') throw e; return call(front) })
  const second = Promise.race([first.catch(() => null), pause(HEAD)]).then(link => link ?? call(side))
  // An heir would soon have taken a first door that is free. So if there is nobody, the second gets as long as its head start.
  const nobody = first.catch(e => pause(began + 2 * HEAD - Date.now()).then(() => { throw e }))
  try {
    let link = await Promise.race([Promise.any([first, second]).catch(() => first), nobody])
    // The first door still wins if it answers now.
    if (link.conn.peer === side) {
      const late = await Promise.race([first.catch(() => null), pause(HEAD / 2)])
      if (late) { link.conn.close(); link = late }
    }
    return line.follow(link)
  } catch (e) { line.stop(); throw e } finally { ac.abort() }
}

// ---------- API ----------

export const hostRoom = async () => window.claude?.use ? roomHost() : peerHost()

export async function joinRoom(code) {
  code = String(code).trim().toUpperCase()
  if (code.length !== 4 || [...code].some(c => !LETTERS.includes(c))) throw new NetError('not_found')
  return window.claude?.use ? roomJoin(code) : peerJoin(code)
}
