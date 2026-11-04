// The in-page engine: multi-step utterances (M7.2) (moved from extension/src/engine.test.ts, round 13)
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BoxState } from '../../../../src/browser/protocol.ts'
import type { IntentAnswer } from '../../../../src/core/pageIntent.ts'
import { STRINGS } from '../../../../src/core/strings.ts'
import { INTENT_LOOP_BUDGET_MS, MAX_STEP_FAILURES, SETTLE_MS } from '../../engine.ts'
import { MAX_INTENT_STEPS } from '../../../../src/core/pageIntent.ts'
import { asking, answer, setup, texts } from './builders.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('multi-step utterances (M7.2)', () => {
  const unarmed: BoxState = { present: false, text: '', armed: false }
  const goTo = (url: string): IntentAnswer['intent'] => ({ kind: 'command', command: { kind: 'goTo', url } })
  const click = (id: number): IntentAnswer['intent'] => ({ kind: 'command', command: { kind: 'clickItem', id } })

  /** Answers in order; the last one repeats. */
  const script = (...answers: IntentAnswer[]) => {
    let i = 0
    return () => Promise.resolve(answers[Math.min(i++, answers.length - 1)] as IntentAnswer)
  }

  it('runs a second step after a fresh look at the page when the model says it is not done', async () => {
    const t = setup({
      logic: asking,
      box: unarmed,
      ask: script(answer(goTo('https://www.youtube.com/'), 'lähen youtube\'i', false), answer({ kind: 'command', command: { kind: 'siteSearch', query: 'kassivideod' } }, 'otsin', true)),
    })
    t.engine.start()
    t.say('mine youtube\'i ja otsi kassivideod')
    await t.engine.idle()
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'goTo', 'readPage', 'siteSearch'])
    expect(t.asked).toHaveLength(2)
    expect(t.asked[0]?.steps).toBeUndefined()
    expect(t.asked[1]?.utterance).toBe('mine youtube\'i ja otsi kassivideod')
    expect(t.asked[1]?.steps).toEqual([{ action: 'command goTo', say: 'lähen youtube\'i', ok: true, message: '' }])
    expect(t.asked[1]?.recent).toEqual([])
    expect(t.state.line).toBe('tehtud')
    expect(t.state.thinking).toBe(false)
  })

  it('keeps thinking across the steps, shows each step\'s say, and stops thinking at the end', async () => {
    const seen: { thinking: boolean; line: string }[] = []
    const t = setup({
      logic: asking,
      box: unarmed,
      ask: (request) => {
        seen.push({ thinking: t.state.thinking ?? false, line: t.state.line ?? '' })
        return request.steps === undefined ? Promise.resolve(answer(goTo('https://www.youtube.com/'), 'lähen', false)) : Promise.resolve(answer(click(2), 'vajutan', true))
      },
    })
    t.engine.start()
    t.say('mine youtube\'i ja vajuta otsi')
    await t.engine.idle()
    // Round 5: the "ja" makes the ask careful, so the longer thinking line shows.
    expect(seen).toEqual([
      { thinking: true, line: STRINGS.et.inpage.thinkingLong },
      { thinking: true, line: 'tehtud' },
    ])
    expect(t.thinking).toEqual([true, false])
    expect(t.state.thinking).toBe(false)
  })

  it('names the item in the step it reports', async () => {
    const t = setup({ logic: asking, box: unarmed, ask: script(answer(click(3), 'vaata hiljem', false), answer({ kind: 'unclear', say: 'Valmis.' })) })
    t.engine.start()
    t.say('pane vaata hiljem ja mängi')
    await t.engine.idle()
    expect(t.asked[1]?.steps).toEqual([{ action: 'command clickItem 3', say: 'vaata hiljem', ok: true, message: '' }])
  })

  it('stops at MAX_INTENT_STEPS steps however long the model says it is not done', async () => {
    const t = setup({ logic: asking, box: unarmed, ask: script(answer({ kind: 'command', command: { kind: 'scroll', direction: 'down' } }, 'kerin', false)) })
    t.engine.start()
    t.say('keri päris alla')
    await t.engine.idle()
    expect(t.asked).toHaveLength(MAX_INTENT_STEPS)
    expect(t.ran.filter((c) => c.kind === 'scroll')).toHaveLength(MAX_INTENT_STEPS)
    expect(t.asked[MAX_INTENT_STEPS - 1]?.steps).toHaveLength(MAX_INTENT_STEPS - 1)
    expect(t.state.thinking).toBe(false)
  })

  it('reports one failed step back to the model, and stops after MAX_STEP_FAILURES failures', async () => {
    const t = setup({
      logic: asking,
      box: unarmed,
      answers: (c) => (c.kind === 'clickItem' ? { ok: false, code: 'not_found', message: 'gone' } : { ok: true }),
      ask: script(answer(click(1), 'avan', false)),
    })
    t.engine.start()
    t.say('ava esimene ja mängi')
    await t.engine.idle()
    expect(t.asked).toHaveLength(MAX_STEP_FAILURES)
    expect(t.asked[1]?.steps).toEqual([{ action: 'command clickItem 1', say: 'avan', ok: false, message: 'viga: gone' }])
    expect(t.state.line).toBe('viga: gone')
    expect(t.state.thinking).toBe(false)
  })

  it('asks once more after a failed step even when the model said it was done', async () => {
    let clicks = 0
    const t = setup({
      logic: asking,
      box: unarmed,
      answers: (c) => (c.kind === 'clickItem' && clicks++ === 0 ? { ok: false, code: 'not_found', message: 'gone' } : { ok: true }),
      ask: script(answer(click(1), 'avan koerte video', true), answer({ kind: 'command', command: { kind: 'siteSearch', query: 'koer' } }, 'otsin koer', true)),
    })
    t.engine.start()
    t.say('ava koerte video')
    await t.engine.idle()
    expect(t.asked).toHaveLength(2)
    expect(t.asked[1]?.steps).toEqual([{ action: 'command clickItem 1', say: 'avan koerte video', ok: false, message: 'viga: gone' }])
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'clickItem', 'readPage', 'siteSearch'])
  })

  it('a failed step followed by a good one goes on', async () => {
    let clicks = 0
    const t = setup({
      logic: asking,
      box: unarmed,
      answers: (c) => (c.kind === 'clickItem' && clicks++ === 0 ? { ok: false, code: 'not_found', message: 'gone' } : { ok: true }),
      ask: script(answer(click(1), 'avan', false), answer(click(2), 'avan teise', false), answer({ kind: 'command', command: { kind: 'media', action: 'play' } }, 'mängin', true)),
    })
    t.engine.start()
    t.say('ava esimene ja mängi')
    await t.engine.idle()
    expect(t.asked).toHaveLength(3)
    expect(t.asked[2]?.steps?.map((s) => s.ok)).toEqual([false, true])
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'clickItem', 'readPage', 'clickItem', 'readPage', 'media'])
  })

  it('an unclear answer mid-loop stops the loop and shows its say', async () => {
    const t = setup({ logic: asking, box: unarmed, ask: script(answer(goTo('https://www.youtube.com/'), 'lähen', false), answer({ kind: 'unclear', say: 'Ei leia otsingut.' })) })
    t.engine.start()
    t.say('mine youtube\'i ja otsi kassivideod')
    await t.engine.idle()
    expect(t.asked).toHaveLength(2)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'goTo', 'readPage'])
    expect(t.state.line).toBe('Ei leia otsingut.')
    expect(t.state.thinking).toBe(false)
  })

  it('the model failing mid-loop stops the loop with the last step\'s line', async () => {
    let n = 0
    const t = setup({
      logic: asking,
      box: unarmed,
      ask: () => (n++ === 0 ? Promise.resolve(answer(goTo('https://www.youtube.com/'), 'lähen', false)) : Promise.resolve({ error: 'unreachable' })),
    })
    t.engine.start()
    t.say('mine youtube\'i ja otsi kassivideod')
    await t.engine.idle()
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'goTo', 'readPage'])
    expect(t.state.line).toBe('tehtud')
  })

  it('type-first into an armed box also follows the model\'s further steps', async () => {
    const t = setup({
      logic: asking,
      box: { present: true, text: 'Tere.', armed: true },
      ask: script(answer({ kind: 'command', command: { kind: 'openConversation', name: 'Mari' } }, 'avan Mari', false), answer({ kind: 'dictate', text: 'jõuan' }, 'kirjutan', true)),
    })
    t.engine.start()
    t.say('ava Mari vestlus ja kirjuta et jõuan')
    await t.engine.idle()
    expect(texts(t.ran)).toEqual(['Tere.ava Mari vestlus ja kirjuta et jõuan', 'readPage', 'Tere.', 'openConversation', 'readPage', 'Tere.jõuan'])
    // The second look at the page is the page as it is, not with the base text put over it.
    expect(t.asked[1]?.page.box.text).toBe('Tere.')
    expect(t.asked[1]?.steps).toEqual([{ action: 'command openConversation', say: 'avan Mari', ok: true, message: '' }])
  })

  it('takes no further step once INTENT_LOOP_BUDGET_MS has passed since the utterance arrived', async () => {
    vi.useFakeTimers()
    const slow = Math.ceil(INTENT_LOOP_BUDGET_MS / 2) + 1
    const t = setup({ logic: asking, box: unarmed, goToMs: slow, ask: script(answer(goTo('https://www.youtube.com/'), 'lähen', false)) })
    t.engine.start()
    t.say('mine youtube\'i ja otsi kassivideod')
    await vi.advanceTimersByTimeAsync(INTENT_LOOP_BUDGET_MS * 3)
    // Two slow goTos (plus SETTLE_MS between them) pass the budget; without it the loop would have run MAX_INTENT_STEPS of them.
    expect(slow + SETTLE_MS + slow).toBeGreaterThan(INTENT_LOOP_BUDGET_MS)
    expect(t.ran.filter((c) => c.kind === 'goTo')).toHaveLength(2)
    expect(t.asked).toHaveLength(2)
    expect(t.state.thinking).toBe(false)
  })
})
