/**
 * Round 13 (SPEECH): the speaker gate's decisions as pure functions over plain inputs: scores,
 * seconds of speech, levels, the profile's facts and the lines below. createSpeakerGate
 * (server/speaker.ts) gathers the facts and does the embedding and the file; nothing here touches
 * a model, a file or a clock. The numbers are the ones the gate has held since round 10.
 */
import type { EnrolFailure, HeldOutResult, PhraseProblem, ReadinessState, Speaker, SpeakerReadiness, SpeakerReason, SpeakerTestResult } from '../../src/speech/asrProtocol.ts'
import type { Judgement } from '../speakerTypes.ts'

/** Round 10 (31.7): the line a profile is judged by, and where it came from. */
export interface ThresholdPolicy {
  value: number
  source: 'factory' | 'per_profile'
  provenance: string
  /** How many consenting other-speaker scores supported it (0 for the factory line). */
  negatives: number
}

/**
 * Cosine similarity at or above this is the owner; below it, someone else. One number (round 7): the
 * band between two thresholds where `unknown` was obeyed is what let a friend scoring 0.4 through
 * (the owner's report, 2026-10-20).
 *
 * 0.54 is scripts/speaker-calibrate.ts's pick on scripts/fixtures/speaker-set (fewest errors, ties
 * toward dropping others; scores.json there): the closest other voice (vesta, a woman's voice like
 * the stand-in owner's) scored 0.499 at most, the stand-in owner's utterances of 0.6 s of speech or
 * more 0.622 to 0.760, so 0.54 drops every other clip and keeps those. What it does not keep: the
 * one-word utterances ("jah", "saada", "üks", 0.4 to 0.5 s of speech) scored 0.14 to 0.27; half a
 * second of voice is too little for this model, and those are `unknown` or `other` on their score
 * (round 10: denied with only the owner on; continuity is gone, ARCHITECTURE 31). The stand-in owner is a synthetic voice (TartuNLP's "mari"; there is no recording of
 * the owner on disk), and a real voice through a real microphone scores itself lower than a
 * synthetic one does. Re-pick it on his own recordings (UTLE_CAPTURE, HANDOFF 1g) and change this.
 */
export const OWNER_THRESHOLD = 0.54
/**
 * An utterance with less speech than this (frames at or above SILENCE_RMS) is `unknown`: too little
 * voice for an embedding to mean anything. A "jah" or a "saada" is 0.4 to 0.5 s of speech.
 */
export const MIN_JUDGE_SECONDS = 0.5
/** The energy gate: an utterance whose speech RMS is below this share of the owner's enrolled RMS is `other`. */
export const ENERGY_OTHER_RATIO = 0.4
/** Free-speech enrolment needs at least this much speech: two seconds to learn from and HELD_OUT_PHRASES seconds held out (round 10). */
export const MIN_ENROL_SECONDS = 4
/** Round 10 (31.7): the candidate is verified on this many phrases (or seconds of free speech) it was not made from. */
export const HELD_OUT_PHRASES = 2
/** Round 10 (31.7): a candidate is made from at least this many phrases. */
export const MIN_TRAIN_PHRASES = 4
/** Round 10 (31.7): a phrase whose speech RMS is below this is too quiet (the microphone is far or turned down). */
export const MIN_PHRASE_RMS = 0.02
/** Round 10 (31.7): a sample at or above this magnitude is clipped. */
export const CLIP_LEVEL = 0.98
/** Round 10 (31.7): a phrase with more than this share of clipped samples is asked again. */
export const MAX_CLIPPED_SHARE = 0.005
/**
 * Round 10 (31.7): the factory threshold every profile gets unless negatives support its own. It is
 * OWNER_THRESHOLD, picked on synthetic voices; it is conservative only in the sense that it is the
 * line measured to drop every other synthetic voice.
 */
export const FACTORY_THRESHOLD = OWNER_THRESHOLD
export const FACTORY_PROVENANCE = 'factory: OWNER_THRESHOLD, picked on scripts/fixtures/speaker-set (synthetic TartuNLP voices, 2026-10); no other-speaker samples at enrolment'
/** Round 10 (31.7): a per-profile threshold needs at least this many consenting other-speaker scores. */
export const MIN_NEGATIVES = 30
/** Round 10 (31.7): the per-profile line sits this far above the highest negative... */
export const NEGATIVE_MARGIN = 0.05
/** ...and never below this. */
export const PER_PROFILE_FLOOR = 0.4
/** Scripted enrolment (round 7): a phrase with less speech than this is not counted (a cough, a click). */
export const MIN_PHRASE_SECONDS = 0.8
/** Scripted enrolment: a profile from fewer phrases than this is kept, and the bar says it is thin. */
export const ENOUGH_PHRASES = 6

/** The verdict for a score: owner at or above OWNER_THRESHOLD, other below it. */
export function verdict(score: number): Speaker {
  return score >= OWNER_THRESHOLD ? 'owner' : 'other'
}

/**
 * Round 10 (31.7): the line for a new profile. Owner phrases alone say nothing about how often a
 * stranger passes, so without at least MIN_NEGATIVES consenting other-speaker scores it is the
 * factory line. With them: the highest negative plus NEGATIVE_MARGIN, never below PER_PROFILE_FLOOR.
 */
export function thresholdPolicy(negativeScores: number[], factory = FACTORY_THRESHOLD): ThresholdPolicy {
  const scores = negativeScores.filter((x) => Number.isFinite(x))
  if (scores.length < MIN_NEGATIVES) return { value: factory, source: 'factory', provenance: FACTORY_PROVENANCE, negatives: 0 }
  const value = Math.round(Math.max(PER_PROFILE_FLOOR, Math.max(...scores) + NEGATIVE_MARGIN) * 1000) / 1000
  return { value, source: 'per_profile', provenance: `per_profile: highest of ${scores.length} consenting other-speaker scores + ${NEGATIVE_MARGIN}, floor ${PER_PROFILE_FLOOR}`, negatives: scores.length }
}

/** Round 10 (31.7): the voice test's answer for a verification reason (noisy wins over a stranger: the room, not the voice). */
export function speakerTestResult(reason: SpeakerReason, problem: PhraseProblem | null): SpeakerTestResult {
  if (reason === 'verified_owner') return 'recognised'
  if (reason === 'insufficient_audio') return 'too_short'
  if (reason === 'rejected_other' || reason === 'mixed_speakers') return problem === 'too_quiet' || problem === 'clipped' ? 'noisy' : 'not_recognised'
  return 'unavailable'
}

export const round3 = (x: number): number => Math.round(x * 1000) / 1000

// ---------- round 13 (SPEECH): the gate's decisions over plain facts ----------

/** What the gate knows of its stored profile, as numbers and flags. threshold: the line in force (thresholdOf). */
export interface ProfileFacts {
  rms: number
  /** The extractor is loaded, the profile has an embedding, and both come from the same model file. */
  comparable: boolean
  heldOutPassed: boolean
  heldOutCount: number
  phrases: number
  threshold: number
  source: 'factory' | 'per_profile'
  /** The value stored with the profile (differs from threshold when the factory line moved). */
  stored: number
}

/** The gate's facts: the profile (null without a format-2 one), a file of an earlier round on disk, the extractor. */
export interface GateFacts {
  profile: ProfileFacts | null
  legacy: boolean
  extractor: boolean
}

/** What verify says, without the profile version. */
export interface VerifyDecision {
  reason: SpeakerReason
  judgement: Judgement | null
}

/**
 * Round 10 (31.2): verify before any embedding: the denial when no score can authorize, or null
 * when the speech is to be scored. Loudness never stands in for a voice.
 */
export function verifyRefusal(facts: GateFacts, seconds: number): VerifyDecision | null {
  if (facts.legacy && facts.profile === null) return { reason: 'model_mismatch', judgement: null }
  if (facts.profile === null) return { reason: 'profile_missing', judgement: null }
  if (!facts.extractor) return { reason: 'model_unavailable', judgement: null }
  if (!facts.profile.comparable || !facts.profile.heldOutPassed) return { reason: 'model_mismatch', judgement: null }
  if (seconds < MIN_JUDGE_SECONDS) return { reason: 'insufficient_audio', judgement: { speaker: 'unknown', score: 0, seconds } }
  return null
}

/** Round 10 (31.2): verify on the score (null: the extractor failed). Only a finite score at or above the line is the owner. */
export function verifiedBy(score: number | null, seconds: number, threshold: number): VerifyDecision {
  if (score === null || !Number.isFinite(score)) return { reason: 'verification_error', judgement: { speaker: 'unknown', score: 0, seconds } }
  const judgement: Judgement = { speaker: score >= threshold ? 'owner' : 'other', score: round3(score), seconds }
  return { judgement, reason: judgement.speaker === 'owner' ? 'verified_owner' : 'rejected_other' }
}

/**
 * Round 7 (the mode off): judge before any embedding. 'score': the speech is to be scored. Without
 * the model (or with another model's profile) only the energy gate speaks: quieter than
 * ENERGY_OTHER_RATIO of the owner's enrolled level is `other`, loud enough is null, not unknown.
 */
export function judgeBefore(facts: GateFacts, seconds: number, level: number): Judgement | null | 'score' {
  const profile = facts.profile
  if (profile === null) return null
  if (!profile.comparable) return profile.rms > 0 && level < profile.rms * ENERGY_OTHER_RATIO ? { speaker: 'other', score: 0, seconds } : null
  if (seconds < MIN_JUDGE_SECONDS) return { speaker: 'unknown', score: 0, seconds }
  return 'score'
}

/** Round 7: judge on the score (null: the extractor failed): unknown, owner at or above the line, else other. */
export function judgedBy(score: number | null, seconds: number, threshold: number): Judgement {
  if (score === null || !Number.isFinite(score)) return { speaker: 'unknown', score: 0, seconds }
  return { speaker: score >= threshold ? 'owner' : 'other', score: round3(score), seconds }
}

/** Round 10 (31.7): what is wrong with a read phrase (unrounded seconds, clipped share and level of its speech), or null. */
export function phraseProblem(seconds: number, clipped: number, level: number): PhraseProblem | null {
  if (seconds < MIN_PHRASE_SECONDS) return 'too_short'
  if (clipped > MAX_CLIPPED_SHARE) return 'clipped'
  if (level < MIN_PHRASE_RMS) return 'too_quiet'
  return null
}

/** Round 10 (31.7): why scripted enrolment cannot make a candidate from these phrases, before any is made; null: it can. */
export function scriptedRefusal(extractor: boolean, phrases: readonly { embedding: readonly number[] }[]): EnrolFailure | null {
  if (!extractor) return 'model_unavailable'
  if (phrases.length < MIN_TRAIN_PHRASES + HELD_OUT_PHRASES) return 'too_few_phrases'
  if (phrases.some((p) => p.embedding.length === 0)) return 'model_unavailable'
  return null
}

/** Round 10 (31.7): the held-out result: exactly HELD_OUT_PHRASES scores, every one finite and at or above the line. */
export function heldOutOf(scores: number[], threshold: number): HeldOutResult {
  return { count: scores.length, scores, passed: scores.length === HELD_OUT_PHRASES && scores.every((x) => Number.isFinite(x) && x >= threshold), threshold }
}

/** Round 10 (31.7): whether only-owner can protect: extractor loaded, profile of this model, verified on held-out speech. */
export function readinessOf(facts: GateFacts): SpeakerReadiness {
  const base = { extractor: facts.extractor }
  const profile = facts.profile
  if (profile === null) return { state: facts.legacy ? 'needs_retraining' : 'no_profile', protected: false, ...base, profileMatchesModel: false, verifiable: false }
  const matches = profile.comparable
  const verifiable = matches && profile.heldOutPassed
  const state: ReadinessState = !facts.extractor ? 'model_unavailable' : !verifiable ? 'model_mismatch' : 'ready'
  return {
    state,
    protected: state === 'ready',
    ...base,
    profileMatchesModel: matches,
    verifiable,
    phrases: profile.phrases,
    heldOut: { count: profile.heldOutCount, passed: profile.heldOutPassed },
    threshold: { value: profile.threshold, source: profile.source, ...(profile.threshold === profile.stored ? {} : { stored: profile.stored }) },
  }
}
