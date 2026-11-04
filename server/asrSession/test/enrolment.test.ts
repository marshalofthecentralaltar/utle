// Speech session: enrolment, scripted enrolment and readiness (moved from server/asrSession.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import { ENROL_MAX_BACKLOG_MS, ENROL_PATIENCE, MAX_BACKLOG_MS, decoderInThread, rms } from '../../asrSession.ts'
import { FakeRecognizer, frame, setup, FakeGate, feed, microtasks, setupWithGate } from './builders.ts'

describe('enrolment (round 4)', () => {
  it('learns from the next seconds of speech, skipping silence, and answers enrolled', async () => {
    const { gate, sent, loop, session } = setupWithGate()
    session.enrol(2)
    feed(session, loop, Array.from({ length: 10 }, () => 0))
    feed(session, loop, Array.from({ length: 19 }, () => 1))
    await microtasks()
    expect(sent.filter((message) => message.type === 'enrolled')).toEqual([])
    feed(session, loop, [1])
    await microtasks()
    expect(sent.filter((message) => message.type === 'enrolled')).toEqual([{ type: 'enrolled', ok: true, seconds: 2 }])
    expect(gate.enrolled).toHaveLength(1)
    expect(gate.enrolled[0]).toHaveLength(20)
    expect(gate.enrolled[0]?.every((f) => rms(f) > 0)).toBe(true)
  })

  it('gives up after ENROL_PATIENCE times the asked seconds with too little speech', async () => {
    const { gate, sent, loop, session } = setupWithGate()
    session.enrol(1)
    feed(session, loop, Array.from({ length: ENROL_PATIENCE * 10 - 1 }, (_, i) => (i % 10 === 0 ? 1 : 0)))
    await microtasks()
    expect(sent.filter((message) => message.type === 'enrolled')).toEqual([])
    feed(session, loop, [0])
    await microtasks()
    expect(sent.filter((message) => message.type === 'enrolled')).toEqual([{ type: 'enrolled', ok: false, seconds: 1 }])
    expect(gate.enrolled).toEqual([])
  })

  it('answers ok: false when the gate cannot learn, and without waiting when there is no gate', async () => {
    const { gate, sent, loop, session } = setupWithGate()
    gate.enrolOk = false
    session.enrol(1)
    feed(session, loop, Array.from({ length: 10 }, () => 1))
    await microtasks()
    expect(sent.filter((message) => message.type === 'enrolled')).toEqual([{ type: 'enrolled', ok: false, seconds: 1 }])

    const plain = setup()
    plain.session.enrol(8)
    await microtasks()
    expect(plain.sent).toEqual([{ type: 'enrolled', ok: false, seconds: 8 }])
  })

  it('replaces an enrolment in progress with a new one, and ends one with the stream', async () => {
    const recognizer = new FakeRecognizer()
    const decoder = decoderInThread(recognizer, new FakeGate())
    const first = decoder.enrol?.(8)
    const second = decoder.enrol?.(8)
    expect(await first).toBe(false)
    decoder.close()
    expect(await second).toBe(false)
  })
})

describe('scripted enrolment (round 7)', () => {
  it('takes each utterance with words as one phrase, says the count after each, and learns at the asked number', async () => {
    const { gate, sent, loop, session } = setupWithGate()
    session.enrolScript(2)
    feed(session, loop, [1, 2, 0])
    await microtasks()
    expect(sent.filter((m) => m.type === 'enrolPhrase')).toEqual([{ type: 'enrolPhrase', count: 1 }])
    // Silence alone is no phrase.
    feed(session, loop, [0, 0])
    feed(session, loop, [3, 0])
    await microtasks()
    expect(sent.filter((m) => m.type === 'enrolPhrase')).toEqual([
      { type: 'enrolPhrase', count: 1 },
      { type: 'enrolPhrase', count: 2 },
    ])
    expect(sent.filter((m) => m.type === 'enrolled')).toEqual([{ type: 'enrolled', ok: true, seconds: 1, phrases: 0, heldOut: { count: 2, scores: [0.81, 0.77], passed: true, threshold: 0.54 } }])
    expect(gate.learnt).toHaveLength(1)
    expect(gate.learnt[0]).toHaveLength(2)
  })

  it('ends early with what was read, and counts an utterance a flush ended', async () => {
    const { gate, sent, loop, session } = setupWithGate()
    session.enrolScript(12)
    session.audio(frame(1))
    session.audio(frame(2))
    session.flush()
    loop.settle()
    session.enrolFinish()
    await microtasks()
    expect(sent.filter((m) => m.type === 'enrolPhrase')).toEqual([{ type: 'enrolPhrase', count: 1 }])
    // Round 10 (31.7): one phrase is too few; the gate (here the fake) says why.
    expect(sent.filter((m) => m.type === 'enrolled')).toEqual([{ type: 'enrolled', ok: true, seconds: 1, phrases: 0, heldOut: { count: 2, scores: [0.81, 0.77], passed: true, threshold: 0.54 } }])
    expect(gate.learnt[0]).toHaveLength(1)
  })

  it('round 10 (31.7): frames a flush ends with no recognised words are no phrase attempt (no spurious too_short after an accepted phrase)', async () => {
    const { gate, sent, loop, session } = setupWithGate()
    session.enrolScript(12)
    feed(session, loop, [1, 2, 0])
    // A breath after the phrase: loud enough to be kept, but the recogniser makes no word of it (-1 decodes to '').
    session.audio(frame(-1))
    session.flush()
    loop.settle()
    await microtasks()
    expect(sent.filter((m) => m.type === 'enrolPhrase')).toEqual([{ type: 'enrolPhrase', count: 1 }])
    expect(gate.phrased).toHaveLength(1)
    // A flush that ends words is still a phrase.
    session.audio(frame(3))
    session.flush()
    loop.settle()
    await microtasks()
    expect(sent.filter((m) => m.type === 'enrolPhrase')).toEqual([
      { type: 'enrolPhrase', count: 1 },
      { type: 'enrolPhrase', count: 2 },
    ])
  })

  it('answers ok: false when nothing was read, and without a gate', async () => {
    const { gate, sent, session } = setupWithGate()
    session.enrolScript(12)
    session.enrolFinish()
    await microtasks()
    expect(sent.filter((m) => m.type === 'enrolled')).toEqual([{ type: 'enrolled', ok: false, seconds: 0, phrases: 0, reason: 'too_few_phrases' }])
    expect(gate.learnt).toEqual([])

    const plain = setup()
    plain.session.enrolScript(12)
    await microtasks()
    expect(plain.sent).toEqual([{ type: 'enrolled', ok: false, seconds: 0, phrases: 0 }])
  })

  // Round 11 (F2, ARCHITECTURE 31.7): on 2026-11-03 the enrolment connection received 44 s and dropped
  // 10 s under load; a phrase cut by the drop came back too_short again and again with no hint why.
  it('round 11 (F2): a slow decoder drops nothing inside an enrolment phrase, and the client is told once that the computer is slow', async () => {
    const { gate, sent, loop, session } = setupWithGate()
    session.enrolScript(40)
    // A phrase is one second of words and two silent frames (the first ends it).
    const phrase = [1, 2, 3, 1, 2, 3, 1, 2, 3, 1, 0, 0]
    const values = Array.from({ length: 440 }, (_, i) => phrase[i % phrase.length] ?? 0)
    // 44 s arrive; the decoder gets through two frames for every three (a loaded machine).
    values.forEach((value, i) => {
      session.audio(frame(value))
      if (i % 3 !== 2) loop.tick()
    })
    // It really fell behind, far past the bound where audio is dropped outside enrolment.
    expect(session.backlogMs()).toBeGreaterThan(5 * MAX_BACKLOG_MS)
    loop.settle()
    await microtasks()
    expect(session.stats().droppedMs).toBe(0)
    expect(session.stats().decodedMs).toBe(session.stats().receivedMs)
    // Every phrase reached takePhrase whole: ten frames of words each, none cut, none asked again.
    expect(gate.phrased).toHaveLength(36)
    expect(gate.phrased.every((frames) => frames.length === 10)).toBe(true)
    const phrases = sent.filter((m) => m.type === 'enrolPhrase')
    expect(phrases.filter((m) => m.problem === undefined).map((m) => m.count)).toEqual(Array.from({ length: 36 }, (_, i) => i + 1))
    expect(phrases.filter((m) => m.problem !== undefined && m.problem !== 'slow')).toEqual([])
    expect(phrases.filter((m) => m.problem === 'slow')).toHaveLength(1)
  })

  it('round 11 (F2): once enrolment is over, a backlog is dropped as before', async () => {
    const { sent, loop, session } = setupWithGate()
    session.enrolScript(1)
    feed(session, loop, [1, 2, 0])
    await microtasks()
    expect(sent.filter((m) => m.type === 'enrolled')).toHaveLength(1)
    for (let i = 0; i < 20; i += 1) session.audio(frame(1))
    expect(session.stats().droppedMs).toBeGreaterThan(0)
    expect(session.backlogMs()).toBeLessThanOrEqual(MAX_BACKLOG_MS)
    expect(sent.filter((m) => m.type === 'enrolPhrase' && m.problem === 'slow')).toEqual([])
  })

  it('round 11 (F2): an enrolment started over still holds its backlog (the answer to the first one does not end the hold)', async () => {
    const { session } = setupWithGate()
    session.enrolScript(40)
    session.enrolScript(40)
    await microtasks()
    for (let i = 0; i < 50; i += 1) session.audio(frame((i % 3) + 1))
    expect(session.stats().droppedMs).toBe(0)
    expect(session.backlogMs()).toBe(5000)
  })

  it('round 11 (F2): an enrolment backlog is bounded at ENROL_MAX_BACKLOG_MS; past it the oldest audio is dropped', () => {
    const { session } = setupWithGate()
    session.enrolScript(40)
    const frames = ENROL_MAX_BACKLOG_MS / 100 + 10
    for (let i = 0; i < frames; i += 1) session.audio(frame((i % 3) + 1))
    expect(session.stats().droppedMs).toBeGreaterThan(0)
    expect(session.backlogMs()).toBeLessThanOrEqual(ENROL_MAX_BACKLOG_MS)
  })
})

// ---------- round 10, lane VOICE (31.7): onboarding on the wire ----------

describe('enrolment with quality, held-out verification and readiness (round 10, 31.7)', () => {
  it('a phrase refused for its quality is asked again: the count stays, the reason goes with it', async () => {
    const { gate, sent, loop, session } = setupWithGate()
    session.enrolScript(12)
    gate.problem = 'too_quiet'
    feed(session, loop, [1, 2, 0])
    gate.problem = null
    feed(session, loop, [3, 0])
    await microtasks()
    expect(sent.filter((m) => m.type === 'enrolPhrase')).toEqual([
      { type: 'enrolPhrase', count: 0, problem: 'too_quiet' },
      { type: 'enrolPhrase', count: 1 },
    ])
  })

  it('a candidate that fails held-out verification answers ok: false with the reason and the scores', async () => {
    const { gate, sent, loop, session } = setupWithGate()
    gate.enrolOk = false
    session.enrolScript(2)
    feed(session, loop, [1, 0])
    feed(session, loop, [2, 0])
    await microtasks()
    expect(sent.filter((m) => m.type === 'enrolled')).toEqual([{ type: 'enrolled', ok: false, seconds: 0, phrases: 0, reason: 'held_out_failed', heldOut: { count: 2, scores: [0.81, 0.77], passed: false, threshold: 0.54 } }])
  })

  it('an enrolment the session closes half way commits nothing', async () => {
    const { gate, loop, session } = setupWithGate()
    session.enrolScript(12)
    feed(session, loop, [1, 0])
    session.close()
    await microtasks()
    expect(gate.learnt).toEqual([])
  })

  it('speakerStatus answers the gate readiness, with the mode on or off', () => {
    const { gate, sent, session } = setupWithGate()
    session.speakerStatus()
    gate.ready = { state: 'needs_retraining', protected: false, extractor: true, profileMatchesModel: false, verifiable: false }
    session.speakerStatus()
    expect(sent).toEqual([
      { type: 'speakerStatus', readiness: { state: 'ready', protected: true, extractor: true, profileMatchesModel: true, verifiable: true } },
      { type: 'speakerStatus', readiness: { state: 'needs_retraining', protected: false, extractor: true, profileMatchesModel: false, verifiable: false } },
    ])
  })

  it('without a gate, speakerStatus says the model is unavailable: never protected', () => {
    const { sent, session } = setup()
    session.speakerStatus()
    expect(sent).toEqual([{ type: 'speakerStatus', readiness: { state: 'model_unavailable', protected: false, extractor: false, profileMatchesModel: false, verifiable: false } }])
  })

  it('the voice test takes the next utterance, sends only speakerTested: no final, no partial words, nothing for the engine', () => {
    const { gate, sent, loop, session } = setupWithGate()
    session.speakerTest()
    feed(session, loop, [1, 2, 0])
    expect(sent).toEqual([{ type: 'speakerTested', result: 'recognised', score: 0.8, seconds: 0.4 }])
    expect(gate.tested).toHaveLength(1)
    // The next utterance is an ordinary one again.
    feed(session, loop, [1, 0])
    expect(sent.at(-1)).toEqual({ type: 'final', text: 'ava', speaker: 'owner' })
  })

  it('the voice test with only the owner on sends no final either, and without a gate answers unavailable', () => {
    const { sent, loop, session } = setupWithGate()
    session.onlyOwner(true)
    session.speakerTest()
    feed(session, loop, [1, 0])
    expect(sent.filter((m) => m.type === 'final' || m.type === 'rejected' || m.type === 'partial')).toEqual([])
    expect(sent.filter((m) => m.type === 'speakerTested')).toHaveLength(1)
    const plain = setup()
    plain.session.speakerTest()
    feed(plain.session, plain.loop, [1, 0])
    expect(plain.sent.filter((m) => m.type === 'speakerTested')).toEqual([{ type: 'speakerTested', result: 'unavailable' }])
  })

  it('profileDelete removes the profile, answers profileDeleted, then the new status and (mode on) the empty version', () => {
    const { gate, sent, session } = setupWithGate()
    session.onlyOwner(true)
    gate.ready = { state: 'no_profile', protected: false, extractor: true, profileMatchesModel: false, verifiable: false }
    session.profileDelete()
    expect(gate.deleted).toBe(1)
    expect(sent.slice(1)).toEqual([
      { type: 'profileDeleted', ok: true },
      { type: 'speakerSession', sessionId: expect.any(String), profileVersion: '' },
      { type: 'speakerStatus', readiness: gate.ready },
    ])
  })
})
