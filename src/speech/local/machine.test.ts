import { describe, expect, it } from 'vitest'
import { INSTANT_SETTLE_MS, ONSET_HOLD_MS } from '../asrProtocol.ts'
import type { AsrServerMessage, SpeakerDecision } from '../asrProtocol.ts'
import { MAX_BUFFERED_BYTES, MIC_BLOCKED, RECONNECT_MS, RETRY_MS, SPEAKING, STRICT_FLUSH_WAIT_MS, createLocalState, localStep } from './machine.ts'
import type { AssemblerOp, LocalEffect, LocalEvent, LocalState } from './machine.ts'

/**
 * Round 13 (SPEECH): the local recogniser's transition table. Each row is one event in one state:
 * the state that follows (the fields that matter) and every effect, in order. `open` is the
 * socket's readyState, `idle` the assembler holding nothing, `instant` a partial that may go early.
 */

/** A running recogniser, connected, the mode off; strict: only the owner obeyed. */
const local = (over: Partial<LocalState> = {}): LocalState => ({ ...createLocalState(false, false), running: true, served: true, connection: 'connected', ...over })
const strict = (over: Partial<LocalState> = {}): LocalState => local({ strict: true, expected: { sessionId: 's-1', profileVersion: 'v1-a' }, ...over })
const msg = (message: AsrServerMessage, seen: { open?: boolean; idle?: boolean; instant?: boolean } = {}): LocalEvent => ({ kind: 'message', message, open: seen.open ?? true, idle: seen.idle ?? true, instant: seen.instant ?? false })
const decision = (segmentId = 1): SpeakerDecision => ({ segmentId, sessionId: 's-1', profileVersion: 'v1-a', verdict: 'owner', reason: 'verified_owner', timings: { judgeMs: 5 } })
const assembler = (op: AssemblerOp): LocalEffect => ({ kind: 'assembler', ...op })
const interim = (text: string): LocalEffect => ({ kind: 'interim', text })
/** What a teardown does with no timer running. */
const teardown: LocalEffect[] = [{ kind: 'closeSocket' }, { kind: 'stopAudio' }, assembler({ op: 'dispose' }), interim('')]

interface Row {
  name: string
  given: LocalState
  event: LocalEvent
  then: Partial<LocalState>
  effects: LocalEffect[]
}

const rows: Row[] = [
  // ---- the connection ----
  { name: 'start: connecting, and a socket', given: createLocalState(false, false), event: { kind: 'start' }, then: { running: true, served: false, attempts: 0, connection: 'connecting' }, effects: [{ kind: 'connection', state: 'connecting' }, { kind: 'connect' }] },
  { name: 'start while running does nothing', given: local(), event: { kind: 'start' }, then: { running: true }, effects: [] },
  {
    name: 'ready: connected; the mode, only-owner, readiness and every request that waited go, then the microphone',
    given: strict({ served: false, attempts: 2, connection: 'connecting', endpointWanted: 'command', endpointTold: 'command', enrolWanted: 8, speakerWanted: ['speakerTest'] }),
    event: msg({ type: 'ready' }),
    then: { served: true, attempts: 0, connection: 'connected', endpointTold: 'command', enrolWanted: null, speakerWanted: [] },
    effects: [
      { kind: 'connection', state: 'connected' },
      { kind: 'send', message: { type: 'endpoint', mode: 'command' } },
      { kind: 'send', message: { type: 'onlyOwner', on: true } },
      { kind: 'send', message: { type: 'speakerStatus' } },
      { kind: 'send', message: { type: 'enrol', seconds: 8 } },
      { kind: 'send', message: { type: 'speakerTest' } },
      { kind: 'startAudio' },
    ],
  },
  { name: 'unavailable: gives up for good', given: local(), event: msg({ type: 'unavailable', reason: 'model_missing' }), then: { running: false }, effects: [...teardown, { kind: 'unavailable' }] },
  { name: 'closed, keepTrying: down, and the next try after RECONNECT_MS[0]', given: local({ keepTrying: true }), event: { kind: 'closed' }, then: { attempts: 1, retry: true, connection: 'down' }, effects: [{ kind: 'stopAudio' }, interim(''), { kind: 'connection', state: 'down' }, { kind: 'startTimer', name: 'retry', ms: RECONNECT_MS[0] }] },
  { name: 'closed, keepTrying, the fifth try waits the last delay', given: local({ keepTrying: true, attempts: 4 }), event: { kind: 'closed' }, then: { attempts: 5 }, effects: [{ kind: 'stopAudio' }, interim(''), { kind: 'connection', state: 'down' }, { kind: 'startTimer', name: 'retry', ms: 5000 }] },
  { name: 'closed before it ever answered: nothing listens here, give up', given: local({ served: false, connection: 'connecting' }), event: { kind: 'closed' }, then: { running: false, connection: 'down' }, effects: [{ kind: 'stopAudio' }, interim(''), { kind: 'connection', state: 'down' }, ...teardown, { kind: 'unavailable' }] },
  { name: 'closed after serving: try again after RETRY_MS', given: local(), event: { kind: 'closed' }, then: { attempts: 1, retry: true }, effects: [{ kind: 'stopAudio' }, interim(''), { kind: 'connection', state: 'down' }, { kind: 'startTimer', name: 'retry', ms: RETRY_MS }] },
  { name: 'closed past MAX_RETRIES: give up', given: local({ attempts: 3 }), event: { kind: 'closed' }, then: { running: false, attempts: 4 }, effects: [{ kind: 'stopAudio' }, interim(''), { kind: 'connection', state: 'down' }, ...teardown, { kind: 'unavailable' }] },
  {
    name: 'closed, strict: the authorization, the flush wait and what is held all go',
    given: strict({ keepTrying: true, authorized: decision(), lastSegment: 1, flushWait: true, flushed: true, current: 'tere' }),
    event: { kind: 'closed' },
    then: { authorized: null, expected: null, lastSegment: 0, flushWait: false, flushed: false, current: '' },
    effects: [{ kind: 'cancelTimer', name: 'flushWait' }, assembler({ op: 'dispose' }), { kind: 'stopAudio' }, interim(''), { kind: 'connection', state: 'down' }, { kind: 'startTimer', name: 'retry', ms: RECONNECT_MS[0] }],
  },
  { name: 'closed after stop: nothing more', given: local({ running: false }), event: { kind: 'closed' }, then: { connection: 'connected' }, effects: [{ kind: 'stopAudio' }, interim('')] },
  { name: 'the retry timer: a new socket', given: local({ retry: true }), event: { kind: 'timer', name: 'retry', idle: true }, then: { retry: false }, effects: [{ kind: 'connect' }] },
  { name: 'the retry timer after stop: nothing', given: local({ running: false, retry: true }), event: { kind: 'timer', name: 'retry', idle: true }, then: { retry: false }, effects: [] },

  // ---- partials and quick replies ----
  { name: 'partial: shown, the hold kept alive, and a quick reply starts to settle', given: local(), event: msg({ type: 'partial', text: 'jah' }, { instant: true }), then: { current: 'jah', settling: 'jah' }, effects: [assembler({ op: 'activity' }), interim('jah'), { kind: 'startTimer', name: 'settle', ms: INSTANT_SETTLE_MS }] },
  { name: 'partial that is no quick reply: shown only', given: local(), event: msg({ type: 'partial', text: 'kirjuta' }), then: { current: 'kirjuta', settling: '' }, effects: [assembler({ op: 'activity' }), interim('kirjuta')] },
  { name: 'partial while something is held: never settles', given: local(), event: msg({ type: 'partial', text: 'jah' }, { idle: false, instant: true }), then: { settling: '' }, effects: [assembler({ op: 'activity' }), interim('jah')] },
  { name: 'a changed partial cancels the settling one', given: local({ settling: 'jah' }), event: msg({ type: 'partial', text: 'jah ei' }), then: { settling: '' }, effects: [assembler({ op: 'activity' }), interim('jah ei'), { kind: 'cancelTimer', name: 'settle' }] },
  { name: 'partial, strict: inert, only the hold', given: strict(), event: msg({ type: 'partial', text: 'jah' }, { instant: true }), then: { current: 'jah', settling: '' }, effects: [assembler({ op: 'activity' })] },
  { name: 'partial of the released reply: nothing new to show', given: local({ released: ['jah'] }), event: msg({ type: 'partial', text: 'Jah.' }), then: { current: 'Jah.' }, effects: [interim('')] },
  { name: 'partial past the released reply: shown', given: local({ released: ['jah'] }), event: msg({ type: 'partial', text: 'jah ja veel' }), then: {}, effects: [interim('jah ja veel'), assembler({ op: 'activity' })] },
  { name: 'the settle timer, nothing held: the quick reply goes', given: local({ settling: 'jah' }), event: { kind: 'timer', name: 'settle', idle: true }, then: { settling: '', released: ['jah'] }, effects: [interim(''), assembler({ op: 'noteDelivered', text: 'jah' }), { kind: 'utterance', text: 'jah' }] },
  { name: 'the settle timer while something is held: it waits for the final', given: local({ settling: 'jah' }), event: { kind: 'timer', name: 'settle', idle: false }, then: { settling: '', released: null }, effects: [] },
  { name: 'pause on the settling words: the quick reply goes now', given: local({ settling: 'jah' }), event: msg({ type: 'pause', text: 'jah' }), then: { settling: '', released: ['jah'] }, effects: [{ kind: 'cancelTimer', name: 'settle' }, interim(''), assembler({ op: 'noteDelivered', text: 'jah' }), { kind: 'utterance', text: 'jah' }] },
  { name: 'pause on other words: nothing', given: local({ settling: 'jah' }), event: msg({ type: 'pause', text: 'jah ei' }), then: { settling: 'jah' }, effects: [] },

  // ---- finals ----
  { name: 'final: stable, then into the assembler', given: local({ current: 'tere', dropStreak: 2, onsetHeld: true }), event: msg({ type: 'final', text: 'tere' }), then: { current: '', dropStreak: 0, onsetHeld: false }, effects: [interim(''), { kind: 'stable', text: 'tere', decision: undefined }, assembler({ op: 'final', text: 'tere' })] },
  { name: 'final after a flush: delivered without the hold', given: local({ current: 'tere', flushed: true }), event: msg({ type: 'final', text: 'tere' }), then: { flushed: false }, effects: [interim(''), { kind: 'stable', text: 'tere', decision: undefined }, assembler({ op: 'final', text: 'tere' }), assembler({ op: 'releaseNow' })] },
  { name: 'final of a released reply, one word longer: the same breath, dropped', given: local({ released: ['keri', 'alla'] }), event: msg({ type: 'final', text: 'keri alla ja' }), then: { released: null }, effects: [interim('')] },
  { name: 'final of a released reply with more words: the rest goes', given: local({ released: ['jah'] }), event: msg({ type: 'final', text: 'Jah, kirjuta Marile' }), then: { released: null }, effects: [interim(''), assembler({ op: 'final', text: 'kirjuta Marile' })] },
  { name: 'final of other words than released: all of it goes', given: local({ released: ['jah'] }), event: msg({ type: 'final', text: 'ei ole see nii' }), then: {}, effects: [interim(''), assembler({ op: 'final', text: 'ei ole see nii' })] },
  {
    name: 'final, strict, authorized: its decision goes with the words',
    given: strict({ dropStreak: 1 }),
    event: msg({ type: 'final', text: 'tere', speaker: 'owner', segment: 1, decision: decision() }),
    then: { lastSegment: 1, authorized: decision(), dropStreak: 0 },
    effects: [interim(''), { kind: 'stable', text: 'tere', decision: decision() }, assembler({ op: 'final', text: 'tere' })],
  },
  { name: 'final, strict, without a decision: dropped as unverified', given: strict(), event: msg({ type: 'final', text: 'tere', speaker: 'owner' }), then: { dropStreak: 1 }, effects: [interim(''), { kind: 'foreign', streak: 1, reason: 'verification_error' }] },
  { name: 'final, strict, an old segment: dropped', given: strict({ lastSegment: 3 }), event: msg({ type: 'final', text: 'tere', speaker: 'owner', segment: 1, decision: decision(1) }), then: { dropStreak: 1, lastSegment: 3 }, effects: [interim(''), { kind: 'foreign', streak: 1, reason: 'verified_owner' }] },
  {
    name: 'rejected, strict, after a flush: what is held goes, the streak grows',
    given: strict({ flushed: true, flushWait: true, dropStreak: 2, current: 'x' }),
    event: msg({ type: 'rejected', decision: { ...decision(), verdict: 'other', reason: 'rejected_other' } }),
    then: { flushed: false, flushWait: false, dropStreak: 3, current: '' },
    effects: [{ kind: 'cancelTimer', name: 'flushWait' }, interim(''), assembler({ op: 'releaseNow' }), { kind: 'foreign', streak: 3, reason: 'rejected_other' }],
  },
  { name: 'rejected with the mode off: nothing', given: local(), event: msg({ type: 'rejected', decision: { ...decision(), verdict: 'other', reason: 'rejected_other' } }), then: { dropStreak: 0 }, effects: [] },
  { name: 'onset while a final is held: held once more, ONSET_HOLD_MS', given: local(), event: msg({ type: 'activity', onset: true }, { idle: false }), then: { onsetHeld: true }, effects: [assembler({ op: 'activity', holdMs: ONSET_HOLD_MS })] },
  { name: 'onset again for the same final: not held again', given: local({ onsetHeld: true }), event: msg({ type: 'activity', onset: true }, { idle: false }), then: { onsetHeld: true }, effects: [] },
  { name: 'activity, strict: words withheld are an utterance in progress', given: strict(), event: msg({ type: 'activity' }), then: { current: SPEAKING }, effects: [assembler({ op: 'activity' })] },
  { name: 'speakerSession: a new session starts the segments over', given: strict({ lastSegment: 4 }), event: msg({ type: 'speakerSession', sessionId: 's-2', profileVersion: 'v1-b' }), then: { lastSegment: 0, expected: { sessionId: 's-2', profileVersion: 'v1-b' } }, effects: [] },
  { name: 'speakerSession: a new version in the same session keeps the segments', given: strict({ lastSegment: 4 }), event: msg({ type: 'speakerSession', sessionId: 's-1', profileVersion: 'v1-b' }), then: { lastSegment: 4 }, effects: [] },

  // ---- flush and stop ----
  {
    name: 'flush with words in progress, strict: the final is owed at once, at most STRICT_FLUSH_WAIT_MS',
    given: strict({ current: 'tere' }),
    event: { kind: 'flush', open: true, idle: true },
    then: { flushed: true, flushWait: true },
    effects: [{ kind: 'send', message: { type: 'flush' } }, { kind: 'startTimer', name: 'flushWait', ms: STRICT_FLUSH_WAIT_MS }],
  },
  { name: 'flush with nothing in progress: what is held goes now', given: local(), event: { kind: 'flush', open: true, idle: true }, then: { flushed: false }, effects: [{ kind: 'send', message: { type: 'flush' } }, assembler({ op: 'releaseNow' })] },
  {
    name: 'flush with a quick reply settling: it goes at once',
    given: local({ settling: 'jah', current: 'jah' }),
    event: { kind: 'flush', open: true, idle: true },
    then: { settling: '', released: ['jah'], flushed: false },
    effects: [{ kind: 'send', message: { type: 'flush' } }, { kind: 'cancelTimer', name: 'settle' }, interim(''), assembler({ op: 'noteDelivered', text: 'jah' }), { kind: 'utterance', text: 'jah' }, assembler({ op: 'releaseNow' })],
  },
  { name: 'flush with the socket down: what is held goes, no final is owed', given: local({ current: 'tere' }), event: { kind: 'flush', open: false, idle: true }, then: { flushed: false }, effects: [assembler({ op: 'releaseNow' })] },
  { name: 'flush when stopped: nothing', given: local({ running: false }), event: { kind: 'flush', open: true, idle: true }, then: {}, effects: [] },
  { name: 'the flush wait runs out: what is held goes, the utterance is forgotten', given: strict({ flushed: true, flushWait: true, current: SPEAKING }), event: { kind: 'timer', name: 'flushWait', idle: true }, then: { flushed: false, flushWait: false, current: '' }, effects: [assembler({ op: 'releaseNow' })] },
  { name: 'the flush wait after the final came: nothing', given: strict({ flushWait: true }), event: { kind: 'timer', name: 'flushWait', idle: true }, then: { flushWait: false }, effects: [] },
  { name: 'stop while a flush waits: the words in progress go as last heard', given: local({ flushed: true, current: 'tere' }), event: { kind: 'stop' }, then: { running: false, flushed: false, current: '' }, effects: [assembler({ op: 'final', text: 'tere' }), assembler({ op: 'releaseNow' }), ...teardown] },
  { name: 'stop, strict, while a flush waits: unverified words never go', given: strict({ flushed: true, current: SPEAKING, authorized: decision() }), event: { kind: 'stop' }, then: { running: false, authorized: null }, effects: [assembler({ op: 'releaseNow' }), ...teardown] },
  { name: 'stop with timers running cancels each', given: local({ settling: 'jah', retry: true, flushWait: true }), event: { kind: 'stop' }, then: { settling: '', retry: false, flushWait: false }, effects: [{ kind: 'cancelTimer', name: 'flushWait' }, { kind: 'cancelTimer', name: 'retry' }, { kind: 'cancelTimer', name: 'settle' }, ...teardown] },

  // ---- audio ----
  { name: 'a frame goes when the socket takes it', given: local(), event: { kind: 'frame', open: true, buffered: 0 }, then: { dropping: false }, effects: [{ kind: 'sendFrame' }] },
  { name: 'a frame past MAX_BUFFERED_BYTES is dropped and the lag reported', given: local(), event: { kind: 'frame', open: true, buffered: MAX_BUFFERED_BYTES + 64 }, then: { dropping: true }, effects: [{ kind: 'lag', ms: 2001 }] },
  { name: 'the first frame sent after dropping ends the lag', given: local({ dropping: true }), event: { kind: 'frame', open: true, buffered: 0 }, then: { dropping: false }, effects: [{ kind: 'lag', ms: 0 }, { kind: 'sendFrame' }] },
  { name: 'a frame with the socket down: nothing', given: local(), event: { kind: 'frame', open: false, buffered: 0 }, then: {}, effects: [] },
  { name: 'the microphone is blocked: stop and say so', given: local(), event: { kind: 'micBlocked' }, then: { running: false }, effects: [...teardown, { kind: 'error', message: MIC_BLOCKED }] },
  { name: 'the microphone fails after stop: nothing', given: local({ running: false }), event: { kind: 'micBlocked' }, then: {}, effects: [] },

  // ---- the assembler's deliveries ----
  { name: 'delivered, mode off: the utterance', given: local(), event: { kind: 'delivered', text: 'tere' }, then: {}, effects: [{ kind: 'utterance', text: 'tere' }] },
  { name: 'delivered, strict: with the newest authorized decision', given: strict({ authorized: decision() }), event: { kind: 'delivered', text: 'tere' }, then: {}, effects: [{ kind: 'utterance', text: 'tere', decision: decision() }] },
  { name: 'delivered, strict, nothing authorized (a lost connection): nothing', given: strict(), event: { kind: 'delivered', text: 'tere' }, then: {}, effects: [] },
  { name: 'continued, mode off', given: local(), event: { kind: 'continued', text: 'tere ja head aega', added: 'ja head aega' }, then: {}, effects: [{ kind: 'continued', text: 'tere ja head aega', added: 'ja head aega' }] },
  { name: 'continued, strict: with the decision', given: strict({ authorized: decision() }), event: { kind: 'continued', text: 'a ja b', added: 'ja b' }, then: {}, effects: [{ kind: 'continued', text: 'a ja b', added: 'ja b', decision: decision() }] },

  // ---- requests that wait for the socket ----
  { name: 'endpoint mode with the socket open: told', given: local(), event: { kind: 'endpointMode', mode: 'dictation', open: true }, then: { endpointWanted: 'dictation', endpointTold: 'dictation' }, effects: [{ kind: 'send', message: { type: 'endpoint', mode: 'dictation' } }] },
  { name: 'endpoint mode already told: not again', given: local({ endpointTold: 'dictation' }), event: { kind: 'endpointMode', mode: 'dictation', open: true }, then: {}, effects: [] },
  { name: 'endpoint mode before ready: wanted, told at ready', given: local(), event: { kind: 'endpointMode', mode: 'command', open: false }, then: { endpointWanted: 'command', endpointTold: null }, effects: [] },
  { name: 'enrol before ready: waits', given: local(), event: { kind: 'enrol', seconds: 8, open: false }, then: { enrolWanted: 8 }, effects: [] },
  { name: 'enrol when stopped: nothing', given: local({ running: false }), event: { kind: 'enrol', seconds: 8, open: true }, then: { enrolWanted: null }, effects: [] },
  { name: 'enrolScript: sent', given: local({ scriptWanted: 6 }), event: { kind: 'enrolScript', phrases: 6, open: true }, then: { scriptWanted: null }, effects: [{ kind: 'send', message: { type: 'enrolScript', phrases: 6 } }] },
  { name: 'enrolFinish: the waiting script is forgotten, the finish sent', given: local({ scriptWanted: 6 }), event: { kind: 'enrolFinish', open: true }, then: { scriptWanted: null }, effects: [{ kind: 'send', message: { type: 'enrolFinish' } }] },
  { name: 'a speaker request before ready: waits in order', given: local({ speakerWanted: ['speakerStatus'] }), event: { kind: 'speaker', request: 'profileDelete', open: false }, then: { speakerWanted: ['speakerStatus', 'profileDelete'] }, effects: [] },
]

describe('round 13 (SPEECH): the local recogniser machine, row by row', () => {
  for (const row of rows) {
    it(row.name, () => {
      const before = structuredClone(row.given)
      const out = localStep(row.given, row.event)
      expect(out.effects).toEqual(row.effects)
      expect(out.state).toMatchObject(row.then)
      expect(row.given).toEqual(before)
    })
  }

  it('every event kind and every server message the machine reads has a row', () => {
    const kinds = new Set(rows.map((row) => row.event.kind))
    const all: LocalEvent['kind'][] = ['start', 'stop', 'flush', 'endpointMode', 'enrol', 'enrolScript', 'enrolFinish', 'speaker', 'message', 'closed', 'frame', 'micBlocked', 'timer', 'delivered', 'continued']
    expect([...kinds].sort()).toEqual([...all].sort())
    const messages = new Set(rows.flatMap((row) => (row.event.kind === 'message' ? [row.event.message.type] : [])))
    expect([...messages].sort()).toEqual(['activity', 'final', 'partial', 'pause', 'ready', 'rejected', 'speakerSession', 'unavailable'])
    const timers = new Set(rows.flatMap((row) => (row.event.kind === 'timer' ? [row.event.name] : [])))
    expect([...timers].sort()).toEqual(['flushWait', 'retry', 'settle'])
  })
})
