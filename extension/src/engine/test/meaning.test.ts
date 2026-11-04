// The in-page engine: understanding by meaning (M7) (moved from extension/src/engine.test.ts, round 13)
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BoxState } from '../../../../src/browser/protocol.ts'
import { STRINGS } from '../../../../src/core/strings.ts'
import { ASK_TIMEOUT_MS, LONG_UTTERANCE_WORDS } from '../../engine.ts'
import type { InpageLogic } from '../../engine.ts'
import { logic, asking, previewing, ITEMS, TABS, answer, SENTENCE, setup, texts } from './builders.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('understanding by meaning (M7)', () => {
  const armed: BoxState = { present: true, text: 'Tere.', armed: true }

  // M7.2: a short dictation into an armed box is typed first and verified after (the "type-first"
  // tests below). The box as the model sees it is the base: the box before the words.
  it('types a short dictation into an armed box at once, then asks the model; a command takes the words back and runs', async () => {
    const t = setup({ logic: asking, box: armed, ask: () => Promise.resolve(answer({ kind: 'command', command: { kind: 'clickItem', id: 3 } }, 'vaata hiljem')) })
    t.engine.start()
    t.say('pane vaata hiljem')
    await t.engine.idle()
    expect(texts(t.ran)).toEqual(['Tere.pane vaata hiljem', 'readPage', 'Tere.', 'clickItem'])
    expect(t.thinking).toEqual([true, false])
    expect(t.asked).toHaveLength(1)
    expect(t.asked[0]).toMatchObject({ lang: 'et', utterance: 'pane vaata hiljem', tabs: TABS, recent: [] })
    expect(t.asked[0]?.steps).toBeUndefined()
    expect(t.asked[0]?.page.items).toEqual(ITEMS)
    expect(t.asked[0]?.page.box.text).toBe('Tere.')
    expect(t.page().text).toBe('Tere.')
    expect(t.state.line).toBe('tehtud')
    expect(t.state.modelProblem).toBe('')
  })

  it('type-first: the model saying dictation leaves the typed words alone, with no second setText', async () => {
    const t = setup({ logic: asking, box: armed, ask: () => Promise.resolve(answer({ kind: 'dictate', text: 'tulen' })) })
    t.engine.start()
    t.say('tulen')
    await t.engine.idle()
    expect(texts(t.ran)).toEqual(['Tere.tulen', 'readPage'])
    expect(t.page().text).toBe('Tere.tulen')
    expect(t.state.line).toBe('tehtud')
    expect(t.state.thinking).toBe(false)
  })

  it('type-first: the model saying unclear leaves the typed words and the line alone', async () => {
    const t = setup({ logic: asking, box: armed, ask: () => Promise.resolve(answer({ kind: 'unclear', say: 'Mida?' })) })
    t.engine.start()
    t.say('hm')
    await t.engine.idle()
    expect(texts(t.ran)).toEqual(['Tere.hm', 'readPage'])
    expect(t.state.line).toBe('tehtud')
  })

  it('type-first: the typed words are already there and the line already says so while the model thinks', async () => {
    let seenLine = ''
    let seenThinking = false
    let seenText = ''
    const t = setup({
      logic: asking,
      box: armed,
      ask: () => {
        seenLine = t.state.line ?? ''
        seenThinking = t.state.thinking ?? false
        seenText = t.page().text
        return Promise.resolve(answer({ kind: 'dictate', text: 'tere' }))
      },
    })
    t.engine.start()
    t.say('tere')
    await t.engine.idle()
    expect(seenLine).toBe('tehtud')
    expect(seenThinking).toBe(true)
    expect(seenText).toBe('Tere.tere')
  })

  it('type-first: a send arriving while the model still verifies waits, and sends the base, never the typed words', async () => {
    vi.useFakeTimers()
    const t = setup({
      logic: asking,
      box: armed,
      ask: () => new Promise((resolve) => setTimeout(() => resolve(answer({ kind: 'command', command: { kind: 'scroll', direction: 'down' } })), 1000)),
    })
    t.engine.start()
    t.say('keri alla palun')
    await vi.advanceTimersByTimeAsync(50)
    t.say('saada')
    await vi.advanceTimersByTimeAsync(40)
    // The send has not run: the utterance before it is still being verified.
    expect(texts(t.ran)).toEqual(['Tere.keri alla palun', 'readPage'])
    await vi.advanceTimersByTimeAsync(2000)
    expect(texts(t.ran)).toEqual(['Tere.keri alla palun', 'readPage', 'Tere.', 'scroll', 'pressSend'])
    expect(t.boxes.map((b) => b.text)).toEqual(['Tere.', 'Tere.'])
  })

  it('type-first: the session is the one from before the typing when the model answers a command', async () => {
    const seen: string[][] = []
    const withUndo: InpageLogic = {
      ...asking,
      inpageStep: (session, utterance, box) => {
        const step = asking.inpageStep(session, utterance, box)
        return step.ask ? { ...step, session: { ...session, undo: [...session.undo, box.text] } } : step
      },
      applyIntent: (session, intent, page, say) => {
        seen.push(session.undo)
        return asking.applyIntent(session, intent, page, say)
      },
    }
    const t = setup({ logic: withUndo, box: armed, ask: () => Promise.resolve(answer({ kind: 'command', command: { kind: 'scroll', direction: 'down' } })) })
    t.engine.start()
    t.say('keri alla palun')
    await t.engine.idle()
    expect(seen).toEqual([[]])
  })

  it('wait-first: with no armed box, shows the thinking line and waits for the model', async () => {
    let seen = ''
    const t = setup({
      logic: asking,
      box: { present: true, text: '', armed: false },
      ask: () => {
        seen = t.state.line ?? ''
        return Promise.resolve(answer({ kind: 'unclear', say: 'Mida?' }))
      },
    })
    t.engine.start()
    t.say('hm')
    await t.engine.idle()
    expect(seen).toBe(STRINGS.et.inpage.thinking)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage'])
    expect(t.state.thinking).toBe(false)
    expect(t.state.line).toBe('Mida?')
  })

  it('does not ask about a long utterance into an armed box: that is a sentence', async () => {
    const t = setup({ logic: asking, box: armed })
    t.engine.start()
    // Round 4: the limit is high (a chain of commands can be long), so a very long sentence is built here.
    const long = Array.from({ length: LONG_UTTERANCE_WORDS + 1 }, (_, i) => (i % 2 ? 'homme' : 'tulen')).join(' ')
    expect(long.split(' ').length).toBeGreaterThanOrEqual(LONG_UTTERANCE_WORDS)
    t.say(long)
    await t.engine.idle()
    expect(t.asked).toHaveLength(0)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'setText'])
    expect(t.thinking).toEqual([])
  })

  it('asks about an utterance of thirteen words into an armed box, after typing it', async () => {
    const t = setup({ logic: asking, box: armed, ask: () => Promise.resolve(answer({ kind: 'dictate', text: 'x' })) })
    t.engine.start()
    const thirteen = SENTENCE.split(' ').slice(0, LONG_UTTERANCE_WORDS - 1).join(' ')
    t.say(thirteen)
    await t.engine.idle()
    expect(t.asked).toHaveLength(1)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'setText', 'readPage'])
  })

  it('asks about a long utterance when the box is not armed', async () => {
    const t = setup({ logic: asking, box: { present: true, text: '', armed: false }, ask: () => Promise.resolve(answer({ kind: 'command', command: { kind: 'scroll', direction: 'down' } })) })
    t.engine.start()
    t.say(SENTENCE)
    await t.engine.idle()
    expect(t.asked).toHaveLength(1)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'scroll'])
  })

  it('does not ask about a command the rules recognised', async () => {
    const t = setup({ logic: asking, box: armed })
    t.engine.start()
    t.say('saada')
    await t.engine.idle()
    expect(t.asked).toHaveLength(0)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'pressSend'])
  })

  it('without a model, the rules\' step runs and the strip says the understanding is off, once', async () => {
    const t = setup({ logic: asking, box: armed, ask: () => Promise.resolve({ error: 'no_model' }) })
    t.engine.start()
    t.say('tere')
    await t.engine.idle()
    t.say('tere')
    await t.engine.idle()
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'setText', 'readPage', 'readBox', 'setText', 'readPage'])
    expect(t.state.modelProblem).toBe(STRINGS.et.inpage.modelOff)
    expect(t.modelProblems).toEqual(['', STRINGS.et.inpage.modelOff])
    expect(t.thinking).toEqual([true, false, true, false])
  })

  it('when the server cannot be reached, the rules\' step runs silently', async () => {
    const t = setup({ logic: asking, box: armed, ask: () => Promise.resolve({ error: 'unreachable' }) })
    t.engine.start()
    t.say('tere')
    await t.engine.idle()
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'setText', 'readPage'])
    expect(t.state.line).toBe('tehtud')
    expect(t.state.modelProblem).toBe('')
    expect(t.state.thinking).toBe(false)
  })

  it('a bad answer falls back to the rules\' step', async () => {
    const t = setup({ logic: asking, box: armed, ask: () => Promise.resolve({ error: 'bad' }) })
    t.engine.start()
    t.say('tere')
    await t.engine.idle()
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'setText', 'readPage'])
    expect(t.page().text).toBe('Tere.tere')
  })

  it('an answer about an item the page does not have is not understood', async () => {
    const t = setup({ logic: asking, box: { present: true, text: '', armed: false }, ask: () => Promise.resolve(answer({ kind: 'command', command: { kind: 'clickItem', id: 99 } })) })
    t.engine.start()
    t.say('vajuta sinna')
    await t.engine.idle()
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage'])
    expect(t.state.line).toBe('ei saanud aru')
  })

  it('gives up on the model after the timeout and keeps the typed words', async () => {
    vi.useFakeTimers()
    const t = setup({ logic: asking, box: armed, ask: () => new Promise(() => undefined) })
    t.engine.start()
    t.say('tere')
    await vi.advanceTimersByTimeAsync(ASK_TIMEOUT_MS - 1)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'setText', 'readPage'])
    expect(t.state.thinking).toBe(true)
    await vi.advanceTimersByTimeAsync(2)
    await t.engine.idle()
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'setText', 'readPage'])
    expect(t.page().text).toBe('Tere.tere')
    expect(t.state.thinking).toBe(false)
  })

  it('gives up on the model after the timeout and runs the rules\' step when nothing was typed', async () => {
    vi.useFakeTimers()
    const t = setup({ logic: asking, box: { present: true, text: '', armed: false }, ask: () => new Promise(() => undefined) })
    t.engine.start()
    t.say('tere')
    await vi.advanceTimersByTimeAsync(ASK_TIMEOUT_MS - 1)
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage'])
    await vi.advanceTimersByTimeAsync(2)
    await t.engine.idle()
    expect(t.ran.map((c) => c.kind)).toEqual(['readBox', 'readPage', 'setText'])
    expect(t.state.thinking).toBe(false)
  })

  it('the final replaces the preview typed while he spoke, and a command from the model takes both back', async () => {
    const t = setup({ logic: { ...asking, inpagePreview: previewing.inpagePreview }, box: armed, ask: () => Promise.resolve(answer({ kind: 'command', command: { kind: 'clickItem', id: 2 } })) })
    t.engine.start()
    t.partial('vajuta')
    await t.engine.idle()
    t.say('vajuta otsi')
    await t.engine.idle()
    expect(texts(t.ran)).toEqual(['Tere. vajuta', 'Tere.vajuta otsi', 'readPage', 'Tere.', 'clickItem'])
    expect(t.page().text).toBe('Tere.')
    // The model saw the box as it was before the words, not with the preview or the final in it.
    expect(t.asked[0]?.page.box.text).toBe('Tere.')
  })

  it('keeps the final\'s text when the model answers dictation', async () => {
    const t = setup({ logic: { ...asking, inpagePreview: previewing.inpagePreview }, box: armed, ask: () => Promise.resolve(answer({ kind: 'dictate', text: ' tulen' })) })
    t.engine.start()
    t.partial('tulen')
    await t.engine.idle()
    t.say('tulen')
    await t.engine.idle()
    expect(texts(t.ran)).toEqual(['Tere. tulen', 'Tere.tulen', 'readPage'])
  })

  it('tells the model the last three commands, what ran and whether it worked, from before the utterance (round 10, 34.2)', async () => {
    const t = setup({ logic: asking, box: { present: true, text: '', armed: false }, ask: () => Promise.resolve(answer({ kind: 'unclear', say: '' })) })
    t.engine.start()
    for (const word of ['a', 'b', 'c']) {
      t.say(word)
      await t.engine.idle()
    }
    t.say('d')
    await t.engine.idle()
    const unclear = (utterance: string) => ({ utterance, ran: 'nothing; said "ei saanud aru"', ok: false })
    expect(t.asked.map((r) => r.recent)).toEqual([[], [unclear('a')], [unclear('a'), unclear('b')], [unclear('a'), unclear('b'), unclear('c')]])
  })

  it('a command of the rules is remembered with what ran and how it went (round 10, 34.2)', async () => {
    const t = setup({ logic: asking, box: { present: true, text: '', armed: false }, answers: (c) => (c.kind === 'goTo' ? { ok: false, code: 'failed', message: 'no' } : { ok: true }), ask: () => Promise.resolve(answer({ kind: 'unclear', say: '' })) })
    t.engine.start()
    t.say('mine')
    await t.engine.idle()
    t.say('a')
    await t.engine.idle()
    expect(t.asked[0]?.recent).toEqual([{ utterance: 'mine', ran: 'goTo https://a.ee/', ok: false }])
  })

  it('a click the model chose is named by the item\'s text; a tab opened carries the tab he was on (round 10, 34.2)', async () => {
    const t = setup({
      logic: asking,
      box: { present: true, text: '', armed: false },
      ask: (request) => Promise.resolve(request.utterance === 'ava vaata hiljem' ? answer({ kind: 'command', command: { kind: 'clickItem', id: 3 } }) : request.utterance === 'ava mail' ? answer({ kind: 'command', command: { kind: 'newTab', url: 'https://mail.google.com/' } }) : answer({ kind: 'unclear', say: '' })),
    })
    t.engine.start()
    for (const words of ['ava vaata hiljem', 'ava mail', 'mine tagasi sinna kus ma olin']) {
      t.say(words)
      await t.engine.idle()
    }
    expect(t.asked[2]?.recent).toEqual([
      { utterance: 'ava vaata hiljem', ran: 'clickItem 3 "Vaata hiljem"', ok: true },
      { utterance: 'ava mail', ran: 'newTab https://mail.google.com/', ok: true, from: '1 "YouTube"' },
    ])
  })

  it('type-first: the commands the model hears are those from before the utterance; the typing is remembered once (round 10)', async () => {
    const t = setup({ logic: asking, box: armed, ask: () => Promise.resolve(answer({ kind: 'dictate', text: 'a' })) })
    t.engine.start()
    t.say('a')
    await t.engine.idle()
    t.say('b')
    await t.engine.idle()
    expect(t.asked.map((r) => r.recent)).toEqual([[], [{ utterance: 'a', ran: 'typed into the box', ok: true }]])
  })

  it('builds the page from the box when readPage fails', async () => {
    const t = setup({
      logic: asking,
      box: armed,
      answers: (c) => (c.kind === 'readPage' ? { ok: false, code: 'failed', message: 'no page' } : { ok: true }),
      ask: () => Promise.resolve(answer({ kind: 'send' })),
    })
    t.engine.start()
    t.say('saada ära')
    await t.engine.idle()
    expect(t.asked[0]?.page).toEqual({ url: '', title: '', box: armed, items: [], media: null, hints: false })
    expect(texts(t.ran)).toEqual(['Tere.saada ära', 'readPage', 'Tere.', 'pressSend'])
  })

  it('clips what it tells the model of the recent commands, so a long one never makes the request a 400', async () => {
    const long = 'x'.repeat(260)
    const wordy: InpageLogic = { ...asking, applyIntent: (session) => ({ session, commands: [], line: long }) }
    const t = setup({ logic: wordy, box: { present: true, text: '', armed: false }, ask: () => Promise.resolve(answer({ kind: 'unclear', say: '' })) })
    t.engine.start()
    t.say('y'.repeat(300))
    await t.engine.idle()
    t.say('b')
    await t.engine.idle()
    const [entry] = t.asked[1]?.recent ?? []
    expect(entry?.utterance).toHaveLength(200)
    expect(entry?.ran.length).toBeLessThanOrEqual(200)
  })

  it('clips the page to what the request schema takes', async () => {
    const t = setup({
      logic: asking,
      box: { present: true, text: 'y'.repeat(5000), armed: true },
      page: (box) => ({ url: `https://a.ee/${'u'.repeat(3000)}`, title: 't'.repeat(400), box, items: [], media: null, hints: false }),
      ask: () => Promise.resolve(answer({ kind: 'unclear', say: '' })),
    })
    t.engine.start()
    t.say('a')
    await t.engine.idle()
    const page = t.asked[0]?.page
    expect(page?.url).toHaveLength(2000)
    expect(page?.title).toHaveLength(300)
    expect(page?.box.text).toHaveLength(4000)
  })

  it('a step that throws does not stop the utterances after it', async () => {
    const throwing: InpageLogic = {
      ...logic,
      inpageStep: (session, utterance, box) => {
        if (utterance === 'paha') throw new Error('bug')
        return logic.inpageStep(session, utterance, box)
      },
    }
    const t = setup({ logic: throwing })
    t.engine.start()
    t.say('paha')
    await t.engine.idle()
    t.say('tere')
    await t.engine.idle()
    expect(texts(t.ran)).toEqual(['xtere'])
    expect(t.state.line).toBe('tehtud')
  })

  it('tells him before he speaks when the server has no key', async () => {
    const t = setup({ status: 'no_key' })
    await t.engine.idle()
    expect(t.state.modelProblem).toBe(STRINGS.et.inpage.modelOff)
    const live = setup({ status: 'live' })
    await live.engine.idle()
    expect(live.state.modelProblem).toBe('')
  })

  it('says the server token is wrong when the server answers 401, and asks no model (27.3)', async () => {
    const t = setup({ status: 'bad_token' })
    await t.engine.idle()
    expect(t.state.modelProblem).toBe(STRINGS.et.strip.badToken)
    // The socket's upgrade fails with the same 401: the strip names the token, not a missing model.
    t.engine.start()
    t.unavailable()
    expect(t.state.problem).toBe(STRINGS.et.strip.badToken)
  })
})
