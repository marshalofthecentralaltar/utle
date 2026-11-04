// In-page rules: numbered labels and browser commands (moved from src/core/inpage.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import type { BrowserCommand } from '../../../browser/protocol.ts'
import { inpageStep } from '../../inpage.ts'
import { ET, session, box, EMPTY, only } from './builders.ts'

describe('rule 2: numbered labels', () => {
  it.each([
    ['viis', 5],
    ['5', 5],
    ['number viis', 5],
    ['Kolm.', 3],
    ['twelve', 12],
  ])('with labels showing, "%s" clicks %i', (u, n) => {
    const step = inpageStep(session({ hints: true }), u, box('Tere'))
    expect(step.commands).toEqual(only({ kind: 'clickHint', number: n }))
    expect(step.session.hints).toBe(false)
  })

  it.each([
    ['vajuta viis', 5],
    ['klõpsa 3', 3],
    ['click five', 5],
    ['press 7', 7],
  ])('"%s" clicks %i even without labels', (u, n) => {
    expect(inpageStep(session(), u, EMPTY).commands).toEqual(only({ kind: 'clickHint', number: n }))
  })

  it('without labels, a bare number is dictation', () => {
    expect(inpageStep(session(), 'viis', box('Kell on')).commands).toEqual(only({ kind: 'setText', text: 'Kell on viis' }))
  })

  it.each(['näita numbreid', 'show numbers'])('"%s" shows labels and sets hints', (u) => {
    const step = inpageStep(session(), u, EMPTY)
    expect(step.commands).toEqual(only({ kind: 'showHints' }))
    expect(step.session.hints).toBe(true)
  })

  it.each(['peida numbrid', 'hide numbers'])('"%s" hides labels and clears hints', (u) => {
    const step = inpageStep(session({ hints: true }), u, EMPTY)
    expect(step.commands).toEqual(only({ kind: 'hideHints' }))
    expect(step.session.hints).toBe(false)
  })

  it.each([
    ['keri alla', true],
    ['järgmine vaheleht', false],
    ['tagasi', false],
    ['ava messenger', false],
    ['kirjuta Marile', false],
  ])('labels showing, "%s" leaves hints %s', (u, hints) => {
    expect(inpageStep(session({ hints: true }), u, box('')).session.hints).toBe(hints)
  })

  it('dictation and send keep the labels', () => {
    expect(inpageStep(session({ hints: true }), 'tere tere vana kere', EMPTY).session.hints).toBe(true)
    expect(inpageStep(session({ hints: true }), 'saada', box('Tere')).session.hints).toBe(true)
  })
})

describe('rule 3: browser commands', () => {
  it.each<[string, BrowserCommand]>([
    ['järgmine vaheleht', { kind: 'switchTab', to: 'next' }],
    ['eelmine vaheleht', { kind: 'switchTab', to: 'previous' }],
    ['kolmas vaheleht', { kind: 'switchTab', to: { index: 3 } }],
    ['ava uus vaheleht', { kind: 'newTab' }],
    ['sulge vaheleht', { kind: 'closeTab' }],
    ['ava messenger', { kind: 'goTo', url: 'https://www.messenger.com/' }],
    ['otsi ilm tallinnas', { kind: 'siteSearch', query: 'ilm tallinnas' }],
    ['otsi googlest ilm tallinnas', { kind: 'goTo', url: 'https://www.google.com/search?q=ilm%20tallinnas' }],
    ['keri alla', { kind: 'scroll', direction: 'down' }],
    ['Keri üles.', { kind: 'scroll', direction: 'up' }],
    ['laadi uuesti', { kind: 'reload' }],
    ['mine tagasi', { kind: 'history', direction: 'back' }],
    ['next tab', { kind: 'switchTab', to: 'next' }],
    ['scroll down', { kind: 'scroll', direction: 'down' }],
    ['go to youtube', { kind: 'goTo', url: 'https://www.youtube.com/' }],
  ])('"%s"', (u, command) => {
    const step = inpageStep(session(), u, box('Tere'))
    expect(step.commands).toEqual(only(command))
    expect(step.line).toBe(ET.browserDoing(command))
  })

  it.each<[string, BrowserCommand]>([
    ['tagasi', { kind: 'history', direction: 'back' }],
    ['Tagasi.', { kind: 'history', direction: 'back' }],
    ['edasi', { kind: 'history', direction: 'forward' }],
    ['järgmine', { kind: 'switchTab', to: 'next' }],
    ['eelmine', { kind: 'switchTab', to: 'previous' }],
    ['back', { kind: 'history', direction: 'back' }],
    ['go back', { kind: 'history', direction: 'back' }],
    ['forward', { kind: 'history', direction: 'forward' }],
    ['next', { kind: 'switchTab', to: 'next' }],
    ['previous', { kind: 'switchTab', to: 'previous' }],
  ])('bare "%s" is the browser in this mode', (u, command) => {
    // An empty armed box: with words in it "tagasi" is undo and "edasi" a word of the message (section 22).
    expect(inpageStep(session(), u, box('')).commands).toEqual(only(command))
  })

  it('a page change empties undo, because the old texts belong to another box', () => {
    expect(inpageStep(session({ undo: ['a', 'b'] }), 'järgmine vaheleht', box('b c')).session.undo).toEqual([])
    expect(inpageStep(session({ undo: ['a', 'b'] }), 'keri alla', box('b c')).session.undo).toEqual(['a', 'b'])
  })
})
