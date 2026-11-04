// Browser-side recogniser: flush and chains across pauses (moved from src/speech/local.test.ts, round 13)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONNECTIVE_HOLD_MS } from '../../../core/chain.ts'
import { INSTANT_SETTLE_MS, LOCAL_HOLD_MS } from '../../asrProtocol.ts'
import { createLocalRecognizer } from '../../local.ts'
import { FakeSocket, FakeAudio } from './builders.ts'

describe('local recogniser (browser side)', () => {
  let utterances: string[]
  let interims: string[]
  let errors: string[]
  let lags: number[]
  let unavailable: number
  let failMic: boolean

  const handlers = {
    onUtterance: (text: string) => utterances.push(text),
    onInterim: (text: string) => interims.push(text),
    onError: (message: string) => errors.push(message),
    onLag: (ms: number) => lags.push(ms),
  }
  const isInstant = (text: string): boolean => text === 'jah'
  const make = () =>
    createLocalRecognizer(handlers, isInstant, {
      onUnavailable: () => (unavailable += 1),
      connect: (events) => new FakeSocket(events),
      audio: () => {
        const audio = new FakeAudio()
        audio.fail = failMic
        return audio
      },
    })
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
    failMic = false
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('flush', () => {
    it('asks the server for the final with a text frame, and the final then goes without the hold', () => {
      const r = make()
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'final', text: 'kirjuta Marile' })
      socket().says({ type: 'partial', text: 'et ma' })
      r.flush?.()
      expect(socket().sent).toEqual(['{"type":"flush"}'])
      // The held final waits for the one the server owes, so the two join.
      expect(utterances).toEqual([])
      socket().says({ type: 'final', text: 'et ma jõuan' })
      expect(utterances).toEqual(['kirjuta Marile et ma jõuan'])
      // The next final is held as usual.
      socket().says({ type: 'final', text: 'homme' })
      expect(utterances).toEqual(['kirjuta Marile et ma jõuan'])
      vi.advanceTimersByTime(LOCAL_HOLD_MS)
      expect(utterances).toEqual(['kirjuta Marile et ma jõuan', 'homme'])
    })

    it('delivers what is held at once when nothing is in progress', () => {
      const r = make()
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'final', text: 'ma jõuan homme' })
      r.flush?.()
      expect(utterances).toEqual(['ma jõuan homme'])
      expect(socket().sent).toEqual(['{"type":"flush"}'])
    })

    it('releases a settling quick reply at once and swallows its final', () => {
      const r = make()
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'partial', text: 'jah' })
      vi.advanceTimersByTime(100)
      r.flush?.()
      expect(utterances).toEqual(['jah'])
      expect(interims.at(-1)).toBe('')
      socket().says({ type: 'final', text: 'Jah.' })
      vi.advanceTimersByTime(5000)
      expect(utterances).toEqual(['jah'])
    })

    it('does not wait for a final that no open socket will send', () => {
      const r = make()
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'final', text: 'pooleli' })
      socket().says({ type: 'partial', text: 'ja' })
      socket().readyState = 0
      r.flush?.()
      expect(socket().sent).toEqual([])
      expect(utterances).toEqual(['pooleli'])
    })

    it('a partial of the flushed utterance keeps its final going without the hold', () => {
      const r = make()
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'partial', text: 'ma jõuan' })
      r.flush?.()
      // The frames queued before the flush are still decoded: the text grows, then the final comes.
      socket().says({ type: 'partial', text: 'ma jõuan homme' })
      socket().says({ type: 'final', text: 'ma jõuan homme' })
      expect(utterances).toEqual(['ma jõuan homme'])
    })

    it('a stop before the flushed final arrives delivers the words as last heard, with what is held', () => {
      const r = make()
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'final', text: 'kirjuta Marile' })
      socket().says({ type: 'partial', text: 'et ma jõuan' })
      r.flush?.()
      expect(utterances).toEqual([])
      r.stop()
      expect(utterances).toEqual(['kirjuta Marile et ma jõuan'])
      // The final that would have come is not delivered twice: the socket is gone.
      socket().says({ type: 'final', text: 'et ma jõuan homme' })
      vi.advanceTimersByTime(LOCAL_HOLD_MS)
      expect(utterances).toEqual(['kirjuta Marile et ma jõuan'])
    })

    it('a stop without a flush drops the utterance in progress and what is held, as before', () => {
      const r = make()
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'final', text: 'pooleli' })
      socket().says({ type: 'partial', text: 'ja' })
      r.stop()
      expect(utterances).toEqual([])
    })

    it('a stop after the flushed quick reply was released delivers nothing more', () => {
      const r = make()
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'partial', text: 'jah' })
      vi.advanceTimersByTime(100)
      r.flush?.()
      expect(utterances).toEqual(['jah'])
      r.stop()
      expect(utterances).toEqual(['jah'])
    })

    it('does nothing when not running', () => {
      const r = make()
      r.flush?.()
      expect(FakeSocket.made).toHaveLength(0)
      expect(utterances).toEqual([])
    })
  })

  describe('chains across pauses (round 4)', () => {
    let continued: Array<[string, string]>
    const chaining = () =>
      createLocalRecognizer(
        { ...handlers, onUtteranceContinued: (text: string, added: string) => continued.push([text, added]) },
        isInstant,
        { onUnavailable: () => (unavailable += 1), connect: (events) => new FakeSocket(events), audio: () => new FakeAudio() },
      )

    beforeEach(() => {
      continued = []
    })

    it('holds a final that ends with a connective for CONNECTIVE_HOLD_MS and joins the next one', () => {
      const r = make()
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'final', text: 'mine whatsappi ja' })
      vi.advanceTimersByTime(CONNECTIVE_HOLD_MS - 1)
      expect(utterances).toEqual([])
      socket().says({ type: 'final', text: 'ava Karin' })
      vi.advanceTimersByTime(LOCAL_HOLD_MS)
      expect(utterances).toEqual(['mine whatsappi ja ava Karin'])
    })

    it('a partial that is a command ending with a connective is not released early', () => {
      const r = make()
      r.start()
      socket().says({ type: 'ready' })
      // isInstant says no for "keri alla ja" (inpageInstant: a connective-ending text is never instant).
      socket().says({ type: 'partial', text: 'keri alla ja' })
      vi.advanceTimersByTime(INSTANT_SETTLE_MS * 2)
      expect(utterances).toEqual([])
    })

    it('a final starting with a connective soon after an utterance continues it through onUtteranceContinued', () => {
      const r = chaining()
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'final', text: 'mine whatsappi' })
      vi.advanceTimersByTime(LOCAL_HOLD_MS)
      expect(utterances).toEqual(['mine whatsappi'])
      vi.advanceTimersByTime(1000)
      socket().says({ type: 'final', text: 'siis ava Karin' })
      vi.advanceTimersByTime(LOCAL_HOLD_MS)
      expect(utterances).toEqual(['mine whatsappi'])
      expect(continued).toEqual([['mine whatsappi siis ava Karin', 'siis ava Karin']])
    })

    it('without the handler, a connective-led final is an utterance of its own', () => {
      const r = make()
      r.start()
      socket().says({ type: 'ready' })
      socket().says({ type: 'final', text: 'mine whatsappi' })
      vi.advanceTimersByTime(LOCAL_HOLD_MS)
      socket().says({ type: 'final', text: 'siis ava Karin' })
      vi.advanceTimersByTime(LOCAL_HOLD_MS)
      expect(utterances).toEqual(['mine whatsappi', 'siis ava Karin'])
    })
  })

  // The owner's voice (round 4, VOICE lane).
})
