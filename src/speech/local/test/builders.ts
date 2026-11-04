// The browser-side recogniser tests: the fake socket and the fake microphone (moved from src/speech/local.test.ts, round 13)
import { afterEach, beforeEach, vi } from 'vitest'
import { createLocalRecognizer } from '../../local.ts'
import type { AudioSource, SocketEvents, SocketLike } from '../../local.ts'

/** Stands in for the browser's WebSocket: records what is sent and lets the test play the server. */
export class FakeSocket implements SocketLike {
  static made: FakeSocket[] = []
  readyState = 0
  bufferedAmount = 0
  sent: unknown[] = []
  closed = false
  private readonly events: SocketEvents

  constructor(events: SocketEvents) {
    this.events = events
    FakeSocket.made.push(this)
  }
  send(data: ArrayBuffer | string): void {
    this.sent.push(data)
  }
  close(): void {
    if (this.closed) return
    this.closed = true
    this.readyState = 3
    this.events.close()
  }
  /** The server answers. */
  says(message: object): void {
    this.readyState = 1
    this.events.message(JSON.stringify(message))
  }
  /** The connection fails or drops. */
  drops(): void {
    this.close()
  }
}

export class FakeAudio implements AudioSource {
  static made: FakeAudio[] = []
  onFrame: ((samples: Float32Array<ArrayBuffer>) => void) | null = null
  stopped = false
  fail = false
  constructor() {
    FakeAudio.made.push(this)
  }
  start(onFrame: (samples: Float32Array<ArrayBuffer>) => void): Promise<void> {
    if (this.fail) return Promise.reject(new Error('NotAllowedError'))
    this.onFrame = onFrame
    return Promise.resolve()
  }
  stop(): void {
    this.stopped = true
  }
}

/**
 * The browser-side recogniser's harness: what the handlers heard, the counters, `make` (a recogniser on the fake
 * socket and microphone) and `socket` (the last socket opened). Call it once inside a describe: it registers the
 * beforeEach that resets it (fake timers, no sockets or microphones yet, empty lists) and the afterEach that puts
 * the real timers back. The lists are cleared in place, so a test may hold them from a destructuring.
 */
export function localHarness() {
  const utterances: string[] = []
  const interims: string[] = []
  const errors: string[] = []
  const lags: number[] = []
  const h = {
    utterances,
    interims,
    errors,
    lags,
    unavailable: 0,
    failMic: false,
    handlers: {
      onUtterance: (text: string) => h.utterances.push(text),
      onInterim: (text: string) => h.interims.push(text),
      onError: (message: string) => h.errors.push(message),
      onLag: (ms: number) => h.lags.push(ms),
    },
    isInstant: (text: string): boolean => text === 'jah',
    make: () =>
      createLocalRecognizer(h.handlers, h.isInstant, {
        onUnavailable: () => (h.unavailable += 1),
        connect: (events) => new FakeSocket(events),
        audio: () => {
          const audio = new FakeAudio()
          audio.fail = h.failMic
          return audio
        },
      }),
    socket: (): FakeSocket => {
      const s = FakeSocket.made.at(-1)
      if (!s) throw new Error('no socket was opened')
      return s
    },
  }
  beforeEach(() => {
    vi.useFakeTimers()
    FakeSocket.made = []
    FakeAudio.made = []
    h.utterances.length = 0
    h.interims.length = 0
    h.errors.length = 0
    h.lags.length = 0
    h.unavailable = 0
    h.failMic = false
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  return h
}
