// One session API, two transports: the Claude `room` capability, or PeerJS. See SPEC.md.
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'
const SILENCE = 8000, WAIT = 10000
const HOST_MAX = 4096, CLIENT_MAX = 1024 // largest message accepted from that side
const BAD_KEYS = ['__proto__', 'constructor', 'prototype']

export class NetError extends Error {
  constructor(code, message = code) { super(message); this.name = 'NetError'; this.code = code }
}

const makeCode = () => Array.from({ length: 4 }, () => LETTERS[Math.random() * LETTERS.length | 0]).join('')
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)

// Everything from another player goes through here: size cap, JSON, plain object, no prototype keys.
function parse(text, max) {
  if (typeof text !== 'string' || text.length > max) return null
  try {
    const v = JSON.parse(text, (k, x) => { if (BAD_KEYS.includes(k)) throw 0; return x })
    return isObj(v) && Number.isInteger(v.n) && isObj(v.d) ? v : null
  } catch { return null }
}

function within(promise, ms, code) {
  let timer
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new NetError(code)), ms) })])
    .finally(() => clearTimeout(timer))
}

// The transport-independent half. t = { send(text), sweep(now, stalled), stop() }
function makeSession(isHost, code, myId, t) {
  let onState, onPeers, onClose, lastState, lastError, dead = false, seq = 0, tick = Date.now()
  const peers = new Map()
  const shut = () => {
    if (dead) return
    dead = true
    clearInterval(timer)
    removeEventListener('pagehide', hide)
    t.stop()
  }
  const hide = e => { if (!e.persisted) shut() }
  const timer = setInterval(() => {
    const now = Date.now()
    // If this page was itself frozen, the silence was ours: don't blame the others.
    const stalled = now - tick > 3000
    tick = now
    t.sweep(now, stalled)
  }, 1000)
  addEventListener('pagehide', hide)

  const session = {
    code, isHost, myId,
    publish(obj) {
      if (dead) return
      const text = JSON.stringify({ n: ++seq, d: obj })
      if (text.length > (isHost ? HOST_MAX : CLIENT_MAX)) return console.warn('net: message too big, dropped', text.length)
      t.send(text)
    },
    onState(cb) { onState = cb; if (lastState) cb(lastState) },
    onPeers(cb) { onPeers = cb; if (peers.size) cb(new Map(peers)) },
    onClose(cb) { onClose = cb; if (lastError) cb(lastError) },
    close: shut,
  }
  return {
    session,
    get dead() { return dead },
    state(d) { if (dead) return; lastState = d; onState?.(d) },
    peer(id, d) { if (!dead) { peers.set(id, d); onPeers?.(new Map(peers)) } },
    gone(id) { if (!dead && peers.delete(id)) onPeers?.(new Map(peers)) },
    lose() {
      if (dead) return
      shut()
      lastError = new NetError('lost')
      onClose?.(lastError)
    },
  }
}

// ---------- Claude room ----------

const HOST_SETTLE = 2000 // other peers arrive over a second or two after joining

async function roomSession(code, isHost) {
  const ns = await within(Promise.resolve(window.claude.use('room')), WAIT, 'unavailable')
    .catch(() => null)
  if (!ns) throw new NetError('unavailable')
  const joining = Promise.resolve(ns.join('sweep-' + code.toLowerCase()))
  let r
  try { r = await within(joining, WAIT, 'timeout') } catch (e) {
    joining.then(late => late.leave(), () => {})
    throw new NetError(e?.code === 'timeout' ? 'timeout' : 'unavailable')
  }

  let scan = () => {}, fail = () => {}, failed = false
  r.onPeers(e => scan(e.peers), () => { failed = true; fail() })
  const leave = () => { try { Promise.resolve(r.leave()).catch(() => {}) } catch {} }
  const others = list => list.filter(p => !p.sameTab && p.kind !== 'agent')
  const until = (pred, ms, errCode) => within(new Promise((yes, no) => {
    fail = () => no(new NetError('unavailable'))
    scan = list => { const v = pred(list); if (v) yes(v) }
    if (failed) fail(); else scan(r.peers())
  }), ms, errCode)

  let me, host
  try {
    if (isHost) {
      await new Promise(ok => setTimeout(ok, HOST_SETTLE))
      if (others(r.peers()).some(p => p.presence?.host === true)) { leave(); return null }
      me = await until(list => list.find(p => p.sameTab), WAIT, 'timeout')
    } else {
      await until(list => {
        me = list.find(p => p.sameTab)
        host = others(list).find(p => p.presence?.host === true)
        return me && host
      }, WAIT - 500, 'not_found')
    }
  } catch (e) { leave(); throw e }

  const set = patch => { try { Promise.resolve(r.presence(patch)).catch(() => {}) } catch {} }
  const seen = new Map() // peer id -> { n, at, live }
  const s = makeSession(isHost, code, me.peer, {
    send: text => set({ host: isHost, s: JSON.parse(text) }),
    sweep(now, stalled) {
      read(r.peers()) // onPeers is tied to animation frames, which stop in a hidden tab
      for (const [id, rec] of seen) {
        if (stalled) rec.at = now
        else if (rec.live && now - rec.at > SILENCE) {
          if (!isHost) return s.lose()
          rec.live = false
          s.gone(id)
        }
      }
    },
    stop: leave,
  })
  // Deliver a peer's object only when its sequence number moved.
  function take(p, max) {
    let rec = seen.get(p.peer)
    if (!rec) seen.set(p.peer, rec = { n: null, at: Date.now(), live: true })
    const box = p.presence?.s
    if (!box || box.n === rec.n) return null
    const msg = parse(JSON.stringify(box), max)
    if (!msg) return null
    rec.n = msg.n; rec.at = Date.now(); rec.live = true
    return msg.d
  }
  function read(list) {
    if (s.dead) return
    if (isHost) {
      const here = others(list).filter(p => p.presence?.host !== true)
      for (const p of here) { const d = take(p, CLIENT_MAX); if (d) s.peer(p.peer, d) }
      for (const id of seen.keys()) if (!here.some(p => p.peer === id)) { seen.delete(id); s.gone(id) }
    } else {
      const p = list.find(q => q.peer === host.peer)
      if (!p || p.presence?.host !== true) return s.lose()
      const d = take(p, HOST_MAX)
      if (d) s.state(d)
    }
  }
  if (isHost) set({ host: true })
  scan = read
  fail = () => s.lose()
  if (failed) throw (s.session.close(), new NetError('unavailable'))
  read(r.peers())
  return s.session
}

// ---------- PeerJS ----------

const PREFIX = 'deep-sweep-v1-'
const BACKLOG = 16 * 1024 // skip a send rather than queue stale state behind a slow link
const MAX_CONNS = 16      // 7 players, plus room for the ones who get told "room is full"
const RATE = 60, BURST = 120 // messages per second accepted from one peer

let loading
function loadPeer() {
  if (window.Peer) return Promise.resolve()
  return loading ??= new Promise((ok, no) => {
    const el = document.createElement('script')
    el.src = new URL('../vendor/peerjs.min.js', import.meta.url).href
    el.onload = () => ok()
    el.onerror = () => { loading = null; el.remove(); no(new NetError('unavailable')) }
    document.head.append(el)
  })
}

function openPeer(id) {
  return new Promise((ok, no) => {
    const peer = new window.Peer(id, { debug: 0, ...globalThis.SWEEP_PEER_OPTS })
    const timer = setTimeout(() => done(new NetError('unavailable')), WAIT)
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

// Losing the broker doesn't touch open data channels; keep retrying so new players can still join.
function keepBroker(peer) {
  let timer, delay = 1000
  peer.on('open', () => { delay = 1000 })
  peer.on('disconnected', () => {
    clearTimeout(timer)
    if (peer.destroyed) return
    timer = setTimeout(() => { if (!peer.destroyed && peer.disconnected) peer.reconnect() }, delay)
    delay = Math.min(delay * 2, 10000)
  })
  return () => { clearTimeout(timer); peer.destroy(); clearTimeout(timer) }
}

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
    return msg.d
  }
}

async function peerHost() {
  await within(loadPeer(), WAIT, 'unavailable')
  let peer, code
  for (let tries = 0; !peer; tries++) {
    code = makeCode()
    try { peer = await openPeer(PREFIX + code) } catch (e) {
      if (e.message !== 'unavailable-id' || tries >= 5) throw e
    }
  }
  const conns = new Map() // id -> { conn, at }
  const stopPeer = keepBroker(peer)
  const s = makeSession(true, code, peer.id, {
    send: text => { for (const { conn } of conns.values()) sendTo(conn, text) },
    sweep(now, stalled) {
      for (const [id, c] of conns) {
        if (stalled) c.at = now
        else if (now - c.at > SILENCE) drop(id, c.conn)
      }
    },
    stop: stopPeer,
  })
  function drop(id, conn) {
    if (conns.get(id)?.conn !== conn) return
    conns.delete(id)
    conn.close()
    s.gone(id)
  }
  peer.on('connection', conn => {
    const id = conn.peer
    // 'raw' means we get the string as sent, so the size cap applies before any decoding.
    // A live id is never replaced: ids are public, so a second claim on one is somebody else's.
    // Ids go into every View, so one that is no plain broker id (36 characters) could push it over HOST_MAX.
    if (conn.serialization !== 'raw' || !/^[\w-]{8,36}$/.test(id) || conns.has(id) || conns.size >= MAX_CONNS) return conn.close()
    const c = { conn, at: Date.now() }, take = receiver(CLIENT_MAX)
    conns.set(id, c)
    conn.on('data', data => {
      const d = conns.get(id) === c && take(data)
      if (d) { c.at = Date.now(); s.peer(id, d) }
    })
    conn.on('close', () => drop(id, conn))
    conn.on('error', () => drop(id, conn))
  })
  return s.session
}

async function peerJoin(code) {
  const deadline = Date.now() + WAIT - 200
  await within(loadPeer(), WAIT, 'unavailable')
  const peer = await openPeer(undefined)
  let conn
  try {
    await within(new Promise((ok, no) => {
      peer.on('error', e => no(new NetError(e.type === 'peer-unavailable' ? 'not_found' : 'unavailable', e.type)))
      conn = peer.connect(PREFIX + code, { reliable: false, serialization: 'raw' })
      conn.on('open', ok)
      conn.on('error', () => no(new NetError('unavailable')))
    }), Math.max(0, deadline - Date.now()), 'timeout')
  } catch (e) { peer.destroy(); throw e }

  let at = Date.now()
  const stopPeer = keepBroker(peer), take = receiver(HOST_MAX)
  const s = makeSession(false, code, peer.id, {
    send: text => sendTo(conn, text),
    sweep(now, stalled) {
      if (stalled) at = now
      else if (now - at > SILENCE) s.lose()
    },
    stop: stopPeer,
  })
  conn.on('data', data => { const d = take(data); if (d) { at = Date.now(); s.state(d) } })
  conn.on('close', () => s.lose())
  conn.on('error', () => s.lose())
  return s.session
}

// ---------- API ----------

export async function hostRoom() {
  if (!window.claude?.use) return peerHost()
  for (let tries = 0; tries < 4; tries++) {
    const session = await roomSession(makeCode(), true) // null = code already hosted
    if (session) return session
  }
  throw new NetError('unavailable')
}

export async function joinRoom(code) {
  code = String(code).trim().toUpperCase()
  if (code.length !== 4 || [...code].some(c => !LETTERS.includes(c))) throw new NetError('not_found')
  return window.claude?.use ? roomSession(code, false) : peerJoin(code)
}
