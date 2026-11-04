import { describe, expect, it } from 'vitest'
import { HELD_OUT_PHRASES, MAX_CLIPPED_SHARE, MIN_JUDGE_SECONDS, MIN_PHRASE_RMS, MIN_PHRASE_SECONDS, MIN_TRAIN_PHRASES, OWNER_THRESHOLD, heldOutOf, judgeBefore, judgedBy, phraseProblem, readinessOf, scriptedRefusal, verifiedBy, verifyRefusal } from './decide.ts'
import type { GateFacts, ProfileFacts } from './decide.ts'

/**
 * Round 13 (SPEECH): the speaker gate's decisions as a table. Inputs are plain facts (the profile,
 * the extractor, seconds of speech, a score); the line is the 0.54 one unless a row moves it.
 */

const profile = (over: Partial<ProfileFacts> = {}): ProfileFacts => ({ rms: 0.1, comparable: true, heldOutPassed: true, heldOutCount: 2, phrases: 4, threshold: OWNER_THRESHOLD, source: 'factory', stored: OWNER_THRESHOLD, ...over })
const gate = (over: Partial<GateFacts> = {}): GateFacts => ({ profile: profile(), legacy: false, extractor: true, ...over })

describe('round 13 (SPEECH): verify, before the score', () => {
  const rows: Array<[string, GateFacts, number, ReturnType<typeof verifyRefusal>]> = [
    ['a file of an earlier round, no profile: model_mismatch', gate({ profile: null, legacy: true }), 2, { reason: 'model_mismatch', judgement: null }],
    ['no profile: profile_missing', gate({ profile: null }), 2, { reason: 'profile_missing', judgement: null }],
    ['no extractor: model_unavailable (loudness never stands in)', gate({ extractor: false }), 2, { reason: 'model_unavailable', judgement: null }],
    ["another model's profile: model_mismatch", gate({ profile: profile({ comparable: false }) }), 2, { reason: 'model_mismatch', judgement: null }],
    ['a profile that failed held-out: model_mismatch', gate({ profile: profile({ heldOutPassed: false }) }), 2, { reason: 'model_mismatch', judgement: null }],
    ['under MIN_JUDGE_SECONDS of speech: insufficient_audio, unknown', gate(), MIN_JUDGE_SECONDS - 0.01, { reason: 'insufficient_audio', judgement: { speaker: 'unknown', score: 0, seconds: 0.49 } }],
    ['enough speech of a ready profile: score it', gate(), MIN_JUDGE_SECONDS, null],
  ]
  for (const [name, facts, seconds, expected] of rows) it(name, () => expect(verifyRefusal(facts, seconds)).toEqual(expected))
})

describe('round 13 (SPEECH): verify and judge, on the score', () => {
  const rows: Array<[string, number | null, ReturnType<typeof verifiedBy>, ReturnType<typeof judgedBy>]> = [
    ['at the line: the owner', 0.54, { reason: 'verified_owner', judgement: { speaker: 'owner', score: 0.54, seconds: 1.2 } }, { speaker: 'owner', score: 0.54, seconds: 1.2 }],
    ['just under the line: another voice', 0.5399, { reason: 'rejected_other', judgement: { speaker: 'other', score: 0.54, seconds: 1.2 } }, { speaker: 'other', score: 0.54, seconds: 1.2 }],
    ['the extractor failed', null, { reason: 'verification_error', judgement: { speaker: 'unknown', score: 0, seconds: 1.2 } }, { speaker: 'unknown', score: 0, seconds: 1.2 }],
    ['a score that is not a number', Number.NaN, { reason: 'verification_error', judgement: { speaker: 'unknown', score: 0, seconds: 1.2 } }, { speaker: 'unknown', score: 0, seconds: 1.2 }],
  ]
  for (const [name, score, verified, judged] of rows) {
    it(name, () => {
      expect(verifiedBy(score, 1.2, OWNER_THRESHOLD)).toEqual(verified)
      expect(judgedBy(score, 1.2, OWNER_THRESHOLD)).toEqual(judged)
    })
  }

  it('a per-profile line judges at its own value', () => {
    expect(verifiedBy(0.5, 1, 0.45).reason).toBe('verified_owner')
    expect(judgedBy(0.5, 1, 0.6).speaker).toBe('other')
  })
})

describe('round 13 (SPEECH): judge with the mode off, before the score', () => {
  const rows: Array<[string, GateFacts, number, number, ReturnType<typeof judgeBefore>]> = [
    ['no profile: null (obeyed)', gate({ profile: null }), 2, 0.1, null],
    ['no model, quieter than ENERGY_OTHER_RATIO of the owner: other', gate({ profile: profile({ comparable: false }) }), 2, 0.039, { speaker: 'other', score: 0, seconds: 2 }],
    ['no model, loud enough: null, not unknown', gate({ profile: profile({ comparable: false }) }), 2, 0.05, null],
    ['no model, a loudness-less profile: null', gate({ profile: profile({ comparable: false, rms: 0 }) }), 2, 0, null],
    ['the model, too little speech: unknown', gate(), 0.4, 0.1, { speaker: 'unknown', score: 0, seconds: 0.4 }],
    ['the model, enough speech: score it', gate(), 0.5, 0.1, 'score'],
  ]
  for (const [name, facts, seconds, level, expected] of rows) it(name, () => expect(judgeBefore(facts, seconds, level)).toEqual(expected))
})

describe('round 13 (SPEECH): a read phrase, and scripted enrolment', () => {
  const phrases: Array<[string, number, number, number, ReturnType<typeof phraseProblem>]> = [
    ['clean', MIN_PHRASE_SECONDS, 0, MIN_PHRASE_RMS, null],
    ['too short wins over everything', MIN_PHRASE_SECONDS - 0.01, 1, 0, 'too_short'],
    ['clipped wins over quiet', 1, MAX_CLIPPED_SHARE + 0.001, 0, 'clipped'],
    ['too quiet', 1, MAX_CLIPPED_SHARE, MIN_PHRASE_RMS - 0.001, 'too_quiet'],
  ]
  for (const [name, seconds, clipped, level, expected] of phrases) it(`phrase: ${name}`, () => expect(phraseProblem(seconds, clipped, level)).toBe(expected))

  const enough = Array.from({ length: MIN_TRAIN_PHRASES + HELD_OUT_PHRASES }, () => ({ embedding: [1, 0] }))
  const scripts: Array<[string, boolean, Array<{ embedding: number[] }>, ReturnType<typeof scriptedRefusal>]> = [
    ['no extractor', false, enough, 'model_unavailable'],
    ['one phrase too few', true, enough.slice(1), 'too_few_phrases'],
    ['a phrase embedded without the model', true, [...enough.slice(1), { embedding: [] }], 'model_unavailable'],
    ['enough phrases', true, enough, null],
  ]
  for (const [name, extractor, list, expected] of scripts) it(`script: ${name}`, () => expect(scriptedRefusal(extractor, list)).toBe(expected))

  it('held-out passes only with exactly HELD_OUT_PHRASES finite scores at or above the line', () => {
    expect(heldOutOf([0.6, 0.54], 0.54)).toEqual({ count: 2, scores: [0.6, 0.54], passed: true, threshold: 0.54 })
    expect(heldOutOf([0.6, 0.53], 0.54).passed).toBe(false)
    expect(heldOutOf([0.6], 0.54).passed).toBe(false)
    expect(heldOutOf([0.6, Number.NaN], 0.54).passed).toBe(false)
  })
})

describe('round 13 (SPEECH): readiness', () => {
  const rows: Array<[string, GateFacts, Partial<ReturnType<typeof readinessOf>>]> = [
    ['no profile', gate({ profile: null }), { state: 'no_profile', protected: false, extractor: true, profileMatchesModel: false, verifiable: false }],
    ['a file of an earlier round', gate({ profile: null, legacy: true }), { state: 'needs_retraining', protected: false }],
    ['no extractor', gate({ extractor: false }), { state: 'model_unavailable', protected: false, extractor: false }],
    ["another model's profile", gate({ profile: profile({ comparable: false }) }), { state: 'model_mismatch', protected: false, profileMatchesModel: false, verifiable: false }],
    ['held-out failed', gate({ profile: profile({ heldOutPassed: false }) }), { state: 'model_mismatch', profileMatchesModel: true, verifiable: false, heldOut: { count: 2, passed: false } }],
    ['ready', gate(), { state: 'ready', protected: true, verifiable: true, phrases: 4, threshold: { value: 0.54, source: 'factory' } }],
    ['ready, the factory line moved since enrolment: the stored value is shown', gate({ profile: profile({ threshold: 0.6, stored: 0.54 }) }), { state: 'ready', threshold: { value: 0.6, source: 'factory', stored: 0.54 } }],
  ]
  for (const [name, facts, expected] of rows) it(name, () => expect(readinessOf(facts)).toMatchObject(expected))

  it('ready carries no stored value when the line is the stored one', () => {
    expect(readinessOf(gate()).threshold).toEqual({ value: 0.54, source: 'factory' })
  })
})
