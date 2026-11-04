// Speech session: the speaker on a final (moved from server/asrSession.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import type { AsrServerMessage } from '../../../src/speech/asrProtocol.ts'
import { MAX_KEPT_MS, createAsrSession } from '../../asrSession.ts'
import type { DecodeResult, Decoder } from '../../asrSession.ts'
import { frame, Loop, feed, setupWithGate } from './builders.ts'

describe('the speaker on a final (round 4)', () => {
  it('judges the frames of the utterance that ended, and the final carries the speaker', () => {
    const { gate, sent, loop, session } = setupWithGate()
    for (const value of [1, 2, 3, 0, 1, 0]) session.audio(frame(value))
    loop.settle()
    expect(sent.filter((message) => message.type === 'final')).toEqual([
      { type: 'final', text: 'ava uus vaheleht', speaker: 'owner' },
      { type: 'final', text: 'ava', speaker: 'owner' },
    ])
    // Each utterance's own frames, the silent endpoint frame included, nothing of the one before.
    expect(gate.judged.map((frames) => frames.length)).toEqual([4, 2])
    expect(session.stats().foreignFinals).toBe(0)
  })

  it('sends a final without a speaker when there is no profile', () => {
    const { gate, sent, loop, session } = setupWithGate()
    gate.answer = null
    for (const value of [1, 0]) session.audio(frame(value))
    loop.settle()
    expect(sent.at(-1)).toEqual({ type: 'final', text: 'ava' })
  })

  it("judges a flush on the frames since the last reset, and with only the owner on sends the other voice's rejection without its words (round 10)", () => {
    const { gate, sent, loop, session } = setupWithGate()
    gate.answer = { speaker: 'other', score: 0.1 }
    session.onlyOwner(true)
    session.audio(frame(1))
    session.audio(frame(2))
    session.flush()
    session.audio(frame(3))
    loop.settle()
    expect(sent.filter((message) => message.type === 'final')).toEqual([])
    expect(sent.filter((message) => message.type === 'rejected').map((m) => (m.type === 'rejected' ? m.decision.reason : ''))).toEqual(['rejected_other'])
    expect(gate.judged.map((frames) => frames.length)).toEqual([2])
    expect(sent.at(-1)).toEqual({ type: 'activity' })
    expect(session.stats().foreignFinals).toBe(1)
  })

  it('counts finals of other voices only while onlyOwner is on', () => {
    const { gate, loop, session } = setupWithGate()
    gate.answer = { speaker: 'other', score: 0.1 }
    for (const value of [1, 0]) session.audio(frame(value))
    loop.settle()
    expect(session.stats().foreignFinals).toBe(0)
  })

  it('keeps at most MAX_KEPT_MS of an utterance for the judgement', () => {
    const { gate, loop, session } = setupWithGate()
    const frames = MAX_KEPT_MS / 100 + 50
    feed(session, loop, Array.from({ length: frames }, () => 1))
    feed(session, loop, [0])
    expect(gate.judged).toHaveLength(1)
    expect(gate.judged[0]).toHaveLength(MAX_KEPT_MS / 100)
  })

  it('holds the final until an asynchronous judge (the worker) answers, and keeps the order', async () => {
    const sent: AsrServerMessage[] = []
    let judges = 0
    const decoder: Decoder = {
      accept(samples) {
        const value = samples[0] ?? 0
        return Promise.resolve<DecodeResult>(value === 0 ? { text: 'ava', endpoint: true } : { text: 'ava', endpoint: false })
      },
      reset() {},
      close() {},
      judge() {
        judges += 1
        return new Promise((resolve) => setTimeout(() => resolve({ speaker: 'unknown', score: 0 }), 10))
      },
    }
    const session = createAsrSession(decoder, (message) => sent.push(message))
    session.audio(frame(1))
    session.audio(frame(0))
    session.audio(frame(1))
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(judges).toBe(1)
    expect(sent).toEqual([
      { type: 'partial', text: 'ava' },
      { type: 'final', text: 'ava', speaker: 'unknown' },
      { type: 'partial', text: 'ava' },
    ])
  })

  it('sends the final without a speaker when the judge fails, and goes on (review: the words outrank the verdict)', async () => {
    const sent: AsrServerMessage[] = []
    const errors: unknown[] = []
    const loop = new Loop()
    let calls = 0
    const decoder: Decoder = {
      accept: () => ({ text: 'ava', endpoint: true }),
      reset() {},
      close() {},
      judge() {
        calls += 1
        if (calls === 1) throw new Error('no embedding')
        return Promise.reject(new Error('worker gone'))
      },
    }
    const session = createAsrSession(decoder, (message) => sent.push(message), { schedule: loop.schedule, onError: (error) => errors.push(error) })
    session.audio(frame(1))
    loop.settle()
    session.audio(frame(1))
    loop.settle()
    await Promise.resolve()
    await Promise.resolve()
    loop.settle()
    expect(errors).toEqual([])
    expect(sent.filter((message) => message.type === 'final')).toEqual([
      { type: 'final', text: 'ava' },
      { type: 'final', text: 'ava' },
    ])
  })
})
