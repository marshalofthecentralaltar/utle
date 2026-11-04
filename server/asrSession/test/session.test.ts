// Speech session: partials, finals and audio frames (moved from server/asrSession.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import type { AsrServerMessage } from '../../../src/speech/asrProtocol.ts'
import { createAsrSession, rms, samplesFromFrame } from '../../asrSession.ts'
import type { DecodeResult, Decoder } from '../../asrSession.ts'
import { frame, Loop, setup } from './builders.ts'

describe('local recogniser session', () => {
  it('sends a partial each time the text changes and a final at an endpoint, then starts over', () => {
    const { recognizer, sent, loop, session } = setup()

    session.audio(frame(1))
    session.audio(frame(2))
    session.audio(frame(3))
    session.audio(frame(0))
    session.audio(frame(1))
    loop.settle()

    expect(sent).toEqual([
      { type: 'partial', text: 'ava' },
      { type: 'partial', text: 'ava uus' },
      { type: 'partial', text: 'ava uus vaheleht' },
      { type: 'final', text: 'ava uus vaheleht' },
      { type: 'partial', text: 'ava' },
    ])
    expect(recognizer.resets).toBe(1)
    expect(session.stats()).toEqual({ receivedMs: 500, decodedMs: 500, droppedMs: 0, foreignFinals: 0 })
  })

  it('decodes one frame per turn of the event loop, never on the receiving call', () => {
    const { sent, loop, session } = setup()
    session.audio(frame(1))
    session.audio(frame(2))
    expect(sent).toEqual([])
    expect(session.backlogMs()).toBe(200)
    loop.tick()
    expect(sent).toEqual([{ type: 'partial', text: 'ava' }])
    expect(session.backlogMs()).toBe(100)
    loop.tick()
    expect(sent).toHaveLength(2)
    expect(session.backlogMs()).toBe(0)
  })

  it('sends no final for silence and no partial when nothing changed', () => {
    const { recognizer, sent, loop, session } = setup()

    session.audio(frame(0))
    session.audio(frame(0))
    loop.settle()

    expect(sent).toEqual([])
    expect(recognizer.resets).toBe(2)
  })

  it('sends no partial and no final that is only punctuation (the recogniser can end a breath with ".")', () => {
    const sent: AsrServerMessage[] = []
    const loop = new Loop()
    const results: DecodeResult[] = [{ text: '.', endpoint: false }, { text: '.', endpoint: true }, { text: 'Jah', endpoint: false }, { text: 'Jah.', endpoint: true }]
    const decoder: Decoder = { accept: () => results.shift() ?? { text: '', endpoint: false }, reset() {}, close() {} }
    const session = createAsrSession(decoder, (message) => sent.push(message), { schedule: loop.schedule })
    for (let i = 0; i < 4; i += 1) session.audio(frame(1))
    loop.settle()
    expect(sent).toEqual([
      { type: 'partial', text: 'Jah' },
      { type: 'partial', text: 'Jah.' },
      { type: 'final', text: 'Jah.' },
    ])
  })

  it('ignores audio after it is closed, and a result that lands after it', () => {
    const { sent, loop, session } = setup()
    session.audio(frame(1))
    session.close()
    session.audio(frame(1))
    loop.settle()
    expect(sent).toEqual([])
  })

  it('closes the connection when the decoder throws', () => {
    const errors: unknown[] = []
    const loop = new Loop()
    const broken: Decoder = {
      accept() {
        throw new Error('decode failed')
      },
      reset() {},
      close() {},
    }
    const session = createAsrSession(broken, () => {}, { schedule: loop.schedule, onError: (error) => errors.push(error) })
    session.audio(frame(1))
    loop.settle()
    expect(errors).toHaveLength(1)
  })

  it('waits for an asynchronous decoder (the worker) and keeps the frame order', async () => {
    const sent: AsrServerMessage[] = []
    const accepted: number[] = []
    const decoder: Decoder = {
      accept(samples) {
        accepted.push(samples[0] ?? -1)
        return Promise.resolve<DecodeResult>({ text: `heard ${accepted.length}`, endpoint: false })
      },
      reset() {},
      close() {},
    }
    const session = createAsrSession(decoder, (message) => sent.push(message))
    session.audio(frame(1))
    session.audio(frame(2))
    session.audio(frame(3))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(accepted).toEqual([1, 2, 3])
    expect(sent.map((message) => (message.type === 'partial' ? message.text : message.type))).toEqual(['heard 1', 'heard 2', 'heard 3'])
  })
})

describe('audio frames', () => {
  it('reads little-endian float samples', () => {
    const samples = new Float32Array([0.5, -0.25])
    const read = samplesFromFrame(Buffer.from(samples.buffer))
    expect(read && Array.from(read)).toEqual([0.5, -0.25])
  })

  it('refuses frames that are not whole samples, empty, or longer than a second', () => {
    expect(samplesFromFrame(Buffer.alloc(6))).toBeNull()
    expect(samplesFromFrame(Buffer.alloc(0))).toBeNull()
    expect(samplesFromFrame(Buffer.alloc(16000 * 4 + 4))).toBeNull()
  })

  it('measures loudness as RMS', () => {
    expect(rms(new Float32Array([0, 0, 0]))).toBe(0)
    expect(rms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5)
    expect(rms(new Float32Array(0))).toBe(0)
  })
})
