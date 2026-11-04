// Browser-side recogniser: the endpoint mode and the pause (moved from src/speech/local.test.ts, round 13)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COMMAND_FORMS } from '../../../core/commandPrefix.ts'
import { INSTANT_SETTLE_MS, verdictFor } from '../../asrProtocol.ts'
import type { SpeakerDecision } from '../../asrProtocol.ts'
import { RECONNECT_MS, createLocalRecognizer } from '../../local.ts'
import { FakeSocket, FakeAudio } from './builders.ts'

// ---------- round 10 (#7, ARCHITECTURE 33.2 and 33.3): the endpoint mode on the wire, acting on a pause ----------
describe('the endpoint mode and the pause (round 10, #7)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    FakeSocket.made = []
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("lane LATE review 2: the detector's onset (activity, onset) restarts the hold of a held final, so the words after a pause join it", () => {
    const { r, socket, utterances } = setup()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'final', text: 'keri natuke' })
    vi.advanceTimersByTime(600)
    socket().says({ type: 'activity', onset: true })
    vi.advanceTimersByTime(600)
    expect(utterances).toEqual([])
    socket().says({ type: 'final', text: 'alla' })
    vi.advanceTimersByTime(800)
    expect(utterances).toEqual([['keri natuke alla', undefined]])
  })

  it('lane LATE review 2: bounded: a second onset with no words does not hold the final again (at most two holds, where main had one)', () => {
    const { r, socket, utterances } = setup()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'final', text: 'keri natuke' })
    vi.advanceTimersByTime(600)
    socket().says({ type: 'activity', onset: true })
    vi.advanceTimersByTime(600)
    socket().says({ type: 'activity', onset: true })
    // The first onset held it ONSET_HOLD_MS from 600 ms; the second one adds nothing: released by 1800 ms.
    vi.advanceTimersByTime(550)
    expect(utterances).toEqual([])
    vi.advanceTimersByTime(100)
    expect(utterances).toEqual([['keri natuke', undefined]])
  })
  const setup = (options: { onlyOwner?: boolean; longerCommands?: readonly string[] } = {}) => {
    const utterances: Array<[string, SpeakerDecision | undefined]> = []
    const stable: Array<[string, SpeakerDecision | undefined]> = []
    const r = createLocalRecognizer(
      { onUtterance: (text, decision) => utterances.push([text, decision]), onInterim: () => undefined, onError: () => undefined, onStable: (text, decision) => stable.push([text, decision]) },
      (text) => ['keri alla', 'saada', 'vaigista', 'mine tagasi'].includes(text),
      {
        onUnavailable: () => undefined,
        connect: (events) => new FakeSocket(events),
        audio: () => new FakeAudio(),
        keepTrying: true,
        ...(options.onlyOwner === true ? { onlyOwner: true } : {}),
        ...(options.longerCommands === undefined ? {} : { longerCommands: options.longerCommands }),
      },
    )
    const socket = (): FakeSocket => {
      const s = FakeSocket.made.at(-1)
      if (!s) throw new Error('no socket')
      return s
    }
    const endpoints = (s: FakeSocket): unknown[] => s.sent.filter((d): d is string => typeof d === 'string').map((d) => JSON.parse(d) as { type: string }).filter((m) => m.type === 'endpoint')
    return { r, utterances, stable, socket, endpoints }
  }

  it('tells the server the mode: at once on an open socket, the newest one again after every ready', () => {
    const { r, socket, endpoints } = setup()
    r.setEndpointMode?.('dictation')
    r.start()
    expect(endpoints(socket())).toEqual([])
    socket().says({ type: 'ready' })
    expect(endpoints(socket())).toEqual([{ type: 'endpoint', mode: 'dictation' }])
    r.setEndpointMode?.('command')
    r.setEndpointMode?.('command')
    expect(endpoints(socket())).toEqual([{ type: 'endpoint', mode: 'dictation' }, { type: 'endpoint', mode: 'command' }])
    // A reconnect: the new socket is told the mode right after its ready.
    socket().drops()
    vi.advanceTimersByTime(RECONNECT_MS[0])
    socket().says({ type: 'ready' })
    expect(endpoints(socket())).toEqual([{ type: 'endpoint', mode: 'command' }])
  })

  it('round 10 prompt 6 (QUICK, 32.3, review 2): the stable words go to onStable only when the final arrives, before the hold delivers it, never at the pause; only the owner: never for a pause or an unauthorized final', () => {
    const { r, socket, utterances, stable } = setup()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'partial', text: 'jõuan kell viis' })
    expect(stable).toEqual([])
    socket().says({ type: 'pause', text: 'jõuan kell viis' })
    expect(stable).toEqual([])
    socket().says({ type: 'final', text: 'jõuan kell viis' })
    expect(stable).toEqual([['jõuan kell viis', undefined]])
    // The hold still holds the final: nothing delivered yet.
    expect(utterances).toEqual([])
    vi.advanceTimersByTime(5000)
    expect(utterances).toEqual([['jõuan kell viis', undefined]])

    FakeSocket.made = []
    const owner = setup({ onlyOwner: true })
    owner.r.start()
    owner.socket().says({ type: 'ready' })
    owner.socket().says({ type: 'pause', text: 'jõuan kell viis' })
    owner.socket().says({ type: 'final', text: 'jõuan kell viis' })
    vi.advanceTimersByTime(5000)
    expect(owner.stable).toEqual([])
    expect(owner.utterances).toEqual([])
  })

  it('a partial a rule knows that no longer command goes on from, then the pause for the same words: run at once, and its final is not run again', () => {
    const { r, socket, utterances } = setup()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'partial', text: 'vaigista' })
    socket().says({ type: 'pause', text: 'vaigista' })
    expect(utterances).toEqual([['vaigista', undefined]])
    socket().says({ type: 'final', text: 'vaigista' })
    vi.advanceTimersByTime(5000)
    expect(utterances).toEqual([['vaigista', undefined]])
  })

  it('"keri alla", then a pause mid-command: nothing runs early; the final "keri alla kaks minutit" is one utterance', () => {
    const { r, socket, utterances } = setup()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'partial', text: 'keri alla' })
    socket().says({ type: 'pause', text: 'keri alla' })
    expect(utterances).toEqual([])
    // Nor on the settle of round 3.
    vi.advanceTimersByTime(INSTANT_SETTLE_MS * 2)
    expect(utterances).toEqual([])
    socket().says({ type: 'partial', text: 'keri alla kaks minutit' })
    socket().says({ type: 'final', text: 'keri alla kaks minutit' })
    vi.advanceTimersByTime(5000)
    expect(utterances).toEqual([['keri alla kaks minutit', undefined]])
  })

  it('"keri alla" said alone still runs as soon as its final comes (the final is never held)', () => {
    const { r, socket, utterances } = setup()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'partial', text: 'keri alla' })
    socket().says({ type: 'pause', text: 'keri alla' })
    socket().says({ type: 'final', text: 'keri alla' })
    expect(utterances).toEqual([['keri alla', undefined]])
  })

  it('a phrase added to the help page that goes on from a command ("mine tagasi sinna kus ma olin") keeps "mine tagasi" from running early', () => {
    const { r, socket, utterances } = setup({ longerCommands: [...COMMAND_FORMS, 'mine tagasi sinna kus ma olin'] })
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'partial', text: 'mine tagasi' })
    socket().says({ type: 'pause', text: 'mine tagasi' })
    vi.advanceTimersByTime(INSTANT_SETTLE_MS * 2)
    expect(utterances).toEqual([])
    socket().says({ type: 'final', text: 'mine tagasi sinna kus ma olin' })
    vi.advanceTimersByTime(5000)
    expect(utterances).toEqual([['mine tagasi sinna kus ma olin', undefined]])
  })

  it('a pause for words no rule knows, or for words that are no longer the partial, runs nothing early', () => {
    const { r, socket, utterances } = setup()
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'partial', text: 'tere Karin' })
    socket().says({ type: 'pause', text: 'tere Karin' })
    expect(utterances).toEqual([])
    socket().says({ type: 'partial', text: 'saada' })
    socket().says({ type: 'pause', text: 'saad' })
    expect(utterances).toEqual([])
  })

  it('only the owner on: a rule-matching partial and a pause run nothing before the verified final (0 commands)', () => {
    const { r, socket, utterances } = setup({ onlyOwner: true })
    r.start()
    socket().says({ type: 'ready' })
    socket().says({ type: 'speakerSession', sessionId: 's1', profileVersion: 'v1' })
    // A server that should not send these: the client still runs nothing on them.
    socket().says({ type: 'partial', text: 'keri alla' })
    socket().says({ type: 'activity' })
    socket().says({ type: 'pause', text: 'keri alla' })
    vi.advanceTimersByTime(INSTANT_SETTLE_MS * 3)
    expect(utterances).toEqual([])
    const d: SpeakerDecision = { segmentId: 1, sessionId: 's1', profileVersion: 'v1', verdict: verdictFor('verified_owner'), reason: 'verified_owner', timings: { judgeMs: 1 } }
    socket().says({ type: 'final', text: 'keri alla', speaker: 'owner', segment: 1, decision: d })
    vi.advanceTimersByTime(5000)
    expect(utterances.map(([text]) => text)).toEqual(['keri alla'])
  })
})
