// The engine's machine as a table (round 13, MACHINES): each row is a state, one event and the
// clock, and what comes out: the effects in order (in short) and the fields of the state that moved.
// Read top to bottom: the recogniser's events, listening on and off, the socket and the server, the
// timers, the wake gate, the addressee check; then the job pipeline's decisions (goalMachine.ts).

import { describe, expect, it } from 'vitest'
import { applyIntent, initialInpage, inpageInstant, inpagePreview, inpageResult, inpageStep } from '../../../src/core/inpage.ts'
import { MAX_CHAIN_MS, MAX_CHAIN_STEPS, pageIntentFrom } from '../../../src/core/pageIntent.ts'
import type { ListenState } from '../../../src/core/listen.ts'
import { createWake } from '../../../src/core/wake.ts'
import { askTimeoutMs } from './constants.ts'
import { answeredOf, bargeOf, chainAfterGoal, goalAfterStep, isStale, routeOf, verdictOf } from './goalMachine.ts'
import type { GoalLoop, JobFlags, RouteInput, StepRan } from './goalMachine.ts'
import { careOf } from './helpers.ts'
import { createEngineState, step } from './machine.ts'
import type { CheckEffect, Effect, EngineConfig, EngineEvent, EngineState, Now } from './machine.ts'
import type { InpageLogic, Job } from './types.ts'

// ---------- builders ----------

const T = 1_000_000
const logic: InpageLogic = { initialInpage, inpageStep, inpageResult, inpageInstant, inpagePreview, applyIntent, pageIntentFrom }
const config = (over: Partial<EngineConfig> = {}): EngineConfig => ({ lang: 'et', logic, wake: null, onlyOwner: false, addressee: false, hosted: false, uploads: false, ...over })
const WAKE: Partial<EngineConfig> = { wake: createWake('Ütle'), wakeWord: 'Ütle' }
const ADDRESSEE: Partial<EngineConfig> = { addressee: true }
const OWNER: Partial<EngineConfig> = { onlyOwner: true }

/** A state: the fields given over a fresh one; c for the config. */
const st = (over: Partial<EngineState> = {}, c: Partial<EngineConfig> = {}): EngineState => ({ ...createEngineState(config(c)), ...over })
/** Listening, in the given mode. */
const on = (over: Partial<EngineState> = {}, c: Partial<EngineConfig> = {}): EngineState => st({ listening: true, ...over }, c)
const listen = (mode: ListenState['mode'], over: Partial<ListenState> = {}): ListenState => ({ mode, until: mode === 'active' ? T + 10_000 : 0, wokeAt: T - 5000, busy: false, ignored: 0, ...over })
const passive = (over: Partial<EngineState> = {}): EngineState => on({ wake: { listen: listen('passive'), shown: false, lastPassed: false }, ...over }, WAKE)
const active = (over: Partial<EngineState> = {}): EngineState => on({ wake: { listen: listen('active'), shown: true, lastPassed: true }, ...over }, WAKE)

const now: Now = { session: initialInpage('et'), reading: false }
const reading: Now = { ...now, reading: true }
const final = (text: string, owner = true, at: Now = now): EngineEvent => ({ kind: 'final', text, owner, now: at })
const partial = (text: string, at: Now = now): EngineEvent => ({ kind: 'partial', text, now: at })
const check = (take: CheckEffect['take'], epoch = 0): CheckEffect => ({ kind: 'check', id: 7, words: take.kind === 'final' ? take.words : take.added, before: [], epoch, early: null, take })
const verdict = (v: 'command' | 'dictation' | 'ignore', c: CheckEffect, prior = false): EngineEvent => ({ kind: 'speakerVerdict', check: c, verdict: v, prior, now })

/** An effect in short: its kind, and what tells it apart (the patch's keys, the timer, the command, the words). */
function short(e: Effect): string {
  switch (e.kind) {
    case 'publish':
      return `publish ${Object.keys(e.patch).join(',')}`
    case 'startTimer':
      return `startTimer ${e.name} ${e.ms}`
    case 'cancelTimer':
      return `cancelTimer ${e.name}`
    case 'run':
      return `run ${e.command.kind}`
    case 'endpoint':
      return `endpoint ${e.mode}`
    case 'job':
      return `job ${e.utterance}${e.send ? ' (send)' : ''}${e.continues === undefined ? '' : ' (continues)'}`
    case 'check':
    case 'earlyCheck':
      return `${e.kind} ${e.words}`
    case 'entry':
      return `entry ${e.utterance}`
    default:
      return e.kind
  }
}

type Row = [name: string, state: EngineState, event: EngineEvent, effects: string[], moved?: Partial<EngineState> | ((s: EngineState) => unknown)]

function table(rows: Row[]): void {
  it.each(rows)('%s', (_name, state, event, effects, moved) => {
    const r = step(state, event, T)
    expect(r.effects.map(short)).toEqual(effects)
    if (typeof moved === 'function') expect(moved(r.state)).toBe(true)
    else if (moved !== undefined) expect(r.state).toMatchObject(moved)
  })
}

// ---------- the engine ----------

describe('machine: the recogniser events', () => {
  table([
    ['partial, not listening: shown only', st(), partial('tere'), ['publish heard']],
    ['partial, listening: shown and previewed', on(), partial('tere'), ['publish heard', 'preview']],
    ['partial, empty: the last words stay', on(), partial(''), []],
    ['partial, while reading: the reader’s own voice', on(), partial('tere', reading), []],
    ['partial, in the entry flow: shown, never typed', on({ entry: true }), partial('a'), ['publish heard']],
    ['partial, only the owner: never shown', on({}, OWNER), partial('tere'), []],
    ['final: a job for the words', on(), final('keri alla'), ['detach', 'publish heard', 'job keri alla'], { lastFinalAt: T, nextId: 2 }],
    ['final, a plain send: the job waits for verifications', on(), final('saada'), ['detach', 'publish heard', 'job saada (send)']],
    ['final, "katkesta" with a slow scroll: stopped, everything given up', on({ scrolling: true }), final('katkesta'), ['detach', 'publish heard', 'cancelTimer scroll', 'run scroll', 'cancelJobs', 'takeBack', 'publish line,resting'], { scrolling: false, lastFinalAt: null }],
    ['final, while enrolling: nothing', on({ enrolling: true }), final('keri alla'), []],
    ['final, a stop word while reading: the reading stops', on(), final('stopp', true, reading), ['dropLive', 'publish heard', 'publish line,resting', 'run read']],
    ['final, other words while reading: dropped unseen', on(), final('keri alla', true, reading), ['dropLive']],
    ['final, in the entry flow: to the page', on({ entry: true }), final('aa'), ['publish heard', 'entry aa']],
    ['final, only the owner, not verified: dropped', on({}, OWNER), final('keri alla', false), ['dropLive']],
    ['final, only the owner, verified: a job', on({}, OWNER), final('keri alla', true), ['detach', 'publish heard', 'job keri alla']],
    ['continued: the next goal of the chain, no barge-in', on(), { kind: 'continued', text: 'keri alla siis ava Karin', added: 'siis ava Karin', owner: true, now }, ['detach', 'publish heard', 'job siis ava Karin (continues)']],
    ['continued, only the owner, not verified: dropped', on({}, OWNER), { kind: 'continued', text: 'a b', added: 'b', owner: false, now }, ['dropLive']],
    ['stable, no check: nothing', on(), { kind: 'stable', text: 'tere Mari kuidas läheb', owner: true, now }, []],
    ['foreign, too short: the strip asks for the longer form', on(), { kind: 'foreign', reason: 'insufficient_audio' }, ['dropLive', 'publish line']],
    ['foreign: its preview goes', on(), { kind: 'foreign' }, ['dropLive']],
    ['enrolled: enrolment over', on({ enrolling: true }), { kind: 'enrolled' }, ['cancelTimer enrol'], { enrolling: false }],
  ])
})

describe('machine: every exit of listening', () => {
  const wakeUploads = on({}, { ...WAKE, uploads: true })
  table([
    ['on: the prompt and the recogniser', st(), { kind: 'listeningChanged', to: 'on', now }, ['publish listening,problem,line,resting', 'recognizerStart'], { listening: true }],
    ['on, already on: nothing', on(), { kind: 'listeningChanged', to: 'on', now }, []],
    ['on, wake mode with a cloud recogniser: never a silent upload', st({}, { ...WAKE, uploads: true }), { kind: 'listeningChanged', to: 'on', now }, ['publish listening,problem'], { listening: false }],
    ['on, wake mode: PASSIVE', st({}, WAKE), { kind: 'listeningChanged', to: 'on', now }, ['cancelTimer wake', 'publish listening,problem,line,resting', 'recognizerStart'], (s) => s.wake.listen.mode === 'passive'],
    ['off by hand', on({ outage: true }), { kind: 'listeningChanged', to: 'off', now }, ['recognizerStop', 'dropLive', 'cancelTimer enrol', 'publish listening'], { listening: false, outage: false }],
    ['off with the lag shown: the lag is cleared too', on({ lagShown: true }), { kind: 'listeningChanged', to: 'off', now }, ['recognizerStop', 'dropLive', 'cancelTimer enrol', 'publish listening,lag'], { lagShown: false }],
    ['toggle while on: off', on(), { kind: 'listeningChanged', to: 'toggle', now }, ['recognizerStop', 'dropLive', 'cancelTimer enrol', 'publish listening'], { listening: false }],
    ['off in wake mode: HARD_OFF, no line', active(), { kind: 'listeningChanged', to: 'off', now }, ['recognizerStop', 'dropLive', 'cancelTimer enrol', 'cancelTimer wake', 'publish wakeOpen', 'publish listening'], (s) => s.wake.listen.mode === 'off'],
    ['the microphone refused', on({ enrolling: true }), { kind: 'micBlocked' }, ['cancelTimer enrol', 'publish listening,problem', 'micBlocked'], { listening: false, enrolling: false }],
    ['the speech model unreachable', on(), { kind: 'unavailable' }, ['cancelTimer enrol', 'publish listening,problem,connection'], { listening: false }],
    ['enrol while off: listening starts, words are not run meanwhile', st(), { kind: 'enrol', seconds: 8, can: true, now }, ['publish listening,problem,line,resting', 'recognizerStart', 'dropLive', 'cancelTimer enrol', 'startTimer enrol 40000', 'recognizerEnrol'], { listening: true, enrolling: true }],
    ['enrol with a recogniser that cannot: nothing', st(), { kind: 'enrol', seconds: 8, can: false, now }, []],
    ['enrol, wake mode with uploads: not listening, still enrolling', wakeUploads, { kind: 'enrol', seconds: 2, can: true, now }, ['dropLive', 'cancelTimer enrol', 'startTimer enrol 10000', 'recognizerEnrol'], { enrolling: true }],
  ])
})

describe('machine: the socket, the lag and the server', () => {
  table([
    ['down while listening: the down line once', on(), { kind: 'socket', state: 'down' }, ['publish connection,problem'], { outage: true }],
    ['down again in the outage: no second line', on({ outage: true }), { kind: 'socket', state: 'down' }, ['publish connection']],
    ['down while off: only the state', st(), { kind: 'socket', state: 'down' }, ['publish connection'], { outage: false }],
    ['connecting in the outage: stays red', on({ outage: true }), { kind: 'socket', state: 'connecting' }, []],
    ['connected after the outage: "Server vastab jälle."', on({ outage: true }), { kind: 'socket', state: 'connected' }, ['publish connection,problem,line'], { outage: false }],
    ['connected', on(), { kind: 'socket', state: 'connected' }, ['publish connection']],
    ['lag over the threshold: shown', on(), { kind: 'lag', ms: 1500 }, ['publish lag'], { lagShown: true }],
    ['lag below it once shown: cleared', on({ lagShown: true }), { kind: 'lag', ms: 200 }, ['publish lag'], { lagShown: false }],
    ['lag below it, not shown: nothing', on(), { kind: 'lag', ms: 200 }, []],
    ['status: no key', st(), { kind: 'statusKnown', status: 'no_key' }, ['publish modelProblem'], { modelOff: true, badToken: false }],
    ['status: a 401 learnt in an outage names the token', on({ outage: true }), { kind: 'statusKnown', status: 'bad_token' }, ['publish modelProblem', 'publish problem'], { badToken: true, modelOff: true }],
    ['the model answered after no model: back', st({ modelOff: true }), { kind: 'modelAnswered', off: false }, ['publish modelProblem'], { modelOff: false }],
    ['the model answered as before: nothing', st(), { kind: 'modelAnswered', off: false }, []],
  ])
})

describe('machine: the entry flow, the box, the timers and the scroll', () => {
  table([
    ['entry on: dictation endpoint, the preview goes', on(), { kind: 'entryChanged', on: true }, ['endpoint dictation', 'dropLive'], { entry: true }],
    ['entry off', on({ entry: true }), { kind: 'entryChanged', on: false }, ['endpoint command'], { entry: false }],
    ['entry gone (the page did not answer)', on({ entry: true }), { kind: 'entryGone', now }, ['publish line,resting'], { entry: false }],
    ['entry gone after it ended: nothing', on(), { kind: 'entryGone', now }, []],
    ['an armed box read: dictation endpoint', on(), { kind: 'boxRead', armed: true }, ['endpoint dictation'], { boxArmed: true }],
    ['enrolment timed out', on({ enrolling: true }), { kind: 'timeout', name: 'enrol', shownLine: '', now }, ['cancelTimer enrol'], { enrolling: false }],
    ['a slow scroll with seconds: its end is timed', on(), { kind: 'scrollRan', command: { kind: 'scroll', direction: 'down', mode: 'slow', seconds: 5 }, ok: true, line: 'Kerin.' }, ['cancelTimer scroll', 'startTimer scroll 5000'], { scrolling: true, scrollLine: 'Kerin.' }],
    ['a stopped scroll: forgotten', on({ scrolling: true }), { kind: 'scrollRan', command: { kind: 'scroll', direction: 'down', mode: 'stop' }, ok: true, line: '' }, ['cancelTimer scroll'], { scrolling: false }],
    ['a step that was not a scroll: nothing', on({ scrolling: true }), { kind: 'scrollRan', command: { kind: 'pressSend' }, ok: true, line: '' }, [], { scrolling: true }],
    ['the scroll ended, its line still shown: said', on({ scrolling: true, scrollLine: 'Kerin.' }), { kind: 'timeout', name: 'scroll', shownLine: 'Kerin.', now }, ['publish line,resting'], { scrolling: false }],
    ['the scroll ended under a newer line: quiet', on({ scrolling: true, scrollLine: 'Kerin.' }), { kind: 'timeout', name: 'scroll', shownLine: 'Avan.', now }, [], { scrolling: false }],
  ])
})

describe('machine: the wake gate (PASSIVE, ACTIVE, HARD_OFF)', () => {
  const ran = active({ wake: { listen: listen('active', { until: T - 1 }), shown: true, lastPassed: true } })
  table([
    ['PASSIVE, the word and a command: ACTIVE, the command runs', passive(), final('Ütle keri alla'), ['publish ignored', 'cancelTimer wake', 'startTimer wake 20000', 'publish wakeOpen', 'detach', 'publish heard', 'job keri alla'], (s) => s.wake.listen.mode === 'active' && s.wake.shown],
    ['PASSIVE, the room talking: counted, nothing else', passive(), final('tere Mari'), ['publish ignored', 'cancelTimer wake', 'dropLive'], (s) => s.wake.listen.ignored === 1],
    ['PASSIVE, a partial with the word: the words after it shown', passive(), partial('Ütle keri'), ['publish heard']],
    ['PASSIVE, a partial without it: nothing', passive(), partial('tere'), []],
    ['ACTIVE, a stop word: PASSIVE with its line', active(), final('aitab'), ['cancelTimer wake', 'publish wakeOpen,line', 'dropLive'], (s) => s.wake.listen.mode === 'passive'],
    ['ACTIVE, a plain send: sent, then PASSIVE', active(), final('saada'), ['cancelTimer wake', 'startTimer wake 20000', 'detach', 'publish heard', 'job saada (send)', 'cancelTimer wake', 'publish wakeOpen'], (s) => s.wake.listen.mode === 'passive'],
    ['ACTIVE, a partial: the idle time starts again', active(), partial('tere'), ['cancelTimer wake', 'startTimer wake 20000', 'publish heard', 'preview']],
    ['ACTIVE ran out: PASSIVE with its line', ran, { kind: 'timeout', name: 'wake', shownLine: '', now }, ['cancelTimer wake', 'publish wakeOpen,line'], (s) => !s.wake.shown],
    ['a task began in ACTIVE: no end mid-command', active(), { kind: 'workChanged', jobs: 1 }, ['cancelTimer wake'], (s) => s.wake.listen.busy],
    ['a task outside wake mode: nothing', on(), { kind: 'workChanged', jobs: 1 }, []],
    ['dictation into an armed box: ACTIVE', passive(), { kind: 'dictation', send: false, box: { present: true, text: '', armed: true }, setsText: true }, ['cancelTimer wake', 'startTimer wake 20000', 'publish wakeOpen'], (s) => s.wake.listen.mode === 'active'],
    ['a send never keeps ACTIVE', passive(), { kind: 'dictation', send: true, box: { present: true, text: '', armed: true }, setsText: true }, []],
    ['in enrolment the gate is open: nothing runs either', passive({ enrolling: true }), final('tere Mari'), []],
  ])
})

describe('machine: the speaker gate (addressee check, always-on mode): its three verdicts', () => {
  const asked = on({}, ADDRESSEE)
  const said = check({ kind: 'final', words: 'tulen kell viis' })
  table([
    ['a final no rule knows: held and asked', asked, final('tere Mari kuidas läheb'), ['detach', 'check tere Mari kuidas läheb'], (s) => s.checks.finals.length === 1 && s.nextId === 2],
    ['the stable words: asked early, nothing shown', asked, { kind: 'stable', text: 'tere Mari kuidas läheb', owner: true, now }, ['earlyCheck tere Mari kuidas läheb'], (s) => s.checks.early?.words === 'tere Mari kuidas läheb'],
    ['"katkesta": never waits behind a check, drops the pending ones', asked, final('katkesta'), ['detach', 'publish heard', 'cancelTimer scroll', 'cancelJobs', 'takeBack', 'publish line,resting'], (s) => s.checks.epoch === 1],
    ['partial: shown, never previewed before a verdict', asked, partial('tere'), ['publish heard']],
    ['verdict command: taken as a final', asked, verdict('command', said), ['publish heard', 'job tulen kell viis']],
    ['verdict dictation: taken as a final', asked, verdict('dictation', said), ['publish heard', 'job tulen kell viis']],
    ['verdict ignore: taken back, the bar counts it', asked, verdict('ignore', said), ['takeBack', 'publish heard,ignored'], (s) => s.checks.ignored === 1 && s.checks.lastIgnored],
    ['for Ütle after ignored ones: the count goes', on({ checks: { finals: [], ignored: 2, lastIgnored: true, epoch: 0, early: null } }, ADDRESSEE), verdict('command', said), ['publish ignored', 'publish heard', 'job tulen kell viis'], (s) => s.checks.ignored === 0],
    ['a verdict after "katkesta": dropped', asked, verdict('command', check({ kind: 'final', words: 'x' }, -1)), ['takeBack']],
    ['a continuation of words not for Ütle: a final of its own', asked, verdict('command', check({ kind: 'continued', text: 'a siis b', added: 'siis b' }), true), ['publish heard', 'job siis b']],
    ['a continuation of words for Ütle: continues', asked, verdict('command', check({ kind: 'continued', text: 'a siis b', added: 'siis b' }), false), ['publish heard', 'job siis b (continues)']],
    ['while reading: not judged, the reading’s filter', asked, final('stopp', true, reading), ['dropLive', 'publish heard', 'publish line,resting', 'run read']],
  ])
})

// ---------- the job pipeline's decisions (goalMachine.ts) ----------

const route = (over: Partial<RouteInput>): RouteInput => ({ ask: true, armed: false, single: false, inDocument: false, words: 3, stale: false, cancelled: false, ...over })

describe('job: the route of an utterance, and the stale final', () => {
  it.each<[string, RouteInput, ReturnType<typeof routeOf>]>([
    ['the rules know it: the rules', route({ ask: false }), 'rules'],
    ['the stale final: the rules alone', route({ stale: true }), 'rules'],
    ['cancelled meanwhile: the rules', route({ cancelled: true }), 'rules'],
    ['a long dictation in an armed box: the rules type it', route({ armed: true, words: 60 }), 'rules'],
    ['no armed box: the model first', route({}), 'ask'],
    ['an armed message box: type first, verify after', route({ armed: true }), 'typeFirst'],
    ['a single-line field: verified before typing', route({ armed: true, single: true }), 'ask'],
    ['a document: the model first', route({ armed: true, inDocument: true }), 'ask'],
  ])('%s', (_name, input, want) => {
    expect(routeOf(input)).toBe(want)
  })

  it.each<[string, number, boolean, boolean]>([
    ['waited 3 s: not stale yet', T + 3000, false, false],
    ['waited over 3 s: stale', T + 3001, false, true],
    ['a continuation is never stale', T + 60_000, true, false],
  ])('%s', (_name, at, continued, want) => {
    expect(isStale(T, continued, at)).toBe(want)
  })

  it.each<[string, Parameters<typeof answeredOf>[0], ReturnType<typeof answeredOf>]>([
    ['no answer: the rules', { heard: null, single: false, armed: false, modelOff: false }, 'rules'],
    ['no answer in a field he armed: nothing typed', { heard: null, single: true, armed: true, modelOff: false }, 'fieldUnverified'],
    ['no model at all in that field: the rules', { heard: null, single: true, armed: true, modelOff: true }, 'rules'],
    ['unclear in that field: the rules type it', { heard: { unclear: true, plan: 0 }, single: true, armed: true, modelOff: false }, 'rulesUnclear'],
    ['an answer: its goals', { heard: { unclear: false, plan: 0 }, single: false, armed: false, modelOff: false }, 'follow'],
  ])('%s', (_name, input, want) => {
    expect(answeredOf(input)).toBe(want)
  })
})

const job = (utterance: string, chained = false): Job => ({ utterance, arrived: T, send: false, interrupted: false, cancelled: false, controller: null, looping: false, verifying: false, acting: false, chain: chained ? { original: utterance, completed: [], goal: utterance, remaining: [] } : null, continued: false, started: null, watchdog: null, dropped: false, spend: { asks: 0, input: 0, output: 0, cacheRead: 0, ms: 0, provider: '', model: '', steps: 0, goals: 1 }, ending: null, timedOut: false, handedOff: false, ran: [], ok: true })

describe('job: the careful ask', () => {
  it.each<[string, Job, 'quick' | 'careful', number]>([
    ['a short command: quick, 9 s', job('ava youtube'), 'quick', 9000],
    ['eight words or more: careful, 14 s', job('mine youtube ja otsi sealt üks hea video'), 'careful', 14_000],
    ['a connective: careful', job('ava gmail ja kirjuta'), 'careful', 14_000],
    ['every ask in a chain: careful', job('ava gmail', true), 'careful', 14_000],
  ])('%s', (_name, j, care, ms) => {
    expect(careOf(j)).toBe(care)
    expect(askTimeoutMs(careOf(j))).toBe(ms)
  })
})

const flags = (over: Partial<JobFlags> = {}): JobFlags => ({ send: false, continued: false, interrupted: false, cancelled: false, dropped: false, looping: false, verifying: false, acting: false, chained: false, begun: false, ...over })

describe('job: barge-in', () => {
  it.each<[string, JobFlags, boolean, ReturnType<typeof bargeOf>]>([
    ['a send waits for a verification', flags({ verifying: true }), true, 'skip'],
    ['a send waits behind a chain', flags({ chained: true }), true, 'skip'],
    ['a new utterance cancels model work begun', flags({ begun: true }), false, 'cancel'],
    ['a send still gives up a loop', flags({ looping: true, begun: true }), true, 'cancel'],
    ['a send interrupts a question in flight without cancelling it', flags({ begun: true }), true, 'interrupt'],
    ['one still waiting its turn: only interrupted', flags(), false, 'interrupt'],
    ['a verification already acting: cancelled', flags({ verifying: true, acting: true }), false, 'cancel'],
  ])('%s', (_name, j, send, want) => {
    expect(bargeOf(j, { send })).toBe(want)
  })
})

const loop = (over: Partial<GoalLoop> = {}): GoalLoop => ({ steps: [], failures: 0, taken: 0, since: T, maxSteps: 4, ...over })
const ran = (over: Partial<StepRan> = {}): StepRan => ({ dropped: false, interrupted: false, intent: 'other', ok: true, more: false, action: 'command clickItem 3', say: '', line: 'Klõpsan.', ...over })
const okStep = { action: 'command goTo', say: '', ok: true, message: '' }

describe('job: one goal’s loop and the compound loop’s budget', () => {
  it.each<[string, GoalLoop, StepRan, number, string]>([
    ['a step done, nothing more: done', loop(), ran(), T, 'done'],
    ['more asked for: settle and ask again', loop(), ran({ more: true }), T, 'again'],
    ['more asked for after the 15 s budget: stopped', loop(), ran({ more: true }), T + 15_001, 'stopped'],
    ['more asked for at the budget’s edge: again', loop(), ran({ more: true }), T + 15_000, 'again'],
    ['the step limit reached: stopped', loop({ steps: [okStep, okStep, okStep] }), ran({ more: true }), T, 'stopped'],
    ['one failed step: asked once more', loop(), ran({ ok: false }), T, 'again'],
    ['the second failed step: stopped', loop({ failures: 1, steps: [okStep] }), ran({ ok: false }), T, 'stopped'],
    ['a later utterance: the step in hand finishes, no further one', loop(), ran({ more: true, interrupted: true }), T, 'stopped'],
    ['"katkesta" or the watchdog: stopped', loop(), ran({ dropped: true }), T, 'stopped'],
    ['a tie asked its question: stopped', loop(), ran({ intent: 'choose' }), T, 'stopped'],
    ['unclear before any step: its own ending', loop(), ran({ intent: 'unclear' }), T, 'unclear'],
    ['unclear after a good step: done', loop({ steps: [okStep] }), ran({ intent: 'unclear' }), T, 'done'],
  ])('%s', (_name, l, r, at, want) => {
    expect(goalAfterStep(l, r, at).next).toBe(want)
  })

  it('a step counts for the chain and is told to the model; a failed one with its line', () => {
    const after = goalAfterStep(loop({ taken: 2 }), ran({ ok: false, line: 'Ei leidnud.' }), T)
    expect(after.loop).toMatchObject({ taken: 3, failures: 1, steps: [{ action: 'command clickItem 3', ok: false, message: 'Ei leidnud.' }] })
  })

  const chain = { original: 'ava gmail ja kirjuta Karinile', completed: [], goal: 'ava gmail', remaining: ['kirjuta Karinile'] }
  it.each<[string, Parameters<typeof chainAfterGoal>[0], number, string]>([
    ['a goal stopped: the chain ends', { end: 'stopped', chain, taken: 1, started: T, interrupted: false }, T, 'finish false'],
    ['one goal done, no chain: finished', { end: 'done', chain: null, taken: 1, started: T, interrupted: false }, T, 'finish true'],
    ['the last goal done: finished', { end: 'done', chain: { ...chain, remaining: [] }, taken: 1, started: T, interrupted: false }, T, 'finish true'],
    ['past MAX_CHAIN_MS: the chain ends', { end: 'done', chain, taken: 1, started: T, interrupted: false }, T + MAX_CHAIN_MS + 1, 'finish false'],
    ['MAX_CHAIN_STEPS taken: the chain ends', { end: 'done', chain, taken: MAX_CHAIN_STEPS, started: T, interrupted: false }, T, 'finish false'],
    ['a later utterance: the chain ends', { end: 'done', chain, taken: 1, started: T, interrupted: true }, T, 'finish false'],
    ['a goal done with more to go: the next goal', { end: 'done', chain, taken: 1, started: T, interrupted: false }, T, 'next kirjuta Karinile'],
  ])('%s', (_name, input, at, want) => {
    const r = chainAfterGoal(input, at)
    expect(r.kind === 'finish' ? `finish ${r.finished}` : `next ${r.chain.goal}`).toBe(want)
  })

  it('the next goal: the one done joins completed', () => {
    expect(chainAfterGoal({ end: 'done', chain, taken: 1, started: T, interrupted: false }, T)).toEqual({ kind: 'next', chain: { ...chain, completed: ['ava gmail'], goal: 'kirjuta Karinile', remaining: [] } })
  })
})

describe('job: a type-first verification’s verdict', () => {
  it.each<[string, Parameters<typeof verdictOf>[0], number, ReturnType<typeof verdictOf>]>([
    ['no answer: the words stay', null, 3, { kind: 'keep', ending: null }],
    ['dictation: the words stay, the task done', { kind: 'dictate', more: false, plan: 0 }, 3, { kind: 'keep', ending: 'done' }],
    ['unclear: the words stay', { kind: 'unclear', more: false, plan: 0 }, 3, { kind: 'keep', ending: 'unclear' }],
    ['one plain command for a 14-word sentence: kept', { kind: 'command', more: false, plan: 0 }, 14, { kind: 'keptWords' }],
    ['a command: the typing is taken back and it runs', { kind: 'command', more: false, plan: 0 }, 3, { kind: 'act' }],
    ['a long sentence that plans more: it runs', { kind: 'command', more: false, plan: 1 }, 14, { kind: 'act' }],
  ])('%s', (_name, heard, words, want) => {
    expect(verdictOf(heard, words)).toEqual(want)
  })
})
