// The job pipeline's decisions as pure functions (round 13, MACHINES): which way an utterance goes,
// what a barge-in does to an earlier job, when one goal's loop stops, when a chain moves on, and what
// a verification's verdict does. engine/job.ts and engine/goals.ts run the steps; every branch that
// decides is here, with the clock passed in.

import type { IntentChain, IntentStep } from '../../../src/core/pageIntent.ts'
import { MAX_CHAIN_MS, MAX_CHAIN_STEPS } from '../../../src/core/pageIntent.ts'
import { INTENT_LOOP_BUDGET_MS, LONG_COMMAND_WORDS, LONG_UTTERANCE_WORDS, MAX_PLAN_GOALS, MAX_STEP_FAILURES, STALE_MS, GOAL_CHARS } from './constants.ts'
import type { GoalEnd } from './types.ts'

/** What a job's flags say, for the decisions below. */
export interface JobFlags {
  send: boolean
  continued: boolean
  interrupted: boolean
  cancelled: boolean
  dropped: boolean
  looping: boolean
  verifying: boolean
  acting: boolean
  /** A chain of goals is set. */
  chained: boolean
  /** It began working (started !== null) or has a question in flight (controller !== null). */
  begun: boolean
}

// ---------- the route of an utterance (handle) ----------

/** Waited too long in the queue: the rules alone (round 3). A continued utterance (round 4) is never stale. */
export const isStale = (arrived: number, continued: boolean, now: number): boolean => now - arrived > STALE_MS && !continued

export interface RouteInput {
  /** The rules' step asks for the model. */
  ask: boolean
  armed: boolean
  /** A single-line field (round 5). */
  single: boolean
  /** The box is a document (round 8, 29.2). */
  inDocument: boolean
  words: number
  stale: boolean
  cancelled: boolean
}

/**
 * rules: the rules' step runs (with the stale suffix when stale). typeFirst: the words go in the box
 * and the model verifies them in the background (round 3). ask: nothing is typed; the model is asked first.
 */
export type Route = 'rules' | 'typeFirst' | 'ask'

export function routeOf(r: RouteInput): Route {
  // Dictation by the rules: a short utterance, or one with no armed box, may mean something else.
  const shouldAsk = r.ask && (!r.armed || r.words < LONG_UTTERANCE_WORDS) && !r.stale && !r.cancelled
  if (!shouldAsk) return 'rules'
  // Round 5: a single-line field is verified before anything is typed; round 8: never in a document box.
  return r.armed && !r.single && !r.inDocument ? 'typeFirst' : 'ask'
}

/** After the ask route's question: the rules' step, nothing (an unverified single field), or the model's goals. */
export type Answered = 'rules' | 'fieldUnverified' | 'rulesUnclear' | 'follow'

export function answeredOf(a: { heard: { unclear: boolean; plan: number } | null; single: boolean; armed: boolean; modelOff: boolean }): Answered {
  if (a.heard === null) return a.single && a.armed && !a.modelOff ? 'fieldUnverified' : 'rules'
  // Review of round 5: in a field he armed himself, a model that cannot tell leaves the typing to the rules.
  if (a.single && a.armed && a.heard.unclear && a.heard.plan === 0) return 'rulesUnclear'
  return 'follow'
}

// ---------- barge-in (round 3) ----------

/** skip: left alone; interrupt: no further step; cancel: interrupted and the question in flight given up. */
export type Barge = 'skip' | 'interrupt' | 'cancel'

export function bargeOf(job: JobFlags, newcomer: { send: boolean }): Barge {
  if (newcomer.send && job.verifying && !job.acting) return 'skip'
  // Round 4: a plain send does not cancel a chain of goals; it waits its turn behind it.
  if (newcomer.send && job.chained) return 'skip'
  const modelWork = job.begun || job.looping || job.verifying
  return modelWork && (!newcomer.send || job.looping) ? 'cancel' : 'interrupt'
}

// ---------- one goal's loop (M7.2) ----------

export interface GoalLoop {
  steps: IntentStep[]
  failures: number
  /** Steps run for the whole chain. */
  taken: number
  /** The loop's budget runs from here. */
  since: number
  maxSteps: number
}

export interface StepRan {
  dropped: boolean
  interrupted: boolean
  intent: 'choose' | 'unclear' | 'other'
  /** The step ran and had commands. */
  ok: boolean
  more: boolean
  action: string
  say: string
  line: string
}

/** again: settle, then ask with the steps so far. unclear: stopped, the job's ending is unclear. */
export type GoalNext = GoalEnd | 'unclear' | 'again'

export function goalAfterStep(loop: GoalLoop, ran: StepRan, now: number): { loop: GoalLoop; next: GoalNext } {
  if (ran.dropped) return { loop, next: 'stopped' }
  // Round 10 (#5, 34.4): a tie asked its question; his next utterance answers it.
  if (ran.intent === 'choose') return { loop, next: 'stopped' }
  if (ran.intent === 'unclear') {
    if (loop.steps.some((s) => s.ok)) return { loop, next: 'done' }
    // Round 9: an unclear with no step of it run is its own ending.
    return { loop, next: loop.steps.length === 0 ? 'unclear' : 'stopped' }
  }
  const next: GoalLoop = {
    ...loop,
    failures: loop.failures + (ran.ok ? 0 : 1),
    taken: loop.taken + 1,
    steps: [...loop.steps, { action: ran.action, say: ran.say, ok: ran.ok, message: ran.ok ? '' : ran.line }],
  }
  if (!ran.more && ran.ok) return { loop: next, next: 'done' }
  // A failed step is asked about once more even when the model thought it was done.
  if (next.steps.length >= next.maxSteps || next.failures >= MAX_STEP_FAILURES) return { loop: next, next: 'stopped' }
  if (ran.interrupted) return { loop: next, next: 'stopped' }
  if (now - next.since > INTENT_LOOP_BUDGET_MS) return { loop: next, next: 'stopped' }
  return { loop: next, next: 'again' }
}

/** The steps a goal may take: MAX_INTENT_STEPS, or what the chain has left. */
export const goalSteps = (maxIntentSteps: number, taken: number): number => Math.min(maxIntentSteps, MAX_CHAIN_STEPS - taken)

// ---------- a chain of goals (round 4) ----------

export type ChainNext = { kind: 'finish'; finished: boolean } | { kind: 'next'; chain: IntentChain }

const clip = (goals: readonly string[]): string[] => goals.map((g) => g.slice(0, GOAL_CHARS)).slice(-MAX_PLAN_GOALS)

export function chainAfterGoal(c: { end: GoalEnd; chain: IntentChain | null; taken: number; started: number; interrupted: boolean }, now: number): ChainNext {
  if (c.end !== 'done' || c.chain === null) return { kind: 'finish', finished: c.end === 'done' }
  const [goal, ...remaining] = c.chain.remaining
  if (goal === undefined) return { kind: 'finish', finished: true }
  if (c.taken >= MAX_CHAIN_STEPS || now - c.started > MAX_CHAIN_MS || c.interrupted) return { kind: 'finish', finished: false }
  return { kind: 'next', chain: { ...c.chain, completed: clip([...c.chain.completed, c.chain.goal]), goal, remaining } }
}

// ---------- the verification of a type-first dictation (round 3) ----------

/** keep: the words stay (with the job's ending); keptWords: a long sentence stays and the strip says so; act: the verdict is a command. */
export type Verdict = { kind: 'keep'; ending: 'done' | 'unclear' | null } | { kind: 'keptWords' } | { kind: 'act' }

export function verdictOf(heard: { kind: string; more: boolean; plan: number } | null, words: number): Verdict {
  if (heard === null) return { kind: 'keep', ending: null }
  if (heard.kind === 'dictate') return { kind: 'keep', ending: 'done' }
  if (heard.kind === 'unclear') return { kind: 'keep', ending: 'unclear' }
  // Round 5 (review M7): a long sentence judged one plain command with nothing after it stays.
  if (heard.kind === 'command' && !heard.more && heard.plan === 0 && words >= LONG_COMMAND_WORDS) return { kind: 'keptWords' }
  return { kind: 'act' }
}
