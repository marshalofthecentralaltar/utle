// The in-page engine: the queue keeps up (moved from extension/src/engine.test.ts, round 13)
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BoxState } from '../../../../src/browser/protocol.ts'
import type { IntentAnswer } from '../../../../src/core/pageIntent.ts'
import { STRINGS } from '../../../../src/core/strings.ts'
import { ASK_TIMEOUT_MS, INTENT_LOOP_BUDGET_MS, LAG_SHOWN_MS, SETTLE_MS, STALE_MS } from '../../engine.ts'
import type { AskFailure } from '../../engine.ts'
import { asking, answer, setup, texts } from './builders.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('the queue keeps up (round 3)', () => {
  const armed: BoxState = { present: true, text: 'Tere.', armed: true }
  const unarmed: BoxState = { present: false, text: '', armed: false }
  const goTo = (url: string): IntentAnswer['intent'] => ({ kind: 'command', command: { kind: 'goTo', url } })
  const scroll: IntentAnswer['intent'] = { kind: 'command', command: { kind: 'scroll', direction: 'down' } }
  const after = (ms: number, a: IntentAnswer | AskFailure) => new Promise<IntentAnswer | AskFailure>((resolve) => setTimeout(() => resolve(a), ms))
  /** The first question is answered at once, the second never (the engine must give it up itself). */
  const thenHang = (first: IntentAnswer) => {
    let n = 0
    return () => (n++ === 0 ? Promise.resolve(first) : new Promise<IntentAnswer>(() => undefined))
  }

  it('an utterance that waited longer than STALE_MS gets the rules alone, with the catching-up suffix', async () => {
    vi.useFakeTimers()
    // The first typing holds the queue longer than STALE_MS; the second utterance waits behind it.
    const t = setup({ logic: asking, box: armed, setTextMs: STALE_MS + 500, ask: () => Promise.resolve(answer({ kind: 'dictate', text: 'a' })) })
    t.engine.start()
    t.say('a')
    await vi.advanceTimersByTimeAsync(100)
    t.say('b')
    await vi.advanceTimersByTimeAsync(STALE_MS * 3)
    await t.engine.idle()
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'setText', 'readBox', 'setText'])
    expect(t.page().text).toBe('Tere.ab')
    expect(t.asked).toHaveLength(0)
    expect(t.state.line).toBe(`tehtud ${STRINGS.et.inpage.catchingUp}`)
    expect(t.thinking).toEqual([])
  })

  it('a fresh utterance gets no suffix', async () => {
    const t = setup({ logic: asking, box: armed, ask: () => Promise.resolve(answer({ kind: 'dictate', text: 'a' })) })
    t.engine.start()
    t.say('a')
    await t.engine.idle()
    expect(t.state.line).toBe('tehtud')
  })

  it('barge-in: a new utterance stops a multi-step loop after the command in hand, and aborts the question in flight', async () => {
    vi.useFakeTimers()
    const t = setup({ logic: asking, box: unarmed, ask: thenHang(answer(goTo('https://www.youtube.com/'), 'lähen', false)) })
    t.engine.start()
    t.say('mine youtube\'i ja otsi kassivideod')
    await vi.advanceTimersByTimeAsync(SETTLE_MS + 100)
    // The first step ran; the second question is in flight.
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'goTo', 'readPage'])
    expect(t.signals[1]?.aborted).toBe(false)
    t.say('vaikus')
    await vi.advanceTimersByTimeAsync(100)
    expect(t.signals[1]?.aborted).toBe(true)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'goTo', 'readPage', 'readBox'])
    expect(t.asked).toHaveLength(2)
    expect(t.state.line).toBe('midagi')
    expect(t.state.thinking).toBe(false)
    await vi.advanceTimersByTimeAsync(ASK_TIMEOUT_MS * 2)
    expect(t.asked).toHaveLength(2)
  })

  it('barge-in: a new utterance arriving during a step lets the step finish and asks for no further one', async () => {
    vi.useFakeTimers()
    const t = setup({ logic: asking, box: unarmed, goToMs: 1000, ask: () => Promise.resolve(answer(goTo('https://www.youtube.com/'), 'lähen', false)) })
    t.engine.start()
    t.say('mine youtube\'i ja otsi kassivideod')
    await vi.advanceTimersByTimeAsync(100)
    t.say('vaikus')
    await vi.advanceTimersByTimeAsync(3000)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'goTo', 'readBox'])
    expect(t.asked).toHaveLength(1)
  })

  it('barge-in: a question still being asked for the first step is given up, the rules\' step runs, and the newcomer goes on', async () => {
    vi.useFakeTimers()
    const t = setup({ logic: asking, box: { present: true, text: '', armed: false }, ask: () => new Promise(() => undefined) })
    t.engine.start()
    t.say('a')
    await vi.advanceTimersByTimeAsync(10)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage'])
    t.say('vaikus')
    await vi.advanceTimersByTimeAsync(10)
    expect(t.signals[0]?.aborted).toBe(true)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'setText', 'readBox'])
    expect(t.state.line).toBe('midagi')
    expect(t.state.thinking).toBe(false)
  })

  it('barge-in: a queued job is not cancelled', async () => {
    vi.useFakeTimers()
    // Review R3 M3: "mine" runs a slow page command; "otsi ilm" queues behind it; "vaikus" arrives
    // while the page command still runs. The queued one has started no model work, so it is still asked.
    const t = setup({ logic: asking, box: unarmed, goToMs: 1000, ask: () => Promise.resolve(answer(scroll, 'kerin')) })
    t.engine.start()
    t.say('mine')
    await vi.advanceTimersByTimeAsync(10)
    t.say('otsi ilm')
    await vi.advanceTimersByTimeAsync(10)
    t.say('vaikus')
    await vi.advanceTimersByTimeAsync(2000)
    expect(t.asked.map((r) => r.utterance)).toEqual(['otsi ilm'])
    // Round 10 (#5, 34.3): the rules' goTo reads the page first (a login in progress opens beside).
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'goTo', 'readBox', 'readPage', 'scroll', 'readBox'])
    expect(t.signals[0]?.aborted).toBe(false)
  })

  it('barge-in: a running model ask is cancelled', async () => {
    vi.useFakeTimers()
    // The first utterance's question is in flight; the second queues; the third arrives. Only the
    // question in flight is given up (the rules' step runs for it); the queued one is still asked.
    let n = 0
    const t = setup({ logic: asking, box: unarmed, ask: () => (n++ === 0 ? new Promise<IntentAnswer>(() => undefined) : Promise.resolve(answer(scroll, 'kerin'))) })
    t.engine.start()
    t.say('a')
    await vi.advanceTimersByTimeAsync(10)
    expect(t.asked).toHaveLength(1)
    t.say('otsi ilm')
    t.say('vaikus')
    await vi.advanceTimersByTimeAsync(10)
    expect(t.signals[0]?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(t.asked.map((r) => r.utterance)).toEqual(['a', 'otsi ilm'])
    expect(t.signals[1]?.aborted).toBe(false)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'setText', 'readBox', 'readPage', 'scroll', 'readBox'])
    expect(t.state.line).toBe('midagi')
  })

  it('two dictations in a row do not wait for each other\'s verification: the second is typed before the first\'s answer', async () => {
    vi.useFakeTimers()
    const t = setup({ logic: asking, box: armed, ask: () => after(1000, answer({ kind: 'dictate', text: 'x' })) })
    t.engine.start()
    t.say('a')
    await vi.advanceTimersByTimeAsync(10)
    t.say('b')
    await vi.advanceTimersByTimeAsync(10)
    expect(texts(t.ran)).toEqual(['Tere.a', 'readPage', 'Tere.ab', 'readPage'])
    // The first verification was given up for the newer words; the second runs.
    expect(t.signals[0]?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(t.asked).toHaveLength(2)
    expect(t.signals[1]?.aborted).toBe(false)
    expect(t.page().text).toBe('Tere.ab')
    expect(t.state.thinking).toBe(false)
  })

  it('a send waits for the verification pending and does not cancel it', async () => {
    vi.useFakeTimers()
    const t = setup({ logic: asking, box: armed, ask: () => after(1000, answer({ kind: 'dictate', text: 'tulen' })) })
    t.engine.start()
    t.say('tulen')
    await vi.advanceTimersByTimeAsync(10)
    t.say('saada')
    await vi.advanceTimersByTimeAsync(500)
    expect(t.signals[0]?.aborted).toBe(false)
    expect(texts(t.ran)).toEqual(['Tere.tulen', 'readPage'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(texts(t.ran)).toEqual(['Tere.tulen', 'readPage', 'pressSend'])
    expect(t.boxes.map((b) => b.text)).toEqual(['Tere.', 'Tere.tulen'])
  })

  it('a send still gives up a multi-step loop', async () => {
    vi.useFakeTimers()
    const t = setup({ logic: asking, box: unarmed, ask: thenHang(answer(goTo('https://www.youtube.com/'), 'lähen', false)) })
    t.engine.start()
    t.say('mine youtube\'i ja otsi kassivideod')
    await vi.advanceTimersByTimeAsync(SETTLE_MS + 100)
    t.say('saada')
    await vi.advanceTimersByTimeAsync(100)
    expect(t.signals[1]?.aborted).toBe(true)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'goTo', 'readPage', 'readBox', 'pressSend'])
  })

  it('a command verdict that comes after the box has changed touches nothing and says so', async () => {
    vi.useFakeTimers()
    const t = setup({ logic: asking, box: armed, ask: () => after(1000, answer(scroll)) })
    t.engine.start()
    t.say('keri alla palun')
    await vi.advanceTimersByTimeAsync(100)
    t.edit('Tere.keri alla palun ja veel')
    await vi.advanceTimersByTimeAsync(2000)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'setText', 'readPage', 'readBox'])
    expect(t.page().text).toBe('Tere.keri alla palun ja veel')
    expect(t.state.line).toBe(STRINGS.et.inpage.lateCommand('keri alla palun'))
    expect(t.state.thinking).toBe(false)
  })

  it('a command verdict that comes while the box reads as typed takes the words back and runs', async () => {
    vi.useFakeTimers()
    const t = setup({ logic: asking, box: armed, ask: () => after(1000, answer(scroll)) })
    t.engine.start()
    t.say('keri alla palun')
    await vi.advanceTimersByTimeAsync(2000)
    expect(texts(t.ran)).toEqual(['Tere.keri alla palun', 'readPage', 'Tere.', 'scroll'])
    expect(t.page().text).toBe('Tere.')
    expect(t.state.line).toBe('tehtud')
  })

  it('a verification whose typing failed still runs the command, without a revert', async () => {
    const t = setup({ logic: asking, box: armed, answers: (c) => (c.kind === 'setText' ? { ok: false, code: 'not_found', message: 'no box' } : { ok: true }), ask: () => Promise.resolve(answer(scroll)) })
    t.engine.start()
    t.say('keri alla palun')
    await t.engine.idle()
    expect(texts(t.ran)).toEqual(['Tere.keri alla palun', 'readPage', 'scroll'])
  })

  it('thinking stays on while any question is in flight', async () => {
    vi.useFakeTimers()
    const t = setup({ logic: asking, box: armed, ask: () => after(1000, answer({ kind: 'dictate', text: 'x' })) })
    t.engine.start()
    t.say('a')
    await vi.advanceTimersByTimeAsync(10)
    t.say('saada')
    await vi.advanceTimersByTimeAsync(10)
    expect(t.state.thinking).toBe(true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(t.thinking).toEqual([true, false])
  })

  it('the loop takes no further step after INTENT_LOOP_BUDGET_MS, now 15 s', () => {
    expect(INTENT_LOOP_BUDGET_MS).toBe(15_000)
    expect(STALE_MS).toBe(3000)
  })

  it('the lag threshold is below the server\'s 1500 ms backlog, where every drop is reported', () => {
    expect(LAG_SHOWN_MS).toBeLessThan(1500)
  })

  it('clears the lag line when listening stops, since the server then sends no lag of 0', () => {
    const t = setup()
    t.engine.start()
    t.lag(LAG_SHOWN_MS + 500)
    expect(t.lags).toEqual([LAG_SHOWN_MS + 500])
    t.engine.stop()
    expect(t.lags).toEqual([LAG_SHOWN_MS + 500, 0])
    expect(t.state.lag).toBe(0)
    t.engine.start()
    t.engine.stop()
    expect(t.lags).toEqual([LAG_SHOWN_MS + 500, 0])
  })

  it('publishes the recogniser\'s lag above LAG_SHOWN_MS and clears it once below', () => {
    const t = setup()
    t.lag(500)
    expect(t.lags).toEqual([])
    t.lag(LAG_SHOWN_MS + 500)
    expect(t.lags).toEqual([LAG_SHOWN_MS + 500])
    t.lag(LAG_SHOWN_MS + 900)
    t.lag(1000)
    expect(t.lags).toEqual([LAG_SHOWN_MS + 500, LAG_SHOWN_MS + 900, 0])
    t.lag(0)
    expect(t.lags).toEqual([LAG_SHOWN_MS + 500, LAG_SHOWN_MS + 900, 0])
  })
})
