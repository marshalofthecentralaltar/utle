// Speech session: capture (UTLE_CAPTURE) (moved from server/asrSession.test.ts, round 13)
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ASR_FRAME_SAMPLES } from '../../../src/speech/asrProtocol.ts'
import { CAPTURE_LOG, captureFromEnv, createCapture } from '../../capture.ts'
import type { Capture } from '../../capture.ts'
import { frame, FakeGate, noise, setupWithVad } from './builders.ts'

describe('capture (round 7, UTLE_CAPTURE)', () => {
  let dir = ''
  afterEach(() => {
    if (dir !== '') rmSync(dir, { recursive: true, force: true })
    dir = ''
  })

  it('is off without the variable', () => {
    expect(captureFromEnv({})).toBeNull()
    expect(captureFromEnv({ UTLE_CAPTURE: '  ' })).toBeNull()
  })

  it('hands each final, its judged frames and its verdict to the capture only when one is given', () => {
    const written: Array<{ frames: number; speaker: string; text: string }> = []
    const capture: Capture = { write: (frames, judgement, text) => written.push({ frames: frames.length, speaker: judgement?.speaker ?? 'none', text }) }
    const gate = new FakeGate()
    gate.answer = { speaker: 'other', score: 0.31 }
    const { loop, session } = setupWithVad(1, gate, capture)
    for (const value of [1, 2]) session.audio(frame(value))
    session.audio(noise())
    loop.settle()
    expect(written).toEqual([{ frames: 2, speaker: 'other', text: 'ava uus' }])

    const without = setupWithVad(1, new FakeGate(), null)
    for (const value of [1, 2]) without.session.audio(frame(value))
    without.session.audio(noise())
    without.loop.settle()
    expect(written).toHaveLength(1)
  })

  it('writes <timestamp>-<speaker>-<score>.wav and a line of log.tsv into the folder', () => {
    dir = mkdtempSync(join(tmpdir(), 'utle-capture-'))
    expect(captureFromEnv({ UTLE_CAPTURE: dir })).not.toBeNull()
    const fixed = createCapture(dir, () => new Date('2026-10-21T08:00:00.123Z'))
    fixed.write([frame(1), frame(2)], { speaker: 'owner', score: 0.7 }, 'ava\tuus')
    fixed.write([frame(1)], null, 'saada')
    expect(readdirSync(dir).sort()).toEqual(['20261021T080000123-none-0.000.wav', '20261021T080000123-owner-0.700.wav', CAPTURE_LOG].sort())
    expect(readFileSync(join(dir, '20261021T080000123-owner-0.700.wav')).length).toBe(44 + 2 * 2 * ASR_FRAME_SAMPLES)
    expect(readFileSync(join(dir, CAPTURE_LOG), 'utf8')).toBe('20261021T080000123-owner-0.700.wav\t0.700\towner\tava uus\n20261021T080000123-none-0.000.wav\t0.000\tnone\tsaada\n')
  })
})
