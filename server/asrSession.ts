import { randomUUID } from 'node:crypto'
import { ASR_FRAME_SAMPLES, ASR_MAX_FRAME_BYTES, ASR_SAMPLE_RATE, ENDPOINT_TRAILING_MS } from '../src/speech/asrProtocol.ts'
import type { AsrServerMessage, EndCause, EndpointMode, FinalWhy, PhraseProblem, SpeakerReadiness } from '../src/speech/asrProtocol.ts'
import { SILENCE_RMS, rms } from './audioLevel.ts'
import { createSessionState, sessionStep } from './asrSession/machine.ts'
import type { DecodeResult, DecodeWhy, ScriptResult, SessionEffect, SessionEvent } from './asrSession/machine.ts'
import type { Capture } from './capture.ts'
import type { EnrolPhrase, Judgement, SpeakerGate, SpeakerTest, SpeakerVerification } from './speakerTypes.ts'
import type { FilteredFrame, SpeechFilter, VadFactory } from './vad.ts'
import { createSpeechFilter } from './vad.ts'

// Round 13 (SPEECH): the session's decisions are asrSession/machine.ts; its numbers and types are exported here as before.
export { CUT_SEARCH_MS, ENROL_MAX_BACKLOG_MS, KEEP_MS, LAG_REPORT_MS, MAX_BACKLOG_MS, PAUSE_MS } from './asrSession/machine.ts'
export type { DecodeResult, DecodeWhy, ScriptResult } from './asrSession/machine.ts'
export { SILENCE_RMS, rms } from './audioLevel.ts'

/** The parts of sherpa-onnx-node's OnlineStream this server uses. */
export interface OnlineStreamLike {
  acceptWaveform(input: { samples: Float32Array; sampleRate: number }): void
}

/** The parts of sherpa-onnx-node's OnlineRecognizer this server uses. */
export interface OnlineRecognizerLike<S extends OnlineStreamLike = OnlineStreamLike> {
  createStream(): S
  isReady(stream: S): boolean
  decode(stream: S): void
  /** Round 10 (#7, lane LATE): sherpa-onnx also gives each token's time (s) from start_time (s since the stream began). */
  getResult(stream: S): { text: string; timestamps?: number[]; start_time?: number }
  isEndpoint(stream: S): boolean
  reset(stream: S): void
}

const frameMs = (samples: Float32Array): number => (samples.length * 1000) / ASR_SAMPLE_RATE

/**
 * Round 10 (#7, lane LATE, ARCHITECTURE 33.2): the most hiss handed to the recogniser ahead of time in one utterance.
 * Measured on the 18 clips: its rule needed at most 1.3 s of it; noise the detector took for speech, with no
 * words, costs at most this much decoding once.
 */
export const MAX_PAD_MS = 2000

/** Round 10 (#7, lane LATE): rule 3 of the recogniser (asrModel.ts rule3MinUtteranceLength), for naming the cause. */
export const RULE3_MS = 30_000

/**
 * One connection's stream of the recogniser, decoded on this thread or on a worker. The session
 * feeds it one frame at a time and waits for the result before the next, so results come in frame order.
 */
export interface Decoder {
  accept(samples: Float32Array): DecodeResult | Promise<DecodeResult>
  /** Forgets the utterance in progress. */
  reset(): void
  close(): void
  /** Round 10 (#7, 33.2): the trailing silence that ends an utterance from the next frame on. */
  endpointMode?(mode: EndpointMode): void
  /**
   * Round 4: who spoke the utterance that has just ended (the accept that returned the endpoint)
   * or the one in progress (before a flush's reset). Null when the server has no voice profile.
   */
  judge?(): Judgement | null | Promise<Judgement | null>
  /**
   * Round 10 (31.2): the fail-closed check of the same frames as judge, used with only the owner
   * on. Absent (no gate at all) or failing: the utterance is denied.
   */
  verify?(): SpeakerVerification | Promise<SpeakerVerification>
  /** Round 10 (31.1): the stored profile's version (empty without one), for the speakerSession announcement. */
  profileVersion?(): string | Promise<string>
  /** Round 4: learns the owner's voice from the next `seconds` of speech. Resolves once learnt, or false once given up. */
  enrol?(seconds: number): Promise<boolean>
  /**
   * Round 7: scripted enrolment. Each utterance that ends from now on is one read phrase, embedded
   * at once (onPhrase gets the count so far); after `phrases` of them, or at enrolFinish, the
   * profile is the mean. Resolves with what was learnt.
   */
  enrolScript?(phrases: number, onPhrase: (count: number, problem?: PhraseProblem) => void): Promise<ScriptResult>
  /** Round 7: ends scripted enrolment now with the phrases heard so far. */
  enrolFinish?(): void
  /** Round 7 (UTLE_CAPTURE): writes the utterance just judged (the same frames as judge) with its words. */
  capture?(text: string, judgement: Judgement | null): void | Promise<void>
  /** Round 10 (31.7): whether the gate can protect (extractor, profile of this model, held-out verified). */
  readiness?(): SpeakerReadiness | Promise<SpeakerReadiness>
  /** Round 10 (31.7): the voice test of the utterance that just ended (the same frames as verify). */
  test?(): SpeakerTest | Promise<SpeakerTest>
  /** Round 10 (31.7): deletes the profile. */
  deleteProfile?(): boolean | Promise<boolean>
}

/** Round 10 (31.7): the readiness without a gate: never protected. */
export const NO_GATE_READINESS: SpeakerReadiness = { state: 'model_unavailable', protected: false, extractor: false, profileMatchesModel: false, verifiable: false }

/** Round 7: what a decoder may have besides the recogniser and the gate. */
export interface DecoderExtras {
  /** The speech detector (one per stream); null: every frame is decoded, as before round 7. */
  vad?: VadFactory | null
  /** UTLE_CAPTURE; null: nothing is written. */
  capture?: Capture | null
}

/**
 * The frames of an utterance kept for the speaker gate: at most this much (the newest). Review:
 * 8 s, not 20: an embedding of the newest eight seconds tells the voice as well, and the judgement
 * holds the decoder (the worker, or the server thread) for its length.
 */
export const MAX_KEPT_MS = 8_000
/** Enrolment gives up when this many times the asked seconds of audio have passed with too little speech in them. */
export const ENROL_PATIENCE = 4

interface Enrolment {
  frames: Float32Array[]
  speechMs: number
  totalMs: number
  seconds: number
  resolve(ok: boolean): void
}

interface Script {
  wanted: number
  phrases: EnrolPhrase[]
  onPhrase(count: number, problem?: PhraseProblem): void
  resolve(result: ScriptResult): void
}

/** Round 13 (SPEECH): what decoderInThread holds for its stream, so its seams are functions of their own. */
interface Thread<S extends OnlineStreamLike> {
  recognizer: OnlineRecognizerLike<S>
  stream: S
  gate: SpeakerGate | null
  filter: SpeechFilter | null
  kept: Float32Array[]
  keptMs: number
  /** The frames of the utterance the last accept ended, until the next frame arrives. */
  ended: Float32Array[] | null
  enrolling: Enrolment | null
  scripting: Script | null
  /** Frames the detector passed on that come after an endpoint in the same accept: decoded at the next one. */
  carry: FilteredFrame[]
  /**
   * The mode the client last asked for. The recogniser's own rule 2 is the command one (asrModel).
   * A client that never says (the dev page, `npm run smoke`, an older client) keeps dictation, the
   * 1.0 s it had before round 10; the extension always says.
   */
  mode: EndpointMode
  /** Audio decoded since the recogniser's rule first said the utterance ended; null while it has not. */
  pastRuleMs: number | null
  /** The words after the frame before. */
  wordsBefore: string
  /** Audio since the speech detector last heard speech in this utterance. */
  quietMs: number
  /** Round 10 (#7, lane LATE): audio sent by the client (accept), audio given to the recogniser (pre-roll replays included), and since its last reset. */
  inputMs: number
  fedMs: number
  utteranceMs: number
  cause: EndCause
  /** Round 10 (#7, lane LATE): hiss handed ahead of time in this utterance, and where in the session's audio it began. */
  paddedMs: number
  utteranceStartMs: number
  /**
   * Round 10 (#7, lane LATE review 2): hiss the recogniser already decoded ahead of time (endOnSilence) and so skips
   * as the same amount of not-speech arrives; and whether the last part was speech (the detector's onset).
   */
  aheadMs: number
  lastSpeech: boolean
}

const keep = <S extends OnlineStreamLike>(t: Thread<S>, samples: Float32Array): void => {
  t.kept.push(samples)
  t.keptMs += frameMs(samples)
  while (t.keptMs > MAX_KEPT_MS && t.kept.length > 1) {
    const oldest = t.kept.shift()
    if (oldest) t.keptMs -= frameMs(oldest)
  }
}

const finishEnrolment = <S extends OnlineStreamLike>(t: Thread<S>, ok: boolean): void => {
  const e = t.enrolling
  t.enrolling = null
  e?.resolve(ok)
}

const feedEnrolment = <S extends OnlineStreamLike>(t: Thread<S>, samples: Float32Array, speech: boolean, g: SpeakerGate): void => {
  const e = t.enrolling
  if (!e) return
  const ms = frameMs(samples)
  e.totalMs += ms
  if (speech) {
    e.frames.push(samples)
    e.speechMs += ms
  }
  if (e.speechMs >= e.seconds * 1000) finishEnrolment(t, g.enrolSpeech(e.frames).ok)
  else if (e.totalMs >= e.seconds * 1000 * ENROL_PATIENCE) finishEnrolment(t, false)
}

const finishScript = <S extends OnlineStreamLike>(t: Thread<S>): void => {
  const sc = t.scripting
  t.scripting = null
  if (!sc) return
  if (t.gate === null || sc.phrases.length === 0) {
    sc.resolve({ ok: false, phrases: 0, seconds: 0, reason: 'too_few_phrases' })
    return
  }
  // Round 10 (31.7): the gate builds the candidate, verifies it on the held-out phrases and writes it only when it passes.
  const outcome = t.gate.enrolScripted(sc.phrases)
  if (outcome.ok) sc.resolve({ ok: true, phrases: outcome.phrases, seconds: outcome.seconds, heldOut: outcome.heldOut })
  else sc.resolve({ ok: false, phrases: 0, seconds: 0, reason: outcome.reason, ...(outcome.heldOut === undefined ? {} : { heldOut: outcome.heldOut }) })
}

/** An utterance ended while reading phrases: its speech is one phrase, when long enough. */
const takePhrase = <S extends OnlineStreamLike>(t: Thread<S>, frames: Float32Array[]): void => {
  const sc = t.scripting
  if (!sc || !t.gate) return
  // Round 10 (31.7): a phrase without enough clean speech is asked again with its reason (the count stays).
  const assessed = t.gate.assessPhrase(t.filter ? frames : frames.filter((frame) => rms(frame) >= SILENCE_RMS))
  if (assessed.phrase === null) {
    sc.onPhrase(sc.phrases.length, assessed.problem ?? 'too_short')
    return
  }
  sc.phrases.push(assessed.phrase)
  sc.onPhrase(sc.phrases.length)
  if (sc.phrases.length >= sc.wanted) finishScript(t)
}

// ---------- round 10 (#7, ARCHITECTURE 33.2 and 33.3): endpointing per mode, the quiet after words ----------
const forgetUtterance = <S extends OnlineStreamLike>(t: Thread<S>): void => {
  t.pastRuleMs = null
  t.wordsBefore = ''
  t.quietMs = 0
  t.utteranceMs = 0
  t.paddedMs = 0
  t.utteranceStartMs = t.inputMs
}

/**
 * Round 10 (#7, lane LATE, ARCHITECTURE 33.2). The speech detector has heard the mode's silence (command 0.6 s,
 * dictation 1.0 s) since speech in this utterance ended. The recogniser learns it only later: it decodes 640 ms
 * chunks, needs about 200 ms of audio past each, puts the last token up to half a second after the speech, and
 * counts its rule from that token (measured 2026-11-02: the final came 1.6 to 1.9 s after a command's speech end).
 * What it would hear meanwhile is known: the detector hands it hiss for all that is not speech. So it gets that hiss
 * now, as fast as it decodes, until its own rule ends the utterance (the words are its own, from the same input),
 * at most MAX_PAD_MS. Never before the mode's silence, and not at all without a detector.
 */
const endOnSilence = <S extends OnlineStreamLike>(t: Thread<S>, f: SpeechFilter): boolean => {
  const end = f.speechEndMs()
  if (end === null || end <= t.utteranceStartMs || t.paddedMs >= MAX_PAD_MS || f.silenceMs() < ENDPOINT_TRAILING_MS[t.mode]) return false
  while (t.paddedMs < MAX_PAD_MS) {
    const samples = f.hiss(ASR_FRAME_SAMPLES)
    t.paddedMs += frameMs(samples)
    if (decodeOne(t, { samples, speech: false }, true)) {
      if (t.cause !== 'rule1') t.cause = 'detector'
      return true
    }
  }
  return false
}

/**
 * Whether the utterance ends with this frame. Rule 1 (nothing heard) ends as the recogniser says.
 * Rule 2 ends a command at once; dictation waits the difference to its longer silence. The words
 * must not have changed in the frame the rule fired on: an endpoint never cuts inside a word the
 * recogniser is still deciding (a beam search changing its mind); that frame waits for the next.
 */
const ends = <S extends OnlineStreamLike>(t: Thread<S>, ms: number): boolean => {
  const words = t.recognizer.getResult(t.stream).text.trim()
  const changed = words !== t.wordsBefore
  t.wordsBefore = words
  if (!t.recognizer.isEndpoint(t.stream)) {
    t.pastRuleMs = null
    return false
  }
  t.cause = words === '' ? 'rule1' : t.utteranceMs >= RULE3_MS ? 'rule3' : 'rule2'
  if (words === '') return true
  if (changed) {
    t.pastRuleMs = null
    return false
  }
  t.pastRuleMs = t.pastRuleMs === null ? 0 : t.pastRuleMs + ms
  return t.pastRuleMs >= ENDPOINT_TRAILING_MS[t.mode] - ENDPOINT_TRAILING_MS.command
}
// ---------- end of endpointing per mode ----------

/** One frame into the recogniser; true when it ended the utterance. Hiss handed ahead of time (ahead) is no one's audio. */
const decodeOne = <S extends OnlineStreamLike>(t: Thread<S>, part: FilteredFrame, ahead = false): boolean => {
  t.stream.acceptWaveform({ samples: part.samples, sampleRate: ASR_SAMPLE_RATE })
  t.fedMs += frameMs(part.samples)
  t.utteranceMs += frameMs(part.samples)
  while (t.recognizer.isReady(t.stream)) t.recognizer.decode(t.stream)
  if (ahead) return ends(t, frameMs(part.samples))
  if (t.gate) {
    // Without a detector every frame is kept, as before; with one, only speech.
    if (!t.filter || part.speech) keep(t, part.samples)
    feedEnrolment(t, part.samples, part.speech, t.gate)
  }
  t.quietMs = part.speech ? 0 : t.quietMs + frameMs(part.samples)
  return ends(t, frameMs(part.samples))
}

/** The parts of one accepted frame through the recogniser: whether one ended the utterance, and whether speech started. */
const feedParts = <S extends OnlineStreamLike>(t: Thread<S>, parts: FilteredFrame[]): { endpoint: boolean; onset: boolean } => {
  let onset = false
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    if (!part) continue
    if (t.filter && part.speech && !t.lastSpeech) onset = true
    t.lastSpeech = part.speech
    // Round 10 (#7, lane LATE review 2): the recogniser decoded this much hiss ahead of time to end the last
    // utterance (endOnSilence); the same amount of not-speech is skipped as it arrives, so nothing is decoded
    // twice. Speech is never skipped: it ends the skip (an onset decodes as always, its pre-roll included).
    if (part.speech) t.aheadMs = 0
    else if (t.aheadMs > 0) {
      t.aheadMs -= frameMs(part.samples)
      t.quietMs += frameMs(part.samples)
      continue
    }
    if (decodeOne(t, part)) {
      t.carry = parts.slice(i + 1)
      return { endpoint: true, onset }
    }
  }
  return { endpoint: false, onset }
}

const acceptFrame = <S extends OnlineStreamLike>(t: Thread<S>, samples: Float32Array): DecodeResult => {
  t.inputMs += frameMs(samples)
  const parts: FilteredFrame[] = [...t.carry, ...(t.filter ? t.filter.push(samples) : [{ samples, speech: rms(samples) >= SILENCE_RMS }])]
  t.carry = []
  const fed = feedParts(t, parts)
  let endpoint = fed.endpoint
  if (!endpoint && t.filter) endpoint = endOnSilence(t, t.filter)
  const result = t.recognizer.getResult(t.stream)
  const text = result.text.trim()
  const quiet = t.quietMs
  // Round 10 (#7, lane LATE): the recogniser's clock runs ahead of the session's by the replayed pre-roll.
  const stamps = result.timestamps ?? []
  const lastStamp = stamps.length > 0 ? ((result.start_time ?? 0) + (stamps[stamps.length - 1] ?? 0)) * 1000 : null
  const extraMs = t.fedMs - t.inputMs - t.paddedMs
  const why: DecodeWhy = { speechEndMs: t.filter?.speechEndMs() ?? null, lastTokenMs: lastStamp === null ? null : lastStamp - extraMs, extraMs, ...(endpoint ? { cause: t.cause } : {}), ...(t.paddedMs > 0 ? { paddedMs: t.paddedMs } : {}) }
  if (endpoint) {
    if (t.cause === 'detector') t.aheadMs = t.paddedMs
    t.recognizer.reset(t.stream)
    forgetUtterance(t)
  }
  if (t.gate) {
    if (endpoint) {
      t.ended = t.kept
      t.kept = []
      t.keptMs = 0
      if (text !== '') takePhrase(t, t.ended)
    } else if (parts.length > 0) t.ended = null
  }
  return { text, endpoint, quietMs: quiet, why, ...(fed.onset ? { onset: true } : {}) }
}

const resetThread = <S extends OnlineStreamLike>(t: Thread<S>): void => {
  forgetUtterance(t)
  // Round 10 (31.7): only frames the recogniser made words of are a phrase attempt; the residue
  // after an endpoint (a breath, a tail) would otherwise answer a spurious too_short.
  const words = /[\p{L}\p{N}]/u.test(t.recognizer.getResult(t.stream).text)
  t.recognizer.reset(t.stream)
  // A flush ends the utterance: while reading phrases, what was said up to it is one.
  if (t.scripting && words && t.kept.length > 0) takePhrase(t, t.kept)
  t.kept = []
  t.keptMs = 0
  t.ended = null
}

/**
 * The recogniser's stream, decoded on the calling thread. With a speaker gate (round 4) it also
 * keeps the frames of the utterance in progress (the newest MAX_KEPT_MS) for judge, and feeds an
 * enrolment the speech frames until it has its seconds.
 *
 * Round 7: with a speech detector, each frame goes through it first (server/vad.ts). Speech reaches
 * the recogniser as heard; everything else reaches it as silence of the same length, so room noise
 * is never decoded into words and the endpoint rules still count trailing silence. Only speech is
 * kept for the speaker gate, for enrolment and for capture. Without a detector, speech is the frames
 * whose RMS is at or above SILENCE_RMS, and every frame is kept, as before.
 *
 * Round 13 (SPEECH): a shell over the recogniser, split by seam: the stream's state (Thread), the
 * endpointing (ends, endOnSilence, decodeOne), one frame (acceptFrame) and the enrolments.
 */
export function decoderInThread<S extends OnlineStreamLike>(recognizer: OnlineRecognizerLike<S>, gate: SpeakerGate | null = null, extras: DecoderExtras = {}): Decoder {
  const t: Thread<S> = {
    recognizer,
    stream: recognizer.createStream(),
    gate,
    filter: extras.vad ? createSpeechFilter(extras.vad()) : null,
    kept: [],
    keptMs: 0,
    ended: null,
    enrolling: null,
    scripting: null,
    carry: [],
    mode: 'dictation',
    pastRuleMs: null,
    wordsBefore: '',
    quietMs: 0,
    inputMs: 0,
    fedMs: 0,
    utteranceMs: 0,
    cause: 'rule2',
    paddedMs: 0,
    utteranceStartMs: 0,
    aheadMs: 0,
    lastSpeech: false,
  }
  const capture = extras.capture ?? null
  const judged = (): Float32Array[] => t.ended ?? t.kept
  return {
    accept: (samples) => acceptFrame(t, samples),
    endpointMode(next) {
      t.mode = next
    },
    reset: () => resetThread(t),
    close() {
      // sherpa frees the stream with its object.
      finishEnrolment(t, false)
      const sc = t.scripting
      t.scripting = null
      sc?.resolve({ ok: false, phrases: 0, seconds: 0 })
    },
    judge: () => (gate ? gate.judge(judged()) : null),
    verify: () => (gate ? gate.verify(judged()) : { judgement: null, reason: 'profile_missing', profileVersion: '' }),
    profileVersion: () => gate?.profileVersion() ?? '',
    enrol(seconds) {
      if (!gate) return Promise.resolve(false)
      finishEnrolment(t, false)
      return new Promise<boolean>((resolve) => {
        t.enrolling = { frames: [], speechMs: 0, totalMs: 0, seconds, resolve }
      })
    },
    enrolScript(phrases, onPhrase) {
      if (!gate) return Promise.resolve({ ok: false, phrases: 0, seconds: 0 })
      const earlier = t.scripting
      t.scripting = null
      earlier?.resolve({ ok: false, phrases: 0, seconds: 0 })
      return new Promise<ScriptResult>((resolve) => {
        t.scripting = { wanted: phrases, phrases: [], onPhrase, resolve }
      })
    },
    enrolFinish: () => finishScript(t),
    capture(text, judgement) {
      capture?.write(judged(), judgement, text)
    },
    readiness: () => gate?.readiness() ?? NO_GATE_READINESS,
    test: () => gate?.test(judged()) ?? { result: 'unavailable' },
    deleteProfile: () => gate?.deleteProfile() ?? false,
  }
}

export interface AsrSession {
  /** Queues one frame. Never blocks: frames are decoded from the queue, one per turn of the event loop. */
  audio(samples: Float32Array): void
  /** Round 10 (#7, 33.2): the trailing silence that ends an utterance from now on (command 0.6 s, dictation 1.0 s). */
  endpointMode(mode: EndpointMode): void
  /** Decodes what is queued, sends the utterance so far as a final, and starts the next utterance. */
  flush(): void
  close(): void
  /** Audio queued and not yet decoded. */
  backlogMs(): number
  stats(): { receivedMs: number; decodedMs: number; droppedMs: number; foreignFinals: number }
  /** Round 4: learns the owner's voice from the next `seconds` of speech, then sends `enrolled`. */
  enrol(seconds: number): void
  /**
   * Round 4: the client wants only the owner's words. Finals of others are still sent, with their
   * speaker; this only counts them (round 7: `other` and `unknown`, as strict mode drops both).
   */
  onlyOwner(on: boolean): void
  /** Round 7: scripted enrolment of `phrases` read phrases; `enrolPhrase` after each, `enrolled` at the end. */
  enrolScript(phrases: number): void
  /** Round 7: ends scripted enrolment with the phrases heard so far. */
  enrolFinish(): void
  /** Round 10 (31.7): sends speakerStatus with the gate's readiness. */
  speakerStatus(): void
  /** Round 10 (31.7): the next utterance is a voice test: speakerTested, never a final. */
  speakerTest(): void
  /** Round 10 (31.7): deletes the profile, then profileDeleted, the new version (mode on) and speakerStatus. */
  profileDelete(): void
  /** Round 10 (#7, lane LATE): each final from now on carries its why (timings and a cause, never words). */
  trace(on: boolean): void
}

export interface AsrSessionOptions {
  /** Runs the next decode step on a later turn. Default setImmediate; tests run the steps by hand. */
  schedule?: (step: () => void) => void
  /** The clock behind the lag report rate. Default Date.now. */
  now?: () => number
  /** The decoder failed; the caller closes the connection. */
  onError?: (error: unknown) => void
  /** Each final's verdict, for the server log: numbers only, never the text. */
  onJudged?: (judgement: Judgement, onlyOwner: boolean) => void
  /** Round 10 (#7, lane LATE): what ended each utterance that had words, for the server log: numbers and a cause only. */
  onEnded?: (why: FinalWhy) => void
  /** Round 10 (31.1): this session's id in every decision. Default a random UUID. */
  sessionId?: string
}

/** What the session's effects run against. */
interface Shell {
  decoder: Decoder
  send: (message: AsrServerMessage) => void
  options: AsrSessionOptions
  schedule: (step: () => void) => void
  /** The samples of the frames still queued, by the id the machine knows them by. */
  frames: Map<number, Float32Array>
  dispatch(event: SessionEvent): void
}

const UNAVAILABLE: SpeakerTest = { result: 'unavailable' }

/**
 * Asks the decoder, which may answer at once or later; a throw or a rejection answers the fallback.
 * An answer given at once is replied at once, so a synchronous decoder keeps the order it had.
 */
function askDecoder<T>(call: () => T | Promise<T>, fallback: T, reply: (value: T) => void): void {
  let value: T | Promise<T>
  try {
    value = call()
  } catch {
    reply(fallback)
    return
  }
  if (value instanceof Promise) value.then(reply, () => reply(fallback))
  else reply(value)
}

/** One queued frame into the decoder; its result (or its failure) is the next event. */
function decodeFrame(sh: Shell, frame: number, ms: number): void {
  const samples = sh.frames.get(frame)
  sh.frames.delete(frame)
  if (samples === undefined) {
    sh.dispatch({ kind: 'decodeFailed', error: new Error(`frame ${frame} is not queued`) })
    return
  }
  try {
    const result = sh.decoder.accept(samples)
    if (result instanceof Promise) result.then((value) => sh.dispatch({ kind: 'decoded', ms, result: value }), (error: unknown) => sh.dispatch({ kind: 'decodeFailed', error }))
    else sh.dispatch({ kind: 'decoded', ms, result })
  } catch (error) {
    sh.dispatch({ kind: 'decodeFailed', error })
  }
}

function enrolOn(sh: Shell, seconds: number): void {
  const learning = sh.decoder.enrol?.(seconds)
  if (!learning) {
    sh.dispatch({ kind: 'enrolled', seconds, ok: false })
    return
  }
  learning.then(
    (ok) => sh.dispatch({ kind: 'enrolled', seconds, ok }),
    () => sh.dispatch({ kind: 'enrolled', seconds, ok: false }),
  )
}

function scriptOn(sh: Shell, phrases: number, token: number): void {
  const learning = sh.decoder.enrolScript?.(phrases, (count, problem) => sh.dispatch(problem === undefined ? { kind: 'phrase', count } : { kind: 'phrase', count, problem }))
  if (!learning) {
    sh.dispatch({ kind: 'scriptUnavailable' })
    return
  }
  sh.dispatch({ kind: 'scriptStarted', token })
  learning.then(
    (result) => sh.dispatch({ kind: 'scripted', token, result }),
    () => sh.dispatch({ kind: 'scripted', token, result: null }),
  )
}

/** Round 10 (31.2): writes the clip with UTLE_CAPTURE; never in the way of the words. */
function captured(decoder: Decoder, text: string, judgement: Judgement | null): void {
  try {
    void Promise.resolve(decoder.capture?.(text, judgement)).catch(() => undefined)
  } catch {
    // Calibration only.
  }
}

/** Asks the decoder what an effect needs; its answer is the next event. */
function askFor(sh: Shell, effect: Extract<SessionEffect, { kind: 'judge' | 'verify' | 'test' | 'askVersion' | 'askReadiness' | 'deleteProfile' }>): void {
  const { decoder, dispatch } = sh
  switch (effect.kind) {
    case 'judge':
      askDecoder(() => decoder.judge?.() ?? null, null, (judgement) => dispatch({ kind: 'judged', ask: effect.ask, judgement }))
      return
    case 'verify':
      askDecoder(() => decoder.verify?.() ?? null, null, (verification) => dispatch({ kind: 'verified', ask: effect.ask, verification }))
      return
    case 'test':
      askDecoder(() => decoder.test?.() ?? UNAVAILABLE, UNAVAILABLE, (test) => dispatch({ kind: 'tested', then: effect.then, test }))
      return
    case 'askVersion':
      askDecoder(() => decoder.profileVersion?.() ?? '', '', (version) => dispatch({ kind: 'version', version }))
      return
    case 'askReadiness':
      askDecoder(() => decoder.readiness?.() ?? NO_GATE_READINESS, NO_GATE_READINESS, (readiness) => dispatch({ kind: 'readiness', readiness }))
      return
    case 'deleteProfile':
      askDecoder(() => decoder.deleteProfile?.() ?? false, false, (ok) => dispatch({ kind: 'profileDeleted', ok }))
      return
  }
}

/** Runs one effect of the session's machine. */
function runEffect(sh: Shell, effect: SessionEffect): void {
  switch (effect.kind) {
    case 'send':
      sh.send(effect.message)
      return
    case 'schedule':
      sh.schedule(() => sh.dispatch({ kind: 'timer', name: 'step' }))
      return
    case 'decode':
      decodeFrame(sh, effect.frame, effect.ms)
      return
    case 'cut':
      for (let frame = effect.from; frame <= effect.to; frame += 1) sh.frames.delete(frame)
      return
    case 'resetDecoder':
      sh.decoder.reset()
      return
    case 'closeDecoder':
      sh.frames.clear()
      sh.decoder.close()
      return
    case 'decoderMode':
      sh.decoder.endpointMode?.(effect.mode)
      return
    case 'enrol':
      enrolOn(sh, effect.seconds)
      return
    case 'enrolScript':
      scriptOn(sh, effect.phrases, effect.token)
      return
    case 'enrolFinish':
      sh.decoder.enrolFinish?.()
      return
    case 'capture':
      captured(sh.decoder, effect.text, effect.judgement)
      return
    case 'judgedLog':
      sh.options.onJudged?.(effect.judgement, effect.onlyOwner)
      return
    case 'ended':
      sh.options.onEnded?.(effect.why)
      return
    case 'error':
      sh.options.onError?.(effect.error)
      return
    default:
      askFor(sh, effect)
  }
}

/**
 * One connection's utterance stream. Frames go into a bounded queue and are decoded from a drain
 * loop that gives the event loop a turn between frames, so a slow decode never holds up the rest of
 * the server. When decoding falls more than MAX_BACKLOG_MS behind, the oldest audio is dropped down
 * to KEEP_MS (the cut moved on to a quiet frame when one is within CUT_SEARCH_MS) and a lag message
 * says how far behind it was; a lag of 0 follows once the queue has emptied, at most every
 * LAG_REPORT_MS. A flush decodes the queue, sends the utterance so far as a final and resets the
 * stream. Reports the text as it changes, and a final at each endpoint. Round 4: before a final
 * goes, the decoder judges whose voice it was (when the server has a profile) and the final carries
 * `speaker`; nothing is sent until the judgement is in, so the final and its speaker are one frame.
 * Never logs: the text is the user's.
 *
 * Round 13 (SPEECH): the decisions are server/asrSession/machine.ts (sessionStep); this is the shell
 * that keeps the samples, runs the schedule and asks the decoder.
 */
export function createAsrSession(decoder: Decoder, send: (message: AsrServerMessage) => void, options: AsrSessionOptions = {}): AsrSession {
  const now = options.now ?? (() => Date.now())
  let state = createSessionState(options.sessionId ?? randomUUID())
  let nextFrame = 0
  const sh: Shell = {
    decoder,
    send,
    options,
    schedule: options.schedule ?? ((step: () => void) => setImmediate(step)),
    frames: new Map(),
    dispatch(event) {
      const out = sessionStep(state, event, now())
      state = out.state
      for (const effect of out.effects) runEffect(sh, effect)
    },
  }
  const dispatch = sh.dispatch
  return {
    audio(samples) {
      const frame = nextFrame
      nextFrame += 1
      sh.frames.set(frame, samples)
      dispatch({ kind: 'audio', frame, ms: frameMs(samples), quiet: rms(samples) < SILENCE_RMS })
    },
    flush: () => dispatch({ kind: 'flush' }),
    endpointMode: (mode) => dispatch({ kind: 'endpointMode', mode }),
    close: () => dispatch({ kind: 'close' }),
    backlogMs: () => state.queuedMs,
    stats: () => ({ receivedMs: state.receivedMs, decodedMs: state.decodedMs, droppedMs: state.droppedMs, foreignFinals: state.foreignFinals }),
    enrol: (seconds) => dispatch({ kind: 'enrol', seconds }),
    onlyOwner: (on) => dispatch({ kind: 'onlyOwner', on }),
    enrolScript: (phrases) => dispatch({ kind: 'enrolScript', phrases }),
    enrolFinish: () => dispatch({ kind: 'enrolFinish' }),
    speakerStatus: () => dispatch({ kind: 'speakerStatus' }),
    speakerTest: () => dispatch({ kind: 'speakerTest' }),
    trace: (on) => dispatch({ kind: 'trace', on }),
    profileDelete: () => dispatch({ kind: 'profileDelete' }),
  }
}

/** Samples from one binary frame, or null when the frame is not whole float32 samples of at most a second. */
export function samplesFromFrame(frame: Buffer): Float32Array | null {
  if (frame.byteLength === 0 || frame.byteLength % 4 !== 0 || frame.byteLength > ASR_MAX_FRAME_BYTES) return null
  // Copy: the socket's buffer may not be aligned for a Float32Array view.
  const copy = new Uint8Array(frame.byteLength)
  copy.set(frame)
  return new Float32Array(copy.buffer)
}
