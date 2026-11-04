// Speech session: the speech detector and strict mode (moved from server/asrSession.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import { ASR_FRAME_SAMPLES } from '../../../src/speech/asrProtocol.ts'
import { SILENCE_RMS, rms } from '../../asrSession.ts'
import { QUIET_AMPLITUDE, createSpeechFilter } from '../../vad.ts'
import { frame, setup, FakeGate, feed, setupWithGate, FakeVad, noise, setupWithVad } from './builders.ts'

describe('the speech detector in front of the decoder (round 7)', () => {
  it('turns 20 s of room noise into silence for the decoder: no partial, no final', () => {
    const { sent, loop, session } = setupWithVad()
    for (let i = 0; i < 200; i += 1) {
      session.audio(noise())
      loop.settle()
    }
    expect(sent.filter((m) => m.type === 'partial' || m.type === 'final')).toEqual([])
  })

  it('without a detector the same noise is decoded into words (the fault it fixes)', () => {
    const { sent, loop, session } = setup()
    for (let i = 0; i < 3; i += 1) session.audio(noise())
    session.audio(frame(0))
    loop.settle()
    expect(sent.some((m) => m.type === 'final')).toBe(true)
  })

  it('passes speech as heard, the frames remembered before the detector spoke first (the start of the first word)', () => {
    const { sent, loop, session } = setupWithVad(2)
    // Frame 1 is not yet detected (lag 2): it reaches the decoder as silence, then again as audio with frame 2.
    for (const value of [1, 2, 3]) session.audio(frame(value))
    session.audio(noise())
    session.audio(noise())
    loop.settle()
    expect(sent.filter((m) => m.type === 'final')).toEqual([{ type: 'final', text: 'ava uus vaheleht' }])
  })

  it('decodes the frames after an endpoint inside one burst at the next frame, none lost', () => {
    const { sent, loop, session } = setupWithVad(2)
    // A silent frame is remembered; when speech starts it is replayed first and ends an empty utterance.
    for (const value of [0, 1, 2, 3]) {
      session.audio(frame(value))
      loop.settle()
    }
    session.audio(noise())
    session.audio(noise())
    loop.settle()
    expect(sent.filter((m) => m.type === 'final')).toEqual([{ type: 'final', text: 'ava uus vaheleht' }])
  })

  it('hands the decoder a faint fixed hiss for what is not speech, never digital zeros (zeros let the recogniser drop a short last word)', () => {
    const filter = createSpeechFilter(new FakeVad(1))
    const out = [noise(), noise(), noise()].flatMap((samples) => filter.push(samples))
    expect(out).toHaveLength(3)
    for (const part of out) {
      expect(part.speech).toBe(false)
      expect(part.samples).toHaveLength(ASR_FRAME_SAMPLES)
      expect(part.samples.some((x) => x !== 0)).toBe(true)
      expect(part.samples.every((x) => Math.abs(x) <= QUIET_AMPLITUDE)).toBe(true)
      // Still silence to everything that measures loudness (the backlog cut, the speaker gate's frames).
      expect(rms(part.samples)).toBeLessThan(SILENCE_RMS / 10)
    }
    // The same hiss every time the server runs: a test of recorded speech gives the same words.
    const again = createSpeechFilter(new FakeVad(1)).push(noise())[0]
    expect(Array.from(again?.samples ?? [])).toEqual(Array.from(out[0]?.samples ?? []))
  })

  it('keeps only speech for the speaker gate', () => {
    const gate = new FakeGate()
    const { loop, session } = setupWithVad(1, gate)
    for (const value of [1, 2]) session.audio(frame(value))
    session.audio(noise())
    loop.settle()
    expect(gate.judged).toHaveLength(1)
    expect(gate.judged[0]?.map((f) => f[0])).toEqual([1, 2])
  })
})

describe('strict mode (round 7) on the server', () => {
  it('strict mode: counts unknown finals as dropped while onlyOwner is on, not owner ones', () => {
    const { gate, loop, session } = setupWithGate()
    session.onlyOwner(true)
    gate.answer = { speaker: 'unknown', score: 0 }
    feed(session, loop, [1, 0])
    gate.answer = { speaker: 'other', score: 0.3 }
    feed(session, loop, [1, 0])
    gate.answer = { speaker: 'owner', score: 0.8 }
    feed(session, loop, [1, 0])
    expect(session.stats().foreignFinals).toBe(2)
  })
})
