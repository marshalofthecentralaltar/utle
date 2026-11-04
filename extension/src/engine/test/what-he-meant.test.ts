// The in-page engine: what he meant (moved from extension/src/engine.test.ts, round 13)
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BoxState, PageContext } from '../../../../src/browser/protocol.ts'
import { pageIntentFrom } from '../../../../src/core/pageIntent.ts'
import { applyIntent, initialInpage, inpageInstant, inpagePreview, inpageResult, inpageStep } from '../../../../src/core/inpage.ts'
import { STRINGS } from '../../../../src/core/strings.ts'
import type { InpageLogic } from '../../engine.ts'
import { logic, asking, ITEMS, answer, setup } from './builders.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('round 10 (#5, ARCHITECTURE 34): what he meant', () => {
  const real: InpageLogic = { initialInpage, inpageStep, inpageResult, inpageInstant, inpagePreview, applyIntent, pageIntentFrom }
  const unarmed: BoxState = { present: false, text: '', armed: false }
  const LOGIN = (box: BoxState): PageContext => ({ url: 'https://console.anthropic.com/login', title: 'Log in | Anthropic Console', box, items: ITEMS, media: null, hints: false })

  it('34.3: a site the rules open while a login is in progress opens in a new tab, and the strip says so', async () => {
    const t = setup({ logic: real, box: unarmed, page: LOGIN })
    t.engine.start()
    t.say('ava gmail')
    await t.engine.idle()
    expect(t.ran.filter((c) => c.kind === 'goTo' || c.kind === 'newTab')).toEqual([{ kind: 'newTab', url: 'https://mail.google.com/' }])
    expect(t.lines.some((line) => line.includes(STRINGS.et.inpage.beside))).toBe(true)
  })

  it('34.3: the preview of his own command in the box is not unsent words: the site opens in the tab', async () => {
    const preview: InpageLogic = { ...logic, inpagePreview: (_session, partial) => partial }
    const t = setup({ logic: preview, box: { present: true, text: '', armed: true, kind: 'composer' } })
    t.engine.start()
    t.partial('mine')
    await t.engine.idle()
    t.say('mine')
    await t.engine.idle()
    expect(t.ran.filter((c) => c.kind === 'goTo' || c.kind === 'newTab')).toEqual([{ kind: 'goTo', url: 'https://a.ee/' }])
  })

  it('34.3: his mail place ("ava email") on the login page opens beside it too', async () => {
    const t = setup({ logic: real, box: unarmed, page: LOGIN })
    t.engine.setPlaces([{ noun: 'mail', url: 'https://mail.google.com/', label: 'Gmail', aliases: ['email'] }])
    t.engine.start()
    t.say('ava email')
    await t.engine.idle()
    expect(t.ran.filter((c) => c.kind === 'goTo' || c.kind === 'newTab')).toEqual([{ kind: 'newTab', url: 'https://mail.google.com/' }])
  })

  it('34.3: the model\'s goTo on the login page opens beside; on an ordinary page it stays a goTo', async () => {
    const go = () => Promise.resolve(answer({ kind: 'command', command: { kind: 'goTo', url: 'https://www.youtube.com/' } }))
    const t = setup({ logic: asking, box: unarmed, page: LOGIN, ask: go })
    t.engine.start()
    t.say('pane mulle videod')
    await t.engine.idle()
    expect(t.ran.filter((c) => c.kind === 'goTo' || c.kind === 'newTab')).toEqual([{ kind: 'newTab', url: 'https://www.youtube.com/' }])
    const plain = setup({ logic: asking, box: unarmed, ask: go })
    plain.engine.start()
    plain.say('pane mulle videod')
    await plain.engine.idle()
    expect(plain.ran.filter((c) => c.kind === 'goTo' || c.kind === 'newTab')).toEqual([{ kind: 'goTo', url: 'https://www.youtube.com/' }])
  })

  it('34.4: a tie asks one question with two numbers, in one ask; "kaks" clicks the second; never "ei saanud aru"', async () => {
    const page = (box: BoxState): PageContext => ({ url: 'https://pood.ee/', title: 'Pood', box, items: [{ id: 4, role: 'link', text: 'Ava' }, { id: 7, role: 'link', text: 'Ava kiri' }], media: null, hints: false })
    const t = setup({ logic: real, box: unarmed, page, ask: () => Promise.resolve(answer({ kind: 'choose', ids: [4, 7] })) })
    t.engine.start()
    t.say('ava see asi')
    await t.engine.idle()
    expect(t.asked).toHaveLength(1)
    expect(t.state.line).toBe('Kumb: 1 Ava, 2 Ava kiri?')
    expect(t.ran.some((c) => c.kind === 'clickItem')).toBe(false)
    t.say('kaks')
    await t.engine.idle()
    expect(t.asked).toHaveLength(1)
    expect(t.ran.filter((c) => c.kind === 'clickItem')).toEqual([{ kind: 'clickItem', id: 7 }])
    expect(t.lines.some((line) => line.startsWith('Ei saanud aru'))).toBe(false)
  })

  it('34.4: anything else after the question cancels it and is heard as usual', async () => {
    const page = (box: BoxState): PageContext => ({ url: 'https://pood.ee/', title: 'Pood', box, items: [{ id: 4, role: 'link', text: 'Ava' }, { id: 7, role: 'link', text: 'Ava kiri' }], media: null, hints: false })
    const t = setup({ logic: real, box: unarmed, page, ask: () => Promise.resolve(answer({ kind: 'choose', ids: [4, 7] })) })
    t.engine.start()
    t.say('ava see asi')
    await t.engine.idle()
    t.say('uus leht')
    await t.engine.idle()
    expect(t.ran.filter((c) => c.kind === 'clickItem' || c.kind === 'newTab')).toEqual([{ kind: 'newTab' }])
  })
})
