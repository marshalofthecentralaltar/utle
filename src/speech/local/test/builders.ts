// The browser-side recogniser tests: the fake socket and the fake microphone (moved from src/speech/local.test.ts, round 13)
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
