/**
 * Round 13 (SPEECH): one connection's utterance stream as a pure machine. The state is the queue of
 * frames (their ids and lengths, never the samples), the endpointing of the finals, the holds of
 * enrolment, the lag report and the why of each final; the events are what the socket, the decoder
 * and the scheduler say; the effects are what the shell (server/asrSession.ts) does: send a message,
 * run the next step on a later turn, decode a frame, forget dropped frames, ask the decoder.
 *
 * step(state, event, now) never touches a timer, a socket, the audio bytes or the decoder. The shell runs
 * the effects in order; an answer the decoder gives at once is the next event at once, so a
 * synchronous decoder sees the same order of messages as before round 13.
 */
import { verdictFor } from '../../src/speech/asrProtocol.ts'
import type { AsrServerMessage, EndCause, EndpointMode, EnrolFailure, FinalWhy, HeldOutResult, PhraseProblem, SpeakerDecision, SpeakerReadiness, SpeakerReason } from '../../src/speech/asrProtocol.ts'
import type { Judgement, SpeakerTest, SpeakerVerification } from '../speakerTypes.ts'

/** What one frame of audio made of the utterance so far. On an endpoint the stream has already been reset. */
export interface DecodeResult {
  text: string
  endpoint: boolean
  /** Round 10 (#7, 33.3): ms of audio since the speech detector last heard speech in this utterance. */
  quietMs?: number
  /** Round 10 (#7, lane LATE): where the recogniser and the detector stand, in the session's audio (numbers only). */
  why?: DecodeWhy
  /** Round 10 (#7, lane LATE review 2): the speech detector heard speech start in this frame. */
  onset?: boolean
}

/** Round 10 (#7, lane LATE): the decoder's part of a final's why. cause only on an endpoint. */
export interface DecodeWhy {
  cause?: EndCause
  speechEndMs: number | null
  lastTokenMs: number | null
  extraMs: number
  paddedMs?: number
}

/** Round 7: what scripted enrolment learnt. */
export interface ScriptResult {
  ok: boolean
  phrases: number
  seconds: number
  /** Round 10 (31.7): why nothing was replaced. */
  reason?: EnrolFailure
  /** Round 10 (31.7): the candidate's held-out scores. */
  heldOut?: HeldOutResult
}

/** Audio queued ahead of the decoder beyond this is a backlog: the oldest of it is dropped. */
export const MAX_BACKLOG_MS = 1500
/**
 * Round 11 (F2, ARCHITECTURE 31.7): while the owner reads the enrolment phrases, a backlog is held,
 * not dropped (a drop inside a phrase made it too_short again and again on 2026-11-03: 10 s of 44 s
 * dropped under load), and the client is told once that the computer is slow. Past this bound the
 * oldest audio is dropped as outside enrolment, so a stuck decoder cannot grow the queue forever
 * (30 s of 16 kHz float samples is 1.9 MB).
 */
export const ENROL_MAX_BACKLOG_MS = 30_000
/** What is left queued after a drop. */
export const KEEP_MS = 300
/** A lag message is sent at most this often. */
export const LAG_REPORT_MS = 500
/** How much further than KEEP_MS a drop may go to end at a quiet frame. */
export const CUT_SEARCH_MS = 300
/** Round 10 (#7, 33.3): silence after words, by the speech detector, that sends a pause before the final. */
export const PAUSE_MS = 300

/** What follows a final once it is away: the next step, or (a flush) the decoder's reset and then the next step. */
export type Then = 'step' | 'reset'

/** One queued frame: the shell keeps its samples under `frame`. quiet: its RMS is below SILENCE_RMS. */
export interface QueuedFrame {
  frame: number
  ms: number
  quiet: boolean
}

export type Queued = QueuedFrame | 'flush'

/** A final waiting for its speaker: its words, its why, and what follows it. */
export interface FinalAsk {
  text: string
  why: FinalWhy
  then: Then
}

/** Round 10 (31.2): a final waiting for its verification, with its segment and when the verification began. */
export interface VerifyAsk extends FinalAsk {
  segment: number
  started: number
}

export interface SessionState {
  /** Round 10 (31.1): the session id every decision carries. */
  sessionId: string
  queue: readonly Queued[]
  queuedMs: number
  receivedMs: number
  decodedMs: number
  droppedMs: number
  /** The words of the utterance in progress, as last sent. */
  last: string
  closed: boolean
  /** A step is scheduled or a decode is in flight. */
  draining: boolean
  lagging: boolean
  lastReport: number
  onlyOwner: boolean
  foreignFinals: number
  /** Round 10 (31.1): the count of finals decided (the segment ids). */
  segments: number
  /** Round 10 (review 2): the profile version last announced, for a rejection made without a verification. */
  announced: string
  /** Round 10 (review 2): words of the utterance in progress were signalled (a partial or an activity) and not yet closed. */
  signalled: boolean
  /** Round 10 (31.7): the next utterance with words is a voice test. */
  testing: boolean
  /** Round 11 (F2): scripted enrolment is in progress (enrolScript until enrolled): a backlog is held, not dropped. */
  holding: boolean
  /** Round 11 (F2): the phrases counted so far, and whether the client was told the computer is slow since the queue last emptied. */
  phraseCount: number
  slowTold: boolean
  /** Round 11 (F2): which enrolScript the hold belongs to; the answer to one that was started over ends nothing. */
  enrolments: number
  /** Round 10 (#7, 33.3): the words of the utterance in progress a pause was sent for. */
  paused: string
  /** Round 10 (#7, lane LATE): each final carries its why. */
  tracing: boolean
  /** Wall time of the first frame; the session's wall clock starts there. */
  startedAt: number | null
  /** Session audio when the words of the utterance in progress first had n words (index n), and when they last changed. */
  firstAtWords: readonly number[]
  lastChangeMs: number | null
  droppedBefore: number
  progress: DecodeWhy
}

export type SessionEvent =
  | { kind: 'audio'; frame: number; ms: number; quiet: boolean }
  | { kind: 'flush' }
  | { kind: 'endpointMode'; mode: EndpointMode }
  | { kind: 'close' }
  | { kind: 'timer'; name: 'step' }
  | { kind: 'decoded'; ms: number; result: DecodeResult }
  | { kind: 'decodeFailed'; error: unknown }
  | { kind: 'judged'; ask: FinalAsk; judgement: Judgement | null }
  | { kind: 'verified'; ask: VerifyAsk; verification: SpeakerVerification | null }
  | { kind: 'tested'; then: Then; test: SpeakerTest }
  | { kind: 'version'; version: string }
  | { kind: 'readiness'; readiness: SpeakerReadiness }
  | { kind: 'onlyOwner'; on: boolean }
  | { kind: 'trace'; on: boolean }
  | { kind: 'speakerTest' }
  | { kind: 'speakerStatus' }
  | { kind: 'profileDelete' }
  | { kind: 'profileDeleted'; ok: boolean }
  | { kind: 'enrol'; seconds: number }
  | { kind: 'enrolled'; seconds: number; ok: boolean }
  | { kind: 'enrolScript'; phrases: number }
  | { kind: 'scriptStarted'; token: number }
  | { kind: 'scriptUnavailable' }
  | { kind: 'phrase'; count: number; problem?: PhraseProblem }
  | { kind: 'scripted'; token: number; result: ScriptResult | null }
  | { kind: 'enrolFinish' }

export type SessionEffect =
  | { kind: 'send'; message: AsrServerMessage }
  /** Runs the step timer on a later turn (the shell's schedule). */
  | { kind: 'schedule' }
  | { kind: 'decode'; frame: number; ms: number }
  /** The frames from..to (ids, both included) were dropped: their samples are forgotten. */
  | { kind: 'cut'; from: number; to: number }
  | { kind: 'resetDecoder' }
  | { kind: 'closeDecoder' }
  | { kind: 'decoderMode'; mode: EndpointMode }
  | { kind: 'judge'; ask: FinalAsk }
  | { kind: 'verify'; ask: VerifyAsk }
  | { kind: 'test'; then: Then }
  | { kind: 'askVersion' }
  | { kind: 'askReadiness' }
  | { kind: 'deleteProfile' }
  | { kind: 'enrol'; seconds: number }
  | { kind: 'enrolScript'; phrases: number; token: number }
  | { kind: 'enrolFinish' }
  | { kind: 'capture'; text: string; judgement: Judgement | null }
  /** options.onJudged: numbers only. */
  | { kind: 'judgedLog'; judgement: Judgement; onlyOwner: boolean }
  /** options.onEnded: numbers and a cause only. */
  | { kind: 'ended'; why: FinalWhy }
  | { kind: 'error'; error: unknown }

export interface SessionStep {
  state: SessionState
  effects: SessionEffect[]
}

export function createSessionState(sessionId: string): SessionState {
  return {
    sessionId,
    queue: [],
    queuedMs: 0,
    receivedMs: 0,
    decodedMs: 0,
    droppedMs: 0,
    last: '',
    closed: false,
    draining: false,
    lagging: false,
    lastReport: -Infinity,
    onlyOwner: false,
    foreignFinals: 0,
    segments: 0,
    announced: '',
    signalled: false,
    testing: false,
    holding: false,
    phraseCount: 0,
    slowTold: false,
    enrolments: 0,
    paused: '',
    tracing: false,
    startedAt: null,
    firstAtWords: [],
    lastChangeMs: null,
    droppedBefore: 0,
    progress: { speechEndMs: null, lastTokenMs: null, extraMs: 0 },
  }
}

/** One event's work: a copy of the state the helpers change, the effects so far, the clock. */
interface Turn {
  s: SessionState
  fx: SessionEffect[]
  now: number
}

const emit = (t: Turn, message: AsrServerMessage): void => {
  t.fx.push({ kind: 'send', message })
}

// ---------- round 10 (#7, lane LATE): what ended each utterance ----------
const noteWords = (t: Turn, text: string): void => {
  const count = text === '' ? 0 : text.split(/\s+/).length
  const first = [...t.s.firstAtWords]
  for (let n = first.length; n <= count; n += 1) first[n] = t.s.decodedMs
  t.s.firstAtWords = first
  t.s.lastChangeMs = t.s.decodedMs
}

const forgetWords = (t: Turn): void => {
  t.s.firstAtWords = []
  t.s.lastChangeMs = null
  t.s.droppedBefore = t.s.droppedMs
}

/** The why of the utterance that ends now, from the count of the words it ended with. */
const whyNow = (t: Turn, text: string, decoderWhy: DecodeWhy, cause: EndCause): FinalWhy => {
  const why: FinalWhy = {
    cause,
    audioMs: t.s.decodedMs,
    wallMs: 0,
    speechEndMs: decoderWhy.speechEndMs,
    lastTokenMs: decoderWhy.lastTokenMs,
    lastWordMs: t.s.firstAtWords[text.split(/\s+/).length] ?? null,
    lastChangeMs: t.s.lastChangeMs,
    extraMs: decoderWhy.extraMs,
    droppedMs: t.s.droppedMs - t.s.droppedBefore,
    ...(decoderWhy.paddedMs === undefined ? {} : { paddedMs: decoderWhy.paddedMs }),
  }
  forgetWords(t)
  return why
}

/** Logs the why and, when traced, puts it on the final. wallMs is taken as the message goes. */
const sendWithWhy = (t: Turn, message: AsrServerMessage, why: FinalWhy): void => {
  const stamped = { ...why, wallMs: t.s.startedAt === null ? 0 : t.now - t.s.startedAt }
  t.fx.push({ kind: 'ended', why: stamped })
  emit(t, t.s.tracing && message.type === 'final' ? { ...message, why: stamped } : message)
}
// ---------- end of what ended each utterance ----------

const then = (t: Turn, next: Then): void => {
  if (next === 'reset') t.fx.push({ kind: 'resetDecoder' })
  t.fx.push({ kind: 'schedule' })
}

/**
 * Round 10 (review 2): with only the owner on, an utterance the client was told about (activity)
 * whose words came to nothing (the recogniser's text went empty at the endpoint or before a
 * flush) is closed with a rejection, insufficient_audio, never left open. Measured 2026-10-27: a
 * one-word "jah" after another voice in the same session showed a partial and then neither a
 * final nor anything else, on main with the mode off too.
 */
const closeEmpty = (t: Turn): void => {
  const had = t.s.signalled
  t.s.signalled = false
  if (!had || !t.s.onlyOwner) return
  t.s.segments += 1
  emit(t, { type: 'rejected', decision: { segmentId: t.s.segments, sessionId: t.s.sessionId, profileVersion: t.s.announced, verdict: 'unknown', reason: 'insufficient_audio', timings: { judgeMs: 0 } } })
  t.s.foreignFinals += 1
}

const report = (t: Turn, ms: number): void => {
  emit(t, { type: 'lag', ms })
  t.s.lastReport = t.now
  t.s.lagging = ms > 0
}

const loud = (queue: readonly Queued[], index: number): boolean => {
  const item = queue[index]
  return item !== undefined && item !== 'flush' && !item.quiet
}

/** Where a drop down to KEEP_MS ends; a cut between two loud frames moves on to the next quiet one when near. */
const cutIndex = (queue: readonly Queued[], queuedMs: number): number => {
  let cut = 0
  let left = queuedMs
  while (cut < queue.length && left > KEEP_MS) {
    const item = queue[cut]
    if (item !== undefined && item !== 'flush') left -= item.ms
    cut += 1
  }
  if (!loud(queue, cut - 1) || !loud(queue, cut)) return cut
  let searched = 0
  for (let at = cut; at < queue.length && searched < CUT_SEARCH_MS; at += 1) {
    const item = queue[at]
    if (item === undefined || item === 'flush') break
    searched += item.ms
    if (item.quiet) return at + 1
  }
  return cut
}

/** Drops the oldest audio until KEEP_MS is left, and reports the lag it was. */
const dropOldest = (t: Turn): void => {
  const backlog = t.s.queuedMs
  const queue = t.s.queue
  const cut = cutIndex(queue, t.s.queuedMs)
  // A flush marker among the dropped frames is kept: the final it asks for is still owed.
  const kept: Queued[] = []
  let from: number | null = null
  let to = 0
  for (const item of queue.slice(0, cut)) {
    if (item === 'flush') kept.push(item)
    else {
      t.s.queuedMs -= item.ms
      t.s.droppedMs += item.ms
      from ??= item.frame
      to = item.frame
    }
  }
  t.s.queue = [...kept, ...queue.slice(cut)]
  if (from !== null) t.fx.push({ kind: 'cut', from, to })
  if (!t.s.lagging || t.now - t.s.lastReport >= LAG_REPORT_MS) report(t, backlog)
}

/**
 * Round 11 (F2): a backlog during scripted enrolment is held whole up to ENROL_MAX_BACKLOG_MS, so no
 * phrase is cut; the client hears once that the computer is slow (the count stays), and the lag.
 */
const holdBacklog = (t: Turn): void => {
  if (!t.s.slowTold) {
    t.s.slowTold = true
    emit(t, { type: 'enrolPhrase', count: t.s.phraseCount, problem: 'slow' })
  }
  if (!t.s.lagging || t.now - t.s.lastReport >= LAG_REPORT_MS) report(t, t.s.queuedMs)
}

const drain = (t: Turn): void => {
  if (t.s.draining || t.s.closed) return
  t.s.draining = true
  t.fx.push({ kind: 'schedule' })
}

/**
 * Sends text as a final, with the speaker when the decoder can judge one, then goes on.
 * Round 10: with only the owner on, the final's own frames are verified instead (fail closed);
 * a voice test (31.7) answers speakerTested and the words go nowhere.
 */
const sendFinal = (t: Turn, text: string, why: FinalWhy, next: Then): void => {
  if (t.s.testing) {
    t.s.testing = false
    t.fx.push({ kind: 'test', then: next })
    return
  }
  if (t.s.onlyOwner) {
    t.s.segments += 1
    t.fx.push({ kind: 'verify', ask: { text, why, then: next, segment: t.s.segments, started: t.now } })
    return
  }
  t.fx.push({ kind: 'judge', ask: { text, why, then: next } })
}

/** The partial for a frame's result, then the final when it ended the utterance. */
const finish = (t: Turn, result: DecodeResult): void => {
  // Round 7: text with no letter or digit (a lone "." the recogniser can make of a breath) is no words.
  const heard = result.text.trim()
  const text = /[\p{L}\p{N}]/u.test(heard) ? heard : ''
  // Round 10 (#7, lane LATE review 2): speech started: a wordless activity in both modes (never a voice test), so a
  // final the client holds waits for what follows; it signals no utterance (nothing is closed for it).
  if (result.onset === true && !t.s.testing) emit(t, { type: 'activity', onset: true })
  // Round 10 (31.2): with only the owner on, unverified words never leave the server: the client
  // gets a wordless activity signal instead of the partial (it keeps the assembler's hold alive).
  // Round 10 (31.7): a voice test sends no partial words either: nothing of it may reach a page.
  if (text !== t.s.last && text !== '' && !t.s.testing) {
    emit(t, t.s.onlyOwner ? { type: 'activity' } : { type: 'partial', text })
    t.s.signalled = true
  }
  if (result.why) t.s.progress = result.why
  if (text !== t.s.last) noteWords(t, text)
  t.s.last = text
  if (!result.endpoint) {
    // Round 10 (#7, 33.3): the words, once the detector has heard PAUSE_MS of silence after them.
    // Never with only the owner on: unverified words do not leave the server.
    if (text !== '' && !t.s.onlyOwner && !t.s.testing && (result.quietMs ?? 0) >= PAUSE_MS && t.s.paused !== text) {
      t.s.paused = text
      emit(t, { type: 'pause', text })
    }
    then(t, 'step')
    return
  }
  t.s.last = ''
  t.s.paused = ''
  if (text === '') {
    forgetWords(t)
    closeEmpty(t)
    then(t, 'step')
    return
  }
  t.s.signalled = false
  sendFinal(t, text, whyNow(t, text, t.s.progress, t.s.progress.cause ?? 'rule2'), 'step')
}

/** The step timer: the next queued item, a flush's final, or the end of the drain. */
const onStep = (t: Turn): void => {
  if (t.s.closed) {
    t.s.draining = false
    return
  }
  const [item, ...rest] = t.s.queue
  if (item === undefined) {
    t.s.draining = false
    t.s.slowTold = false
    if (t.s.lagging && t.now - t.s.lastReport >= LAG_REPORT_MS) report(t, 0)
    return
  }
  t.s.queue = rest
  if (item === 'flush') {
    const text = t.s.last
    t.s.last = ''
    t.s.paused = ''
    // Judged before the reset: the frames of the utterance in progress are still the decoder's.
    if (text !== '') {
      t.s.signalled = false
      sendFinal(t, text, whyNow(t, text, t.s.progress, 'flush'), 'reset')
    } else {
      forgetWords(t)
      closeEmpty(t)
      then(t, 'reset')
    }
    return
  }
  t.s.queuedMs -= item.ms
  t.fx.push({ kind: 'decode', frame: item.frame, ms: item.ms })
}

const onAudio = (t: Turn, frame: number, ms: number, quiet: boolean): void => {
  if (t.s.closed) {
    t.fx.push({ kind: 'cut', from: frame, to: frame })
    return
  }
  if (t.s.startedAt === null) t.s.startedAt = t.now
  t.s.receivedMs += ms
  t.s.queuedMs += ms
  t.s.queue = [...t.s.queue, { frame, ms, quiet }]
  if (t.s.queuedMs > MAX_BACKLOG_MS) {
    if (t.s.holding && t.s.queuedMs <= ENROL_MAX_BACKLOG_MS) holdBacklog(t)
    else dropOldest(t)
  }
  drain(t)
}

/** A judge that failed (null) loses the verdict, not the words: the final goes without a speaker. */
const onJudged = (t: Turn, ask: FinalAsk, judgement: Judgement | null): void => {
  if (t.s.closed) return
  if (judgement) {
    sendWithWhy(t, { type: 'final', text: ask.text, speaker: judgement.speaker }, ask.why)
    t.fx.push({ kind: 'judgedLog', judgement, onlyOwner: t.s.onlyOwner })
    if (t.s.onlyOwner && judgement.speaker !== 'owner') t.s.foreignFinals += 1
  } else sendWithWhy(t, { type: 'final', text: ask.text }, ask.why)
  // Round 7: UTLE_CAPTURE writes the clip and its words; without it the decoder does nothing here.
  t.fx.push({ kind: 'capture', text: ask.text, judgement })
  then(t, ask.then)
}

/**
 * Round 10 (31.2): only verified_owner sends the words, with the decision. Anything else, a
 * missing verify and a verify that fails (null) included, sends a rejection without the words.
 */
const onVerified = (t: Turn, ask: VerifyAsk, verification: SpeakerVerification | null): void => {
  if (t.s.closed) return
  const reason: SpeakerReason = verification?.reason ?? 'verification_error'
  const judgement = verification?.judgement ?? null
  const judgeMs = Math.max(0, t.now - ask.started)
  const decision: SpeakerDecision = {
    segmentId: ask.segment,
    sessionId: t.s.sessionId,
    profileVersion: verification?.profileVersion ?? '',
    verdict: verdictFor(reason),
    reason,
    timings: judgement?.seconds === undefined ? { judgeMs } : { judgeMs, speechMs: Math.round(judgement.seconds * 1000) },
  }
  if (judgement !== null && judgement.score !== 0) decision.score = judgement.score
  if (reason === 'verified_owner') sendWithWhy(t, { type: 'final', text: ask.text, speaker: 'owner', segment: ask.segment, decision }, ask.why)
  else {
    sendWithWhy(t, { type: 'rejected', decision }, ask.why)
    t.s.foreignFinals += 1
  }
  t.fx.push({ kind: 'judgedLog', judgement: { speaker: decision.verdict, score: judgement?.score ?? 0, ...(judgement?.seconds === undefined ? {} : { seconds: judgement.seconds }), reason }, onlyOwner: true })
  t.fx.push({ kind: 'capture', text: ask.text, judgement })
  then(t, ask.then)
}

/** Round 10 (31.7): the voice test of the utterance that ended: speakerTested only. */
const onTested = (t: Turn, next: Then, test: SpeakerTest): void => {
  if (t.s.closed) return
  emit(t, { type: 'speakerTested', ...test })
  then(t, next)
}

/** Round 10 (31.2): the session and profile version the client's decisions must carry. */
const onVersion = (t: Turn, version: string): void => {
  t.s.announced = version
  if (!t.s.closed && t.s.onlyOwner) emit(t, { type: 'speakerSession', sessionId: t.s.sessionId, profileVersion: version })
}

const onProfileDeleted = (t: Turn, ok: boolean): void => {
  if (t.s.closed) return
  emit(t, { type: 'profileDeleted', ok })
  // The profile version is now empty: every decision made against the old one is stale.
  if (ok) t.fx.push({ kind: 'askVersion' })
  t.fx.push({ kind: 'askReadiness' })
}

const onEnrolled = (t: Turn, seconds: number, ok: boolean): void => {
  if (t.s.closed) return
  emit(t, { type: 'enrolled', ok, seconds })
  // Round 10 (31.2): a new profile is a new version.
  if (ok) t.fx.push({ kind: 'askVersion' })
}

/** Round 11 (F2): until the enrolment answers, a backlog is held, not dropped. */
const onScriptStarted = (t: Turn, token: number): void => {
  t.s.holding = true
  t.s.phraseCount = 0
  t.s.enrolments = token
}

const onScripted = (t: Turn, token: number, result: ScriptResult | null): void => {
  if (token === t.s.enrolments) t.s.holding = false
  if (t.s.closed) return
  if (result === null) {
    emit(t, { type: 'enrolled', ok: false, seconds: 0, phrases: 0 })
    return
  }
  emit(t, { type: 'enrolled', ok: result.ok, seconds: result.seconds, phrases: result.phrases, ...(result.reason === undefined ? {} : { reason: result.reason }), ...(result.heldOut === undefined ? {} : { heldOut: result.heldOut }) })
  if (result.ok) t.fx.push({ kind: 'askVersion' }, { kind: 'askReadiness' })
}

const onPhrase = (t: Turn, count: number, problem: PhraseProblem | undefined): void => {
  t.s.phraseCount = count
  if (!t.s.closed) emit(t, problem === undefined ? { type: 'enrolPhrase', count } : { type: 'enrolPhrase', count, problem })
}

/** Events that only ask the decoder something, when the session is open. */
const open = (t: Turn, effect: SessionEffect): void => {
  if (!t.s.closed) t.fx.push(effect)
}

/** One event through the session. Never mutates `state`. */
export function sessionStep(state: SessionState, event: SessionEvent, now: number): SessionStep {
  const t: Turn = { s: { ...state }, fx: [], now }
  switch (event.kind) {
    case 'audio':
      onAudio(t, event.frame, event.ms, event.quiet)
      break
    case 'flush':
      if (t.s.closed) break
      t.s.queue = [...t.s.queue, 'flush']
      drain(t)
      break
    case 'endpointMode':
      open(t, { kind: 'decoderMode', mode: event.mode })
      break
    case 'close':
      t.s.closed = true
      t.s.queue = []
      t.s.queuedMs = 0
      t.fx.push({ kind: 'closeDecoder' })
      break
    case 'timer':
      onStep(t)
      break
    case 'decoded':
      if (t.s.closed) break
      t.s.decodedMs += event.ms
      finish(t, event.result)
      break
    case 'decodeFailed':
      t.s.draining = false
      t.fx.push({ kind: 'error', error: event.error })
      break
    case 'judged':
      onJudged(t, event.ask, event.judgement)
      break
    case 'verified':
      onVerified(t, event.ask, event.verification)
      break
    case 'tested':
      onTested(t, event.then, event.test)
      break
    case 'version':
      onVersion(t, event.version)
      break
    case 'readiness':
      if (!t.s.closed) emit(t, { type: 'speakerStatus', readiness: event.readiness })
      break
    case 'onlyOwner':
      t.s.onlyOwner = event.on
      if (event.on) t.fx.push({ kind: 'askVersion' })
      break
    case 'trace':
      t.s.tracing = event.on
      break
    case 'speakerTest':
      if (!t.s.closed) t.s.testing = true
      break
    case 'speakerStatus':
      open(t, { kind: 'askReadiness' })
      break
    case 'profileDelete':
      open(t, { kind: 'deleteProfile' })
      break
    case 'profileDeleted':
      onProfileDeleted(t, event.ok)
      break
    case 'enrol':
      open(t, { kind: 'enrol', seconds: event.seconds })
      break
    case 'enrolled':
      onEnrolled(t, event.seconds, event.ok)
      break
    case 'enrolScript':
      open(t, { kind: 'enrolScript', phrases: event.phrases, token: t.s.enrolments + 1 })
      break
    case 'scriptStarted':
      onScriptStarted(t, event.token)
      break
    case 'scriptUnavailable':
      if (!t.s.closed) emit(t, { type: 'enrolled', ok: false, seconds: 0, phrases: 0 })
      break
    case 'phrase':
      onPhrase(t, event.count, event.problem)
      break
    case 'scripted':
      onScripted(t, event.token, event.result)
      break
    case 'enrolFinish':
      open(t, { kind: 'enrolFinish' })
      break
  }
  return { state: t.s, effects: t.fx }
}
