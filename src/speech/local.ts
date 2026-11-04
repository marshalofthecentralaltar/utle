import { CONNECTIVE_HOLD_MS } from '../core/chain.ts'
import { COMMAND_FORMS, extendsCommand } from '../core/commandPrefix.ts'
import { createAssembler } from './assembler.ts'
import type { Assembler, AssemblerOptions } from './assembler.ts'
import { ASR_PATH, LOCAL_HOLD_MS, parseAsrMessage } from './asrProtocol.ts'
import type { AsrServerMessage } from './asrProtocol.ts'
import { createLocalState, localStep } from './local/machine.ts'
import type { AssemblerOp, LocalEffect, LocalEvent, LocalTimer } from './local/machine.ts'
import type { Recognizer, RecognizerHandlers } from './recognizer.ts'

// Round 13 (SPEECH): the recogniser's decisions are local/machine.ts; its numbers are exported here as before.
export { MAX_BUFFERED_BYTES, RECONNECT_MS, STRICT_FLUSH_WAIT_MS } from './local/machine.ts'

/** The parts of the browser's WebSocket this recogniser uses. */
export interface SocketLike {
  readonly readyState: number
  /** Bytes queued and not yet handed to the network. */
  readonly bufferedAmount: number
  send(data: ArrayBuffer | string): void
  close(): void
}

/** What the socket reports. An error is always followed by a close. */
export interface SocketEvents {
  message(data: unknown): void
  close(): void
}

/** Microphone audio as 16 kHz mono float frames. Rejects when the microphone cannot be opened. */
export interface AudioSource {
  start(onFrame: (samples: Float32Array<ArrayBuffer>) => void): Promise<void>
  stop(): void
}

export interface LocalOptions {
  /** This machine cannot recognise: the caller switches to another engine. Called at most once per start. */
  onUnavailable(): void
  connect?: (events: SocketEvents) => SocketLike
  /** The recogniser's websocket address. Default: /api/asr on the page's own host. The extension sets it. */
  address?: string
  audio: () => AudioSource
  /** How long a final is held to be joined with the next one. Default LOCAL_HOLD_MS. */
  holdMs?: number
  /**
   * Round 4: only the owner's voice is obeyed. Round 10 (31.3, fail closed): a final is delivered
   * only with a decision that authorizes it (verified owner, this socket's session and profile
   * version, a new segment); partials are inert (never shown, never a quick reply).
   */
  onlyOwner?: boolean
  /**
   * Round 9 (30.1): never give up on a refused or lost socket while listening is on; try again
   * after RECONNECT_MS. The extension sets it; the dev page keeps the give-up, which switches it to
   * Chrome's recogniser. A server message `unavailable` (no model) gives up either way.
   */
  keepTrying?: boolean
  /**
   * Round 10 (33.3): the commands a partial may be the start of; a partial that starts a longer one
   * is never released early. Default: every Estonian form of the help page (COMMAND_FORMS).
   */
  longerCommands?: readonly string[]
}

/** Round 7: after this many dropped finals in a row the bar says once to teach the voice again. */
export const RETRAIN_AFTER_DROPS = 3

/** Round 7: the drop of this streak is the one that says to teach the voice again (once per streak). */
export function retrainDue(streak: number): boolean {
  return streak === RETRAIN_AFTER_DROPS
}

/**
 * Round 7 (strict mode): a final with this speaker is dropped while only the owner is obeyed.
 * Round 10 (31.3): a final without a speaker is dropped too; `owner` is necessary, not sufficient
 * (the decision must also authorize it, `authorizes`).
 */
export function dropsFinal(onlyOwner: boolean, speaker: 'owner' | 'other' | 'unknown' | undefined): boolean {
  return onlyOwner && speaker !== 'owner'
}

const OPEN = 1

/** The browser's websocket to the recogniser, at address or at /api/asr on the page's own host. */
export function browserSocket(events: SocketEvents, address?: string): SocketLike {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  const ws = new WebSocket(address ?? `${scheme}://${location.host}${ASR_PATH}`)
  ws.binaryType = 'arraybuffer'
  ws.onmessage = (event) => events.message(event.data)
  ws.onclose = () => events.close()
  return ws
}

/** The messages that change nothing in the machine: the shell hands them to the handlers as they come. */
function forward(handlers: RecognizerHandlers, message: AsrServerMessage): boolean {
  switch (message.type) {
    case 'lag':
      handlers.onLag?.(message.ms)
      return true
    case 'enrolled': {
      const detail = { ...(message.reason === undefined ? {} : { reason: message.reason }), ...(message.heldOut === undefined ? {} : { heldOut: message.heldOut }) }
      if (Object.keys(detail).length > 0) handlers.onEnrolled?.(message.ok, message.seconds, message.phrases, detail)
      else handlers.onEnrolled?.(message.ok, message.seconds, message.phrases)
      return true
    }
    case 'enrolPhrase':
      if (message.problem === undefined) handlers.onEnrolPhrase?.(message.count)
      else handlers.onEnrolPhrase?.(message.count, message.problem)
      return true
    case 'speakerStatus':
      handlers.onSpeakerStatus?.(message.readiness)
      return true
    case 'speakerTested':
      handlers.onSpeakerTested?.(message.result, message.score)
      return true
    case 'profileDeleted':
      handlers.onProfileDeleted?.(message.ok)
      return true
    default:
      return false
  }
}

/** What the recogniser's effects run against. */
interface LocalShell {
  handlers: RecognizerHandlers
  options: LocalOptions
  assembler: Assembler
  socket: SocketLike | null
  audio: AudioSource | null
  timers: Map<LocalTimer, ReturnType<typeof setTimeout>>
  dispatch(event: LocalEvent, frame?: Float32Array<ArrayBuffer>): void
  connect(): void
  listen(): void
}

/** The handlers' side of the effects, each called with exactly the arguments it had before round 13. */
function tellHandlers(sh: LocalShell, effect: Extract<LocalEffect, { kind: 'interim' | 'utterance' | 'continued' | 'stable' | 'lag' | 'foreign' | 'connection' | 'error' | 'unavailable' }>): void {
  const h = sh.handlers
  switch (effect.kind) {
    case 'interim':
      h.onInterim(effect.text)
      return
    case 'utterance':
      if (effect.decision === undefined) h.onUtterance(effect.text)
      else h.onUtterance(effect.text, effect.decision)
      return
    case 'continued':
      if (effect.decision === undefined) h.onUtteranceContinued?.(effect.text, effect.added)
      else h.onUtteranceContinued?.(effect.text, effect.added, effect.decision)
      return
    case 'stable':
      h.onStable?.(effect.text, effect.decision)
      return
    case 'lag':
      h.onLag?.(effect.ms)
      return
    case 'foreign':
      if (effect.reason === undefined) h.onForeign?.(effect.streak)
      else h.onForeign?.(effect.streak, effect.reason)
      return
    case 'connection':
      h.onConnection?.(effect.state)
      return
    case 'error':
      h.onError(effect.message)
      return
    case 'unavailable':
      sh.options.onUnavailable()
      return
  }
}

function runAssembler(assembler: Assembler, op: AssemblerOp): void {
  switch (op.op) {
    case 'activity':
      if (op.holdMs === undefined) assembler.activity()
      else assembler.activity(op.holdMs)
      return
    case 'final':
      assembler.final(op.text)
      return
    case 'releaseNow':
      assembler.releaseNow()
      return
    case 'noteDelivered':
      assembler.noteDelivered(op.text)
      return
    case 'dispose':
      assembler.dispose()
      return
  }
}

const cancelTimer = (sh: LocalShell, name: LocalTimer): void => {
  const handle = sh.timers.get(name)
  if (handle !== undefined) clearTimeout(handle)
  sh.timers.delete(name)
}

/** Runs one effect of the recogniser's machine. frame: the microphone frame of a frame event. */
function runLocalEffect(sh: LocalShell, effect: LocalEffect, frame: Float32Array<ArrayBuffer> | undefined): void {
  switch (effect.kind) {
    case 'assembler':
      runAssembler(sh.assembler, effect)
      return
    case 'send':
      sh.socket?.send(JSON.stringify(effect.message))
      return
    case 'sendFrame':
      if (frame !== undefined) sh.socket?.send(frame.buffer)
      return
    case 'connect':
      sh.connect()
      return
    case 'closeSocket': {
      const ws = sh.socket
      sh.socket = null
      ws?.close()
      return
    }
    case 'startAudio':
      sh.listen()
      return
    case 'stopAudio':
      sh.audio?.stop()
      sh.audio = null
      return
    case 'startTimer': {
      cancelTimer(sh, effect.name)
      const name = effect.name
      sh.timers.set(
        name,
        setTimeout(() => {
          sh.timers.delete(name)
          sh.dispatch({ kind: 'timer', name, idle: sh.assembler.idle() })
        }, effect.ms),
      )
      return
    }
    case 'cancelTimer':
      cancelTimer(sh, effect.name)
      return
    default:
      tellHandlers(sh, effect)
  }
}

/**
 * The local recogniser on the dev server (ARCHITECTURE 20.1) behind the Recognizer interface.
 * Bilingual, so setLang changes nothing. Finals go through the same assembler as Chrome's, with a
 * shorter hold. A quick reply does not wait for the final: a partial that is one, with nothing held,
 * is released once it has stayed the same for INSTANT_SETTLE_MS, and the final for those same words
 * is then swallowed on the client (only the words after them are delivered).
 *
 * Lag (23.1): a frame is dropped, not queued, while the socket holds more than MAX_BUFFERED_BYTES
 * unsent, and the server's lag messages and the local drops both reach onLag. A flush asks the
 * server for the final of the utterance in progress, releases a settling quick reply at once, and
 * delivers what the assembler holds without the hold (joined with that final when one is coming).
 *
 * Round 13 (SPEECH): the decisions are src/speech/local/machine.ts (localStep); this shell holds
 * the socket, the audio source, the assembler and the timers.
 */
export function createLocalRecognizer(handlers: RecognizerHandlers, isInstant: (text: string) => boolean, options: LocalOptions): Recognizer {
  // Round 4 (the chain lane): a final ending with a connective is held CONNECTIVE_HOLD_MS, and one
  // starting with a connective soon after a delivery continues it. Only this block is the chain's.
  // Round 10 (31.3): with only the owner obeyed, only authorized finals enter the assembler, and
  // what it delivers carries the decision of the newest of them (the machine's delivered and continued).
  const strict = options.onlyOwner === true
  /** Round 10 (33.3): a quick reply may go from a partial, unless a longer command starts with its words. */
  const longer = options.longerCommands ?? COMMAND_FORMS
  const releasable = (text: string): boolean => isInstant(text) && !extendsCommand(text, longer)
  const connectTo = options.connect ?? ((events: SocketEvents) => browserSocket(events, options.address))
  let state = createLocalState(strict, options.keepTrying === true)
  const open = (): boolean => sh.socket?.readyState === OPEN
  const chained: Pick<AssemblerOptions, 'connectiveHoldMs' | 'onUtteranceContinued'> = {
    connectiveHoldMs: CONNECTIVE_HOLD_MS,
    ...(handlers.onUtteranceContinued ? { onUtteranceContinued: (text: string, added: string) => sh.dispatch({ kind: 'continued', text, added }) } : {}),
  }
  const sh: LocalShell = {
    handlers,
    options,
    assembler: createAssembler({ holdMs: options.holdMs ?? LOCAL_HOLD_MS, onUtterance: (text) => sh.dispatch({ kind: 'delivered', text }), isInstant, ...chained }),
    socket: null,
    audio: null,
    timers: new Map(),
    dispatch(event, frame) {
      const out = localStep(state, event)
      state = out.state
      for (const effect of out.effects) runLocalEffect(sh, effect, frame)
    },
    connect() {
      const onMessage = (data: unknown): void => {
        if (sh.socket !== ws || typeof data !== 'string') return
        const message = parseAsrMessage(data)
        if (!message || forward(handlers, message)) return
        sh.dispatch({ kind: 'message', message, open: open(), idle: sh.assembler.idle(), instant: message.type === 'partial' && releasable(message.text) })
      }
      const onClose = (): void => {
        if (sh.socket !== ws) return
        sh.socket = null
        sh.dispatch({ kind: 'closed' })
      }
      const ws = connectTo({ message: onMessage, close: onClose })
      sh.socket = ws
    },
    listen() {
      const source = options.audio()
      sh.audio = source
      source
        .start((samples) => sh.dispatch({ kind: 'frame', open: open(), buffered: sh.socket?.bufferedAmount ?? 0 }, samples))
        .catch(() => {
          if (sh.audio === source) sh.dispatch({ kind: 'micBlocked' })
        })
    },
  }
  const dispatch = (event: LocalEvent): void => sh.dispatch(event)
  return {
    supported: true,
    start: () => dispatch({ kind: 'start' }),
    stop: () => dispatch({ kind: 'stop' }),
    setLang() {
      // One model hears Estonian and English.
    },
    setEndpointMode: (mode) => dispatch({ kind: 'endpointMode', mode, open: open() }),
    flush: () => dispatch({ kind: 'flush', open: open(), idle: sh.assembler.idle() }),
    enrol: (seconds) => dispatch({ kind: 'enrol', seconds, open: open() }),
    enrolScript: (phrases) => dispatch({ kind: 'enrolScript', phrases, open: open() }),
    enrolFinish: () => dispatch({ kind: 'enrolFinish', open: open() }),
    speakerStatus: () => dispatch({ kind: 'speaker', request: 'speakerStatus', open: open() }),
    speakerTest: () => dispatch({ kind: 'speaker', request: 'speakerTest', open: open() }),
    deleteProfile: () => dispatch({ kind: 'speaker', request: 'profileDelete', open: open() }),
  }
}
