// The in-page engine tests: the stand-in logic, the fake browser and the setup harness (moved from extension/src/engine.test.ts, round 13)
import type { BoxState, BrowserCommand, BrowserResult, PageContext } from '../../../../src/browser/protocol.ts'
import type { IntentAnswer, IntentRequest, TabSummary } from '../../../../src/core/pageIntent.ts'
import { pageIntentFrom } from '../../../../src/core/pageIntent.ts'
import { applyIntent, initialInpage, inpageInstant, inpagePreview, inpageResult, inpageStep } from '../../../../src/core/inpage.ts'
import type { SpendRecord } from '../../../../src/core/spend.ts'
import { STRINGS } from '../../../../src/core/strings.ts'
import { SEND_PROBE_BOX, createEngine } from '../../engine.ts'
import type { AskFailure, EngineHandlers, InpageLogic } from '../../engine.ts'
import type { StripState } from '../../messages.ts'
import type { AddresseeAnswer, AddresseeRequest } from '../../../../src/core/addressee.ts'

export const logic: InpageLogic = {
  initialInpage: (lang) => ({ lang, asleep: false, hints: false, undo: [] }),
  inpageStep: (session, utterance, box) => {
    if (utterance === 'kaks') return { session, commands: [{ kind: 'setText', text: 'a' }, { kind: 'pressSend' }], line: 'kaks' }
    if (utterance === 'vaikus') return { session, commands: [], line: 'midagi' }
    if (utterance === 'saada') return { session, commands: [{ kind: 'pressSend' }], line: 'saadan' }
    // Round 5: the global cancel, and a page command the rules know (for the command timeout).
    if (utterance === 'katkesta') return { session, commands: [], line: STRINGS.et.inpage.cancelled, cancel: true }
    if (utterance === 'mine') return { session, commands: [{ kind: 'goTo', url: 'https://a.ee/' }], line: 'lähen' }
    return { session, commands: [{ kind: 'setText', text: `${box.text}${utterance}` }], line: 'kirjutan' }
  },
  inpageResult: (session, _commands, result) => ({ session, line: result.ok ? 'tehtud' : `viga: ${result.message}` }),
  inpageInstant: (_session, utterance) => utterance === 'saada',
  inpagePreview: () => null,
  applyIntent: (session, intent, page, say = '') => {
    const prefix = say === '' ? '' : `${say}: `
    switch (intent.kind) {
      case 'dictate':
        return { session, commands: [{ kind: 'setText', text: `${page.box.text}${intent.text}` }], line: `${prefix}mudel kirjutab` }
      case 'command':
        return { session, commands: [intent.command], line: `${prefix}teen` }
      case 'send':
        return { session, commands: [{ kind: 'pressSend' }], line: `${prefix}saadan` }
      case 'unclear':
        return { session, commands: [], line: intent.say || 'ei saanud aru' }
      default:
        return { session, commands: [], line: `${prefix}${intent.kind}` }
    }
  },
  pageIntentFrom,
}

/** Like the real core: dictation carries ask, so the engine consults the model. */
export const asking: InpageLogic = {
  ...logic,
  inpageStep: (session, utterance, box) => {
    const step = logic.inpageStep(session, utterance, box)
    return step.commands[0]?.kind === 'setText' && utterance !== 'kaks' ? { ...step, ask: true } : step
  },
}

/** Like the stand-in: null while the words may be "saada", else the box text, a space, the partial. */
export const previewing: InpageLogic = {
  ...logic,
  inpagePreview: (_session, partial, box) => {
    if (!box.present) return null
    if ('saada'.startsWith(partial)) return null
    return box.text === '' ? partial : `${box.text} ${partial}`
  },
}

interface Options {
  answers?: (command: BrowserCommand) => BrowserResult
  logic?: InpageLogic
  /** The box before anything is typed. */
  box?: BoxState
  /** How long the page takes to answer a setText. */
  setTextMs?: number
  /** How long the page takes to answer a goTo. */
  goToMs?: number
  /** The model's answer. Default: unreachable. signal: aborted when the engine gives the question up (round 3). */
  ask?: (request: IntentRequest, signal: AbortSignal) => Promise<IntentAnswer | AskFailure>
  /** The page's readPage answer. Default: the box, three items, no media. */
  page?: (box: BoxState) => PageContext
  tabs?: TabSummary[]
  status?: 'live' | 'no_key' | 'bad_token' | 'unreachable'
  /** Round 8 (29.4.1): wake mode with this word. */
  wakeWord?: string
  /** Round 9 (30.1): the server's address is hosted (wss://, or another host). */
  hosted?: boolean
  /** Issue #3 (B): Kuula ainult mind is on: nothing speech-driven runs without a verified owner decision. */
  onlyOwner?: boolean
  /** Round 10 (#6): the addressee check of always-on mode. Absent: no check. */
  addressee?: (request: AddresseeRequest, signal: AbortSignal) => Promise<AddresseeAnswer | AskFailure>
  /** Round 10 (#2): the recogniser sends audio off this computer (a cloud recogniser). */
  uploads?: boolean
}

export const ITEMS = [
  { id: 1, role: 'link', text: 'Avaleht' },
  { id: 2, role: 'button', text: 'Otsi' },
  { id: 3, role: 'link', text: 'Vaata hiljem' },
]

export const TABS: TabSummary[] = [
  { index: 1, title: 'YouTube', active: true },
  { index: 2, title: 'WhatsApp', active: false },
]

export const answer = (intent: IntentAnswer['intent'], say = '', done?: boolean): IntentAnswer => (done === undefined ? { intent, say } : { intent, say, done })

export const SENTENCE = 'ma jõuan homme kella kolmeks sinna kui buss õigel ajal tuleb ja keegi mind ära ei pea'

export function setup(options: Options = {}) {
  const answers = options.answers ?? (() => ({ ok: true }))
  let handlers: EngineHandlers | null = null
  let unavailable: (() => void) | null = null
  let instant: ((text: string) => boolean) | null = null
  const ran: BrowserCommand[] = []
  const state: Partial<StripState> = {}
  const heard: string[] = []
  const boxes: BoxState[] = []
  let page: BoxState = options.box ?? { present: true, text: 'x', armed: true }
  let inFlight = 0
  let maxInFlight = 0
  let blocked = 0
  let starts = 0
  const asked: IntentRequest[] = []
  const signals: AbortSignal[] = []
  const lags: number[] = []
  const thinking: boolean[] = []
  const modelProblems: string[] = []
  const chains: string[] = []
  const busy: number[] = []
  const enrols: number[] = []
  // Round 9 (30.1): every problem and line published, and every connection state.
  const problems: string[] = []
  const lines: string[] = []
  const connections: string[] = []
  const spends: SpendRecord[] = []
  const endpointModes: string[] = []
  const used = options.logic ?? logic
  const engine = createEngine({
    logic: {
      ...used,
      inpageStep: (session, utterance, box) => {
        // The engine probes the rules with SEND_PROBE_BOX to tell a plain send: not a box it read.
        if (box !== SEND_PROBE_BOX) boxes.push(box)
        return used.inpageStep(session, utterance, box)
      },
    },
    lang: 'et',
    run: async (command) => {
      ran.push(command)
      if (command.kind === 'readBox') return { ok: true, box: { ...page } }
      if (command.kind === 'readPage') {
        const told = answers(command)
        if (!told.ok) return told
        const built = options.page ? options.page({ ...page }) : { url: 'https://www.youtube.com/', title: 'YouTube', box: { ...page }, items: ITEMS, media: null, hints: false }
        return { ok: true, page: built }
      }
      if (command.kind === 'goTo' && options.goToMs) await new Promise((resolve) => setTimeout(resolve, options.goToMs))
      if (command.kind === 'setText') {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        if (options.setTextMs) await new Promise((resolve) => setTimeout(resolve, options.setTextMs))
        inFlight -= 1
        page = { present: page.present, text: command.text, armed: page.armed }
      }
      return answers(command)
    },
    publish: (patch) => {
      if (patch.heard !== undefined) heard.push(patch.heard)
      if (patch.thinking !== undefined) thinking.push(patch.thinking)
      if (patch.modelProblem !== undefined) modelProblems.push(patch.modelProblem)
      if (patch.lag !== undefined) lags.push(patch.lag)
      if (patch.chain !== undefined) chains.push(patch.chain)
      if (patch.busySeconds !== undefined) busy.push(patch.busySeconds)
      if (patch.problem !== undefined) problems.push(patch.problem)
      if (patch.line !== undefined) lines.push(patch.line)
      if (patch.connection !== undefined) connections.push(patch.connection)
      Object.assign(state, patch)
    },
    recognizer: (h, isInstant, onUnavailable) => {
      handlers = h
      instant = isInstant
      unavailable = onUnavailable
      return { supported: true, start: () => starts++, stop: () => undefined, setLang: () => undefined, enrol: (seconds) => enrols.push(seconds), setEndpointMode: (mode) => endpointModes.push(mode) }
    },
    micBlocked: () => blocked++,
    ask: (request, signal) => {
      asked.push(request)
      signals.push(signal)
      return options.ask ? options.ask(request, signal) : Promise.resolve({ error: 'unreachable' })
    },
    tabs: () => Promise.resolve(options.tabs ?? TABS),
    status: () => Promise.resolve(options.status ?? 'live'),
    ...(options.wakeWord === undefined ? {} : { wakeWord: options.wakeWord }),
    ...(options.hosted === undefined ? {} : { hosted: options.hosted }),
    ...(options.onlyOwner === undefined ? {} : { onlyOwner: options.onlyOwner }),
    ...(options.addressee === undefined ? {} : { addressee: options.addressee }),
    ...(options.uploads === undefined ? {} : { uploads: options.uploads }),
    spend: (record) => spends.push(record),
  })
  const say = (text: string): void => handlers?.onUtterance(text)
  /** Round 4: the recogniser continues the last utterance ("siis ..."). */
  const continued = (text: string, added: string): void => handlers?.onUtteranceContinued(text, added)
  /** Round 4 (review): the recogniser dropped someone else's final; the server answered an enrolment. */
  const foreign = (): void => handlers?.onForeign()
  const enrolled = (ok: boolean): void => handlers?.onEnrolled(ok, 8)
  const partial = (text: string): void => handlers?.onInterim(text)
  const lag = (ms: number): void => handlers?.onLag(ms)
  /** The page changes the box on its own (the site, or a click with the eye tracker). */
  const edit = (text: string): void => {
    page = { ...page, text }
  }
  return {
    engine,
    ran,
    endpointModes,
    state,
    heard,
    boxes,
    say,
    continued,
    partial,
    lag,
    edit,
    page: () => page,
    maxInFlight: () => maxInFlight,
    unavailable: () => unavailable?.(),
    error: () => handlers?.onError('x'),
    instant: (t: string) => instant?.(t),
    blocked: () => blocked,
    starts: () => starts,
    asked,
    signals,
    lags,
    thinking,
    modelProblems,
    chains,
    busy,
    enrols,
    foreign,
    enrolled,
    problems,
    lines,
    connections,
    connection: (s: 'connecting' | 'connected' | 'down'): void => handlers?.onConnection?.(s),
    spends,
    /** Round 10: the handlers the engine gave the recogniser, to call with a decision. */
    handlers: () => handlers,
  }
}

export const texts = (ran: BrowserCommand[]): string[] => ran.flatMap((c) => (c.kind === 'setText' ? [c.text] : c.kind === 'readBox' ? [] : [c.kind]))

// ---------- document mode (29.2) ----------

/** The real core, so the engine's document mode is tested with the rules it runs in the extension. */
export const REAL: InpageLogic = { initialInpage, inpageStep, inpageResult, inpageInstant, inpagePreview, applyIntent, pageIntentFrom }

// ---------- wake word and places (29.4) ----------
/** Round 8: a logic that records what reached the rules. */
export const recording = (seen: string[], base: InpageLogic = logic): InpageLogic => ({
  ...base,
  inpageStep: (session, utterance, box) => {
    if (box !== SEND_PROBE_BOX) seen.push(utterance)
    return base.inpageStep(session, utterance, box)
  },
})
