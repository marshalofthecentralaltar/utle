// Browser-side recogniser: finals, quick replies, reconnects and lag (moved from src/speech/local.test.ts, round 13)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INSTANT_SETTLE_MS, LOCAL_HOLD_MS } from '../../asrProtocol.ts'
import { MAX_BUFFERED_BYTES, createLocalRecognizer } from '../../local.ts'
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

  it('opens the microphone only when the server is ready, and streams its frames', async () => {
    const r = make()
    r.start()
    expect(FakeAudio.made).toHaveLength(0)
    socket().says({ type: 'ready' })
    await Promise.resolve()
    const frame = new Float32Array([0.1, 0.2])
    FakeAudio.made[0]?.onFrame?.(frame)
    expect(socket().sent).toEqual([frame.buffer])
  })

  it('shows a partial as interim and sends a final through the assembler', () => {
    const r = make()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'partial', text: 'ava uus' })
    expect(interims.at(-1)).toBe('ava uus')
    socket().says({ type: 'final', text: 'ava uus vaheleht' })
    expect(interims.at(-1)).toBe('')
    expect(utterances).toEqual([])
    vi.advanceTimersByTime(LOCAL_HOLD_MS - 1)
    expect(utterances).toEqual([])
    vi.advanceTimersByTime(1)
    expect(utterances).toEqual(['ava uus vaheleht'])
  })

  it('holds a final only holdMs when given one (the extension, 21.3)', () => {
    const r = createLocalRecognizer(handlers, isInstant, {
      onUnavailable: () => (unavailable += 1),
      connect: (events) => new FakeSocket(events),
      audio: () => new FakeAudio(),
      holdMs: 150,
    })
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'final', text: 'ma jõuan homme' })
    vi.advanceTimersByTime(149)
    expect(utterances).toEqual([])
    vi.advanceTimersByTime(1)
    expect(utterances).toEqual(['ma jõuan homme'])
  })

  it('joins two finals across a pause, and releases a quick reply at once', () => {
    const r = make()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'final', text: 'kirjuta Marile' })
    vi.advanceTimersByTime(300)
    socket().says({ type: 'partial', text: 'et' })
    vi.advanceTimersByTime(300)
    socket().says({ type: 'final', text: 'et ma jõuan' })
    vi.advanceTimersByTime(LOCAL_HOLD_MS)
    expect(utterances).toEqual(['kirjuta Marile et ma jõuan'])

    socket().says({ type: 'final', text: 'jah' })
    expect(utterances.at(-1)).toBe('jah')
  })

  it('releases a quick reply from a partial that has settled, and not again when its final arrives', () => {
    const r = make()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'partial', text: 'jah' })
    vi.advanceTimersByTime(INSTANT_SETTLE_MS - 1)
    expect(utterances).toEqual([])
    vi.advanceTimersByTime(1)
    expect(utterances).toEqual(['jah'])
    expect(interims.at(-1)).toBe('')

    // The server's final for the same word, with its own casing and punctuation, is swallowed.
    socket().says({ type: 'partial', text: 'Jah.' })
    vi.advanceTimersByTime(INSTANT_SETTLE_MS)
    socket().says({ type: 'final', text: 'Jah.' })
    vi.advanceTimersByTime(5000)
    expect(utterances).toEqual(['jah'])

    // A later, different utterance still arrives.
    socket().says({ type: 'partial', text: 'muuda pealkirja' })
    socket().says({ type: 'final', text: 'muuda pealkirja' })
    vi.advanceTimersByTime(LOCAL_HOLD_MS)
    expect(utterances).toEqual(['jah', 'muuda pealkirja'])
  })

  it('drops a final that hears the released command again a little differently', () => {
    const r = make()
    r.start()
    socket().says({ type: 'ready' })
    for (const [partial, final] of [['jah', 'Jahh.'], ['jah', 'Jah ja']] as const) {
      socket().says({ type: 'partial', text: partial })
      vi.advanceTimersByTime(INSTANT_SETTLE_MS)
      socket().says({ type: 'final', text: final })
      vi.advanceTimersByTime(5000)
    }
    expect(utterances).toEqual(['jah', 'jah'])
  })

  it('delivers only the new words when speech goes on after a released quick reply', () => {
    const r = make()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'partial', text: 'jah' })
    vi.advanceTimersByTime(INSTANT_SETTLE_MS)
    socket().says({ type: 'partial', text: 'jah, aga muuda' })
    socket().says({ type: 'final', text: 'Jah, aga muuda pealkirja.' })
    vi.advanceTimersByTime(LOCAL_HOLD_MS)
    expect(utterances).toEqual(['jah', 'aga muuda pealkirja.'])
  })

  it('does not release a quick reply early when the partial grows before it settles', () => {
    const r = make()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'partial', text: 'jah' })
    vi.advanceTimersByTime(INSTANT_SETTLE_MS - 100)
    socket().says({ type: 'partial', text: 'jah, aga muuda pealkirja' })
    vi.advanceTimersByTime(INSTANT_SETTLE_MS * 3)
    expect(utterances).toEqual([])
    socket().says({ type: 'final', text: 'jah, aga muuda pealkirja' })
    vi.advanceTimersByTime(LOCAL_HOLD_MS)
    expect(utterances).toEqual(['jah, aga muuda pealkirja'])
  })

  it('does not release a quick reply from a partial while an earlier final is held', () => {
    const r = make()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'final', text: 'kirjuta' })
    socket().says({ type: 'partial', text: 'jah' })
    vi.advanceTimersByTime(INSTANT_SETTLE_MS)
    expect(utterances).toEqual([])
    socket().says({ type: 'final', text: 'jah' })
    vi.advanceTimersByTime(LOCAL_HOLD_MS)
    expect(utterances).toEqual(['kirjuta jah'])
  })

  it('gives up at once when the server says the model is unavailable', () => {
    const r = make()
    r.start()
    socket().says({ type: 'unavailable', reason: 'model_missing' })
    socket().close()
    expect(unavailable).toBe(1)
    vi.advanceTimersByTime(10_000)
    expect(FakeSocket.made).toHaveLength(1)
    expect(errors).toEqual([])
  })

  it('gives up at once when the socket is refused', () => {
    const r = make()
    r.start()
    socket().drops()
    expect(unavailable).toBe(1)
    vi.advanceTimersByTime(10_000)
    expect(FakeSocket.made).toHaveLength(1)
  })

  it('reconnects a dropped connection, a bounded number of times', async () => {
    const r = make()
    r.start()
    socket().says({ type: 'ready' })
    await Promise.resolve()
    socket().drops()
    expect(FakeAudio.made[0]?.stopped).toBe(true)
    vi.advanceTimersByTime(500)
    expect(FakeSocket.made).toHaveLength(2)
    // Back again: the count of tries starts over.
    socket().says({ type: 'ready' })
    socket().drops()
    for (let i = 0; i < 3; i += 1) {
      vi.advanceTimersByTime(500)
      socket().drops()
    }
    expect(FakeSocket.made).toHaveLength(5)
    expect(unavailable).toBe(1)
    vi.advanceTimersByTime(10_000)
    expect(FakeSocket.made).toHaveLength(5)
  })

  it('stop closes the socket and the microphone and opens nothing again', async () => {
    const r = make()
    r.start()
    socket().says({ type: 'ready' })
    await Promise.resolve()
    socket().says({ type: 'final', text: 'pooleli' })
    r.stop()
    expect(socket().closed).toBe(true)
    expect(FakeAudio.made[0]?.stopped).toBe(true)
    vi.advanceTimersByTime(10_000)
    expect(FakeSocket.made).toHaveLength(1)
    expect(utterances).toEqual([])
    expect(unavailable).toBe(0)
    expect(interims.at(-1)).toBe('')
  })

  it('says so and stops when the microphone is blocked', async () => {
    failMic = true
    const r = make()
    r.start()
    socket().says({ type: 'ready' })
    await vi.waitFor(() => expect(errors).toHaveLength(1))
    expect(socket().closed).toBe(true)
    expect(unavailable).toBe(0)
  })

  it("passes the server's lag on, and 0 once it has caught up", () => {
    const r = make()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'lag', ms: 1600 })
    socket().says({ type: 'lag', ms: 0 })
    expect(lags).toEqual([1600, 0])
    expect(utterances).toEqual([])
  })

  it('a quick reply released from a partial counts as the last delivery, so "siis ..." soon after continues it (round 5, M8)', () => {
    const continued: Array<[string, string]> = []
    const r = createLocalRecognizer({ ...handlers, onUtteranceContinued: (text, added) => continued.push([text, added]) }, isInstant, {
      onUnavailable: () => (unavailable += 1),
      connect: (events) => new FakeSocket(events),
      audio: () => new FakeAudio(),
    })
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'partial', text: 'jah' })
    vi.advanceTimersByTime(INSTANT_SETTLE_MS)
    expect(utterances).toEqual(['jah'])
    // The server's own final for it is swallowed, as before.
    socket().says({ type: 'final', text: 'Jah.' })
    // One second later he goes on; the final of that part comes two seconds after its first word.
    vi.advanceTimersByTime(1000)
    socket().says({ type: 'partial', text: 'siis keri' })
    vi.advanceTimersByTime(2000)
    socket().says({ type: 'final', text: 'siis keri alla' })
    vi.advanceTimersByTime(LOCAL_HOLD_MS)
    expect(continued).toEqual([['jah siis keri alla', 'siis keri alla']])
    expect(utterances).toEqual(['jah'])
  })

  it('drops frames while the socket holds more than 2 s of audio unsent, and reports it as lag', async () => {
    const r = make()
    r.start()
    socket().says({ type: 'ready' })
    await Promise.resolve()
    const frame = new Float32Array(1600)
    // 2.5 s queued in the socket: the frame is dropped, the lag is the queue's length.
    socket().bufferedAmount = MAX_BUFFERED_BYTES + 32_000
    FakeAudio.made[0]?.onFrame?.(frame)
    FakeAudio.made[0]?.onFrame?.(frame)
    expect(socket().sent).toEqual([])
    expect(lags).toEqual([2500, 2500])
    // The network takes it again: the next frame goes, and the lag is over.
    socket().bufferedAmount = 0
    FakeAudio.made[0]?.onFrame?.(frame)
    expect(socket().sent).toEqual([frame.buffer])
    expect(lags).toEqual([2500, 2500, 0])
  })
})
