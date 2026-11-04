import { describe, expect, it } from 'vitest'
import type { FinalWhy } from '../../src/speech/asrProtocol.ts'
import { LAG_REPORT_MS, createSessionState, sessionStep } from './machine.ts'
import type { FinalAsk, Queued, SessionEffect, SessionEvent, SessionState, VerifyAsk } from './machine.ts'

/**
 * Round 13 (SPEECH): the session's transition table. Each row is one event in one state: the
 * state that follows (the fields that matter) and every effect, in order.
 */

const NOW = 10_000

const state = (over: Partial<SessionState> = {}): SessionState => ({ ...createSessionState('s-1'), ...over })
/** n loud frames of `ms` each, ids from 0. */
const frames = (n: number, ms = 100): Queued[] => Array.from({ length: n }, (_, frame) => ({ frame, ms, quiet: false }))
const why = (over: Partial<FinalWhy> = {}): FinalWhy => ({ cause: 'rule2', audioMs: 100, wallMs: 0, speechEndMs: 80, lastTokenMs: 90, lastWordMs: 100, lastChangeMs: 100, extraMs: 0, droppedMs: 0, ...over })
const ask = (over: Partial<FinalAsk> = {}): FinalAsk => ({ text: 'tere', why: why(), then: 'step', ...over })
const verifyAsk = (over: Partial<VerifyAsk> = {}): VerifyAsk => ({ ...ask(), segment: 1, started: NOW - 40, ...over })
const send = (message: Extract<SessionEffect, { kind: 'send' }>['message']): SessionEffect => ({ kind: 'send', message })
const decision = { segmentId: 1, sessionId: 's-1', profileVersion: 'v1-a', verdict: 'owner' as const, reason: 'verified_owner' as const, timings: { judgeMs: 40, speechMs: 1200 }, score: 0.7 }

interface Row {
  name: string
  given: SessionState
  event: SessionEvent
  now?: number
  then: Partial<SessionState>
  effects: SessionEffect[]
}

const rows: Row[] = [
  // ---- audio, flush, close, mode ----
  { name: 'the first frame queues, starts the wall clock and the drain', given: state(), event: { kind: 'audio', frame: 0, ms: 100, quiet: false }, then: { queuedMs: 100, receivedMs: 100, startedAt: NOW, draining: true, queue: frames(1) }, effects: [{ kind: 'schedule' }] },
  { name: 'a frame while draining only queues', given: state({ draining: true, queue: frames(1), queuedMs: 100, receivedMs: 100, startedAt: 1 }), event: { kind: 'audio', frame: 1, ms: 100, quiet: false }, then: { queuedMs: 200, queue: frames(2), startedAt: 1 }, effects: [] },
  { name: 'a frame after close is forgotten', given: state({ closed: true }), event: { kind: 'audio', frame: 7, ms: 100, quiet: false }, then: { queue: [], receivedMs: 0 }, effects: [{ kind: 'cut', from: 7, to: 7 }] },
  {
    name: 'past MAX_BACKLOG_MS the oldest audio is dropped down to KEEP_MS and the lag reported',
    given: state({ draining: true, queue: frames(15), queuedMs: 1500, startedAt: 1 }),
    event: { kind: 'audio', frame: 15, ms: 100, quiet: false },
    then: { queuedMs: 300, droppedMs: 1300, lagging: true, lastReport: NOW, queue: frames(16).slice(13) },
    effects: [{ kind: 'cut', from: 0, to: 12 }, send({ type: 'lag', ms: 1600 })],
  },
  {
    name: 'a drop between two loud frames moves on to the next quiet one; a flush among the dropped is kept',
    given: state({ draining: true, queue: ['flush', ...frames(14), { frame: 14, ms: 100, quiet: true }], queuedMs: 1500, startedAt: 1 }),
    event: { kind: 'audio', frame: 15, ms: 100, quiet: false },
    then: { queuedMs: 100, droppedMs: 1500, queue: ['flush', { frame: 15, ms: 100, quiet: false }] },
    effects: [{ kind: 'cut', from: 0, to: 14 }, send({ type: 'lag', ms: 1600 })],
  },
  {
    name: 'during scripted enrolment a backlog is held: slow once, and the lag',
    given: state({ draining: true, holding: true, phraseCount: 2, queue: frames(15), queuedMs: 1500, startedAt: 1 }),
    event: { kind: 'audio', frame: 15, ms: 100, quiet: false },
    then: { queuedMs: 1600, droppedMs: 0, slowTold: true, lagging: true },
    effects: [send({ type: 'enrolPhrase', count: 2, problem: 'slow' }), send({ type: 'lag', ms: 1600 })],
  },
  { name: 'a flush queues its marker and drains', given: state(), event: { kind: 'flush' }, then: { queue: ['flush'], draining: true }, effects: [{ kind: 'schedule' }] },
  { name: 'a flush after close does nothing', given: state({ closed: true }), event: { kind: 'flush' }, then: { queue: [] }, effects: [] },
  { name: 'the endpoint mode goes to the decoder', given: state(), event: { kind: 'endpointMode', mode: 'command' }, then: {}, effects: [{ kind: 'decoderMode', mode: 'command' }] },
  { name: 'close empties the queue and closes the decoder', given: state({ queue: frames(3), queuedMs: 300 }), event: { kind: 'close' }, then: { closed: true, queue: [], queuedMs: 0 }, effects: [{ kind: 'closeDecoder' }] },

  // ---- the step timer ----
  { name: 'step: a frame goes to the decoder', given: state({ draining: true, queue: frames(2), queuedMs: 200 }), event: { kind: 'timer', name: 'step' }, then: { queue: frames(2).slice(1), queuedMs: 100 }, effects: [{ kind: 'decode', frame: 0, ms: 100 }] },
  { name: 'step: an empty queue ends the drain; a lag ends with 0 after LAG_REPORT_MS', given: state({ draining: true, lagging: true, slowTold: true, lastReport: NOW - LAG_REPORT_MS }), event: { kind: 'timer', name: 'step' }, then: { draining: false, slowTold: false, lagging: false, lastReport: NOW }, effects: [send({ type: 'lag', ms: 0 })] },
  { name: 'step: an empty queue, the lag reported too recently: no lag 0 yet', given: state({ draining: true, lagging: true, lastReport: NOW - 100 }), event: { kind: 'timer', name: 'step' }, then: { draining: false, lagging: true }, effects: [] },
  { name: 'step after close ends the drain', given: state({ closed: true, draining: true }), event: { kind: 'timer', name: 'step' }, then: { draining: false }, effects: [] },
  {
    name: 'step: a flush with words judges them before the reset',
    given: state({ draining: true, queue: ['flush'], last: 'tere', decodedMs: 100, firstAtWords: [100, 100], lastChangeMs: 100, progress: { speechEndMs: 80, lastTokenMs: 90, extraMs: 0 }, signalled: true }),
    event: { kind: 'timer', name: 'step' },
    then: { last: '', signalled: false, firstAtWords: [], queue: [] },
    effects: [{ kind: 'judge', ask: ask({ why: why({ cause: 'flush' }), then: 'reset' }) }],
  },
  {
    name: 'step: a flush with nothing heard, only the owner on, closes the signalled utterance with insufficient_audio',
    given: state({ draining: true, queue: ['flush'], onlyOwner: true, signalled: true, announced: 'v1-a' }),
    event: { kind: 'timer', name: 'step' },
    then: { segments: 1, foreignFinals: 1, signalled: false },
    effects: [send({ type: 'rejected', decision: { segmentId: 1, sessionId: 's-1', profileVersion: 'v1-a', verdict: 'unknown', reason: 'insufficient_audio', timings: { judgeMs: 0 } } }), { kind: 'resetDecoder' }, { kind: 'schedule' }],
  },

  // ---- the decoder's results ----
  { name: 'decoded: new words are a partial', given: state({ draining: true }), event: { kind: 'decoded', ms: 100, result: { text: 'tere', endpoint: false } }, then: { last: 'tere', signalled: true, decodedMs: 100, firstAtWords: [100, 100] }, effects: [send({ type: 'partial', text: 'tere' }), { kind: 'schedule' }] },
  { name: 'decoded: PAUSE_MS of quiet after words sends the pause once', given: state({ last: 'tere' }), event: { kind: 'decoded', ms: 100, result: { text: 'tere', endpoint: false, quietMs: 300 } }, then: { paused: 'tere' }, effects: [send({ type: 'pause', text: 'tere' }), { kind: 'schedule' }] },
  { name: 'decoded: only the owner on, words are an activity, never a partial or a pause', given: state({ onlyOwner: true }), event: { kind: 'decoded', ms: 100, result: { text: 'tere', endpoint: false, quietMs: 400 } }, then: { signalled: true, paused: '' }, effects: [send({ type: 'activity' }), { kind: 'schedule' }] },
  { name: 'decoded: the detector heard speech start', given: state(), event: { kind: 'decoded', ms: 100, result: { text: '', endpoint: false, onset: true } }, then: {}, effects: [send({ type: 'activity', onset: true }), { kind: 'schedule' }] },
  { name: 'decoded: a lone "." is no words', given: state(), event: { kind: 'decoded', ms: 100, result: { text: '.', endpoint: false } }, then: { last: '' }, effects: [{ kind: 'schedule' }] },
  {
    name: 'decoded: an endpoint with words asks the judge, with the why of its words',
    given: state(),
    event: { kind: 'decoded', ms: 100, result: { text: 'tere', endpoint: true, why: { cause: 'rule2', speechEndMs: 80, lastTokenMs: 90, extraMs: 0 } } },
    then: { last: '', signalled: false, firstAtWords: [], lastChangeMs: null },
    effects: [send({ type: 'partial', text: 'tere' }), { kind: 'judge', ask: ask() }],
  },
  {
    name: 'decoded: an endpoint with only the owner on asks the verification of a new segment',
    given: state({ onlyOwner: true }),
    event: { kind: 'decoded', ms: 100, result: { text: 'tere', endpoint: true, why: { cause: 'rule2', speechEndMs: 80, lastTokenMs: 90, extraMs: 0 } } },
    then: { segments: 1 },
    effects: [send({ type: 'activity' }), { kind: 'verify', ask: verifyAsk({ started: NOW }) }],
  },
  { name: 'decoded: a voice test asks the test and shows no words', given: state({ testing: true }), event: { kind: 'decoded', ms: 100, result: { text: 'tere', endpoint: true } }, then: { testing: false }, effects: [{ kind: 'test', then: 'step' }] },
  { name: 'decoded after close is nothing', given: state({ closed: true }), event: { kind: 'decoded', ms: 100, result: { text: 'tere', endpoint: true } }, then: { decodedMs: 0 }, effects: [] },
  { name: 'decodeFailed ends the drain and reports', given: state({ draining: true }), event: { kind: 'decodeFailed', error: 'boom' }, then: { draining: false }, effects: [{ kind: 'error', error: 'boom' }] },

  // ---- the speaker's answers ----
  {
    name: 'judged: the final carries its speaker; logged, captured, next step',
    given: state({ startedAt: NOW - 500 }),
    event: { kind: 'judged', ask: ask(), judgement: { speaker: 'owner', score: 0.7 } },
    then: {},
    effects: [{ kind: 'ended', why: why({ wallMs: 500 }) }, send({ type: 'final', text: 'tere', speaker: 'owner' }), { kind: 'judgedLog', judgement: { speaker: 'owner', score: 0.7 }, onlyOwner: false }, { kind: 'capture', text: 'tere', judgement: { speaker: 'owner', score: 0.7 } }, { kind: 'schedule' }],
  },
  {
    name: 'judged: no judgement (a judge that failed) still sends the words; a flush resets first',
    given: state(),
    event: { kind: 'judged', ask: ask({ then: 'reset' }), judgement: null },
    then: {},
    effects: [{ kind: 'ended', why: why() }, send({ type: 'final', text: 'tere' }), { kind: 'capture', text: 'tere', judgement: null }, { kind: 'resetDecoder' }, { kind: 'schedule' }],
  },
  {
    name: 'judged while tracing: the final carries its why',
    given: state({ tracing: true }),
    event: { kind: 'judged', ask: ask(), judgement: null },
    then: {},
    effects: [{ kind: 'ended', why: why() }, send({ type: 'final', text: 'tere', why: why() }), { kind: 'capture', text: 'tere', judgement: null }, { kind: 'schedule' }],
  },
  { name: 'judged after close is nothing', given: state({ closed: true }), event: { kind: 'judged', ask: ask(), judgement: null }, then: {}, effects: [] },
  {
    name: 'verified owner: the final with its decision',
    given: state({ onlyOwner: true, segments: 1 }),
    event: { kind: 'verified', ask: verifyAsk(), verification: { judgement: { speaker: 'owner', score: 0.7, seconds: 1.2 }, reason: 'verified_owner', profileVersion: 'v1-a' } },
    then: { foreignFinals: 0 },
    effects: [
      { kind: 'ended', why: why() },
      send({ type: 'final', text: 'tere', speaker: 'owner', segment: 1, decision }),
      { kind: 'judgedLog', judgement: { speaker: 'owner', score: 0.7, seconds: 1.2, reason: 'verified_owner' }, onlyOwner: true },
      { kind: 'capture', text: 'tere', judgement: { speaker: 'owner', score: 0.7, seconds: 1.2 } },
      { kind: 'schedule' },
    ],
  },
  {
    name: 'verified null (no verify, or it failed): a rejection without the words',
    given: state({ onlyOwner: true, segments: 1 }),
    event: { kind: 'verified', ask: verifyAsk(), verification: null },
    then: { foreignFinals: 1 },
    effects: [
      { kind: 'ended', why: why() },
      send({ type: 'rejected', decision: { segmentId: 1, sessionId: 's-1', profileVersion: '', verdict: 'unknown', reason: 'verification_error', timings: { judgeMs: 40 } } }),
      { kind: 'judgedLog', judgement: { speaker: 'unknown', score: 0, reason: 'verification_error' }, onlyOwner: true },
      { kind: 'capture', text: 'tere', judgement: null },
      { kind: 'schedule' },
    ],
  },
  { name: 'tested: speakerTested, then the next step', given: state(), event: { kind: 'tested', then: 'step', test: { result: 'recognised', score: 0.7 } }, then: {}, effects: [send({ type: 'speakerTested', result: 'recognised', score: 0.7 }), { kind: 'schedule' }] },
  { name: 'version with only the owner on: announced to the client', given: state({ onlyOwner: true }), event: { kind: 'version', version: 'v1-a' }, then: { announced: 'v1-a' }, effects: [send({ type: 'speakerSession', sessionId: 's-1', profileVersion: 'v1-a' })] },
  { name: 'version with the mode off: kept, not sent', given: state(), event: { kind: 'version', version: 'v1-a' }, then: { announced: 'v1-a' }, effects: [] },
  { name: 'readiness: speakerStatus', given: state(), event: { kind: 'readiness', readiness: { state: 'no_profile', protected: false, extractor: true, profileMatchesModel: false, verifiable: false } }, then: {}, effects: [send({ type: 'speakerStatus', readiness: { state: 'no_profile', protected: false, extractor: true, profileMatchesModel: false, verifiable: false } })] },

  // ---- the client's speaker requests ----
  { name: 'onlyOwner on asks the profile version', given: state(), event: { kind: 'onlyOwner', on: true }, then: { onlyOwner: true }, effects: [{ kind: 'askVersion' }] },
  { name: 'onlyOwner off asks nothing', given: state({ onlyOwner: true }), event: { kind: 'onlyOwner', on: false }, then: { onlyOwner: false }, effects: [] },
  { name: 'trace on', given: state(), event: { kind: 'trace', on: true }, then: { tracing: true }, effects: [] },
  { name: 'speakerTest: the next utterance is a test', given: state(), event: { kind: 'speakerTest' }, then: { testing: true }, effects: [] },
  { name: 'speakerStatus asks the readiness', given: state(), event: { kind: 'speakerStatus' }, then: {}, effects: [{ kind: 'askReadiness' }] },
  { name: 'speakerStatus after close asks nothing', given: state({ closed: true }), event: { kind: 'speakerStatus' }, then: {}, effects: [] },
  { name: 'profileDelete asks the decoder to delete', given: state(), event: { kind: 'profileDelete' }, then: {}, effects: [{ kind: 'deleteProfile' }] },
  { name: 'profileDeleted ok: told, the new version, the readiness', given: state(), event: { kind: 'profileDeleted', ok: true }, then: {}, effects: [send({ type: 'profileDeleted', ok: true }), { kind: 'askVersion' }, { kind: 'askReadiness' }] },
  { name: 'profileDeleted failed: told, the readiness', given: state(), event: { kind: 'profileDeleted', ok: false }, then: {}, effects: [send({ type: 'profileDeleted', ok: false }), { kind: 'askReadiness' }] },

  // ---- enrolment ----
  { name: 'enrol asks the decoder', given: state(), event: { kind: 'enrol', seconds: 8 }, then: {}, effects: [{ kind: 'enrol', seconds: 8 }] },
  { name: 'enrolled ok: told, and a new version', given: state(), event: { kind: 'enrolled', seconds: 8, ok: true }, then: {}, effects: [send({ type: 'enrolled', ok: true, seconds: 8 }), { kind: 'askVersion' }] },
  { name: 'enrolled after close is nothing', given: state({ closed: true }), event: { kind: 'enrolled', seconds: 8, ok: true }, then: {}, effects: [] },
  { name: 'enrolScript asks the decoder with the next token', given: state({ enrolments: 2 }), event: { kind: 'enrolScript', phrases: 6 }, then: { enrolments: 2 }, effects: [{ kind: 'enrolScript', phrases: 6, token: 3 }] },
  { name: 'scriptStarted holds the backlog and counts from 0', given: state({ phraseCount: 4 }), event: { kind: 'scriptStarted', token: 1 }, then: { holding: true, phraseCount: 0, enrolments: 1 }, effects: [] },
  { name: 'scriptUnavailable: enrolled, nothing learnt', given: state(), event: { kind: 'scriptUnavailable' }, then: {}, effects: [send({ type: 'enrolled', ok: false, seconds: 0, phrases: 0 })] },
  { name: 'phrase: counted and told', given: state(), event: { kind: 'phrase', count: 2 }, then: { phraseCount: 2 }, effects: [send({ type: 'enrolPhrase', count: 2 })] },
  { name: 'phrase with a problem: told with it, the count stays', given: state({ phraseCount: 2 }), event: { kind: 'phrase', count: 2, problem: 'too_short' }, then: { phraseCount: 2 }, effects: [send({ type: 'enrolPhrase', count: 2, problem: 'too_short' })] },
  {
    name: 'scripted ok ends the hold: enrolled, the version, the readiness',
    given: state({ holding: true, enrolments: 1 }),
    event: { kind: 'scripted', token: 1, result: { ok: true, phrases: 4, seconds: 6 } },
    then: { holding: false },
    effects: [send({ type: 'enrolled', ok: true, seconds: 6, phrases: 4 }), { kind: 'askVersion' }, { kind: 'askReadiness' }],
  },
  { name: 'scripted for an enrolment started over: the hold stays', given: state({ holding: true, enrolments: 2 }), event: { kind: 'scripted', token: 1, result: null }, then: { holding: true }, effects: [send({ type: 'enrolled', ok: false, seconds: 0, phrases: 0 })] },
  { name: 'enrolFinish asks the decoder', given: state(), event: { kind: 'enrolFinish' }, then: {}, effects: [{ kind: 'enrolFinish' }] },
]

describe('round 13 (SPEECH): the session machine, row by row', () => {
  for (const row of rows) {
    it(row.name, () => {
      const before = structuredClone(row.given)
      const out = sessionStep(row.given, row.event, row.now ?? NOW)
      expect(out.effects).toEqual(row.effects)
      expect(out.state).toMatchObject(row.then)
      expect(row.given).toEqual(before)
    })
  }

  it('every event kind has a row', () => {
    const kinds = new Set(rows.map((row) => row.event.kind))
    const all: SessionEvent['kind'][] = ['audio', 'flush', 'endpointMode', 'close', 'timer', 'decoded', 'decodeFailed', 'judged', 'verified', 'tested', 'version', 'readiness', 'onlyOwner', 'trace', 'speakerTest', 'speakerStatus', 'profileDelete', 'profileDeleted', 'enrol', 'enrolled', 'enrolScript', 'scriptStarted', 'scriptUnavailable', 'phrase', 'scripted', 'enrolFinish']
    expect([...kinds].sort()).toEqual([...all].sort())
  })
})
