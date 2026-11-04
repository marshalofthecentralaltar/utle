// Speech session: endpointing per mode and the pause before the final (moved from server/asrSession.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import { ENDPOINT_TRAILING_MS } from '../../../src/speech/asrProtocol.ts'
import type { AsrServerMessage } from '../../../src/speech/asrProtocol.ts'
import { PAUSE_MS, createAsrSession, decoderInThread } from '../../asrSession.ts'
import { frame, Loop, RuleRecognizer, silence, finals } from './builders.ts'

const ruleSetup = (recognizer = new RuleRecognizer()) => {
  const sent: AsrServerMessage[] = []
  const loop = new Loop()
  const session = createAsrSession(decoderInThread(recognizer), (message) => sent.push(message), { schedule: loop.schedule, now: () => 0 })
  /** Feeds frames one at a time; returns the index (0-based) of the frame after which its first final went. */
  const feed = (values: number[]): number => {
    let at = -1
    const before = sent.filter((m) => m.type === 'final').length
    values.forEach((value, i) => {
      session.audio(frame(value))
      loop.settle()
      if (at < 0 && sent.filter((m) => m.type === 'final').length > before) at = i
    })
    return at
  }
  return { recognizer, sent, loop, session, feed }
}

describe('endpointing per mode (round 10, #7, 33.2)', () => {
  it('the trailing silence of each mode: command 0.6 s, dictation 1.0 s', () => {
    expect(ENDPOINT_TRAILING_MS).toEqual({ command: 600, dictation: 1000 })
  })

  it('command mode (when the client says so) ends the utterance at the recogniser rule: 0.6 s of silence', () => {
    const { session, sent, feed } = ruleSetup()
    session.endpointMode('command')
    // Two words, then silence: the 6th silent frame is 600 ms after the last word.
    expect(feed([1, 2, ...silence(12)])).toBe(1 + 6)
    expect(finals(sent)).toEqual(['ava uus'])
  })

  it('a client that never says a mode (the dev page, npm run smoke, an older client) keeps dictation: 1.0 s, as before round 10', () => {
    const { sent, feed } = ruleSetup()
    expect(feed([1, 2, ...silence(12)])).toBe(1 + 10)
    expect(finals(sent)).toEqual(['ava uus'])
    // 0.8 s of silence, then a word: still one utterance.
    const again = ruleSetup()
    again.feed([1, ...silence(8), 3, ...silence(12)])
    expect(finals(again.sent)).toEqual(['ava vaheleht'])
  })

  it('dictation keeps 1.0 s: the final comes 400 ms later, and words in between continue the same utterance', () => {
    const { session, sent, feed } = ruleSetup()
    session.endpointMode('dictation')
    expect(feed([1, 2, ...silence(12)])).toBe(1 + 10)
    expect(finals(sent)).toEqual(['ava uus'])

    const again = ruleSetup()
    again.session.endpointMode('dictation')
    // 0.8 s of silence, more than the command rule, then a word: still one utterance.
    again.feed([1, ...silence(8), 3, ...silence(12)])
    expect(finals(again.sent)).toEqual(['ava vaheleht'])
  })

  it('the mode applies to the frames after it: dictation, then command', () => {
    const { session, sent, feed } = ruleSetup()
    session.endpointMode('dictation')
    feed([1, ...silence(12)])
    session.endpointMode('command')
    expect(feed([2, ...silence(12)])).toBe(6)
    expect(finals(sent)).toEqual(['ava', 'uus'])
  })

  it('never cuts inside a word still being decoded: when the words changed in the frame the rule fired on, it waits for a frame that changes nothing', () => {
    const recognizer = new RuleRecognizer()
    recognizer.rerank.set(9, 'uusi')
    const { sent, session, feed } = ruleSetup(recognizer)
    session.endpointMode('command')
    // "ava uus", five silent frames, then a frame that rewrites "uus" to "uusi" as the rule fires.
    expect(feed([1, 2, ...silence(5), 9, ...silence(6)])).toBe(1 + 5 + 1 + 1)
    expect(finals(sent)).toEqual(['ava uusi'])
  })

  it('nothing heard (rule 1) ends with no final in either mode', () => {
    const { session, sent, feed } = ruleSetup()
    session.endpointMode('dictation')
    feed(silence(30))
    expect(sent).toEqual([])
  })
})

describe('the pause before the final (round 10, #7, 33.3)', () => {
  it('300 ms of silence after words sends one pause with the words, before the final', () => {
    const { sent, feed } = ruleSetup()
    feed([1, 2, ...silence(12)])
    expect(PAUSE_MS).toBe(300)
    expect(sent).toEqual([
      { type: 'partial', text: 'ava' },
      { type: 'partial', text: 'ava uus' },
      { type: 'pause', text: 'ava uus' },
      { type: 'final', text: 'ava uus' },
    ])
  })

  it('the pause comes with the third silent frame, three frames before the command endpoint', () => {
    const { sent, session, loop } = ruleSetup()
    for (const value of [1, 0, 0]) session.audio(frame(value))
    loop.settle()
    expect(sent.some((m) => m.type === 'pause')).toBe(false)
    session.audio(frame(0))
    loop.settle()
    expect(sent.at(-1)).toEqual({ type: 'pause', text: 'ava' })
  })

  it('speech after a pause, then a new pause, sends the new words', () => {
    const { sent, session, feed } = ruleSetup()
    session.endpointMode('dictation')
    feed([1, ...silence(4), 2, ...silence(12)])
    expect(sent.filter((m) => m.type === 'pause')).toEqual([
      { type: 'pause', text: 'ava' },
      { type: 'pause', text: 'ava uus' },
    ])
  })

  it('with only the owner on, no pause is ever sent (unverified words never leave the server)', () => {
    const { sent, session, feed } = ruleSetup()
    session.onlyOwner(true)
    feed([1, 2, ...silence(12)])
    expect(sent.some((m) => m.type === 'pause' || m.type === 'partial')).toBe(false)
  })
})
