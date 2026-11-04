// Browser-side recogniser: only the owner (moved from src/speech/local.test.ts, round 13)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INSTANT_SETTLE_MS, LOCAL_HOLD_MS, SPEAKER_REASONS, verdictFor } from '../../asrProtocol.ts'
import type { PhraseProblem, SpeakerDecision, SpeakerReadiness, SpeakerReason, SpeakerTestResult } from '../../asrProtocol.ts'
import { RETRAIN_AFTER_DROPS, STRICT_FLUSH_WAIT_MS, createLocalRecognizer, dropsFinal, retrainDue } from '../../local.ts'
import type { EnrolDetail } from '../../recognizer.ts'
import { FakeSocket, FakeAudio } from './builders.ts'

describe('local recogniser (browser side)', () => {
  let utterances: string[]
  let interims: string[]
  let errors: string[]
  let lags: number[]
  let unavailable: number

  const handlers = {
    onUtterance: (text: string) => utterances.push(text),
    onInterim: (text: string) => interims.push(text),
    onError: (message: string) => errors.push(message),
    onLag: (ms: number) => lags.push(ms),
  }
  const isInstant = (text: string): boolean => text === 'jah'
  const socket = (): FakeSocket => {
    const s = FakeSocket.made.at(-1)
    if (!s) throw new Error('no socket was opened')
    return s
  }

  beforeEach(() => {
    vi.useFakeTimers()
    FakeSocket.made = []
    FakeAudio.made = []
    utterances = []
    interims = []
    errors = []
    lags = []
    unavailable = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('only the owner (round 4)', () => {
    let foreign: number
    let streaks: number[]
    let enrolled: Array<[boolean, number] | [boolean, number, number]>
    let phrases: number[]
    const voiceHandlers = () => ({
      ...handlers,
      onForeign: (streak: number) => {
        foreign += 1
        streaks.push(streak)
      },
      onEnrolled: (ok: boolean, seconds: number, read?: number) => enrolled.push(read === undefined ? [ok, seconds] : [ok, seconds, read]),
      onEnrolPhrase: (count: number) => phrases.push(count),
    })
    const makeOwner = (onlyOwner: boolean) =>
      createLocalRecognizer(voiceHandlers(), isInstant, {
        onUnavailable: () => (unavailable += 1),
        connect: (events) => new FakeSocket(events),
        audio: () => new FakeAudio(),
        onlyOwner,
        holdMs: 150,
      })
    const texts = (): unknown[] => socket().sent.filter((item) => typeof item === 'string').map((item) => JSON.parse(item as string))
    // Round 10 (31.3): the server announces the session, and each final carries its own decision.
    const SESSION = { sessionId: 'session-1', profileVersion: 'v1-0badcafe' }
    let segment = 0
    const announce = (): void => socket().says({ type: 'speakerSession', ...SESSION })
    const decision = (reason: SpeakerReason, over: Partial<SpeakerDecision> = {}): SpeakerDecision => {
      segment += 1
      return { segmentId: segment, ...SESSION, verdict: verdictFor(reason), reason, score: reason === 'verified_owner' ? 0.7 : 0.2, timings: { judgeMs: 20, speechMs: 1200 }, ...over }
    }
    const ownerFinal = (text: string): SpeakerDecision => {
      const d = decision('verified_owner')
      socket().says({ type: 'final', text, speaker: 'owner', segment: d.segmentId, decision: d })
      return d
    }
    const rejected = (reason: SpeakerReason): void => socket().says({ type: 'rejected', decision: decision(reason) })

    beforeEach(() => {
      foreign = 0
      streaks = []
      enrolled = []
      phrases = []
      segment = 0
    })

    it('tells the server right after ready, and only when the mode is on', () => {
      const r = makeOwner(true)
      r.start()
      socket().says({ type: 'ready' })
      // Round 10 (31.7): and asks whether the voice check can protect.
      expect(texts()).toEqual([{ type: 'onlyOwner', on: true }, { type: 'speakerStatus' }])
      r.stop()
      const off = makeOwner(false)
      off.start()
      socket().says({ type: 'ready' })
      expect(texts()).toEqual([])
    })

    it("drops someone else's utterance (rejected, no words), never shows its partial, says who spoke; the owner's verified final goes", () => {
      const r = makeOwner(true)
      r.start()
      socket().says({ type: 'ready' })
      announce()
      socket().says({ type: 'partial', text: 'pane telekas kinni' })
      expect(interims.filter((t) => t !== '')).toEqual([])
      rejected('rejected_other')
      expect(foreign).toBe(1)
      vi.advanceTimersByTime(1000)
      expect(utterances).toEqual([])
      // The owner's own words after it go, verified.
      ownerFinal('ava uus vaheleht')
      vi.advanceTimersByTime(150)
      expect(utterances).toEqual(['ava uus vaheleht'])
      expect(foreign).toBe(1)
    })

    it('strict mode: drops an unknown final and a final without a speaker, and delivers the verified owner', () => {
      const r = makeOwner(true)
      r.start()
      socket().says({ type: 'ready' })
      announce()
      ownerFinal('üks')
      vi.advanceTimersByTime(150)
      socket().says({ type: 'final', text: 'kaks', speaker: 'unknown' })
      vi.advanceTimersByTime(150)
      socket().says({ type: 'final', text: 'kolm' })
      vi.advanceTimersByTime(150)
      expect(utterances).toEqual(['üks'])
      expect(foreign).toBe(2)
    })

    it('strict mode: obeys an unknown final when off', () => {
      const r = makeOwner(false)
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'final', text: 'kaks', speaker: 'unknown' })
      vi.advanceTimersByTime(150)
      expect(utterances).toEqual(['kaks'])
      expect(foreign).toBe(0)
      expect(dropsFinal(false, 'unknown')).toBe(false)
      expect(dropsFinal(false, 'other')).toBe(false)
      expect(dropsFinal(true, 'unknown')).toBe(true)
      expect(dropsFinal(true, 'other')).toBe(true)
      expect(dropsFinal(true, 'owner')).toBe(false)
    })

    it('strict mode: counts drops in a row, the third drop message once, and an obeyed final starts over', () => {
      const r = makeOwner(true)
      r.start()
      socket().says({ type: 'ready' })
      announce()
      for (const speaker of ['other', 'unknown', 'other', 'other'] as const) socket().says({ type: 'final', text: 'jah', speaker })
      expect(streaks).toEqual([1, 2, 3, 4])
      expect(streaks.filter(retrainDue)).toEqual([RETRAIN_AFTER_DROPS])
      ownerFinal('saada')
      rejected('insufficient_audio')
      expect(streaks).toEqual([1, 2, 3, 4, 1])
      expect(RETRAIN_AFTER_DROPS).toBe(3)
    })

    it('scripted enrolment (round 7): asks for the phrases, waits for the connection, reports each phrase and the end', () => {
      const r = makeOwner(false)
      r.start()
      r.enrolScript?.(12)
      expect(texts()).toEqual([])
      socket().says({ type: 'ready' })
      expect(texts()).toEqual([{ type: 'enrolScript', phrases: 12 }])
      socket().says({ type: 'enrolPhrase', count: 1 })
      socket().says({ type: 'enrolPhrase', count: 2 })
      r.enrolFinish?.()
      expect(texts()).toEqual([{ type: 'enrolScript', phrases: 12 }, { type: 'enrolFinish' }])
      socket().says({ type: 'enrolled', ok: true, seconds: 4.2, phrases: 2 })
      expect(phrases).toEqual([1, 2])
      expect(enrolled).toEqual([[true, 4.2, 2]])
    })

    it('delivers finals of other voices while the mode is off', () => {
      const r = makeOwner(false)
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'final', text: 'pane telekas kinni', speaker: 'other' })
      vi.advanceTimersByTime(150)
      expect(utterances).toEqual(['pane telekas kinni'])
      expect(foreign).toBe(0)
    })

    it('does not release a settling quick reply that turns out to be another voice', () => {
      const r = makeOwner(true)
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'partial', text: 'jah' })
      vi.advanceTimersByTime(INSTANT_SETTLE_MS - 1)
      socket().says({ type: 'final', text: 'jah', speaker: 'other' })
      vi.advanceTimersByTime(INSTANT_SETTLE_MS + LOCAL_HOLD_MS)
      expect(utterances).toEqual([])
      expect(foreign).toBe(1)
    })

    it('still delivers the words held before a flush when the flushed utterance was another voice', () => {
      const r = makeOwner(true)
      r.start()
      socket().says({ type: 'ready' })
      announce()
      ownerFinal('ma jõuan')
      socket().says({ type: 'partial', text: 'homme' })
      r.flush?.()
      expect(utterances).toEqual([])
      rejected('rejected_other')
      expect(utterances).toEqual(['ma jõuan'])
      expect(foreign).toBe(1)
    })

    it('asks the server to learn the voice, waits for the connection when it must, and reports the answer', () => {
      const r = makeOwner(false)
      r.start()
      r.enrol?.(8)
      expect(texts()).toEqual([])
      socket().says({ type: 'ready' })
      expect(texts()).toEqual([{ type: 'enrol', seconds: 8 }])
      r.enrol?.(8)
      expect(texts()).toEqual([
        { type: 'enrol', seconds: 8 },
        { type: 'enrol', seconds: 8 },
      ])
      socket().says({ type: 'enrolled', ok: true, seconds: 8 })
      socket().says({ type: 'enrolled', ok: false, seconds: 8 })
      expect(enrolled).toEqual([
        [true, 8],
        [false, 8],
      ])
    })

    // Issue #3 work package A: the baseline that fails on main.
    it('issue #3: a final without a speaker decision is not delivered while only the owner is obeyed', () => {
      const r = makeOwner(true)
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'final', text: 'saada' })
      vi.advanceTimersByTime(5000)
      socket().says({ type: 'final', text: 'kustuta see', speaker: 'owner' })
      vi.advanceTimersByTime(5000)
      expect(utterances).toEqual([])
      expect(foreign).toBe(2)
      expect(dropsFinal(true, undefined)).toBe(true)
      expect(dropsFinal(false, undefined)).toBe(false)
    })

    it('issue #3: a settled quick reply is never released before its verdict, and no partial is shown', () => {
      const r = makeOwner(true)
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'partial', text: 'jah' })
      vi.advanceTimersByTime(INSTANT_SETTLE_MS)
      expect(utterances).toEqual([])
      vi.advanceTimersByTime(5000)
      expect(utterances).toEqual([])
      expect(interims.filter((text) => text !== '')).toEqual([])
      // A flush does not release it either.
      r.flush?.()
      expect(utterances).toEqual([])
    })

    describe('onboarding and readiness on the wire (round 10, 31.7)', () => {
      const onboardingSpies = () => ({
        ...handlers,
        onForeign: vi.fn<(streak: number, reason?: SpeakerReason) => void>(),
        onUtterance: vi.fn<(text: string, d?: SpeakerDecision) => void>(),
        onEnrolPhrase: vi.fn<(count: number, problem?: PhraseProblem) => void>(),
        onEnrolled: vi.fn<(ok: boolean, seconds: number, phrases?: number, detail?: EnrolDetail) => void>(),
        onSpeakerStatus: vi.fn<(readiness: SpeakerReadiness) => void>(),
        onSpeakerTested: vi.fn<(result: SpeakerTestResult, score?: number) => void>(),
        onProfileDeleted: vi.fn<(ok: boolean) => void>(),
      })
      const make = (h: ReturnType<typeof onboardingSpies>, onlyOwner: boolean) =>
        createLocalRecognizer(h, isInstant, { onUnavailable: () => undefined, connect: (events) => new FakeSocket(events), audio: () => new FakeAudio(), onlyOwner, holdMs: 150 })

      it('asks the readiness at every connection with only the owner on (start, reconnect): one speakerStatus per socket', () => {
        const h = onboardingSpies()
        const r = make(h, true)
        r.start()
        socket().says({ type: 'ready' })
        expect(texts()).toEqual([{ type: 'onlyOwner', on: true }, { type: 'speakerStatus' }])
        socket().says({ type: 'speakerStatus', readiness: { state: 'needs_retraining', protected: false, extractor: true, profileMatchesModel: false, verifiable: false } })
        expect(h.onSpeakerStatus).toHaveBeenLastCalledWith({ state: 'needs_retraining', protected: false, extractor: true, profileMatchesModel: false, verifiable: false })
        // A server that says protected for a state that is not ready is not believed.
        socket().says({ type: 'speakerStatus', readiness: { state: 'model_mismatch', protected: true, extractor: true, profileMatchesModel: false, verifiable: false } })
        expect(h.onSpeakerStatus.mock.calls.at(-1)?.[0].protected).toBe(false)
      })

      it('reports a refused phrase with its reason, the enrolment result with its reason and held-out scores', () => {
        const h = onboardingSpies()
        const r = make(h, false)
        r.start()
        socket().says({ type: 'ready' })
        socket().says({ type: 'enrolPhrase', count: 3, problem: 'clipped' })
        expect(h.onEnrolPhrase).toHaveBeenLastCalledWith(3, 'clipped')
        socket().says({ type: 'enrolled', ok: false, seconds: 0, phrases: 0, reason: 'held_out_failed', heldOut: { count: 2, scores: [0.4, 0.5], passed: false, threshold: 0.54 } })
        expect(h.onEnrolled).toHaveBeenLastCalledWith(false, 0, 0, { reason: 'held_out_failed', heldOut: { count: 2, scores: [0.4, 0.5], passed: false, threshold: 0.54 } })
      })

      it('the voice test and delete go out as asked and come back to their handlers', () => {
        const h = onboardingSpies()
        const r = make(h, false)
        r.start()
        socket().says({ type: 'ready' })
        r.speakerTest?.()
        r.deleteProfile?.()
        r.speakerStatus?.()
        expect(texts()).toEqual([{ type: 'speakerTest' }, { type: 'profileDelete' }, { type: 'speakerStatus' }])
        socket().says({ type: 'speakerTested', result: 'too_short', seconds: 0.3 })
        socket().says({ type: 'profileDeleted', ok: true })
        expect(h.onSpeakerTested).toHaveBeenCalledWith('too_short', undefined)
        expect(h.onProfileDeleted).toHaveBeenCalledWith(true)
        expect(h.onUtterance).not.toHaveBeenCalled()
      })

      it('criterion 6: a standalone short word without enough owner audio (insufficient_audio) runs nothing and says why, even right after the owner', () => {
        const h = onboardingSpies()
        const r = make(h, true)
        r.start()
        socket().says({ type: 'ready' })
        announce()
        const d = decision('verified_owner')
        socket().says({ type: 'final', text: 'ava uus vaheleht', speaker: 'owner', segment: d.segmentId, decision: d })
        vi.advanceTimersByTime(200)
        expect(h.onUtterance).toHaveBeenCalledTimes(1)
        rejected('insufficient_audio')
        vi.advanceTimersByTime(2000)
        expect(h.onUtterance).toHaveBeenCalledTimes(1)
        expect(h.onForeign).toHaveBeenLastCalledWith(1, 'insufficient_audio')
      })
    })

    describe('the fail-closed barrier (round 10, 31.3): zero side effects per deny case', () => {
      const spies = () => ({
        onUtterance: vi.fn<(text: string, d?: SpeakerDecision) => void>(),
        onUtteranceContinued: vi.fn<(text: string, added: string, d?: SpeakerDecision) => void>(),
        onInterim: vi.fn<(text: string) => void>(),
        onError: vi.fn<(message: string) => void>(),
        onForeign: vi.fn<(streak: number, reason?: SpeakerReason) => void>(),
      })
      const strictWith = (h: ReturnType<typeof spies>) =>
        createLocalRecognizer(h, () => true, { onUnavailable: () => undefined, connect: (events) => new FakeSocket(events), audio: () => new FakeAudio(), onlyOwner: true, holdMs: 150 })
      /** No utterance, no continuation, no words shown. */
      const nothingRan = (h: ReturnType<typeof spies>): void => {
        expect(h.onUtterance).not.toHaveBeenCalled()
        expect(h.onUtteranceContinued).not.toHaveBeenCalled()
        expect(h.onInterim.mock.calls.filter(([t]) => t !== '')).toEqual([])
      }
      type Act = (say: (m: object) => void) => void
      const deny: Array<[string, Act]> = [
        ['no decision at all', (say) => say({ type: 'final', text: 'saada', speaker: 'owner' })],
        ['a decision without its segment', (say) => say({ type: 'final', text: 'saada', speaker: 'owner', decision: decision('verified_owner') })],
        [
          'a segment that is not the one decided',
          (say) => {
            const d = decision('verified_owner')
            say({ type: 'final', text: 'saada', speaker: 'owner', segment: d.segmentId + 1, decision: d })
          },
        ],
        [
          'another session (a socket before a reconnect)',
          (say) => {
            const d = decision('verified_owner', { sessionId: 'session-0' })
            say({ type: 'final', text: 'saada', speaker: 'owner', segment: d.segmentId, decision: d })
          },
        ],
        [
          'another profile version (before re-enrolment)',
          (say) => {
            const d = decision('verified_owner', { profileVersion: 'v1-old' })
            say({ type: 'final', text: 'saada', speaker: 'owner', segment: d.segmentId, decision: d })
          },
        ],
        [
          'an owner verdict with a reason that is not verified_owner',
          (say) => {
            const d = decision('insufficient_audio', { verdict: 'owner' })
            say({ type: 'final', text: 'saada', speaker: 'owner', segment: d.segmentId, decision: d })
          },
        ],
        ['a decision of the wrong shape', (say) => say({ type: 'final', text: 'saada', speaker: 'owner', segment: 1, decision: { segmentId: 1, verdict: 'owner', reason: 'verified_owner' } })],
        ...SPEAKER_REASONS.filter((reason) => reason !== 'verified_owner').flatMap((reason): Array<[string, Act]> => [
          [
            `a final decided ${reason}`,
            (say) => {
              const d = decision(reason)
              say({ type: 'final', text: 'saada', speaker: d.verdict, segment: d.segmentId, decision: d })
            },
          ],
          [`a rejection for ${reason}`, (say) => say({ type: 'rejected', decision: decision(reason) })],
        ]),
      ]
      for (const [name, act] of deny) {
        it(`denies ${name}`, () => {
          const h = spies()
          const r = strictWith(h)
          r.start()
          socket().says({ type: 'ready' })
          announce()
          socket().says({ type: 'partial', text: 'saada' })
          act((m) => socket().says(m))
          vi.advanceTimersByTime(5000)
          r.flush?.()
          vi.advanceTimersByTime(5000)
          nothingRan(h)
          expect(h.onForeign).toHaveBeenCalledTimes(1)
        })
      }

      it('denies a verified decision before any session was announced, and a replayed (stale) segment', () => {
        const h = spies()
        const r = strictWith(h)
        r.start()
        socket().says({ type: 'ready' })
        const early = decision('verified_owner')
        socket().says({ type: 'final', text: 'saada', speaker: 'owner', segment: early.segmentId, decision: early })
        announce()
        const d = decision('verified_owner')
        socket().says({ type: 'final', text: 'kirjuta', speaker: 'owner', segment: d.segmentId, decision: d })
        vi.advanceTimersByTime(150)
        expect(h.onUtterance.mock.calls).toEqual([['kirjuta', d]])
        // The same segment again, and an earlier one: stale.
        socket().says({ type: 'final', text: 'saada', speaker: 'owner', segment: d.segmentId, decision: d })
        socket().says({ type: 'final', text: 'saada', speaker: 'owner', segment: early.segmentId, decision: { ...early } })
        vi.advanceTimersByTime(5000)
        expect(h.onUtterance).toHaveBeenCalledTimes(1)
        expect(h.onForeign).toHaveBeenCalledTimes(3)
      })

      it('after a reconnect, nothing verified on the old socket runs, and the old session is stale', () => {
        const h = spies()
        const r = createLocalRecognizer(h, () => false, { onUnavailable: () => undefined, connect: (events) => new FakeSocket(events), audio: () => new FakeAudio(), onlyOwner: true, holdMs: 150, keepTrying: true })
        r.start()
        socket().says({ type: 'ready' })
        announce()
        // Verified and held by the assembler when the connection drops: it never runs.
        ownerFinal('kirjuta Marile')
        socket().drops()
        vi.advanceTimersByTime(1000)
        expect(FakeSocket.made).toHaveLength(2)
        socket().says({ type: 'ready' })
        // No announcement on the new socket yet: the old session's decision is denied.
        ownerFinal('saada')
        socket().says({ type: 'speakerSession', sessionId: 'session-2', profileVersion: SESSION.profileVersion })
        ownerFinal('saada')
        vi.advanceTimersByTime(5000)
        nothingRan(h)
        expect(h.onForeign).toHaveBeenCalledTimes(2)
      })

      it('review 1: a wordless activity keeps the hold alive and makes a flush wait for the final, showing nothing', () => {
        const h = spies()
        const r = createLocalRecognizer(h, () => false, { onUnavailable: () => undefined, connect: (events) => new FakeSocket(events), audio: () => new FakeAudio(), onlyOwner: true, holdMs: 150 })
        r.start()
        socket().says({ type: 'ready' })
        announce()
        ownerFinal('kirjuta Marile')
        vi.advanceTimersByTime(100)
        socket().says({ type: 'activity' })
        vi.advanceTimersByTime(100)
        expect(h.onUtterance).not.toHaveBeenCalled()
        r.flush?.()
        expect(h.onUtterance).not.toHaveBeenCalled()
        ownerFinal('et ma jõuan')
        expect(h.onUtterance.mock.calls.map(([t]) => t)).toEqual(['kirjuta Marile et ma jõuan'])
        expect(h.onInterim.mock.calls.filter(([t]) => t !== '')).toEqual([])
      })

      it('review 2: activity, then no final ever, then a push-to-talk flush: no hang, nothing unverified, the next verified final goes alone', () => {
        const h = spies()
        const r = createLocalRecognizer(h, () => false, { onUnavailable: () => undefined, connect: (events) => new FakeSocket(events), audio: () => new FakeAudio(), onlyOwner: true, holdMs: 150 })
        r.start()
        socket().says({ type: 'ready' })
        announce()
        const held = ownerFinal('kirjuta Marile')
        // Another voice's word: the server signals it, and then nothing (the lost "jah").
        socket().says({ type: 'activity' })
        r.flush?.()
        expect(h.onUtterance).not.toHaveBeenCalled()
        vi.advanceTimersByTime(STRICT_FLUSH_WAIT_MS)
        // The held, verified words go (nothing is stuck behind the lost utterance); the unverified one never does.
        expect(h.onUtterance.mock.calls).toEqual([['kirjuta Marile', held]])
        // The next owner utterance in the same session is verified and goes alone, nothing stale with it.
        const next = ownerFinal('ava uus vaheleht')
        vi.advanceTimersByTime(150)
        expect(h.onUtterance.mock.calls).toEqual([
          ['kirjuta Marile', held],
          ['ava uus vaheleht', next],
        ])
        expect(h.onUtteranceContinued).not.toHaveBeenCalled()
        expect(h.onInterim.mock.calls.filter(([t]) => t !== '')).toEqual([])
        // A later flush with nothing in progress releases at once.
        r.flush?.()
        vi.advanceTimersByTime(10_000)
        expect(h.onUtterance).toHaveBeenCalledTimes(2)
      })

      it('a stop with a flush pending delivers no unverified words', () => {
        const h = spies()
        const r = strictWith(h)
        r.start()
        socket().says({ type: 'ready' })
        announce()
        socket().says({ type: 'partial', text: 'saada' })
        r.flush?.()
        r.stop()
        vi.advanceTimersByTime(5000)
        nothingRan(h)
      })

      it('a verified final goes with its decision, through a continuation too', () => {
        const h = spies()
        const r = strictWith(h)
        r.start()
        socket().says({ type: 'ready' })
        announce()
        const first = ownerFinal('mine whatsappi')
        vi.advanceTimersByTime(150)
        const second = ownerFinal('siis ava Karin')
        vi.advanceTimersByTime(2000)
        expect(h.onUtterance.mock.calls).toEqual([['mine whatsappi', first]])
        expect(h.onUtteranceContinued.mock.calls).toEqual([['mine whatsappi siis ava Karin', 'siis ava Karin', second]])
      })
    })

    it('does nothing for an enrolment while stopped', () => {
      const r = makeOwner(false)
      r.enrol?.(8)
      expect(FakeSocket.made).toEqual([])
    })
  })
})
