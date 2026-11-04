/**
 * Round 13 (SPEECH): the speaker gate's types, below everything that uses them. asrSession.ts,
 * capture.ts and asrWorker.ts import them from here; speaker.ts implements SpeakerGate and
 * re-exports them, so nothing that imports speaker.ts changes.
 */
import type { EnrolFailure, HeldOutResult, PhraseProblem, Speaker, SpeakerReadiness, SpeakerReason, SpeakerTestResult } from '../src/speech/asrProtocol.ts'

/** Round 10 (31.7): the candidate scored on phrases it was not made from. */
export type HeldOut = HeldOutResult
/** Round 10 (31.7): whether only-owner can protect right now. */
export type Readiness = SpeakerReadiness

/** Round 10 (31.7): one phrase measured; phrase is set only when it is accepted. */
export interface PhraseResult {
  problem: PhraseProblem | null
  phrase: EnrolPhrase | null
  quality: { seconds: number; rms: number; clipped: number }
}


export type EnrolOutcome = { ok: true; phrases: number; seconds: number; heldOut: HeldOut } | { ok: false; reason: EnrolFailure; heldOut?: HeldOut }

/** Round 10 (31.7): "Proovi minu häält". */
export interface SpeakerTest {
  result: SpeakerTestResult
  score?: number
  seconds?: number
}

/** Round 7: one read phrase of scripted enrolment, embedded at once (the audio is not kept). */
export interface EnrolPhrase {
  /** Unit length; empty without the model. */
  embedding: number[]
  rms: number
  seconds: number
  /** Round 10 (31.7): the share of clipped samples. */
  clipped?: number
}

export interface Judgement {
  speaker: Speaker
  /** Cosine similarity to the owner's embedding, or 0 without one. */
  score: number
  /** Round 7: seconds of speech the verdict was made from (speechOnly); absent when not measured. */
  seconds?: number
  /**
   * Round 10 (31.2): the authorization reason, set with only the owner on (for the log line).
   * Round 7's 'continuity' is gone: a previous owner verdict never authorizes later audio.
   */
  reason?: SpeakerReason
}

/**
 * Round 10 (31.2): what verify says of one utterance with only the owner on. judgement: the
 * score's verdict when one was computed, else null. profileVersion: the profile it was compared with.
 */
export interface SpeakerVerification {
  judgement: Judgement | null
  reason: SpeakerReason
  profileVersion: string
}

export interface SpeakerGate {
  /** A profile is stored: finals carry a speaker. */
  hasProfile(): boolean
  /** The embedding model is loaded: `owner` is possible. */
  hasModel(): boolean
  /** Learns the owner from these frames (speech only; the caller skips silence). Replaces any earlier profile. False when there is too little speech. */
  enrol(frames: Float32Array[]): boolean
  /**
   * Who spoke these frames (one whole utterance), or null when nothing can be said about the voice:
   * no profile, or (round 7) no model to compare with and loud enough to be him. Null finals are
   * obeyed even in strict mode, so a missing model never locks him out.
   */
  judge(frames: Float32Array[]): Judgement | null
  /** Round 7: one read phrase (speech frames), embedded now; null when too short or the model fails. */
  phrase(frames: Float32Array[]): EnrolPhrase | null
  /** Round 7: the profile from read phrases: the mean of their embeddings at unit length, and their count. False with too little speech. */
  enrolPhrases(phrases: EnrolPhrase[]): boolean
  /**
   * Round 10 (31.2): the fail-closed check with only the owner on. Only verified_owner authorizes;
   * no profile, no model, another model's profile, too little speech and a failing extractor each
   * have their own reason, and loudness never stands in for a voice.
   */
  verify(frames: Float32Array[]): SpeakerVerification
  /** Round 10 (31.1): the stored profile's version; empty without one. */
  profileVersion(): string
  /** Round 10 (31.7): one read phrase measured (Silero speech seconds, level, clipping) and, when clean, embedded. */
  assessPhrase(frames: Float32Array[]): PhraseResult
  /** Round 10 (31.7): candidate from all but the last HELD_OUT_PHRASES, verified on those, written atomically only when it passes. */
  enrolScripted(phrases: EnrolPhrase[]): EnrolOutcome
  /** Round 10 (31.7): the same from free speech: the last HELD_OUT_PHRASES seconds are held out. */
  enrolSpeech(frames: Float32Array[]): EnrolOutcome
  /** Round 10 (31.7): extractor loaded, profile of this model, verified on held-out speech. */
  readiness(): Readiness
  /** Round 10 (31.7): the voice test of one utterance; runs nothing. */
  test(frames: Float32Array[]): SpeakerTest
  /** Round 10 (31.7): removes the profile file; every verification is profile_missing after it. */
  deleteProfile(): boolean
}
