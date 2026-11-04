/**
 * The decoder on its own thread (ARCHITECTURE 23.1). The main thread forwards frames and gets
 * results back; model load and decode never block /api/intent or Vite. This file is both the
 * worker's entry (Node strips its types: the repository's imports carry .ts and its syntax is
 * erasable) and the main thread's side of it.
 */
import { join } from 'node:path'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import type { AsrUnavailableReason, EndpointMode, PhraseProblem, SpeakerReadiness } from '../src/speech/asrProtocol.ts'
import { loadModel } from './asrModel.ts'
import { captureFromEnv } from './capture.ts'
import type { DecodeResult, Decoder, DecoderExtras, OnlineRecognizerLike, OnlineStreamLike, ScriptResult } from './asrSession.ts'
import { NO_GATE_READINESS, decoderInThread } from './asrSession.ts'
import { loadVad } from './vad.ts'
import { PROFILE_FILE, SPEAKER_DIR, speakerGates } from './speaker.ts'
import type { Judgement, SpeakerGate, SpeakerTest, SpeakerVerification } from './speakerTypes.ts'
import { loadSpeakerModel } from './speakerModel.ts'

/** Main thread to worker. The frame's buffer is transferred, not copied. judge and enrol are round 4 (the speaker gate). */
export type ToWorker =
  | { type: 'open'; id: number; profile?: string }
  | { type: 'accept'; id: number; seq: number; samples: Float32Array }
  | { type: 'reset'; id: number }
  /** Round 10 (#7, 33.2): the stream's endpoint mode from the next frame on. */
  | { type: 'endpoint'; id: number; mode: EndpointMode }
  | { type: 'close'; id: number }
  | { type: 'judge'; id: number; seq: number }
  /** Round 10 (31.2): the fail-closed check with only the owner on, and the profile's version. */
  | { type: 'verify'; id: number; seq: number }
  | { type: 'version'; id: number; seq: number }
  | { type: 'enrol'; id: number; seq: number; seconds: number }
  /** Round 7: scripted enrolment, its early end, and UTLE_CAPTURE's clip of the final just judged. */
  | { type: 'enrolScript'; id: number; seq: number; phrases: number }
  | { type: 'enrolFinish'; id: number }
  | { type: 'capture'; id: number; text: string; judgement: Judgement | null }
  /** Round 10 (31.7): readiness, the voice test and delete, one request each. */
  | { type: 'speaker'; id: number; seq: number; op: SpeakerOp }

/** Round 10 (31.7): the speaker requests that need no audio of their own. */
export type SpeakerOp = 'readiness' | 'test' | 'delete'

/** What the speaker gate has (round 4): the embedding model, and a learnt voice. */
export interface SpeakerStatus {
  model: boolean
  profile: boolean
}

/** Worker to main thread. */
export type FromWorker =
  | { type: 'loaded'; ms: number; speaker: SpeakerStatus; vad: boolean }
  | { type: 'unavailable'; reason: AsrUnavailableReason }
  | { type: 'result'; id: number; seq: number; result: DecodeResult }
  | { type: 'failed'; id: number; seq: number; message: string }
  | { type: 'judged'; id: number; seq: number; judgement: Judgement | null }
  | { type: 'verified'; id: number; seq: number; verification: SpeakerVerification }
  | { type: 'versioned'; id: number; seq: number; version: string }
  | { type: 'enrolled'; id: number; seq: number; ok: boolean }
  | { type: 'enrolPhrase'; id: number; seq: number; count: number; problem?: PhraseProblem }
  | { type: 'spoke'; id: number; seq: number; readiness?: SpeakerReadiness; test?: SpeakerTest; deleted?: boolean }
  | { type: 'scripted'; id: number; seq: number; result: ScriptResult }

export interface WorkerData {
  root: string
}

/** How long the worker may take to load the model before the server gives up on it. */
export const WORKER_LOAD_TIMEOUT_MS = 120_000

/** A factory of decoders over a loaded model, wherever it lives. */
export interface DecoderHost {
  where: 'worker' | 'thread'
  /** Model load time. */
  ms: number
  /** Round 4: what the speaker gate behind the decoders has. */
  speaker: SpeakerStatus
  /** Round 7: the speech detector is in front of the decoders. */
  vad: boolean
  /** A decoder whose speaker gate reads and writes this profile file (27.6); the default profile without one. */
  open(profile?: string): Decoder
  /** The worker died, or the thread's recogniser is gone: the host is finished. */
  onExit(listener: (code: number) => void): void
}

export type HostStart = { ok: true; host: DecoderHost } | { ok: false; reason: AsrUnavailableReason }

/** The speaker gate over the model in models/speaker/ (round 4), with or without the model file. gateFor: one gate per profile file (27.6), the default one without a path. */
export function openSpeakerGate(root: string): { gate: SpeakerGate; status: SpeakerStatus; gateFor(profile?: string): SpeakerGate } {
  const loaded = loadSpeakerModel(root)
  // Round 10 (31.7): the profile records the model file's hash; another file of the same name is model_mismatch.
  const gates = speakerGates(loaded.ok ? loaded.extractor : null, undefined, loaded.ok ? loaded.hash : '')
  const defaultPath = join(root, SPEAKER_DIR, PROFILE_FILE)
  const gate = gates(defaultPath)
  return { gate, status: { model: loaded.ok, profile: gate.hasProfile() }, gateFor: (profile) => gates(profile ?? defaultPath) }
}

/**
 * Round 7: the speech detector over models/vad/ (null without the file) and UTLE_CAPTURE (null
 * unless set). Loaded where the decoders live: the worker, or the server thread.
 */
export function openDecoderExtras(root: string, env: NodeJS.ProcessEnv = process.env): DecoderExtras {
  const vad = loadVad(root)
  return { vad: vad.ok ? vad.create : null, capture: captureFromEnv(env) }
}

/** One message type of ToWorker. */
type ToWorkerOf<K extends ToWorker['type']> = Extract<ToWorker, { type: K }>

/** The worker's side of its streams (round 13: split by message, so no handler is the whole switch). */
interface Served {
  port: NonNullable<typeof parentPort>
  streams: Map<number, Decoder>
  open(profile?: string): Decoder
}

const reply = (w: Served, body: FromWorker): void => w.port.postMessage(body)
const failedReply = (id: number, seq: number, error: unknown): FromWorker => ({ type: 'failed', id, seq, message: String(error) })

function workerAccept(w: Served, message: ToWorkerOf<'accept'>): void {
  const decoder = w.streams.get(message.id)
  if (!decoder) return
  try {
    const result = decoder.accept(message.samples)
    if (result instanceof Promise) {
      result.then(
        (value) => reply(w, { type: 'result', id: message.id, seq: message.seq, result: value }),
        (error: unknown) => reply(w, failedReply(message.id, message.seq, error)),
      )
    } else reply(w, { type: 'result', id: message.id, seq: message.seq, result })
  } catch (error) {
    reply(w, failedReply(message.id, message.seq, error))
  }
}

function workerJudge(w: Served, message: ToWorkerOf<'judge'>): void {
  const decoder = w.streams.get(message.id)
  if (!decoder) {
    reply(w, { type: 'judged', id: message.id, seq: message.seq, judgement: null })
    return
  }
  try {
    Promise.resolve(decoder.judge?.() ?? null).then(
      (judgement) => reply(w, { type: 'judged', id: message.id, seq: message.seq, judgement }),
      (error: unknown) => reply(w, failedReply(message.id, message.seq, error)),
    )
  } catch (error) {
    reply(w, failedReply(message.id, message.seq, error))
  }
}

function workerVerify(w: Served, message: ToWorkerOf<'verify'>): void {
  const decoder = w.streams.get(message.id)
  if (!decoder?.verify) {
    reply(w, { type: 'verified', id: message.id, seq: message.seq, verification: { judgement: null, reason: 'verification_error', profileVersion: '' } })
    return
  }
  try {
    Promise.resolve(decoder.verify()).then(
      (verification) => reply(w, { type: 'verified', id: message.id, seq: message.seq, verification }),
      (error: unknown) => reply(w, failedReply(message.id, message.seq, error)),
    )
  } catch (error) {
    reply(w, failedReply(message.id, message.seq, error))
  }
}

function workerVersion(w: Served, message: ToWorkerOf<'version'>): void {
  const decoder = w.streams.get(message.id)
  let version = ''
  try {
    const v = decoder?.profileVersion?.()
    version = typeof v === 'string' ? v : ''
  } catch {
    version = ''
  }
  reply(w, { type: 'versioned', id: message.id, seq: message.seq, version })
}

function workerEnrol(w: Served, message: ToWorkerOf<'enrol'>): void {
  const done = (ok: boolean): void => reply(w, { type: 'enrolled', id: message.id, seq: message.seq, ok })
  const learning = w.streams.get(message.id)?.enrol?.(message.seconds)
  if (!learning) done(false)
  else learning.then(done, () => done(false))
}

function workerScript(w: Served, message: ToWorkerOf<'enrolScript'>): void {
  const done = (result: ScriptResult): void => reply(w, { type: 'scripted', id: message.id, seq: message.seq, result })
  const learning = w.streams.get(message.id)?.enrolScript?.(message.phrases, (count, problem) => reply(w, { type: 'enrolPhrase', id: message.id, seq: message.seq, count, ...(problem === undefined ? {} : { problem }) }))
  if (!learning) done({ ok: false, phrases: 0, seconds: 0 })
  else learning.then(done, () => done({ ok: false, phrases: 0, seconds: 0 }))
}

function workerSpeaker(w: Served, message: ToWorkerOf<'speaker'>): void {
  const decoder = w.streams.get(message.id)
  const spoke = (body: { readiness?: SpeakerReadiness; test?: SpeakerTest; deleted?: boolean }): void => reply(w, { type: 'spoke', id: message.id, seq: message.seq, ...body })
  try {
    if (message.op === 'readiness') void Promise.resolve(decoder?.readiness?.() ?? NO_GATE_READINESS).then((readiness) => spoke({ readiness }), () => spoke({ readiness: NO_GATE_READINESS }))
    else if (message.op === 'test') void Promise.resolve(decoder?.test?.() ?? { result: 'unavailable' as const }).then((test) => spoke({ test }), () => spoke({ test: { result: 'unavailable' } }))
    else void Promise.resolve(decoder?.deleteProfile?.() ?? false).then((deleted) => spoke({ deleted }), () => spoke({ deleted: false }))
  } catch {
    spoke(message.op === 'readiness' ? { readiness: NO_GATE_READINESS } : message.op === 'test' ? { test: { result: 'unavailable' } } : { deleted: false })
  }
}

function workerCapture(w: Served, message: ToWorkerOf<'capture'>): void {
  try {
    void w.streams.get(message.id)?.capture?.(message.text, message.judgement)
  } catch {
    // Calibration only.
  }
}

/** One message from the main thread. */
function onToWorker(w: Served, message: ToWorker): void {
  switch (message.type) {
    case 'open':
      w.streams.set(message.id, w.open(message.profile))
      return
    case 'accept':
      workerAccept(w, message)
      return
    case 'reset':
      w.streams.get(message.id)?.reset()
      return
    case 'endpoint':
      w.streams.get(message.id)?.endpointMode?.(message.mode)
      return
    case 'close':
      w.streams.get(message.id)?.close()
      w.streams.delete(message.id)
      return
    case 'judge':
      workerJudge(w, message)
      return
    case 'verify':
      workerVerify(w, message)
      return
    case 'version':
      workerVersion(w, message)
      return
    case 'enrol':
      workerEnrol(w, message)
      return
    case 'enrolScript':
      workerScript(w, message)
      return
    case 'enrolFinish':
      w.streams.get(message.id)?.enrolFinish?.()
      return
    case 'speaker':
      workerSpeaker(w, message)
      return
    case 'capture':
      workerCapture(w, message)
      return
  }
}

/** The worker's side: one shared recogniser and speaker gate, one stream per session id. */
function serve(port: NonNullable<typeof parentPort>, recognizer: OnlineRecognizerLike<OnlineStreamLike>, gateFor: (profile?: string) => SpeakerGate, extras: DecoderExtras): void {
  const w: Served = { port, streams: new Map(), open: (profile) => decoderInThread(recognizer, gateFor(profile), extras) }
  port.on('message', (message: ToWorker) => onToWorker(w, message))
}

if (!isMainThread && parentPort) {
  const data = workerData as WorkerData
  const loaded = loadModel(data.root)
  if (loaded.ok) {
    const speaker = openSpeakerGate(data.root)
    const extras = openDecoderExtras(data.root)
    serve(parentPort, loaded.recognizer, speaker.gateFor, extras)
    parentPort.postMessage({ type: 'loaded', ms: loaded.ms, speaker: speaker.status, vad: extras.vad != null } satisfies FromWorker)
  } else {
    parentPort.postMessage({ type: 'unavailable', reason: loaded.reason } satisfies FromWorker)
  }
}

/** Decoders over a recogniser (and a speaker gate, round 4; the speech detector and capture, round 7) on this thread. */
export function hostInThread(recognizer: OnlineRecognizerLike, ms: number, speaker: { status: SpeakerStatus; gateFor(profile?: string): SpeakerGate } | null = null, extras: DecoderExtras = {}): DecoderHost {
  return {
    where: 'thread',
    ms,
    speaker: speaker?.status ?? { model: false, profile: false },
    vad: extras.vad != null,
    open: (profile) => decoderInThread(recognizer, speaker?.gateFor(profile) ?? null, extras),
    onExit() {
      // It lives as long as the process.
    },
  }
}

type Spoke = { readiness?: SpeakerReadiness; test?: SpeakerTest; deleted?: boolean }

/** The main thread's open requests to the worker, by `${id}:${seq}` (round 13: one object, so the host's seams are functions). */
interface Waiters {
  pending: Map<string, { resolve(result: DecodeResult): void; reject(error: Error): void }>
  judging: Map<string, { resolve(judgement: Judgement | null): void; reject(error: Error): void }>
  verifying: Map<string, { resolve(verification: SpeakerVerification): void; reject(error: Error): void }>
  versioning: Map<string, (version: string) => void>
  enrolling: Map<string, (ok: boolean) => void>
  scripting: Map<string, { resolve(result: ScriptResult): void; onPhrase(count: number, problem?: PhraseProblem): void }>
  speaking: Map<string, (body: Spoke) => void>
}

const key = (id: number, seq: number): string => `${id}:${seq}`

const createWaiters = (): Waiters => ({ pending: new Map(), judging: new Map(), verifying: new Map(), versioning: new Map(), enrolling: new Map(), scripting: new Map(), speaking: new Map() })

/** One stream on the worker, as a Decoder: each request gets the next seq and waits for its answer. */
function workerDecoder(worker: Worker, waiters: Waiters, id: number, profile?: string): Decoder {
  let seq = 0
  const next = (): number => {
    seq += 1
    return seq
  }
  /** Round 10 (31.7): one speaker request to the worker and its answer. */
  const ask = (op: SpeakerOp): Promise<Spoke> => {
    const mine = next()
    return new Promise((resolveSpoke) => {
      waiters.speaking.set(key(id, mine), resolveSpoke)
      worker.postMessage({ type: 'speaker', id, seq: mine, op } satisfies ToWorker)
    })
  }
  const post = (message: ToWorker): void => worker.postMessage(message)
  post(profile === undefined ? { type: 'open', id } : { type: 'open', id, profile })
  return {
    accept(samples) {
      const mine = next()
      return new Promise<DecodeResult>((resolveResult, reject) => {
        waiters.pending.set(key(id, mine), { resolve: resolveResult, reject })
        // The session hands over its copy of the frame, so the buffer moves threads instead of being copied.
        const buffer = samples.buffer
        worker.postMessage({ type: 'accept', id, seq: mine, samples } satisfies ToWorker, buffer instanceof ArrayBuffer ? [buffer] : [])
      })
    },
    reset: () => post({ type: 'reset', id }),
    endpointMode: (mode) => post({ type: 'endpoint', id, mode }),
    close: () => post({ type: 'close', id }),
    judge() {
      const mine = next()
      return new Promise<Judgement | null>((resolveJudgement, reject) => {
        waiters.judging.set(key(id, mine), { resolve: resolveJudgement, reject })
        post({ type: 'judge', id, seq: mine })
      })
    },
    verify() {
      const mine = next()
      return new Promise<SpeakerVerification>((resolveVerification, reject) => {
        waiters.verifying.set(key(id, mine), { resolve: resolveVerification, reject })
        post({ type: 'verify', id, seq: mine })
      })
    },
    profileVersion() {
      const mine = next()
      return new Promise<string>((resolveVersion) => {
        waiters.versioning.set(key(id, mine), resolveVersion)
        post({ type: 'version', id, seq: mine })
      })
    },
    enrol(seconds) {
      const mine = next()
      return new Promise<boolean>((resolveEnrolment) => {
        waiters.enrolling.set(key(id, mine), resolveEnrolment)
        post({ type: 'enrol', id, seq: mine, seconds })
      })
    },
    enrolScript(phrases, onPhrase) {
      const mine = next()
      return new Promise<ScriptResult>((resolveScript) => {
        waiters.scripting.set(key(id, mine), { resolve: resolveScript, onPhrase })
        post({ type: 'enrolScript', id, seq: mine, phrases })
      })
    },
    enrolFinish: () => post({ type: 'enrolFinish', id }),
    capture: (text, judgement) => post({ type: 'capture', id, text, judgement }),
    readiness: () => ask('readiness').then((body) => body.readiness ?? NO_GATE_READINESS),
    test: () => ask('test').then((body) => body.test ?? { result: 'unavailable' }),
    deleteProfile: () => ask('delete').then((body) => body.deleted === true),
  }
}

/** An answer from the worker to a request of a stream. */
function settleFromWorker(waiters: Waiters, message: Exclude<FromWorker, { type: 'loaded' | 'unavailable' }>): void {
  const k = key(message.id, message.seq)
  switch (message.type) {
    case 'result':
      waiters.pending.get(k)?.resolve(message.result)
      waiters.pending.delete(k)
      return
    case 'failed':
      waiters.pending.get(k)?.reject(new Error(message.message))
      waiters.pending.delete(k)
      waiters.judging.get(k)?.reject(new Error(message.message))
      waiters.judging.delete(k)
      waiters.verifying.get(k)?.reject(new Error(message.message))
      waiters.verifying.delete(k)
      return
    case 'verified':
      waiters.verifying.get(k)?.resolve(message.verification)
      waiters.verifying.delete(k)
      return
    case 'versioned':
      waiters.versioning.get(k)?.(message.version)
      waiters.versioning.delete(k)
      return
    case 'judged':
      waiters.judging.get(k)?.resolve(message.judgement)
      waiters.judging.delete(k)
      return
    case 'enrolled':
      waiters.enrolling.get(k)?.(message.ok)
      waiters.enrolling.delete(k)
      return
    case 'enrolPhrase':
      waiters.scripting.get(k)?.onPhrase(message.count, message.problem)
      return
    case 'spoke':
      waiters.speaking.get(k)?.(message)
      waiters.speaking.delete(k)
      return
    case 'scripted':
      waiters.scripting.get(k)?.resolve(message.result)
      waiters.scripting.delete(k)
      return
  }
}

/** The worker exited: every open request is answered (rejected, or its safe answer). */
function failAll(waiters: Waiters, code: number): void {
  for (const entry of waiters.pending.values()) entry.reject(new Error(`decode worker exited with ${code}`))
  waiters.pending.clear()
  for (const entry of waiters.judging.values()) entry.reject(new Error(`decode worker exited with ${code}`))
  waiters.judging.clear()
  for (const entry of waiters.verifying.values()) entry.reject(new Error(`decode worker exited with ${code}`))
  waiters.verifying.clear()
  for (const entry of waiters.versioning.values()) entry('')
  waiters.versioning.clear()
  for (const entry of waiters.enrolling.values()) entry(false)
  waiters.enrolling.clear()
  for (const entry of waiters.scripting.values()) entry.resolve({ ok: false, phrases: 0, seconds: 0 })
  waiters.scripting.clear()
  for (const entry of waiters.speaking.values()) entry({})
  waiters.speaking.clear()
}

/**
 * Starts the decode worker and resolves once its model is loaded. Resolves ok: false when the
 * worker cannot start (an older Node that does not run .ts, or the file missing) with reason
 * 'load_failed', or with the worker's own reason when the model or the addon is missing there.
 */
export function startWorkerHost(root: string, entry: string): Promise<HostStart> {
  return new Promise((resolve) => {
    let worker: Worker
    try {
      worker = new Worker(entry, { workerData: { root } satisfies WorkerData })
    } catch {
      resolve({ ok: false, reason: 'load_failed' })
      return
    }
    const waiters = createWaiters()
    const exitListeners: Array<(code: number) => void> = []
    let started = false
    let nextId = 1
    /** The start is decided once: loaded, unavailable, an error, an exit or the timeout. */
    const settle = (start: HostStart, stop: boolean): void => {
      if (started) return
      started = true
      clearTimeout(timer)
      if (stop) void worker.terminate()
      resolve(start)
    }
    const timer = setTimeout(() => settle({ ok: false, reason: 'load_failed' }, true), WORKER_LOAD_TIMEOUT_MS)

    const host: DecoderHost = {
      where: 'worker',
      ms: 0,
      speaker: { model: false, profile: false },
      vad: false,
      open(profile) {
        const id = nextId
        nextId += 1
        return workerDecoder(worker, waiters, id, profile)
      },
      onExit(listener) {
        exitListeners.push(listener)
      },
    }

    worker.on('message', (message: FromWorker) => {
      if (message.type === 'loaded') {
        if (started) return
        host.ms = message.ms
        host.speaker = message.speaker
        host.vad = message.vad
        settle({ ok: true, host }, false)
      } else if (message.type === 'unavailable') settle({ ok: false, reason: message.reason }, true)
      else settleFromWorker(waiters, message)
    })
    worker.on('error', (error: Error) => {
      console.warn(`[asr] decode worker error: ${error.message}`)
      settle({ ok: false, reason: 'load_failed' }, false)
    })
    worker.on('exit', (code: number) => {
      clearTimeout(timer)
      failAll(waiters, code)
      if (!started) {
        settle({ ok: false, reason: 'load_failed' }, false)
        return
      }
      for (const listener of exitListeners) listener(code)
    })
  })
}
