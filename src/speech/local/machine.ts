/**
 * Round 13 (SPEECH): the local recogniser's decisions as a pure machine. The state is the
 * connection (running, served, the reconnect attempts, the state last reported), the utterance in
 * progress (the partial, a quick reply settling or released, a flush waiting for its final, the
 * onset hold), the owner's authorization (the session announced, the newest segment and decision,
 * the drop streak), the requests waiting for the socket and the endpoint mode told to it.
 *
 * step(state, event) touches no socket, timer, microphone or assembler: it says what the shell
 * (src/speech/local.ts) does, in order. What only the shell can read goes in with the event: whether
 * the socket is open and how much it holds, whether the assembler holds anything (idle), and
 * whether a partial is a quick reply that may go early (instant).
 */
import { INSTANT_SETTLE_MS, ONSET_HOLD_MS, authorizes } from '../asrProtocol.ts'
import type { AsrClientMessage, AsrServerMessage, EndpointMode, SpeakerDecision, SpeakerReason, SpeakerSessionInfo } from '../asrProtocol.ts'
import { ASR_SAMPLE_RATE } from '../asrProtocol.ts'

/** Round 9 (30.1): the waits before each new try in an outage; the last one repeats. */
export const RECONNECT_MS = [1000, 2000, 4000, 5000] as const

/** Round 9 (30.1): the wait before try number `attempt` (1 for the first try after a failure). */
export function reconnectDelay(attempt: number): number {
  return RECONNECT_MS[Math.min(Math.max(attempt, 1), RECONNECT_MS.length) - 1] ?? 5000
}

/**
 * Round 10 (review 2): with only the owner obeyed, a flush waits at most this long for the final or
 * rejection of the utterance in progress; then what is held goes and the utterance is forgotten. A
 * server that closes every signalled utterance (31.2) answers well within it; this is the guard for
 * one that does not (an older server, a lost message).
 */
export const STRICT_FLUSH_WAIT_MS = 3000

/** Round 10 (31.3): stands for an utterance in progress whose words the server withheld; never delivered. */
export const SPEAKING = '…'

export const RETRY_MS = 500
/** Tries to bring back a lost connection before giving up. */
export const MAX_RETRIES = 3
export const MIC_BLOCKED = 'The microphone is blocked or missing. Allow it in the address bar, or type instead.'
/** Bytes of audio per millisecond on the wire: float32 at 16 kHz. */
export const BYTES_PER_MS = (ASR_SAMPLE_RATE * 4) / 1000
/** Audio the socket may hold unsent before frames are dropped: 2 s. */
export const MAX_BUFFERED_BYTES = 2000 * BYTES_PER_MS

/** Lower-case words without punctuation, for comparing what was released with what the server finalises. */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word !== '')
}

type Connection = 'connecting' | 'connected' | 'down'
export type SpeakerRequest = 'speakerStatus' | 'speakerTest' | 'profileDelete'
/** The shell's timers, by name: a quick reply settling, the next connection try, a strict flush's bounded wait. */
export type LocalTimer = 'settle' | 'retry' | 'flushWait'

export interface LocalState {
  /** Round 10 (31.3): only the owner's authorized finals are obeyed (options.onlyOwner). */
  strict: boolean
  /** Round 9 (30.1): never give up on a refused or lost socket (options.keepTrying). */
  keepTrying: boolean
  running: boolean
  /** The server answered ready on some connection of this start. */
  served: boolean
  attempts: number
  /** Round 9 (30.1): the last connection state reported, so each change is reported once. */
  connection: Connection | null
  /** The quick reply settling (the settle timer runs while it is not empty). */
  settling: string
  /** The words of a quick reply released from a partial, until the server's final for them arrives. */
  released: readonly string[] | null
  /** The last partial of the utterance in progress; empty after its final. */
  current: string
  /** Round 10 (#7, lane LATE review 2): the held final was already held once more for the detector's onset. */
  onsetHeld: boolean
  /** A flush was sent while an utterance was in progress: its final is delivered without the hold. */
  flushed: boolean
  /** Frames not sent because the socket was full; the next sent frame ends the lag. */
  dropping: boolean
  /** The flushWait timer runs. */
  flushWait: boolean
  /** The retry timer runs. */
  retry: boolean
  /** The decision of the newest authorized final; null when none (or after a lost connection). */
  authorized: SpeakerDecision | null
  /** Round 7: finals dropped in a row; an obeyed final resets it. */
  dropStreak: number
  /** Round 10 (31.3): the session and profile version the server announced on this socket; null until then. */
  expected: SpeakerSessionInfo | null
  /** Round 10: the newest segment authorized on this socket. */
  lastSegment: number
  /** An enrolment asked before the socket was ready is sent at ready. */
  enrolWanted: number | null
  /** Round 7: a scripted enrolment asked before the socket was ready is sent at ready. */
  scriptWanted: number | null
  /** Round 10 (31.7): speaker requests asked before the socket was ready, sent at ready in this order. */
  speakerWanted: readonly SpeakerRequest[]
  /** Round 10 (#7, 33.2): the endpoint mode the engine wants, and the one this socket was told. */
  endpointWanted: EndpointMode | null
  endpointTold: EndpointMode | null
}

/** What the shell knows that the machine cannot: the socket is open, the assembler holds nothing. */
interface Seen {
  open: boolean
  idle: boolean
}

export type LocalEvent =
  | { kind: 'start' }
  | { kind: 'stop' }
  | ({ kind: 'flush' } & Seen)
  | { kind: 'endpointMode'; mode: EndpointMode; open: boolean }
  | { kind: 'enrol'; seconds: number; open: boolean }
  | { kind: 'enrolScript'; phrases: number; open: boolean }
  | { kind: 'enrolFinish'; open: boolean }
  | { kind: 'speaker'; request: SpeakerRequest; open: boolean }
  /** A message of this connection; instant: a partial that is a quick reply no longer command starts with. */
  | ({ kind: 'message'; message: AsrServerMessage; instant: boolean } & Seen)
  | { kind: 'closed' }
  /** One microphone frame, with the socket's state. */
  | { kind: 'frame'; open: boolean; buffered: number }
  | { kind: 'micBlocked' }
  | { kind: 'timer'; name: LocalTimer; idle: boolean }
  /** The assembler delivers, or continues the last delivery. */
  | { kind: 'delivered'; text: string }
  | { kind: 'continued'; text: string; added: string }

export type AssemblerOp = { op: 'activity'; holdMs?: number } | { op: 'final'; text: string } | { op: 'releaseNow' } | { op: 'noteDelivered'; text: string } | { op: 'dispose' }

export type LocalEffect =
  | { kind: 'interim'; text: string }
  /** handlers.onUtterance: with the decision only with only the owner obeyed. */
  | { kind: 'utterance'; text: string; decision?: SpeakerDecision }
  | { kind: 'continued'; text: string; added: string; decision?: SpeakerDecision }
  | { kind: 'stable'; text: string; decision: SpeakerDecision | undefined }
  | { kind: 'lag'; ms: number }
  | { kind: 'foreign'; streak: number; reason?: SpeakerReason }
  | { kind: 'connection'; state: Connection }
  | { kind: 'error'; message: string }
  | { kind: 'unavailable' }
  | ({ kind: 'assembler' } & AssemblerOp)
  | { kind: 'send'; message: AsrClientMessage }
  | { kind: 'sendFrame' }
  | { kind: 'connect' }
  | { kind: 'closeSocket' }
  | { kind: 'startAudio' }
  | { kind: 'stopAudio' }
  | { kind: 'startTimer'; name: LocalTimer; ms: number }
  | { kind: 'cancelTimer'; name: LocalTimer }

export interface LocalStep {
  state: LocalState
  effects: LocalEffect[]
}

export function createLocalState(strict: boolean, keepTrying: boolean): LocalState {
  return {
    strict,
    keepTrying,
    running: false,
    served: false,
    attempts: 0,
    connection: null,
    settling: '',
    released: null,
    current: '',
    onsetHeld: false,
    flushed: false,
    dropping: false,
    flushWait: false,
    retry: false,
    authorized: null,
    dropStreak: 0,
    expected: null,
    lastSegment: 0,
    enrolWanted: null,
    scriptWanted: null,
    speakerWanted: [],
    endpointWanted: null,
    endpointTold: null,
  }
}

interface Turn {
  s: LocalState
  fx: LocalEffect[]
}

const assembler = (t: Turn, op: AssemblerOp): void => {
  t.fx.push({ kind: 'assembler', ...op })
}

const report = (t: Turn, state: Connection): void => {
  if (t.s.connection === state) return
  t.s.connection = state
  t.fx.push({ kind: 'connection', state })
}

const cancelSettle = (t: Turn): void => {
  if (t.s.settling !== '') t.fx.push({ kind: 'cancelTimer', name: 'settle' })
  t.s.settling = ''
}

const clearFlushWait = (t: Turn): void => {
  if (t.s.flushWait) t.fx.push({ kind: 'cancelTimer', name: 'flushWait' })
  t.s.flushWait = false
}

const forgetAuthorization = (t: Turn): void => {
  t.s.expected = null
  t.s.lastSegment = 0
  t.s.authorized = null
}

const releaseInstant = (t: Turn, text: string): void => {
  t.s.released = words(text)
  t.fx.push({ kind: 'interim', text: '' })
  // Round 5 (review M8): a quick reply past the assembler still counts as the last delivery.
  assembler(t, { op: 'noteDelivered', text })
  t.fx.push({ kind: 'utterance', text })
}

/** A message to the server; false (nothing sent) while the socket is not open. */
const send = (t: Turn, open: boolean, message: AsrClientMessage): boolean => {
  if (!open) return false
  t.fx.push({ kind: 'send', message })
  return true
}

const sendEnrol = (t: Turn, open: boolean, seconds: number): void => {
  t.s.enrolWanted = send(t, open, { type: 'enrol', seconds }) ? null : seconds
}

const sendScript = (t: Turn, open: boolean, phrases: number): void => {
  t.s.scriptWanted = send(t, open, { type: 'enrolScript', phrases }) ? null : phrases
}

const sendSpeaker = (t: Turn, open: boolean, type: SpeakerRequest): void => {
  if (!send(t, open, { type })) t.s.speakerWanted = [...t.s.speakerWanted, type]
}

const tellEndpoint = (t: Turn, open: boolean): void => {
  const wanted = t.s.endpointWanted
  if (wanted === null || wanted === t.s.endpointTold) return
  if (send(t, open, { type: 'endpoint', mode: wanted })) t.s.endpointTold = wanted
}

/** Right after ready: the server knows the mode, and any enrolment that waited for the connection goes. */
const afterReady = (t: Turn, open: boolean): void => {
  t.s.endpointTold = null
  tellEndpoint(t, open)
  // Round 10 (31.7): with only the owner on, every connection (start, reconnect, a new server or engine) asks the readiness.
  if (t.s.strict) {
    send(t, open, { type: 'onlyOwner', on: true })
    send(t, open, { type: 'speakerStatus' })
  }
  if (t.s.enrolWanted !== null) sendEnrol(t, open, t.s.enrolWanted)
  if (t.s.scriptWanted !== null) sendScript(t, open, t.s.scriptWanted)
  const waiting = t.s.speakerWanted
  t.s.speakerWanted = []
  for (const type of waiting) sendSpeaker(t, open, type)
}

const teardown = (t: Turn): void => {
  clearFlushWait(t)
  forgetAuthorization(t)
  if (t.s.retry) t.fx.push({ kind: 'cancelTimer', name: 'retry' })
  t.s.retry = false
  cancelSettle(t)
  t.s.released = null
  t.s.current = ''
  t.s.flushed = false
  t.s.dropping = false
  t.fx.push({ kind: 'closeSocket' }, { kind: 'stopAudio' })
  assembler(t, { op: 'dispose' })
  t.fx.push({ kind: 'interim', text: '' })
}

const giveUp = (t: Turn): void => {
  t.s.running = false
  teardown(t)
  t.fx.push({ kind: 'unavailable' })
}

const onPartial = (t: Turn, text: string, idle: boolean, instant: boolean): void => {
  // A partial after a flush is the flushed utterance still being decoded (the frames queued before
  // the flush); its final is still the one owed at once.
  t.s.current = text
  // Round 10 (31.3): unverified words are inert: never shown, typed or released as a quick reply.
  if (t.s.strict) {
    if (text !== '') assembler(t, { op: 'activity' })
    return
  }
  const released = t.s.released
  if (released !== null) {
    // Still the reply already released: nothing new to show.
    const heard = words(text)
    const extra = heard.length > released.length || heard.some((word, i) => word !== released[i])
    t.fx.push({ kind: 'interim', text: extra ? text : '' })
    if (extra) assembler(t, { op: 'activity' })
    return
  }
  if (text !== '') assembler(t, { op: 'activity' })
  t.fx.push({ kind: 'interim', text })
  if (text === t.s.settling) return
  cancelSettle(t)
  if (text === '' || !idle || !instant) return
  t.s.settling = text
  t.fx.push({ kind: 'startTimer', name: 'settle', ms: INSTANT_SETTLE_MS })
}

/**
 * Round 10 (#7, 33.3): the server heard PAUSE_MS of silence after these words. A quick reply
 * settling on exactly these words goes now instead of after INSTANT_SETTLE_MS; its final is then
 * swallowed as for any released reply. Never with only the owner on (onPartial never settles there).
 */
const onPause = (t: Turn, text: string, idle: boolean): void => {
  // QUICK review 2 (32.3): the pause starts no early ask (it asked on words the final did not keep).
  if (t.s.strict || t.s.settling === '' || text !== t.s.settling) return
  cancelSettle(t)
  if (idle) releaseInstant(t, text)
}

/** A final already released as a quick reply: the same breath heard again is dropped; more words go on. */
const afterReleased = (t: Turn, text: string, before: readonly string[]): void => {
  const heard = words(text)
  // The final is the same breath heard again. The model often changes its mind by a word
  // ("saada" becomes "saadake", "keri alla" becomes "keri alla ja"); the command has already
  // run, so a final no more than one word longer than what was released is that breath and is dropped.
  if (heard.length <= before.length + 1) return
  const same = before.every((word, i) => heard[i] === word)
  if (!same) {
    assembler(t, { op: 'final', text })
    return
  }
  // Drop the released words; keep the rest as the user said it.
  const rest = text.trim().split(/\s+/).slice(before.length).join(' ')
  if (rest !== '') assembler(t, { op: 'final', text: rest })
}

const onFinal = (t: Turn, text: string): void => {
  clearFlushWait(t)
  cancelSettle(t)
  t.fx.push({ kind: 'interim', text: '' })
  t.s.current = ''
  const atOnce = t.s.flushed
  t.s.flushed = false
  const before = t.s.released
  t.s.released = null
  if (before === null) {
    // Round 10 prompt 6 (QUICK, 32.3): before the hold, an ask may start on these words. Strict:
    // onFinal runs only for an authorized final, and its decision goes with the words.
    if (text !== '') t.fx.push({ kind: 'stable', text, decision: t.s.strict ? (t.s.authorized ?? undefined) : undefined })
    assembler(t, { op: 'final', text })
  } else afterReleased(t, text, before)
  if (atOnce) assembler(t, { op: 'releaseNow' })
}

/**
 * A final the server marks as another voice, while only the owner is obeyed: nothing is
 * delivered. The preview its partials typed stays in the box until the owner's next utterance
 * begins, when the engine takes it back (an empty utterance would cancel the model work of an
 * earlier one, so none is sent). Words held from an earlier flush still go.
 */
const onForeignFinal = (t: Turn, reason?: SpeakerReason): void => {
  clearFlushWait(t)
  cancelSettle(t)
  t.fx.push({ kind: 'interim', text: '' })
  t.s.current = ''
  t.s.released = null
  const atOnce = t.s.flushed
  t.s.flushed = false
  if (atOnce) assembler(t, { op: 'releaseNow' })
  t.s.dropStreak += 1
  t.fx.push(reason === undefined ? { kind: 'foreign', streak: t.s.dropStreak } : { kind: 'foreign', streak: t.s.dropStreak, reason })
}

/** Round 10 (31.3): a final while only the owner is obeyed: delivered only when its own decision authorizes it. */
const strictFinal = (t: Turn, message: Extract<AsrServerMessage, { type: 'final' }>): void => {
  const decision = message.decision
  if (decision !== undefined && message.segment === decision.segmentId && authorizes(decision, t.s.expected, t.s.lastSegment)) {
    t.s.lastSegment = decision.segmentId
    t.s.authorized = decision
    t.s.dropStreak = 0
    onFinal(t, message.text)
    return
  }
  onForeignFinal(t, decision?.reason ?? 'verification_error')
}

const onActivity = (t: Turn, onset: boolean, idle: boolean): void => {
  // Round 10 (#7, lane LATE review 2): the speech detector heard speech start: a held final waits for it
  // (the words after a pause inside a command join it), once per final, so noise cannot hold it for ever.
  if (onset) {
    if (!idle && !t.s.onsetHeld) {
      t.s.onsetHeld = true
      assembler(t, { op: 'activity', holdMs: ONSET_HOLD_MS })
    }
    return
  }
  // Round 10 (31.2): speech in progress, words withheld by the server: an utterance is in
  // progress (for a flush) and the hold stays alive; nothing is shown or typed.
  if (t.s.strict) onPartial(t, SPEAKING, idle, false)
}

/** The messages that change the utterance or the connection; the rest the shell hands to the handlers as they come. */
const onMessage = (t: Turn, message: AsrServerMessage, seen: Seen, instant: boolean): void => {
  switch (message.type) {
    case 'ready':
      t.s.served = true
      t.s.attempts = 0
      report(t, 'connected')
      afterReady(t, seen.open)
      t.fx.push({ kind: 'startAudio' })
      return
    case 'unavailable':
      giveUp(t)
      return
    case 'partial':
      onPartial(t, message.text, seen.idle, instant)
      return
    case 'pause':
      onPause(t, message.text, seen.idle)
      return
    case 'final':
      t.s.onsetHeld = false
      if (t.s.strict) strictFinal(t, message)
      else {
        t.s.dropStreak = 0
        onFinal(t, message.text)
      }
      return
    case 'rejected':
      if (t.s.strict) onForeignFinal(t, message.decision.reason)
      return
    case 'activity':
      onActivity(t, message.onset === true, seen.idle)
      return
    case 'speakerSession':
      // A new session starts the segments over; a new profile version (after enrolment) in the same session does not.
      if (t.s.expected?.sessionId !== message.sessionId) t.s.lastSegment = 0
      t.s.expected = { sessionId: message.sessionId, profileVersion: message.profileVersion }
      return
    default:
      return
  }
}

const onClosed = (t: Turn): void => {
  // Round 10 (31.3): nothing verified on this connection runs after it; what is held goes.
  if (t.s.strict) {
    clearFlushWait(t)
    forgetAuthorization(t)
    assembler(t, { op: 'dispose' })
    t.s.current = ''
    t.s.flushed = false
  }
  t.fx.push({ kind: 'stopAudio' }, { kind: 'interim', text: '' })
  if (!t.s.running) return
  report(t, 'down')
  // Round 9 (30.1): the extension waits for the server to come back, once per change on the strip.
  if (t.s.keepTrying) {
    t.s.attempts += 1
    t.s.retry = true
    t.fx.push({ kind: 'startTimer', name: 'retry', ms: reconnectDelay(t.s.attempts) })
    return
  }
  // Refused before it ever answered: nothing is listening on this machine.
  if (!t.s.served) {
    giveUp(t)
    return
  }
  t.s.attempts += 1
  if (t.s.attempts > MAX_RETRIES) {
    giveUp(t)
    return
  }
  t.s.retry = true
  t.fx.push({ kind: 'startTimer', name: 'retry', ms: RETRY_MS })
}

/**
 * A flush asks the server for the final of the utterance in progress, releases a settling quick
 * reply at once, and delivers what the assembler holds without the hold (joined with that final
 * when one is coming).
 */
const onFlush = (t: Turn, seen: Seen): void => {
  if (!t.s.running) return
  const asked = seen.open
  if (asked) t.fx.push({ kind: 'send', message: { type: 'flush' } })
  if (t.s.settling !== '') {
    const text = t.s.settling
    cancelSettle(t)
    if (seen.idle) releaseInstant(t, text)
  }
  // With words in progress the server's final is moments away: it joins what is held, then all goes at once.
  if (asked && t.s.current !== '' && t.s.released === null) {
    t.s.flushed = true
    if (t.s.strict) {
      // Round 10 (review 2): never wait for ever on an utterance the server did not close.
      clearFlushWait(t)
      t.s.flushWait = true
      t.fx.push({ kind: 'startTimer', name: 'flushWait', ms: STRICT_FLUSH_WAIT_MS })
    }
    return
  }
  assembler(t, { op: 'releaseNow' })
}

/**
 * Stopped while a flush waits for its final (the gaze left; the server is behind): the words in
 * progress are delivered as last heard, and whatever is held goes with them, rather than being
 * dropped with the socket. Without a flush a stop drops the utterance in progress and what is
 * held, as before (he stopped: those words were not asked for).
 */
const onStop = (t: Turn): void => {
  if (t.s.running && t.s.flushed) {
    // Round 10 (31.3): words never verified are never delivered.
    if (t.s.current !== '' && t.s.released === null && !t.s.strict) assembler(t, { op: 'final', text: t.s.current })
    assembler(t, { op: 'releaseNow' })
  }
  t.s.running = false
  teardown(t)
}

const onTimer = (t: Turn, name: LocalTimer, idle: boolean): void => {
  if (name === 'settle') {
    const text = t.s.settling
    t.s.settling = ''
    if (idle && text !== '') releaseInstant(t, text)
    return
  }
  if (name === 'flushWait') {
    t.s.flushWait = false
    if (!t.s.flushed) return
    t.s.flushed = false
    t.s.current = ''
    assembler(t, { op: 'releaseNow' })
    return
  }
  t.s.retry = false
  if (t.s.running) t.fx.push({ kind: 'connect' })
}

/** One microphone frame: dropped, not queued, while the socket holds more than MAX_BUFFERED_BYTES unsent. */
const onFrame = (t: Turn, open: boolean, buffered: number): void => {
  if (!open) return
  if (buffered > MAX_BUFFERED_BYTES) {
    // The network is not taking the audio: queuing more would only make the delay longer.
    t.s.dropping = true
    t.fx.push({ kind: 'lag', ms: Math.round(buffered / BYTES_PER_MS) })
    return
  }
  if (t.s.dropping) {
    t.s.dropping = false
    t.fx.push({ kind: 'lag', ms: 0 })
  }
  t.fx.push({ kind: 'sendFrame' })
}

/** Round 10 (31.3): with only the owner obeyed, what the assembler delivers carries the newest authorized decision, or nothing goes. */
const onDelivered = (t: Turn, text: string): void => {
  if (!t.s.strict) t.fx.push({ kind: 'utterance', text })
  else if (t.s.authorized !== null) t.fx.push({ kind: 'utterance', text, decision: t.s.authorized })
}

const onContinued = (t: Turn, text: string, added: string): void => {
  if (!t.s.strict) t.fx.push({ kind: 'continued', text, added })
  else if (t.s.authorized !== null) t.fx.push({ kind: 'continued', text, added, decision: t.s.authorized })
}

const onStart = (t: Turn): void => {
  if (t.s.running) return
  t.s.running = true
  t.s.served = false
  t.s.attempts = 0
  t.s.connection = null
  report(t, 'connecting')
  t.fx.push({ kind: 'connect' })
}

/** One event through the recogniser. Never mutates `state`. */
export function localStep(state: LocalState, event: LocalEvent): LocalStep {
  const t: Turn = { s: { ...state }, fx: [] }
  switch (event.kind) {
    case 'start':
      onStart(t)
      break
    case 'stop':
      onStop(t)
      break
    case 'flush':
      onFlush(t, event)
      break
    case 'endpointMode':
      t.s.endpointWanted = event.mode
      tellEndpoint(t, event.open)
      break
    case 'enrol':
      if (t.s.running) sendEnrol(t, event.open, event.seconds)
      break
    case 'enrolScript':
      if (t.s.running) sendScript(t, event.open, event.phrases)
      break
    case 'enrolFinish':
      if (!t.s.running) break
      t.s.scriptWanted = null
      send(t, event.open, { type: 'enrolFinish' })
      break
    case 'speaker':
      if (t.s.running) sendSpeaker(t, event.open, event.request)
      break
    case 'message':
      onMessage(t, event.message, event, event.instant)
      break
    case 'closed':
      onClosed(t)
      break
    case 'frame':
      onFrame(t, event.open, event.buffered)
      break
    case 'micBlocked':
      if (!t.s.running) break
      t.s.running = false
      teardown(t)
      t.fx.push({ kind: 'error', message: MIC_BLOCKED })
      break
    case 'timer':
      onTimer(t, event.name, event.idle)
      break
    case 'delivered':
      onDelivered(t, event.text)
      break
    case 'continued':
      onContinued(t, event.text, event.added)
      break
  }
  return { state: t.s, effects: t.fx }
}
