// The in-page engine: saved values and places (moved from extension/src/engine.test.ts, round 13)
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BoxState, BrowserCommand, BrowserResult } from '../../../../src/browser/protocol.ts'
import { pageIntentFrom } from '../../../../src/core/pageIntent.ts'
import { applyIntent, initialInpage, inpageInstant, inpagePreview, inpageResult, inpageStep } from '../../../../src/core/inpage.ts'
import type { SavedItem } from '../../../../src/core/saved.ts'
import { STRINGS } from '../../../../src/core/strings.ts'
import { PLACE_ASK_MS } from '../../engine.ts'
import type { InpageLogic } from '../../engine.ts'
import { asking, answer, setup, texts, recording } from './builders.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('round 6: saved values (Minu andmed: names only, insertSaved, entry mode)', () => {
  const EMAIL: SavedItem = { id: 'e1', name: 'minu e-post', value: 'ralf.tamm@gmail.com', kind: 'email' }
  const PHONE: SavedItem = { id: 't1', name: 'minu telefon', value: '+37251234567', kind: 'tel' }
  const real: InpageLogic = { initialInpage, inpageStep, inpageResult, inpageInstant, inpagePreview, applyIntent, pageIntentFrom }
  const nothing: BoxState = { present: false, text: '', armed: false }
  const emailField: BoxState = { present: true, text: '', armed: true, kind: 'field', fieldKind: 'email', single: true, label: 'E-post' }
  const FORM_ITEMS = [{ id: 3, role: 'field', text: 'E-post' }]

  it('saved: the request for /api/intent carries the names only, never a value', async () => {
    const t = setup({ logic: real, box: nothing, ask: () => Promise.resolve(answer({ kind: 'unclear', say: '' })) })
    t.engine.setSaved([EMAIL, PHONE])
    t.engine.start()
    t.say('pane mu email sinna')
    await t.engine.idle()
    expect(t.asked).toHaveLength(1)
    const request = t.asked[0]
    expect(request?.page.saved).toEqual(['minu e-post', 'minu telefon'])
    const wire = JSON.stringify(request)
    expect(wire).not.toContain('ralf.tamm@gmail.com')
    expect(wire).not.toContain('+37251234567')
    expect(wire).not.toContain('37251234567')
  })

  it('saved: with nothing saved the request has no saved field at all', async () => {
    const t = setup({ logic: real, box: nothing, ask: () => Promise.resolve(answer({ kind: 'unclear', say: '' })) })
    t.engine.start()
    t.say('ava midagi huvitavat')
    await t.engine.idle()
    expect(t.asked[0]?.page.saved).toBeUndefined()
  })

  it('saved: the rules type a named value into an armed field at once, without asking the model', async () => {
    const t = setup({ logic: real, box: emailField })
    t.engine.setSaved([EMAIL])
    t.engine.start()
    expect(t.instant('minu meil')).toBe(true)
    t.say('minu meil')
    await t.engine.idle()
    expect(t.asked).toHaveLength(0)
    expect(texts(t.ran)).toEqual(['ralf.tamm@gmail.com'])
    expect(t.state.line).toBe(STRINGS.et.inpage.insertedSaved('ralf.tamm@gmail.com', 'minu e-post'))
  })

  it('insertSaved: the model focuses the field, then names the saved value; the engine types the local value', async () => {
    let focused = false
    const answers = [answer({ kind: 'command', command: { kind: 'focusItem', id: 3 } }, 'valin e-posti', false), answer({ kind: 'insertSaved', name: 'minu e-post' }, '', true)]
    const t = setup({
      logic: real,
      box: nothing,
      answers: (c) => {
        if (c.kind === 'focusItem') focused = true
        return { ok: true }
      },
      page: (b) => ({ url: 'https://www.eesti.ee/et/taotlus', title: 'Taotlus', box: focused ? emailField : b, items: FORM_ITEMS, media: null, hints: false }),
      ask: () => Promise.resolve(answers.shift() ?? { error: 'unreachable' }),
    })
    t.engine.setSaved([EMAIL])
    t.engine.start()
    t.say('täida see mu meiliga')
    await t.engine.idle()
    expect(t.asked).toHaveLength(2)
    expect(t.asked[1]?.steps?.[0]?.action).toBe('command focusItem 3')
    expect(t.ran.filter((c) => c.kind === 'setText')).toEqual([{ kind: 'setText', text: 'ralf.tamm@gmail.com' }])
    expect(t.asked.every((r) => !JSON.stringify(r).includes('ralf.tamm'))).toBe(true)
  })

  it('insertSaved: a name the model made up is rejected by pageIntentFrom and nothing is typed', async () => {
    const t = setup({ logic: real, box: nothing, ask: () => Promise.resolve(answer({ kind: 'insertSaved', name: 'ema telefon' }, '', true)) })
    t.engine.setSaved([EMAIL])
    t.engine.start()
    t.say('pane siia see asi mis mul on')
    await t.engine.idle()
    expect(t.ran.some((c) => c.kind === 'setText')).toBe(false)
  })

  it('entry mode (saved values by voice): every utterance goes to the page as savedEntry, instant, never typed, never asked', async () => {
    const t = setup({ logic: real, box: emailField })
    t.engine.start()
    t.engine.setEntry(true)
    expect(t.instant('r')).toBe(true)
    t.partial('ralf')
    t.say('r')
    t.say('katkesta')
    await t.engine.idle()
    expect(t.ran).toEqual([{ kind: 'savedEntry', utterance: 'r' }, { kind: 'savedEntry', utterance: 'katkesta' }])
    expect(t.asked).toHaveLength(0)
    t.engine.setEntry(false)
    expect(t.instant('r')).toBe(false)
  })

  it('entry mode ends when the page does not answer (not in front), and the line says so', async () => {
    const t = setup({ logic: real, box: emailField, answers: (c) => (c.kind === 'savedEntry' ? { ok: false, code: 'not_found', message: 'no page' } : { ok: true }) })
    t.engine.start()
    t.engine.setEntry(true)
    t.say('r')
    await t.engine.idle()
    expect(t.state.line).toBe(STRINGS.et.inpage.entryGone)
    t.say('a')
    await t.engine.idle()
    expect(t.ran.filter((c) => c.kind === 'savedEntry')).toHaveLength(1)
  })
})

describe('Minu kohad in the engine (29.4.2)', () => {
  const NO_BOX: BoxState = { present: false, text: '', armed: false }

  it('places: "vaata uudiseid" opens his own address by the rules, before inpage.ts; in an armed box it is words', async () => {
    const seen: string[] = []
    const t = setup({ logic: recording(seen), box: NO_BOX })
    t.engine.setPlaces([{ noun: 'uudised', url: 'https://www.err.ee/', label: 'ERR' }])
    t.say('vaata uudiseid')
    await t.engine.idle()
    expect(t.ran).toContainEqual({ kind: 'goTo', url: 'https://www.err.ee/' })
    expect(seen).toEqual([])
    const armed = setup({ logic: recording(seen), box: { present: true, text: '', armed: true } })
    armed.say('vaata uudiseid')
    await armed.engine.idle()
    expect(seen).toEqual(['vaata uudiseid'])
    expect(armed.ran.some((c) => c.kind === 'goTo')).toBe(false)
  })

  it('places: the model is told the nouns only, and its place answer opens the address from his list', async () => {
    const t = setup({
      logic: asking,
      box: NO_BOX,
      ask: (request) => Promise.resolve(answer(request.page.places?.includes('raadio') === true ? { kind: 'place', noun: 'raadio' } : { kind: 'unclear', say: '' }, 'avan raadio')),
    })
    t.engine.setPlaces([
      { noun: 'raadio', url: 'https://r2.err.ee/', label: 'Raadio 2' },
      { noun: 'ilm', url: 'https://www.ilmateenistus.ee/', label: 'Ilm' },
    ])
    t.say('lase muusikat raadiost')
    await t.engine.idle()
    expect(t.asked[0]?.page.places).toEqual(['raadio', 'ilm'])
    expect(JSON.stringify(t.asked[0])).not.toContain('err.ee')
    expect(t.ran).toContainEqual({ kind: 'goTo', url: 'https://r2.err.ee/' })
  })

  it('places: a noun the model names that is not in his list opens nothing', async () => {
    const t = setup({ logic: asking, box: NO_BOX, ask: () => Promise.resolve(answer({ kind: 'place', noun: 'pank' })) })
    t.say('ava mu pank palun kohe')
    await t.engine.idle()
    expect(t.ran.some((c) => c.kind === 'goTo')).toBe(false)
  })
})

describe('saving a place by voice (29.4.3)', () => {
  const NO_BOX: BoxState = { present: false, text: '', armed: false }
  const onPage = (command: BrowserCommand): BrowserResult =>
    command.kind === 'savePlace' || command.kind === 'removePlace' ? { ok: true, tab: { title: 'Postimees', url: 'https://www.postimees.ee/' } } : { ok: true }

  it('voice place: "lisa koht uudised" sends savePlace for the tab in front and the strip names the address', async () => {
    const seen: string[] = []
    const t = setup({ logic: recording(seen), box: NO_BOX, answers: onPage })
    t.say('lisa koht uudised')
    await t.engine.idle()
    expect(t.ran).toContainEqual({ kind: 'savePlace', noun: 'uudised' })
    expect(t.state.line).toBe('Koht „uudised“ salvestatud: postimees.ee')
    expect(seen).toEqual([])
  })

  it('voice place: "lisa koht" alone asks for the word, and the next final is it', async () => {
    const t = setup({ box: NO_BOX, answers: onPage })
    t.say('lisa koht')
    await t.engine.idle()
    expect(t.state.line).toBe(STRINGS.et.wake.placeAsk)
    expect(t.ran.some((c) => c.kind === 'savePlace')).toBe(false)
    t.say('Uudised.')
    await t.engine.idle()
    expect(t.ran).toContainEqual({ kind: 'savePlace', noun: 'uudised' })
    // Asked once: a later word is ordinary speech again.
    t.say('pank')
    await t.engine.idle()
    expect(t.ran.filter((c) => c.kind === 'savePlace')).toHaveLength(1)
  })

  it('voice place: an answer that is a command ends the question and runs as usual; the question lapses after 20 s', async () => {
    vi.useFakeTimers()
    const seen: string[] = []
    const t = setup({ logic: recording(seen), box: NO_BOX, answers: onPage })
    t.say('lisa koht')
    await t.engine.idle()
    t.say('mine')
    await t.engine.idle()
    expect(seen).toEqual(['mine'])
    t.say('lisa koht')
    await t.engine.idle()
    await vi.advanceTimersByTimeAsync(PLACE_ASK_MS + 1)
    t.say('uudised')
    await t.engine.idle()
    expect(t.ran.some((c) => c.kind === 'savePlace')).toBe(false)
    expect(seen).toEqual(['mine', 'uudised'])
  })

  it('voice place: "eemalda koht uudised" removes his place; an unknown one is named, with no command', async () => {
    const t = setup({ box: NO_BOX, answers: onPage })
    t.engine.setPlaces([{ noun: 'uudised', url: 'https://www.postimees.ee/', label: 'Postimees' }])
    t.say('eemalda koht uudised')
    await t.engine.idle()
    expect(t.ran).toContainEqual({ kind: 'removePlace', noun: 'uudised' })
    expect(t.state.line).toBe(STRINGS.et.wake.placeRemoved('uudised'))
    t.say('eemalda koht pank')
    await t.engine.idle()
    expect(t.ran.filter((c) => c.kind === 'removePlace')).toHaveLength(1)
    expect(t.state.line).toBe(STRINGS.et.wake.placeNotThere('pank'))
  })

  it('voice place: a page that cannot be saved says so', async () => {
    const t = setup({ box: NO_BOX, answers: (c) => (c.kind === 'savePlace' ? { ok: false, code: 'not_allowed', message: 'chrome://' } : { ok: true }) })
    t.say('see on mu uudised')
    await t.engine.idle()
    expect(t.state.line).toBe(STRINGS.et.wake.placeNotSaved)
  })
})
