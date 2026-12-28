// ---------- fake window.claude.use('room') over BroadcastChannel ----------
// window.cutRoom(true) takes this page's line away, window.cutRoom(false) gives it back.
export function fakeRoom(mode) {
  const id = 'p' + Math.random().toString(36).slice(2, 10)
  const freeze = o => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o) } return o }
  const lines = new Set()
  let cut = false
  window.cutRoom = v => { cut = v; for (const fn of lines) fn() }
  const join = async name => {
    if (!/^[a-z0-9][a-z0-9_.-]{0,47}$/.test(name)) throw { code: 'invalid_name' }
    const ch = new BroadcastChannel('fake-room:' + name)
    const others = new Map()
    const me = { presence: {}, updatedAt: Date.now() }
    let cb, onLine, frame, flush, left = false, sent = '{}'
    const snap = () => freeze([
      { peer: id, isMe: true, sameTab: true, kind: 'viewer', ...structuredClone(me) },
      ...[...others].map(([peer, v]) => ({ peer, isMe: false, sameTab: false, ...structuredClone(v) })),
      { peer: 'agent1', isMe: false, sameTab: false, kind: 'agent', presence: { host: true }, updatedAt: 0 },
    ])
    let visible = []
    const deliver = () => {
      frame ??= requestAnimationFrame(() => {
        frame = null
        visible = snap()
        cb?.({ peers: visible, joined: [], left: [], updated: [] })
      })
    }
    // `told`: about somebody else. The real service knows everybody, also those whose page is frozen.
    const post = (type, who = id, presence = me.presence) => { if (!cut) ch.postMessage({ type, id: who, presence, told: who !== id }) }
    ch.onmessage = ({ data }) => {
      if (cut || data.id === id) return
      if (data.type === 'bye') others.delete(data.id)
      else if (!data.told || !others.has(data.id)) {
        others.set(data.id, { kind: 'viewer', presence: data.presence, updatedAt: Date.now() })
        if (data.type === 'hello') { post('presence'); for (const [who, v] of others) if (who !== data.id) post('presence', who, v.presence) }
      }
      deliver()
    }
    const line = () => { if (!cut) post('hello'); setTimeout(() => onLine?.(!cut)) }
    const leave = () => {
      if (left) return
      left = true; post('bye'); ch.close(); lines.delete(line); cancelAnimationFrame(frame); clearTimeout(flush)
    }
    addEventListener('pagehide', leave)
    lines.add(line)
    post('hello')
    return {
      presence(patch) {
        if (left) return
        const next = { ...me.presence, ...structuredClone(patch) }
        for (const k in next) if (next[k] === null) delete next[k]
        if (new TextEncoder().encode(JSON.stringify(next)).length > 4096) throw { code: 'too_big' }
        me.presence = next
        flush ??= setTimeout(() => {
          flush = null
          const text = JSON.stringify(me.presence)
          if (text === sent) return // unchanged presence does not fire
          sent = text; me.updatedAt = Date.now(); post('presence'); deliver()
        }, 33)
      },
      onPeers(fn) { cb = fn; requestAnimationFrame(() => fn({ peers: freeze([]), joined: [], left: [], updated: [] })); setTimeout(deliver, 100) },
      connected: () => !cut,
      onConnection(fn) { onLine = fn; setTimeout(() => fn(!cut)) },
      peers: () => visible,
      leave,
    }
  }
  window.claude = { use: async () => mode === 'null' ? null : mode === 'hang' ? new Promise(() => {}) : { join } }
}
