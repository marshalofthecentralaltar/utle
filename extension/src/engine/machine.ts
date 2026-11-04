// The engine's machine (round 13, MACHINES; docs/ARCHITECTURE.md 21.2): every state the engine
// keeps between two recogniser callbacks, and one pure step that says what happens next. The shell
// (engine.ts) owns the recogniser, the timers, the queue and the page; it turns each callback into
// an EngineEvent, calls step, keeps the state and runs the effects in order. The shape is
// src/core/listen.ts's: a typed state, a typed event, the clock passed in.
//
// The order the handlers pass is binding and is the order of step's layers: only the owner (31.4),
// then the addressee check (32.3, always-on mode) or the wake gate (29.4.1, 32.1), then the engine.

import type { BoxState, BrowserCommand } from '../../../src/browser/protocol.ts'
import { recentFinals } from '../../../src/core/addressee.ts'
import type { AddresseeVerdict } from '../../../src/core/addressee.ts'
import { documentPaused } from '../../../src/core/documentMode.ts'
import type { InpageSession, InpageStep } from '../../../src/core/inpage.ts'
import { createListen, listenActive, listenBusy, listenFinal, listenHeard, listenOff, listenOn, listenSleep, listenTick, listenWake } from '../../../src/core/listen.ts'
import type { ListenState } from '../../../src/core/listen.ts'
import { isReadStop } from '../../../src/core/reading.ts'
import { STRINGS } from '../../../src/core/strings.ts'
import type { Lang } from '../../../src/core/strings.ts'
import { createWake, wakeFind, wakeStarts, wakeWordFrom } from '../../../src/core/wake.ts'
import type { WakeState } from '../../../src/core/wake.ts'
import type { EndpointMode, SpeakerReason } from '../../../src/speech/asrProtocol.ts'
import { ENROL_TIMEOUT_FACTOR, LAG_SHOWN_MS, SEND_PROBE_BOX } from './constants.ts'
import type { InpageLogic, StripPatch } from './types.ts'

// ---------- state ----------

/** What the engine was made with; never changes. logic is src/core/inpage.ts (pure), or a test's stand-in. */
export interface EngineConfig {
  lang: Lang
  logic: InpageLogic
  /** Round 8 (29.4.1): the wake word while listenMode is wake, else null. */
  wake: WakeState | null
  wakeWord?: string
  onlyOwner: boolean
  /** Round 10 (#6, 32.3): the addressee check runs (always-on mode: a check is given and no wake word). */
  addressee: boolean
  hosted: boolean
  uploads: boolean
}

/** Round 8 and 10 (29.4.1, 32.1): the wake gate. */
export interface WakeGate {
  /** PASSIVE, ACTIVE or HARD_OFF (src/core/listen.ts). */
  listen: ListenState
  /** What the strip was last told (wakeOpen = ACTIVE), so it is told on change only. */
  shown: boolean
  /** The last final passed the gate: a continuation of it ("siis ...") passes too. */
  lastPassed: boolean
}

/** Round 10 (#6, 32.3): the addressee check's bookkeeping. */
export interface Checks {
  /** The finals heard before (after the speaker gate), oldest first: the check's context. */
  finals: string[]
  /** Finals not meant for Ütle since the last one that was. */
  ignored: number
  /** The last final was judged not for Ütle: a continuation of it is a final of its own. */
  lastIgnored: boolean
  /** Review 1: "katkesta" drops the checks still pending; each check remembers the epoch it began in. */
  epoch: number
  /** Round 10 prompt 6 (QUICK): the check asked early on the stable words; the shell holds its answer under id. */
  early: { id: number; words: string; before: string[]; epoch: number } | null
}

export interface EngineState {
  config: EngineConfig
  listening: boolean
  /** 27.3: the server refused the token. */
  badToken: boolean
  /** Round 9 (30.1): the socket failed while listening; the down line was said once and waits for the server. */
  outage: boolean
  /** Round 3: the lag is on the strip. */
  lagShown: boolean
  /** Round 4 (review): the server learns his voice; what he says is neither typed nor run. */
  enrolling: boolean
  /** Round 6 (26.5): the options page's entry flow is running; utterances go there. */
  entry: boolean
  /** The server has said it has no model. A standing state: published on change only. */
  modelOff: boolean
  /** Round 10 (#7, 33.4): a slow scroll this engine started may still run, and the line its end checks. */
  scrolling: boolean
  scrollLine: string | null
  /** Round 10 (#7, 33.2): the last box read was armed (dictation's endpoint). */
  boxArmed: boolean
  /** 29.2: when the last final was handed to a job, for the document pause window; null before the first. */
  lastFinalAt: number | null
  wake: WakeGate
  checks: Checks
  /** Ids for the utterances the shell holds (a detached preview, an early check). */
  nextId: number
}

export function createEngineState(config: EngineConfig): EngineState {
  return {
    config,
    listening: false,
    badToken: false,
    outage: false,
    lagShown: false,
    enrolling: false,
    entry: false,
    modelOff: false,
    scrolling: false,
    scrollLine: null,
    boxArmed: false,
    lastFinalAt: null,
    wake: { listen: createListen(), shown: false, lastPassed: false },
    checks: { finals: [], ignored: 0, lastIgnored: false, epoch: 0, early: null },
    nextId: 1,
  }
}

/** The session and the reading, as they are when the event happens. */
export interface Now {
  session: InpageSession
  /** 29.5: a reading aloud is in progress. */
  reading: boolean
}

// ---------- events ----------

export type TimerName = 'scroll' | 'enrol' | 'wake'
type Connection = NonNullable<StripPatch['connection']>
export type Status = 'live' | 'no_key' | 'bad_token' | 'unreachable'

/** owner on a final, a continuation and the stable words: the speaker decision verified the owner (31.4; asrProtocol verifiedOwner). */

/** What an addressee check takes once its verdict says the words were for Ütle. */
export type Take = { kind: 'final'; words: string } | { kind: 'continued'; text: string; added: string }

export type EngineEvent =
  | { kind: 'partial'; text: string; now: Now }
  | { kind: 'final'; text: string; owner: boolean; now: Now }
  | { kind: 'continued'; text: string; added: string; owner: boolean; now: Now }
  | { kind: 'stable'; text: string; owner: boolean; now: Now }
  | { kind: 'speakerVerdict'; check: CheckEffect; verdict: AddresseeVerdict | null | 'ignore'; prior: boolean; now: Now }
  | { kind: 'foreign'; reason?: SpeakerReason | number }
  | { kind: 'enrolled' }
  | { kind: 'micBlocked' }
  | { kind: 'unavailable' }
  | { kind: 'socket'; state: Connection }
  | { kind: 'lag'; ms: number }
  | { kind: 'statusKnown'; status: Status }
  | { kind: 'listeningChanged'; to: 'on' | 'off' | 'toggle'; now: Now }
  | { kind: 'enrol'; seconds: number; can: boolean; now: Now }
  | { kind: 'entryChanged'; on: boolean }
  | { kind: 'entryGone'; now: Now }
  | { kind: 'boxRead'; armed: boolean }
  | { kind: 'timeout'; name: TimerName; shownLine: string; now: Now }
  | { kind: 'scrollRan'; command?: BrowserCommand; ok: boolean; line: string }
  | { kind: 'workChanged'; jobs: number }
  | { kind: 'dictation'; send: boolean; box: BoxState; setsText: boolean }
  | { kind: 'modelAnswered'; off: boolean }

// ---------- effects ----------

/** The shell asks the addressee check (in order behind the checks before it) and steps speakerVerdict with the answer. */
export type CheckEffect = { kind: 'check'; id: number; words: string; before: string[]; epoch: number; early: number | null; take: Take }

export type Effect =
  | { kind: 'publish'; patch: StripPatch }
  /** One page command outside the queue (a stop), not awaited. */
  | { kind: 'run'; command: BrowserCommand }
  | { kind: 'startTimer'; name: TimerName; ms: number }
  | { kind: 'cancelTimer'; name: TimerName }
  | { kind: 'recognizerStart' }
  | { kind: 'recognizerStop' }
  | { kind: 'recognizerEnrol'; seconds: number }
  | { kind: 'endpoint'; mode: EndpointMode }
  | { kind: 'micBlocked' }
  /** The utterance in progress ends with no final: its preview goes, when it typed one. */
  | { kind: 'dropLive' }
  /** A partial: the live utterance (begun now, `paused` when it begins after the pause window) types its preview. */
  | { kind: 'preview'; partial: string; paused: boolean }
  /** The live utterance ends; the shell holds it under id for whoever takes the final. */
  | { kind: 'detach'; id: number }
  /** What id holds is taken back, in the queue. */
  | { kind: 'takeBack'; id: number }
  /** One utterance for the entry flow, in turn; id's hold is let go. */
  | { kind: 'entry'; utterance: string; id: number | null }
  /** A job for the words, with what id holds (round 4: a continuation carries the text it continues). */
  | { kind: 'job'; id: number; utterance: string; send: boolean; paused: boolean; continues?: string }
  /** Round 5: "katkesta": every job is given up, the live preview goes, the dots, seconds and chain line go. */
  | { kind: 'cancelJobs' }
  | CheckEffect
  /** Round 10 prompt 6: the check asked on the stable words; its answer is held under id. */
  | { kind: 'earlyCheck'; id: number; words: string; before: string[] }

export interface Stepped {
  state: EngineState
  effects: Effect[]
}

// ---------- small pure parts ----------

type Out = Effect[]

const publish = (out: Out, patch: StripPatch): void => {
  out.push({ kind: 'publish', patch })
}
/** A line about an utterance. */
const say = (out: Out, now: Now, line: string): void => publish(out, { line, resting: now.session.asleep })

/** The rules' step for an utterance against the probe box. Null when the rules throw. */
export function probe(logic: InpageLogic, session: InpageSession, utterance: string): InpageStep | null {
  try {
    return logic.inpageStep(session, utterance, SEND_PROBE_BOX)
  } catch {
    return null
  }
}
/** The rules alone say whether an utterance is a plain send, before its turn comes. */
export const isPlainSend = (s: EngineState, now: Now, utterance: string): boolean => {
  const step = probe(s.config.logic, now.session, utterance)
  return step !== null && step.commands.length === 1 && step.commands[0]?.kind === 'pressSend'
}
/** Round 5: the rules say the utterance is the global cancel ("katkesta"). */
export const isCancelAll = (s: EngineState, now: Now, utterance: string): boolean => probe(s.config.logic, now.session, utterance)?.cancel === true

/** The wake word's ACTIVE (29.4.1). */
export const windowOpen = (s: EngineState, now: number): boolean => s.config.wake !== null && listenActive(s.wake.listen, now)

/** Dictation (a box armed, or the entry flow) ends an utterance at 1.0 s of silence; a command at 0.6 s. */
export const endpointMode = (s: EngineState): EndpointMode => (s.entry || s.boxArmed ? 'dictation' : 'command')

const strip = (s: EngineState) => STRINGS[s.config.lang].strip
const wakeText = (s: EngineState) => STRINGS[s.config.lang].wake
const downLine = (s: EngineState): string => (s.badToken ? strip(s).badToken : s.config.hosted ? strip(s).serverDownHosted : strip(s).serverDownLocal)
const withWake = (s: EngineState, wake: Partial<WakeGate>): EngineState => ({ ...s, wake: { ...s.wake, ...wake } })
const withChecks = (s: EngineState, checks: Partial<Checks>): EngineState => ({ ...s, checks: { ...s.checks, ...checks } })
const newId = (s: EngineState): [EngineState, number] => [{ ...s, nextId: s.nextId + 1 }, s.nextId]

function endEnrolment(s: EngineState, out: Out): EngineState {
  out.push({ kind: 'cancelTimer', name: 'enrol' })
  return { ...s, enrolling: false }
}

// ---------- the wake gate (29.4.1, 32.1) ----------

/** Publishes ACTIVE on change, says when it ended, and sets the timer for its end (none while a task runs). */
function showWake(s: EngineState, now: number, quiet: boolean, out: Out): EngineState {
  if (s.config.wake === null) return s
  const listen = listenTick(s.wake.listen, now)
  const open = listenActive(listen, now)
  out.push({ kind: 'cancelTimer', name: 'wake' })
  if (open && !listen.busy) out.push({ kind: 'startTimer', name: 'wake', ms: listen.until - now })
  if (open === s.wake.shown) return withWake(s, { listen })
  if (quiet) publish(out, { wakeOpen: open })
  else publish(out, { wakeOpen: open, line: open ? wakeText(s).active : wakeText(s).passive(wakeWordFrom(s.config.wakeWord)) })
  return withWake(s, { listen, shown: open })
}

function gateFinal(s: EngineState, ev: { now: Now }, utterance: string, now: number, out: Out): EngineState {
  const word = s.config.wake
  // 29.5: while reading, the reading's filter comes before the gate: a stop word stops it without the wake word.
  if (!s.enrolling && whileReading(s, ev.now, utterance, out)) return s
  if (word === null || s.entry || s.enrolling) return baseFinal(s, ev.now, utterance, now, out)
  const r = listenFinal(s.wake.listen, word, utterance, now)
  s = withWake(s, { listen: r.state, lastPassed: r.utterance !== null })
  if (r.event === 'ignored') publish(out, { ignored: wakeText(s).notForMe(r.state.ignored) })
  if (r.event === 'woke') publish(out, { ignored: '' })
  // A woken command says its own line; the bare word says "Kuulan sind.".
  s = showWake(s, now, r.event === 'passed' || r.utterance !== null, out)
  if (r.utterance === null) {
    // Round 10 (32.1): PASSIVE, a toggle or a stop word: nothing of it reaches the strip, the box or the queue.
    out.push({ kind: 'dropLive' })
    return s
  }
  const closes = windowOpen(s, now) && isPlainSend(s, ev.now, r.utterance)
  s = baseFinal(s, ev.now, r.utterance, now, out)
  // The message is gone: what the room says next must not be typed.
  if (!closes) return s
  return showWake(withWake(s, { listen: listenSleep(s.wake.listen) }), now, true, out)
}

function gateContinued(s: EngineState, ev: { now: Now }, text: string, added: string, now: number, out: Out): EngineState {
  const word = s.config.wake
  if (!s.enrolling && whileReading(s, ev.now, added, out)) return s
  if (word === null || s.entry || s.enrolling) return baseContinued(s, ev.now, text, added, now, out)
  if (s.wake.lastPassed && windowOpen(s, now)) {
    const rest = wakeStarts(word, added)
    s = showWake(withWake(s, { listen: listenHeard(s.wake.listen, now) }), now, true, out)
    return baseContinued(s, ev.now, text, rest === null || rest === '' ? added : rest, now, out)
  }
  // What it continues was dropped: these words are a final of their own.
  return gateFinal(s, ev, added, now, out)
}

function gatePartial(s: EngineState, ev: { text: string; now: Now }, now: number, out: Out): EngineState {
  const word = s.config.wake
  if (ev.now.reading) return s
  if (word === null || s.entry || s.enrolling || ev.text === '') return basePartial(s, ev, now, out)
  if (windowOpen(s, now)) {
    s = showWake(withWake(s, { listen: listenHeard(s.wake.listen, now) }), now, true, out)
    return basePartial(s, ev, now, out)
  }
  // Round 10 (32.1): PASSIVE. Nothing is shown or typed, except the words after a wake word heard just now.
  const hit = wakeFind(word, ev.text, true)
  if (hit !== null && hit.after !== '') publish(out, { heard: hit.after })
  return s
}

// ---------- reading aloud (29.5) ----------

/**
 * While a reading is in progress every final is taken here: a stop word stops the reading at once,
 * outside the queue and before the rules; anything else is dropped unseen. True when a reading took it.
 */
function whileReading(s: EngineState, now: Now, utterance: string, out: Out): boolean {
  if (!now.reading) return false
  out.push({ kind: 'dropLive' })
  if (!isReadStop(utterance)) return true
  publish(out, { heard: utterance })
  const stop: BrowserCommand = { kind: 'read', what: 'stop' }
  say(out, now, STRINGS[s.config.lang].browserDoing(stop))
  out.push({ kind: 'run', command: stop })
  return true
}

// ---------- the engine's own handlers ----------

/** "katkesta": a slow scroll still running is stopped at once, then every job is given up (round 5). */
function cancelAll(s: EngineState, out: Out): EngineState {
  out.push({ kind: 'cancelTimer', name: 'scroll' })
  if (s.scrolling) out.push({ kind: 'run', command: { kind: 'scroll', direction: 'down', mode: 'stop' } })
  out.push({ kind: 'cancelJobs' })
  return { ...s, scrolling: false }
}

/** One final, with the preview held under id (round 10: the addressee check may hand it over later). */
function takeFinal(s: EngineState, now: Now, utterance: string, id: number, at: number, out: Out): EngineState {
  publish(out, { heard: utterance })
  if (s.entry) {
    out.push({ kind: 'entry', utterance, id })
    return s
  }
  // Round 5: "katkesta" drops everything at once, in the handler, and asks nobody.
  if (isCancelAll(s, now, utterance)) {
    s = cancelAll(s, out)
    out.push({ kind: 'takeBack', id })
    say(out, now, STRINGS[s.config.lang].inpage.cancelled)
    return s
  }
  const send = isPlainSend(s, now, utterance)
  out.push({ kind: 'job', id, utterance, send, paused: documentPaused(s.lastFinalAt, at) })
  return { ...s, lastFinalAt: at }
}

/** Round 4: "siis ava Karin" soon after the last utterance goes on from it: no barge-in, the next goal of its chain. */
function takeContinued(s: EngineState, text: string, added: string, id: number, at: number, out: Out): EngineState {
  publish(out, { heard: text })
  out.push({ kind: 'job', id, utterance: added, send: false, paused: documentPaused(s.lastFinalAt, at), continues: text })
  return { ...s, lastFinalAt: at }
}

function baseFinal(s: EngineState, now: Now, utterance: string, at: number, out: Out): EngineState {
  if (s.enrolling) return s
  if (whileReading(s, now, utterance, out)) return s
  if (s.entry) {
    publish(out, { heard: utterance })
    out.push({ kind: 'entry', utterance, id: null })
    return s
  }
  const [next, id] = newId(s)
  out.push({ kind: 'detach', id })
  return takeFinal(next, now, utterance, id, at, out)
}

function baseContinued(s: EngineState, now: Now, text: string, added: string, at: number, out: Out): EngineState {
  if (s.enrolling) return s
  if (whileReading(s, now, added, out)) return s
  const [next, id] = newId(s)
  out.push({ kind: 'detach', id })
  return takeContinued(next, text, added, id, at, out)
}

function basePartial(s: EngineState, ev: { text: string; now: Now }, at: number, out: Out): EngineState {
  // An empty interim keeps the last words on the strip until new speech arrives.
  if (ev.text === '' || s.enrolling) return s
  // 29.5: while reading, the partials are the reader's own voice: never shown or typed.
  if (ev.now.reading) return s
  publish(out, { heard: ev.text })
  // Round 6: while saving by voice, partials are shown, never typed.
  if (!s.listening || s.entry) return s
  out.push({ kind: 'preview', partial: ev.text, paused: documentPaused(s.lastFinalAt, at) })
  return s
}

// ---------- the addressee check of always-on mode (32.3) ----------

const judged = (s: EngineState, now: Now): boolean => !s.entry && !s.enrolling && !now.reading

/** The early check for exactly these words, the same finals before them and the same epoch. */
function earlyFor(c: Checks, words: string, before: readonly string[]): number | null {
  const e = c.early
  return e !== null && e.words === words && e.epoch === c.epoch && e.before.length === before.length && e.before.every((f, i) => f === before[i]) ? e.id : null
}

/** One final (or continuation) through the check, in order behind the checks before it. */
function judge(s: EngineState, words: string, take: Take, out: Out): EngineState {
  const [next, id] = newId(s)
  out.push({ kind: 'detach', id })
  const before = recentFinals(next.checks.finals)
  const early = earlyFor(next.checks, words, before)
  out.push({ kind: 'check', id, words, before, epoch: next.checks.epoch, early, take })
  return withChecks(next, { early: null, finals: recentFinals([...next.checks.finals, words]) })
}

/** Review 1: "katkesta" never waits behind a check (round 5: instant) and drops the pending ones. */
function cancelNow(s: EngineState, now: Now, utterance: string, at: number, out: Out): EngineState {
  s = withChecks(s, { epoch: s.checks.epoch + 1, early: null, lastIgnored: false })
  return baseFinal(s, now, utterance, at, out)
}

function checkFinal(s: EngineState, ev: { text: string; now: Now }, at: number, out: Out): EngineState {
  if (!judged(s, ev.now)) return baseFinal(s, ev.now, ev.text, at, out)
  if (isCancelAll(s, ev.now, ev.text)) return cancelNow(s, ev.now, ev.text, at, out)
  return judge(s, ev.text, { kind: 'final', words: ev.text }, out)
}

function checkContinued(s: EngineState, ev: { text: string; added: string; now: Now }, at: number, out: Out): EngineState {
  if (!judged(s, ev.now)) return baseContinued(s, ev.now, ev.text, ev.added, at, out)
  if (isCancelAll(s, ev.now, ev.added)) return cancelNow(s, ev.now, ev.added, at, out)
  return judge(s, ev.added, { kind: 'continued', text: ev.text, added: ev.added }, out)
}

function checkStable(s: EngineState, ev: { text: string; now: Now }, out: Out): EngineState {
  // Only an ask starts here: nothing is shown, typed or run before the final (32.3).
  if (!judged(s, ev.now) || ev.text.trim() === '' || isCancelAll(s, ev.now, ev.text)) return s
  const before = recentFinals(s.checks.finals)
  if (earlyFor(s.checks, ev.text, before) !== null) return s
  const [next, id] = newId(s)
  out.push({ kind: 'earlyCheck', id, words: ev.text, before })
  return withChecks(next, { early: { id, words: ev.text, before, epoch: next.checks.epoch } })
}

function speakerVerdict(s: EngineState, ev: Extract<EngineEvent, { kind: 'speakerVerdict' }>, at: number, out: Out): EngineState {
  const { check } = ev
  // Cancelled while it waited: dropped like everything else in flight, nothing counted.
  if (check.epoch !== s.checks.epoch) {
    out.push({ kind: 'takeBack', id: check.id })
    return s
  }
  if (ev.verdict === 'ignore') {
    const ignored = s.checks.ignored + 1
    out.push({ kind: 'takeBack', id: check.id })
    // The bar shows the count, never the words.
    publish(out, { heard: '', ignored: wakeText(s).notForMe(ignored) })
    return withChecks(s, { lastIgnored: true, ignored })
  }
  if (s.checks.lastIgnored || s.checks.ignored > 0) publish(out, { ignored: '' })
  s = withChecks(s, { lastIgnored: false, ignored: 0 })
  const take = check.take
  if (take.kind === 'final') return takeFinal(s, ev.now, take.words, check.id, at, out)
  // What it continues was not for Ütle: these words are judged and taken on their own.
  return ev.prior ? takeFinal(s, ev.now, take.added, check.id, at, out) : takeContinued(s, take.text, take.added, check.id, at, out)
}

// ---------- the recogniser's events, through the layers ----------

function onFinal(s: EngineState, ev: Extract<EngineEvent, { kind: 'final' }>, at: number, out: Out): EngineState {
  // Round 10 (31.4): only the owner. Outside every other wrapper.
  if (s.config.onlyOwner && !ev.owner) {
    out.push({ kind: 'dropLive' })
    return s
  }
  if (s.config.addressee) return checkFinal(s, ev, at, out)
  if (s.config.wake !== null) return gateFinal(s, ev, ev.text, at, out)
  return baseFinal(s, ev.now, ev.text, at, out)
}

function onContinued(s: EngineState, ev: Extract<EngineEvent, { kind: 'continued' }>, at: number, out: Out): EngineState {
  if (s.config.onlyOwner && !ev.owner) {
    out.push({ kind: 'dropLive' })
    return s
  }
  if (s.config.addressee) return checkContinued(s, ev, at, out)
  if (s.config.wake !== null) return gateContinued(s, ev, ev.text, ev.added, at, out)
  return baseContinued(s, ev.now, ev.text, ev.added, at, out)
}

function onPartial(s: EngineState, ev: Extract<EngineEvent, { kind: 'partial' }>, at: number, out: Out): EngineState {
  // Round 10 (31.4): unverified words: never typed into the box, never shown on the strip.
  if (s.config.onlyOwner) return s
  if (s.config.addressee) {
    if (!judged(s, ev.now)) return basePartial(s, ev, at, out)
    // Review 1: the strip shows his live words; nothing is previewed before a verdict.
    if (ev.text !== '') publish(out, { heard: ev.text })
    return s
  }
  return s.config.wake !== null ? gatePartial(s, ev, at, out) : basePartial(s, ev, at, out)
}

function onStable(s: EngineState, ev: Extract<EngineEvent, { kind: 'stable' }>, out: Out): EngineState {
  // Round 10 prompt 6 (QUICK, 32.3): an early ask only for words of a verified owner decision.
  if (s.config.onlyOwner && !ev.owner) return s
  return s.config.addressee ? checkStable(s, ev, out) : s
}

function onSocket(s: EngineState, state: Connection, out: Out): EngineState {
  // Round 9 (30.1): once per outage the down line, once when it is back "Server vastab jälle.".
  if (state === 'down') {
    if (!s.listening || s.outage) {
      publish(out, { connection: 'down' })
      return s
    }
    publish(out, { connection: 'down', problem: downLine(s) })
    return { ...s, outage: true }
  }
  if (state === 'connected' && s.outage) {
    publish(out, { connection: 'connected', problem: '', line: strip(s).serverBack })
    return { ...s, outage: false }
  }
  // A try in an outage stays red until the socket is ready.
  if (state === 'connecting' && s.outage) return s
  publish(out, { connection: state })
  return s
}

function onLag(s: EngineState, ms: number, out: Out): EngineState {
  // Round 3: how far behind the speech server is. Shown from LAG_SHOWN_MS, cleared once it is below.
  if (ms > LAG_SHOWN_MS) {
    publish(out, { lag: ms })
    return { ...s, lagShown: true }
  }
  if (!s.lagShown) return s
  publish(out, { lag: 0 })
  return { ...s, lagShown: false }
}

function onStatus(s: EngineState, status: Status, out: Out): EngineState {
  const badToken = status === 'bad_token'
  const modelOff = status === 'no_key' || badToken
  s = { ...s, badToken, modelOff }
  publish(out, { modelProblem: badToken ? strip(s).badToken : modelOff ? STRINGS[s.config.lang].inpage.modelOff : '' })
  // Round 9 (30.1): a 401 learnt after the socket failed names the token, not the server.
  if (s.outage && badToken) publish(out, { problem: downLine(s) })
  return s
}

// ---------- listening on and off, enrolment, the entry flow ----------

function start(s: EngineState, now: Now, at: number, out: Out): EngineState {
  if (s.listening) return s
  // Round 10 (#2, 32.2): in PASSIVE the room is heard all day; never a silent upload.
  if (s.config.wake !== null && (s.config.uploads || s.config.hosted)) {
    publish(out, { listening: false, problem: wakeText(s).uploadsOff })
    return s
  }
  s = { ...s, listening: true }
  if (s.config.wake !== null) s = showWake(withWake(s, { listen: listenOn(s.wake.listen, at) }), at, true, out)
  const line = s.config.wakeWord === undefined ? strip(s).sayPrompt : wakeText(s).prompt(wakeWordFrom(s.config.wakeWord))
  publish(out, { listening: true, problem: '', line, resting: now.session.asleep })
  out.push({ kind: 'recognizerStart' })
  return s
}

function stop(s: EngineState, at: number, out: Out): EngineState {
  if (!s.listening) return s
  out.push({ kind: 'recognizerStop' })
  // Stopped in the middle of an utterance: no final will come, so its preview goes.
  out.push({ kind: 'dropLive' })
  s = endEnrolment({ ...s, listening: false, outage: false }, out)
  if (s.config.wake !== null) s = showWake(withWake(s, { listen: listenOff(s.wake.listen), lastPassed: false }), at, true, out)
  // The server sends no lag of 0 once the socket is gone: the line is cleared here.
  publish(out, s.lagShown ? { listening: false, lag: 0 } : { listening: false })
  return { ...s, lagShown: false }
}

function enrol(s: EngineState, ev: Extract<EngineEvent, { kind: 'enrol' }>, at: number, out: Out): EngineState {
  if (!ev.can) return s
  if (!s.listening) s = start(s, ev.now, at, out)
  out.push({ kind: 'dropLive' })
  s = endEnrolment(s, out)
  out.push({ kind: 'startTimer', name: 'enrol', ms: ev.seconds * 1000 * ENROL_TIMEOUT_FACTOR })
  out.push({ kind: 'recognizerEnrol', seconds: ev.seconds })
  return { ...s, enrolling: true }
}

function timeout(s: EngineState, ev: Extract<EngineEvent, { kind: 'timeout' }>, at: number, out: Out): EngineState {
  if (ev.name === 'enrol') return endEnrolment(s, out)
  if (ev.name === 'wake') return showWake(s, at, false, out)
  // Round 10 (#7, 33.4): a timed scroll's end, said only if its line is still the one shown.
  if (ev.shownLine === s.scrollLine) say(out, ev.now, STRINGS[s.config.lang].inpage.scrollEnded)
  return { ...s, scrolling: false }
}

/** After a step ran: a slow scroll that started is remembered, any other scroll forgets it; a timed one ends on its time. */
function scrollRan(s: EngineState, ev: Extract<EngineEvent, { kind: 'scrollRan' }>, out: Out): EngineState {
  const command = ev.command
  if (command?.kind !== 'scroll') return s
  out.push({ kind: 'cancelTimer', name: 'scroll' })
  const scrolling = ev.ok && command.mode === 'slow'
  if (!scrolling || command.seconds === undefined) return { ...s, scrolling }
  out.push({ kind: 'startTimer', name: 'scroll', ms: command.seconds * 1000 })
  return { ...s, scrolling, scrollLine: ev.line }
}

function dictation(s: EngineState, ev: Extract<EngineEvent, { kind: 'dictation' }>, at: number, out: Out): EngineState {
  // Dictation by the rules into an armed box keeps ACTIVE (a send never does).
  if (s.config.wake === null || ev.send || !ev.box.present || !ev.box.armed || !ev.setsText) return s
  return showWake(withWake(s, { listen: listenWake(s.wake.listen, at) }), at, true, out)
}

function entryChanged(s: EngineState, on: boolean, out: Out): EngineState {
  s = { ...s, entry: on }
  out.push({ kind: 'endpoint', mode: endpointMode(s) })
  if (on) out.push({ kind: 'dropLive' })
  return s
}

function offline(s: EngineState, out: Out, patch: StripPatch): EngineState {
  s = endEnrolment({ ...s, listening: false }, out)
  publish(out, patch)
  return s
}

// ---------- the step ----------

/** One event through the machine: the next state and what the shell does, in order. */
export function step(state: EngineState, event: EngineEvent, now: number): Stepped {
  const out: Out = []
  return { state: next(state, event, now, out), effects: out }
}

function next(s: EngineState, ev: EngineEvent, at: number, out: Out): EngineState {
  switch (ev.kind) {
    case 'partial':
      return onPartial(s, ev, at, out)
    case 'final':
      return onFinal(s, ev, at, out)
    case 'continued':
      return onContinued(s, ev, at, out)
    case 'stable':
      return onStable(s, ev, out)
    case 'speakerVerdict':
      return speakerVerdict(s, ev, at, out)
    case 'foreign':
      // Round 4 (review): someone else's final was dropped; the preview its partials typed goes.
      out.push({ kind: 'dropLive' })
      // Round 10 (31.7): a short word without enough owner audio ran nothing; the strip asks for the longer form.
      if (ev.reason === 'insufficient_audio') publish(out, { line: strip(s).voiceTooShort })
      return s
    case 'enrolled':
      return endEnrolment(s, out)
    case 'micBlocked': {
      const after = offline(s, out, { listening: false, problem: strip(s).micBlocked })
      out.push({ kind: 'micBlocked' })
      return after
    }
    case 'unavailable':
      return offline(s, out, { listening: false, problem: s.badToken ? strip(s).badToken : strip(s).modelUnreachable, connection: 'down' })
    case 'socket':
      return onSocket(s, ev.state, out)
    case 'lag':
      return onLag(s, ev.ms, out)
    case 'statusKnown':
      return onStatus(s, ev.status, out)
    case 'listeningChanged':
      if (ev.to === 'on' || (ev.to === 'toggle' && !s.listening)) return start(s, ev.now, at, out)
      return stop(s, at, out)
    case 'enrol':
      return enrol(s, ev, at, out)
    case 'entryChanged':
      return entryChanged(s, ev.on, out)
    case 'entryGone':
      // A page that does not answer (not in front) ends entry mode.
      if (!s.entry) return s
      say(out, ev.now, STRINGS[s.config.lang].inpage.entryGone)
      return { ...s, entry: false }
    case 'boxRead':
      s = { ...s, boxArmed: ev.armed }
      out.push({ kind: 'endpoint', mode: endpointMode(s) })
      return s
    case 'timeout':
      return timeout(s, ev, at, out)
    case 'scrollRan':
      return scrollRan(s, ev, out)
    case 'workChanged':
      // Round 10 (32.1): a task began or ended; ACTIVE does not end mid-command.
      if (s.config.wake === null) return s
      return showWake(withWake(s, { listen: listenBusy(s.wake.listen, ev.jobs > 0, at) }), at, true, out)
    case 'dictation':
      return dictation(s, ev, at, out)
    case 'modelAnswered':
      if (ev.off === s.modelOff) return s
      publish(out, { modelProblem: ev.off ? STRINGS[s.config.lang].inpage.modelOff : '' })
      return { ...s, modelOff: ev.off }
  }
}

/** Round 8 (29.4.1): the gate's word from the deps' wake word. */
export const wakeOf = (wakeWord: string | undefined): WakeState | null => (wakeWord === undefined ? null : createWake(wakeWord))
