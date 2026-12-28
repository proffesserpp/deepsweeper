// ---------- fake window.claude.use('room') over BroadcastChannel ----------
export function fakeRoom(mode) {
  const id = 'p' + Math.random().toString(36).slice(2, 10)
  const freeze = o => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o) } return o }
  const join = async name => {
    if (!/^[a-z0-9][a-z0-9_.-]{0,47}$/.test(name)) throw { code: 'invalid_name' }
    const ch = new BroadcastChannel('fake-room:' + name)
    const others = new Map()
    const me = { presence: {}, updatedAt: Date.now() }
    let cb, frame, flush, left = false, sent = '{}'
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
    const post = type => ch.postMessage({ type, id, presence: me.presence })
    ch.onmessage = ({ data }) => {
      if (data.type === 'bye') others.delete(data.id)
      else {
        others.set(data.id, { kind: 'viewer', presence: data.presence, updatedAt: Date.now() })
        if (data.type === 'hello') post('presence')
      }
      deliver()
    }
    const leave = () => { if (left) return; left = true; post('bye'); ch.close(); cancelAnimationFrame(frame); clearTimeout(flush) }
    addEventListener('pagehide', leave)
    post('hello')
    return {
      presence(patch) {
        if (left) return
        const next = { ...me.presence, ...structuredClone(patch) }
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
      peers: () => visible,
      leave,
    }
  }
  window.claude = { use: async () => mode === 'null' ? null : mode === 'hang' ? new Promise(() => {}) : { join } }
}
