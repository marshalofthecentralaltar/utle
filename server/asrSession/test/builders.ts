// The server speech session tests: fake recognisers, speaker gates, detectors and setups (moved from server/asrSession.test.ts, round 13)
import { ASR_FRAME_SAMPLES, ENDPOINT_TRAILING_MS } from '../../../src/speech/asrProtocol.ts'
import type { AsrServerMessage, FinalWhy, SpeakerReason } from '../../../src/speech/asrProtocol.ts'
import { createAsrSession, decoderInThread } from '../../asrSession.ts'
import type { OnlineRecognizerLike, OnlineStreamLike } from '../../asrSession.ts'
import type { EnrolFailure, EnrolOutcome, EnrolPhrase, Judgement, PhraseProblem, PhraseResult, Readiness, SpeakerGate, SpeakerTest, SpeakerVerification } from '../../speaker.ts'
import type { Capture } from '../../capture.ts'
import type { VadLike } from '../../vad.ts'

/** A recogniser that "hears" one word per frame and ends the utterance on a silent frame (first sample under 0.5: zero, or the detector's faint hiss). */
class FakeStream implements OnlineStreamLike {
  words: string[] = []
  pending: number[] = []
  endpoint = false
  acceptWaveform(input: { samples: Float32Array; sampleRate: number }): void {
    this.pending.push(input.samples[0] ?? 0)
  }
}

export const WORDS = ['ava', 'uus', 'vaheleht']

export class FakeRecognizer implements OnlineRecognizerLike {
  resets = 0
  createStream(): FakeStream {
    return new FakeStream()
  }
  isReady(stream: FakeStream): boolean {
    return stream.pending.length > 0
  }
  decode(stream: FakeStream): void {
    const value = stream.pending.shift() ?? 0
    if (Math.abs(value) < 0.5) stream.endpoint = true
    else stream.words.push(WORDS[(value - 1) % WORDS.length] ?? '')
  }
  getResult(stream: FakeStream): { text: string } {
    return { text: stream.words.join(' ') }
  }
  isEndpoint(stream: FakeStream): boolean {
    return stream.endpoint
  }
  reset(stream: FakeStream): void {
    this.resets += 1
    stream.words = []
    stream.endpoint = false
  }
}

/** A frame of 100 ms whose first sample says which word it carries (0 is silence). */
export const frame = (value: number): Float32Array => {
  const samples = new Float32Array(ASR_FRAME_SAMPLES)
  samples.fill(value === 0 ? 0 : 0.1)
  samples[0] = value
  return samples
}

/** Runs the decode steps by hand, as the event loop would. */
export class Loop {
  steps: Array<() => void> = []
  schedule = (step: () => void): void => {
    this.steps.push(step)
  }
  /** Runs one step: one frame decoded. */
  tick(): void {
    this.steps.shift()?.()
  }
  /** Runs until nothing is scheduled. */
  settle(): void {
    while (this.steps.length > 0) this.tick()
  }
}

export const setup = (): { recognizer: FakeRecognizer; sent: AsrServerMessage[]; loop: Loop; clock: { now: number }; session: ReturnType<typeof createAsrSession> } => {
  const recognizer = new FakeRecognizer()
  const sent: AsrServerMessage[] = []
  const loop = new Loop()
  const clock = { now: 1000 }
  const session = createAsrSession(decoderInThread(recognizer), (message) => sent.push(message), { schedule: loop.schedule, now: () => clock.now })
  // The extension always says its mode (33.2); these tests take the endpoint where the recogniser's rule fires.
  session.endpointMode('command')
  return { recognizer, sent, loop, clock, session }
}

/** A speaker gate that answers what the test sets and records the frames it was given. */
export class FakeGate implements SpeakerGate {
  answer: Judgement | null = { speaker: 'owner', score: 0.9 }
  judged: Float32Array[][] = []
  enrolled: Float32Array[][] = []
  enrolOk = true
  hasProfile(): boolean {
    return this.answer !== null
  }
  hasModel(): boolean {
    return true
  }
  enrol(frames: Float32Array[]): boolean {
    this.enrolled.push(frames)
    return this.enrolOk
  }
  judge(frames: Float32Array[]): Judgement | null {
    this.judged.push(frames)
    return this.answer
  }
  /** Round 10: what verify answers; by default derived from answer (null: no profile; unknown: too little audio). */
  verification: SpeakerVerification | null = null
  version = 'v1-fake0001'
  verify(frames: Float32Array[]): SpeakerVerification {
    this.judged.push(frames)
    if (this.verification !== null) return this.verification
    const a = this.answer
    if (a === null) return { judgement: null, reason: 'profile_missing', profileVersion: '' }
    const reason: SpeakerReason = a.speaker === 'owner' ? 'verified_owner' : a.speaker === 'other' ? 'rejected_other' : 'insufficient_audio'
    return { judgement: a, reason, profileVersion: this.version }
  }
  profileVersion(): string {
    return this.answer === null ? '' : this.version
  }
  phrased: Float32Array[][] = []
  learnt: EnrolPhrase[][] = []
  phrase(frames: Float32Array[]): EnrolPhrase | null {
    this.phrased.push(frames)
    return frames.length === 0 ? null : { embedding: [1, 0], rms: 0.1, seconds: frames.length / 10 }
  }
  enrolPhrases(phrases: EnrolPhrase[]): boolean {
    return this.enrolScripted(phrases).ok
  }
  /** Round 10 (31.7): the problem the next phrases are refused for (null: accepted). */
  problem: PhraseProblem | null = null
  /** Round 10 (31.7): what enrolScripted answers when enrolOk is false. */
  failure: EnrolFailure = 'held_out_failed'
  assessPhrase(frames: Float32Array[]): PhraseResult {
    const quality = { seconds: frames.length / 10, rms: 0.1, clipped: 0 }
    if (this.problem !== null) {
      this.phrased.push(frames)
      return { problem: this.problem, phrase: null, quality }
    }
    const phrase = this.phrase(frames)
    return phrase === null ? { problem: 'too_short', phrase: null, quality } : { problem: null, phrase, quality }
  }
  enrolScripted(phrases: EnrolPhrase[]): EnrolOutcome {
    this.learnt.push(phrases)
    const heldOut = { count: 2, scores: [0.81, 0.77], passed: this.enrolOk, threshold: 0.54 }
    return this.enrolOk ? { ok: true, phrases: Math.max(0, phrases.length - 2), seconds: 1, heldOut } : { ok: false, reason: this.failure, heldOut }
  }
  enrolSpeech(frames: Float32Array[]): EnrolOutcome {
    return this.enrol(frames) ? { ok: true, phrases: 0, seconds: 1, heldOut: { count: 2, scores: [1, 1], passed: true, threshold: 0.54 } } : { ok: false, reason: 'too_little_speech' }
  }
  ready: Readiness = { state: 'ready', protected: true, extractor: true, profileMatchesModel: true, verifiable: true }
  readiness(): Readiness {
    return this.ready
  }
  tested: Float32Array[][] = []
  testAnswer: SpeakerTest = { result: 'recognised', score: 0.8, seconds: 0.4 }
  test(frames: Float32Array[]): SpeakerTest {
    this.tested.push(frames)
    return this.testAnswer
  }
  deleted = 0
  deleteProfile(): boolean {
    this.deleted += 1
    this.answer = null
    return true
  }
}

/** Feeds frames one by one, each decoded before the next arrives (no backlog, no drop). */
export const feed = (session: ReturnType<typeof setup>['session'], loop: Loop, values: number[]): void => {
  for (const value of values) {
    session.audio(frame(value))
    loop.settle()
  }
}

/** The enrolled message follows the decoder's promise, a microtask after the frame that completed it. */
export const microtasks = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

export const setupWithGate = (): ReturnType<typeof setup> & { gate: FakeGate } => {
  const recognizer = new FakeRecognizer()
  const gate = new FakeGate()
  const sent: AsrServerMessage[] = []
  const loop = new Loop()
  const clock = { now: 1000 }
  const session = createAsrSession(decoderInThread(recognizer, gate), (message) => sent.push(message), { schedule: loop.schedule, now: () => clock.now })
  session.endpointMode('command')
  return { recognizer, gate, sent, loop, clock, session }
}

/**
 * A speech detector for the tests: a frame is speech when its first sample is a word (1 to 8);
 * NOISE frames are loud but not speech. It says "speech" once the last `lag` frames were all speech
 * (Silero's onset delay).
 */
const NOISE = 9

export class FakeVad implements VadLike {
  heard: boolean[] = []
  lag: number
  constructor(lag = 1) {
    this.lag = lag
  }
  acceptWaveform(samples: Float32Array): void {
    const value = samples[0] ?? 0
    this.heard.push(value > 0 && value < NOISE)
  }
  isDetected(): boolean {
    const last = this.heard.slice(-this.lag)
    return last.length === this.lag && last.every((x) => x)
  }
  isEmpty(): boolean {
    return true
  }
  pop(): void {}
}

/** A loud frame that is not speech (a fan, a street): its first sample would be a word to the fake recogniser. */
export const noise = (): Float32Array => {
  const samples = new Float32Array(ASR_FRAME_SAMPLES).fill(0.1)
  samples[0] = NOISE
  return samples
}

export const setupWithVad = (lag = 1, gate: FakeGate | null = null, capture: Capture | null = null): ReturnType<typeof setup> => {
  const recognizer = new FakeRecognizer()
  const sent: AsrServerMessage[] = []
  const loop = new Loop()
  const clock = { now: 1000 }
  const session = createAsrSession(decoderInThread(recognizer, gate, { vad: () => new FakeVad(lag), capture }), (message) => sent.push(message), { schedule: loop.schedule, now: () => clock.now })
  session.endpointMode('command')
  return { recognizer, sent, loop, clock, session }
}

// ---------- round 10 (#7, ARCHITECTURE 33.2 and 33.3): endpointing per mode, the pause ----------
/**
 * A recogniser with sherpa's rule 2 as asrModel configures it (ENDPOINT_TRAILING_MS.command): the
 * utterance ends once words were heard and 600 ms of frames after them added none. Frame values as
 * in `frame`: 0 is silence, n > 0 a word. A value in `rerank` rewrites the last word without a new
 * one (a beam search changing its mind), so the rule may fire on a frame whose words just changed.
 */
export class RuleStream implements OnlineStreamLike {
  words: string[] = []
  pending: number[] = []
  trailingMs = 0
  acceptWaveform(input: { samples: Float32Array; sampleRate: number }): void {
    this.pending.push(input.samples[0] ?? 0)
  }
}

export class RuleRecognizer implements OnlineRecognizerLike {
  rerank = new Map<number, string>()
  createStream(): RuleStream {
    return new RuleStream()
  }
  isReady(stream: RuleStream): boolean {
    return stream.pending.length > 0
  }
  decode(stream: RuleStream): void {
    const value = stream.pending.shift() ?? 0
    const rewrite = this.rerank.get(value)
    if (rewrite !== undefined) {
      stream.words = [...stream.words.slice(0, -1), rewrite]
      stream.trailingMs += 100
    } else if (Math.abs(value) < 0.5) stream.trailingMs += 100
    else {
      stream.words.push(WORDS[(value - 1) % WORDS.length] ?? '')
      stream.trailingMs = 0
    }
  }
  getResult(stream: RuleStream): { text: string } {
    return { text: stream.words.join(' ') }
  }
  isEndpoint(stream: RuleStream): boolean {
    return stream.words.length > 0 ? stream.trailingMs >= ENDPOINT_TRAILING_MS.command : stream.trailingMs >= 2400
  }
  reset(stream: RuleStream): void {
    stream.words = []
    stream.trailingMs = 0
  }
}

export const silence = (n: number): number[] => Array.from({ length: n }, () => 0)

export const finals = (sent: AsrServerMessage[]): string[] => sent.flatMap((m) => (m.type === 'final' ? [m.text] : []))

/** FakeVad that reports a finished segment, as Silero does when speech ends: its start and samples. */
export class SegmentVad extends FakeVad {
  segments: Array<{ start: number; samples: Float32Array }> = []
  was = false
  override acceptWaveform(samples: Float32Array): void {
    super.acceptWaveform(samples)
    const now = this.isDetected()
    if (this.was && !now) this.segments.push({ start: 0, samples: new Float32Array(2500) })
    this.was = now
  }
  override isEmpty(): boolean {
    return this.segments.length === 0
  }
  front(): { start: number; samples: Float32Array } {
    return this.segments[0] ?? { start: 0, samples: new Float32Array(0) }
  }
  override pop(): void {
    this.segments.shift()
  }
}

export const whyOf = (sent: AsrServerMessage[]): Array<FinalWhy | undefined> => sent.flatMap((m) => (m.type === 'final' ? [m.why] : []))
