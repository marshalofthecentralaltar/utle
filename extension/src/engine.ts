// The in-page engine (docs/ARCHITECTURE.md 21.2, 21.3): one recogniser and one InpageSession for
// the whole browser. No chrome.* here: the offscreen document wires it to the service worker, and
// the unit test wires it to fakes.
//
// Round 13 (MACHINES): this file is the shell. What the engine keeps between callbacks and what each
// callback means is the pure machine in engine/machine.ts; the shell owns the recogniser, the timers,
// the queue, the live preview and the page, turns every callback into an event, and runs the
// machine's effects in order. One utterance's turn is engine/job.ts; the model's goals engine/goals.ts.

import type { BoxState, BrowserCommand, BrowserResult } from '../../src/browser/protocol.ts'
import type { AddresseeRequest, AddresseeVerdict } from '../../src/core/addressee.ts'
import type { InpageStep } from '../../src/core/inpage.ts'
import { inDocument } from '../../src/core/documentMode.ts'
import { placeByNoun } from '../../src/core/places.ts'
import { STRINGS } from '../../src/core/strings.ts'
import type { Strings } from '../../src/core/strings.ts'
import { verifiedOwner } from '../../src/speech/asrProtocol.ts'
import type { Recognizer } from '../../src/speech/recognizer.ts'
import { speak as synthSpeak } from '../../src/speech/synth.ts'
import { ASK_TIMEOUT_MS, COMMAND_TIMEOUT_MS, GOAL_CHARS, NO_BOX, TITLE_CHARS, URL_CHARS, UTTERANCE_CHARS } from './engine/constants.ts'
import { bargeOf } from './engine/goalMachine.ts'
import { handleJob } from './engine/job.ts'
import { createEngineState, endpointMode, probe, step, wakeOf, windowOpen } from './engine/machine.ts'
import type { CheckEffect, Effect, EngineEvent, EngineState, Now, TimerName } from './engine/machine.ts'
import type { AskFailure, Engine, EngineDeps, EngineHandlers, Job, Live, Shared, Shell, Work } from './engine/types.ts'
import { createWork } from './engine/work.ts'

export { ASK_TIMEOUT_CAREFUL_MS, ASK_TIMEOUT_MS, BUSY_FROM_S, CAREFUL_WORDS, COMMAND_TIMEOUT_MS, ENROL_TIMEOUT_FACTOR, INTENT_LOOP_BUDGET_MS, JOB_WATCHDOG_MS, LAG_SHOWN_MS, LONG_COMMAND_WORDS, LONG_UTTERANCE_WORDS, MAX_STEP_FAILURES, PLACE_ASK_MS, SEND_PROBE_BOX, SETTLE_MS, STALE_MS, askTimeoutMs } from './engine/constants.ts'
export type { AskFailure, Engine, EngineDeps, EngineHandlers, InpageLogic } from './engine/types.ts'

class EngineShell implements Shell {
  readonly deps: EngineDeps
  readonly st: Shared
  readonly inpageText: Strings['inpage']
  readonly wakeText: Strings['wake']
  readonly work: Work
  state: EngineState
  /** Round 10 (33.4): the line the strip shows now, so the end of a timed scroll never writes over a newer one. */
  private shownLine = ''
  queue: Promise<void> = Promise.resolve()
  /** The addressee checks in order: a final waits for the one before it. */
  checks: Promise<void> = Promise.resolve()
  live: Live | null = null
  /** Live utterances the machine detached, until a job, a take-back or the entry flow takes them. */
  private held = new Map<number, Live | null>()
  /** The early check's answer (round 10 prompt 6), under the machine's id. */
  private early: { id: number; verdict: Promise<AddresseeVerdict | null> } | null = null
  private timers = new Map<TimerName, ReturnType<typeof setTimeout>>()
  recognizer: Recognizer | null = null

  constructor(given: EngineDeps) {
    this.deps = {
      ...given,
      publish: (patch) => {
        if (patch.line !== undefined) this.shownLine = patch.line
        given.publish(patch)
      },
    }
    const deps = this.deps
    this.inpageText = STRINGS[deps.lang].inpage
    this.wakeText = STRINGS[deps.lang].wake
    this.st = { session: deps.logic.initialInpage(deps.lang), recent: [], readBack: false, lastDone: [], places: [], placeAsk: null }
    const wake = wakeOf(deps.wakeWord)
    this.state = createEngineState({
      lang: deps.lang,
      logic: deps.logic,
      wake,
      ...(deps.wakeWord === undefined ? {} : { wakeWord: deps.wakeWord }),
      onlyOwner: deps.onlyOwner === true,
      addressee: wake === null && deps.addressee !== undefined,
      hosted: deps.hosted === true,
      uploads: deps.uploads === true,
    })
    this.work = createWork({ deps, st: this.st, say: (line) => this.say(line), inpageText: this.inpageText, onWorkChange: () => this.dispatch({ kind: 'workChanged', jobs: this.work.jobs.size }) })
  }

  // ---------- the machine ----------

  now(): Now {
    return { session: this.st.session, reading: this.deps.reading?.() === true }
  }

  dispatch(event: EngineEvent): void {
    const r = step(this.state, event, Date.now())
    this.state = r.state
    for (const effect of r.effects) this.exec(effect)
  }

  private exec(e: Effect): void {
    switch (e.kind) {
      case 'publish':
        return this.deps.publish(e.patch)
      case 'run':
        return void this.runSafe(e.command)
      case 'startTimer':
        return this.setTimer(e.name, e.ms)
      case 'cancelTimer':
        return this.clearTimer(e.name)
      case 'recognizerStart':
        return this.recognizer?.start()
      case 'recognizerStop':
        return this.recognizer?.stop()
      case 'recognizerEnrol':
        return this.recognizer?.enrol?.(e.seconds)
      case 'endpoint':
        return this.recognizer?.setEndpointMode?.(e.mode)
      case 'micBlocked':
        return this.deps.micBlocked()
      case 'dropLive':
        return this.dropLive()
      case 'preview':
        return this.preview(e.partial, e.paused)
      case 'detach':
        this.held.set(e.id, this.detachLive())
        return
      case 'takeBack':
        return this.takeBackQueued(this.release(e.id))
      case 'entry':
        if (e.id !== null) this.release(e.id)
        return this.toEntry(e.utterance)
      case 'job':
        return this.startJob(e)
      case 'cancelJobs':
        return this.cancelJobs()
      case 'check':
        return this.check(e)
      case 'earlyCheck':
        this.early = { id: e.id, verdict: this.verdictOf(e.words, e.before).catch(() => null) }
        return
    }
  }

  private setTimer(name: TimerName, ms: number): void {
    this.clearTimer(name)
    this.timers.set(
      name,
      setTimeout(() => {
        this.timers.delete(name)
        this.dispatch({ kind: 'timeout', name, shownLine: this.shownLine, now: this.now() })
      }, ms),
    )
  }

  private clearTimer(name: TimerName): void {
    const timer = this.timers.get(name)
    if (timer !== undefined) clearTimeout(timer)
    this.timers.delete(name)
  }

  // ---------- what the job pipeline calls (Shell) ----------

  modelOff(): boolean {
    return this.state.modelOff
  }

  /** Publishes a line about an utterance. */
  say(line: string): void {
    this.deps.publish({ line, resting: this.st.session.asleep })
  }

  setModelOff(off: boolean): void {
    this.dispatch({ kind: 'modelAnswered', off })
  }

  scrollRan(command: BrowserCommand | undefined, result: BrowserResult, line: string): void {
    this.dispatch({ kind: 'scrollRan', ...(command === undefined ? {} : { command }), ok: result.ok, line })
  }

  wakeDictation(job: Job, box: BoxState, rules: InpageStep): void {
    this.dispatch({ kind: 'dictation', send: job.send, box, setsText: rules.commands.some((c) => c.kind === 'setText') })
  }

  /** The model's place, resolved here; a noun no longer set opens nothing. */
  placeStep(noun: string): InpageStep {
    const place = placeByNoun(this.st.places, noun)
    return place === undefined ? { session: this.st.session, commands: [], line: this.wakeText.missing } : { session: this.st.session, commands: [{ kind: 'goTo', url: place.url }], line: this.wakeText.opening(place.label) }
  }

  speakAloud(text: string): void {
    const lang = this.deps.lang === 'et' ? 'et-EE' : 'en-US'
    const read = this.deps.speak ?? synthSpeak
    try {
      read(text, lang, () => undefined)
    } catch {
      // Speech synthesis missing or refused: the strip line already says what was meant.
    }
  }

  /** One page command, never longer than COMMAND_TIMEOUT_MS (round 5): a page that never answers must not hold the engine. */
  async runSafe(command: BrowserCommand): Promise<BrowserResult> {
    let timer: ReturnType<typeof setTimeout> | null = null
    const timedOut = new Promise<BrowserResult>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, code: 'failed', message: 'timed_out' }), COMMAND_TIMEOUT_MS)
    })
    try {
      return await Promise.race([this.deps.run(command), timedOut])
    } catch (error) {
      return { ok: false, code: 'failed', message: error instanceof Error ? error.message : String(error) }
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  async readBox(): Promise<BoxState> {
    const read = await this.runSafe({ kind: 'readBox' })
    const box = read.ok && read.box ? read.box : NO_BOX
    this.dispatch({ kind: 'boxRead', armed: box.armed })
    return box
  }

  /** Ends u's typing, waits for the setText in flight, and puts the base back if a preview is in the box. */
  async takeBack(u: Live): Promise<void> {
    u.over = true
    await u.ready
    if (u.typing !== null) await u.typing
    const base = u.base
    if (base !== null && base.present && u.inBox !== null && u.inBox !== base.text) {
      u.inBox = base.text
      await this.runSafe({ kind: 'setText', text: base.text })
    }
  }

  // ---------- the live preview ----------

  /** What this utterance wants in the box now, or null to leave the box alone. */
  private wanted(u: Live): string | null {
    const base = u.base
    if (base === null || !base.present) return null
    const preview = this.deps.logic.inpagePreview(inDocument(base) ? { ...this.st.session, paused: u.paused === true } : this.st.session, u.partial, base)
    if (preview !== null) return preview
    // The words may be a command now: take back a preview already typed.
    return u.inBox !== null ? base.text : null
  }

  /** Types the newest wanted text, one setText at a time, skipping partials that came in between. */
  private type(u: Live): void {
    if (u.typing !== null) return
    u.typing = (async () => {
      await u.ready
      for (;;) {
        if (u.over) break
        const want = this.wanted(u)
        if (want === null || want === u.inBox) break
        u.inBox = want
        await this.runSafe({ kind: 'setText', text: want })
      }
      u.typing = null
    })()
  }

  /** A partial: the utterance in progress (its base read once, after every earlier utterance's commands) types its preview. */
  private preview(partial: string, paused: boolean): void {
    let u = this.live
    if (u === null) {
      const begun: Live = { base: null, ready: Promise.resolve(), partial: '', inBox: null, typing: null, over: false, paused }
      begun.ready = this.queue.then(async () => {
        begun.base = await this.readBox()
      })
      this.queue = begun.ready
      u = begun
    }
    this.live = u
    u.partial = partial
    this.type(u)
  }

  /** The utterance in progress ends with no final: its preview goes, when it typed one. */
  dropLive(): void {
    const u = this.live
    this.live = null
    if (u === null) return
    u.over = true
    this.queue = this.queue.then(() => this.takeBack(u))
  }

  /** The utterance being spoken ends: its preview is handed to whoever takes the final. */
  private detachLive(): Live | null {
    const u = this.live
    this.live = null
    if (u !== null) u.over = true
    return u
  }

  private release(id: number): Live | null {
    const u = this.held.get(id) ?? null
    this.held.delete(id)
    return u
  }

  private takeBackQueued(u: Live | null): void {
    if (u !== null) this.queue = this.queue.then(() => this.takeBack(u))
  }

  // ---------- jobs ----------

  /** One utterance for the entry flow, in turn. A page that does not answer (not in front) ends entry mode. */
  private toEntry(utterance: string): void {
    this.queue = this.queue
      .then(async () => {
        const result = await this.runSafe({ kind: 'savedEntry', utterance })
        if (!result.ok) this.dispatch({ kind: 'entryGone', now: this.now() })
      })
      .catch(() => undefined)
  }

  private startJob(e: Extract<Effect, { kind: 'job' }>): void {
    const u = this.release(e.id)
    const job = this.work.newJob(e.utterance, e.send)
    job.paused = u?.paused ?? e.paused
    if (e.continues === undefined) this.interrupt(job)
    else {
      job.continued = true
      job.chain = { original: e.continues.slice(0, 1000), completed: [], goal: e.utterance.slice(0, GOAL_CHARS), remaining: [] }
    }
    // A step that throws must not stop every utterance after it: the queue stays a resolved promise.
    this.queue = this.queue.then(() => handleJob(this, job, u)).catch(() => undefined)
  }

  /** Barge-in (round 3): a new utterance interrupts or cancels every earlier job (goalMachine.ts bargeOf). */
  private interrupt(newcomer: Job): void {
    for (const job of this.work.jobs) {
      if (job === newcomer) continue
      const barge = bargeOf({ ...job, chained: job.chain !== null, begun: job.started !== null || job.controller !== null }, newcomer)
      if (barge === 'skip') continue
      job.interrupted = true
      if (barge === 'cancel') {
        job.cancelled = true
        job.controller?.abort()
      }
    }
  }

  /** Round 5: "katkesta": every job is given up, the queued ones do nothing at all, the live preview is taken back. */
  private cancelJobs(): void {
    for (const job of this.work.jobs) {
      job.dropped = true
      this.work.giveUp(job)
    }
    this.dropLive()
    this.work.showChain(null)
    this.work.resetThinking()
    this.work.busyCheck()
  }

  // ---------- the addressee check (32.3) ----------

  private check(e: CheckEffect): void {
    const asked = e.early !== null && this.early?.id === e.early ? this.early.verdict : null
    this.checks = this.checks
      .then(async () => {
        // Review 1: the verdict before this one has settled here, not when these words arrived.
        const prior = this.state.checks.lastIgnored
        const verdict = e.epoch === this.state.checks.epoch ? await (asked ?? this.verdictOf(e.words, e.before)) : 'ignore'
        this.dispatch({ kind: 'speakerVerdict', check: e, verdict, prior, now: this.now() })
      })
      .catch(() => undefined)
  }

  /** The page in front, in short. */
  private async pageNow(): Promise<AddresseeRequest['page']> {
    const read = await this.runSafe({ kind: 'readPage' })
    const page = read.ok ? read.page : undefined
    return { url: (page?.url ?? '').slice(0, URL_CHARS), title: (page?.title ?? '').slice(0, TITLE_CHARS), box: { present: page?.box.present === true, armed: page?.box.armed === true } }
  }

  /** The verdict, or null when the check gave none (it then goes on as before: the rules and the model still judge). */
  private async verdictOf(utterance: string, before: string[]): Promise<AddresseeVerdict | null> {
    // A rule knows it (a command, a send, the cancel): it was said to Ütle.
    if (probe(this.deps.logic, this.st.session, utterance)?.ask !== true) return 'command'
    const check = this.deps.addressee
    if (check === undefined) return null
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), ASK_TIMEOUT_MS)
    try {
      const request: AddresseeRequest = { lang: this.deps.lang, utterance: utterance.slice(0, UTTERANCE_CHARS), finals: before, page: await this.pageNow(), readBack: this.st.readBack }
      const answer = await check(request, controller.signal).catch((): AskFailure => ({ error: 'unreachable' }))
      return 'error' in answer ? null : answer.verdict
    } finally {
      clearTimeout(timer)
    }
  }

  // ---------- the recogniser ----------

  /** The handlers the recogniser calls: each one an event for the machine. */
  handlers(): EngineHandlers {
    const handlers: EngineHandlers = {
      onUtterance: (text, decision) => this.dispatch({ kind: 'final', text, owner: verifiedOwner(decision), now: this.now() }),
      onUtteranceContinued: (text, added, decision) => this.dispatch({ kind: 'continued', text, added, owner: verifiedOwner(decision), now: this.now() }),
      onInterim: (text) => this.dispatch({ kind: 'partial', text, now: this.now() }),
      onError: () => this.dispatch({ kind: 'micBlocked' }),
      onNotice: () => undefined,
      onForeign: (reason) => this.dispatch({ kind: 'foreign', ...(reason === undefined ? {} : { reason }) }),
      onEnrolled: () => this.dispatch({ kind: 'enrolled' }),
      onConnection: (state) => this.dispatch({ kind: 'socket', state }),
      onLag: (ms) => this.dispatch({ kind: 'lag', ms }),
    }
    // The early ask exists where it did before: in always-on mode with a check, and behind only the owner.
    const config = this.state.config
    if (config.addressee || config.onlyOwner) handlers.onStable = (text, decision) => this.dispatch({ kind: 'stable', text, owner: verifiedOwner(decision), now: this.now() })
    return handlers
  }

  /** Round 6: a spelled letter for the entry flow must not wait for the hold; round 8: no quick reply while the wake window is closed. */
  isInstant(utterance: string): boolean {
    const s = this.state
    return s.entry || ((s.config.wake === null || windowOpen(s, Date.now())) && this.deps.logic.inpageInstant(this.st.session, utterance))
  }

  makeRecognizer(): void {
    this.recognizer = this.deps.recognizer(
      this.handlers(),
      (utterance) => this.isInstant(utterance),
      () => this.dispatch({ kind: 'unavailable' }),
    )
    // Round 10 (#7, 33.2): the recogniser hears every mode from now on, command until a box says otherwise.
    this.exec({ kind: 'endpoint', mode: endpointMode(this.state) })
    // Once: the strip tells him before he speaks when the server has no model.
    this.queue = this.queue.then(async () => {
      const status = await this.deps.status().catch((): 'unreachable' => 'unreachable')
      this.dispatch({ kind: 'statusKnown', status })
    })
  }

  async idle(): Promise<void> {
    for (;;) {
      const c = this.checks
      await c
      const q = this.queue
      await q
      const typing = this.live?.typing ?? null
      if (typing !== null) await typing
      if (this.work.pending.size > 0) {
        await Promise.all([...this.work.pending])
        continue
      }
      if (c === this.checks && q === this.queue && (this.live?.typing ?? null) === null) return
    }
  }
}

export function createEngine(given: EngineDeps): Engine {
  const shell = new EngineShell(given)
  shell.makeRecognizer()
  const listening = (to: 'on' | 'off' | 'toggle'): void => shell.dispatch({ kind: 'listeningChanged', to, now: shell.now() })
  return {
    toggle: () => listening('toggle'),
    start: () => listening('on'),
    stop: () => listening('off'),
    flush() {
      shell.recognizer?.flush?.()
    },
    enrol(seconds) {
      shell.dispatch({ kind: 'enrol', seconds, can: shell.recognizer?.enrol !== undefined, now: shell.now() })
    },
    get listening() {
      return shell.state.listening
    },
    setSaved(items) {
      shell.st.session = { ...shell.st.session, saved: [...items] }
    },
    setEntry(on) {
      shell.dispatch({ kind: 'entryChanged', on })
    },
    setPlaces(list) {
      shell.st.places = [...list]
    },
    idle: () => shell.idle(),
  }
}
