// Voice chat. Everybody who joined calls everybody else who joined, on a Peer of its own: the race's connections know
// nothing about it, and a call outlives the host. The ids travel in the roster, and only ids from there are let in.
import { openPeer, keepBroker, loadPeer } from './net.js'
import { isVoice } from './seat.js'

const PREFIX = 'deep-sweep-voice-'
const ANSWER = 8000, AGAIN = 3000 // how long a call may ring, and the pause before the next try
const BLOCKED = 20000             // no line to somebody for this long: say so
const LOUD = 0.015, HOLD = 350    // level that counts as talking, and how long it keeps counting

const LETTERS = 'abcdefghijklmnopqrstuvwxyz234567'
const makeId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => LETTERS[b % 32]).join('')

// Asks for the microphone, so call it from a tap. onEnd: the microphone went away.
export async function joinVoice(onEnd) {
  const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  const id = makeId()
  let peer
  try { await loadPeer(); peer = await openPeer(PREFIX + id) } catch (e) { for (const t of mic.getTracks()) t.stop(); throw e }
  const hangUp = keepBroker(peer)

  const calls = new Map()  // id -> { call, at, audio, meter }
  const knocks = new Map() // id -> a call from somebody my roster does not have yet
  const again = new Map()  // id -> not before
  const quiet = new Set()  // ids I muted
  const seen = new Map()   // id -> when we last had a line, or began to want one
  let wanted = new Set()

  // Levels are only for the lights: the sound itself plays through an audio element each.
  const ctx = new (window.AudioContext ?? window.webkitAudioContext)()
  function meter(stream) {
    const source = ctx.createMediaStreamSource(stream), node = ctx.createAnalyser(), buf = new Float32Array(512)
    node.fftSize = 512
    source.connect(node)
    let heard = -Infinity
    return {
      loud(now) {
        node.getFloatTimeDomainData(buf)
        let sum = 0
        for (const x of buf) sum += x * x
        if (Math.sqrt(sum / buf.length) > LOUD) heard = now
        return now - heard < HOLD
      },
      stop() { source.disconnect() },
    }
  }
  const own = meter(mic)

  function drop(them, c = calls.get(them)) {
    if (!c || calls.get(them) !== c) return
    calls.delete(them)
    again.set(them, Date.now() + AGAIN)
    c.meter?.stop()
    if (c.audio) c.audio.srcObject = null
    c.call.close()
  }
  function hold(them, call) {
    drop(them)
    const c = { call, at: Date.now() }
    calls.set(them, c)
    call.on('stream', stream => {
      if (calls.get(them) !== c || c.audio) return
      c.audio = new Audio()
      c.audio.srcObject = stream
      c.audio.muted = quiet.has(them)
      c.audio.play().catch(() => {}) // a browser that wants another tap first gets it with the next one, see wake
      c.meter = meter(stream)
    })
    call.on('close', () => drop(them, c))
    call.on('error', () => drop(them, c))
  }
  const answer = (them, call) => { knocks.delete(them); hold(them, call); call.answer(mic) }

  peer.on('call', call => {
    const them = call.peer.startsWith(PREFIX) ? call.peer.slice(PREFIX.length) : ''
    if (!isVoice(them)) return call.close()
    if (wanted.has(them)) return answer(them, call)
    if (knocks.size > 7) knocks.delete(knocks.keys().next().value)
    knocks.set(them, call)
  })

  // The one with the smaller id calls, the other one answers.
  function tend() {
    const now = Date.now()
    for (const [them, c] of calls) if (!wanted.has(them) || !c.audio && now - c.at > ANSWER) drop(them, c)
    for (const them of wanted) {
      if (!seen.has(them) || calls.get(them)?.call.peerConnection?.connectionState === 'connected') seen.set(them, now)
      if (knocks.has(them)) answer(them, knocks.get(them))
      else if (id < them && !calls.has(them) && !(now < again.get(them)) && !peer.disconnected) hold(them, peer.call(PREFIX + them, mic))
    }
  }
  const timer = setInterval(tend, 1000)
  const wake = () => {
    ctx.resume().catch(() => {})
    for (const { audio } of calls.values()) if (audio?.paused) audio.play().catch(() => {})
  }
  addEventListener('pointerdown', wake)
  const [track] = mic.getAudioTracks()
  track.onended = () => onEnd()

  return {
    id,
    // who else is in, from every View
    sync(ids) { wanted = new Set(ids); tend() },
    setMic(on) { track.enabled = on },
    mute(them, on) {
      if (on) quiet.add(them); else quiet.delete(them)
      const audio = calls.get(them)?.audio
      if (audio) audio.muted = on
    },
    blocked: them => Date.now() - seen.get(them) > BLOCKED,
    talking() {
      const now = Date.now(), out = new Set()
      if (track.enabled && own.loud(now)) out.add(id)
      for (const [them, c] of calls) if (c.meter?.loud(now)) out.add(them)
      return out
    },
    close() {
      clearInterval(timer)
      removeEventListener('pointerdown', wake)
      track.onended = null
      for (const t of mic.getTracks()) t.stop()
      for (const them of [...calls.keys()]) drop(them)
      own.stop()
      ctx.close().catch(() => {})
      hangUp()
    },
  }
}
