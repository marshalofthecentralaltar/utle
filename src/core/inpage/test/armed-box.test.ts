// In-page rules: the armed box, "tagasi" and soft words (M7) (moved from src/core/inpage.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import type { BoxState } from '../../../browser/protocol.ts'
import { inpageInstant, inpageStep } from '../../inpage.ts'
import { inpagePreview } from '../../inpage.ts'
import { ET, EN, session, box, NO_BOX, unarmed, only, setTextOf, SOFT_WORDS } from './builders.ts'

// ---------------------------------------------------------------------------------------------
// Section 22 (M7): the armed box, "tagasi" as undo, the new phrases, numbers, applyIntent.

describe('M7 the armed box: words go only where he asked', () => {
  it.each(['Ma jõuan homme', 'tere', 'kassid', 'I will be late'])('dictation "%s" into a field the page focused is refused', (u) => {
    const s = session({ undo: ['a'] })
    const step = inpageStep(s, u, unarmed(''))
    expect(step.commands).toEqual([])
    expect(step.line).toBe(ET.inpage.noPlaceToWrite)
    expect(step.ask).toBe(true)
    expect(step.session).toEqual(s)
  })

  it('the line is in the session language, and pickField stays for no box at all', () => {
    expect(inpageStep(session({ lang: 'en' }), 'hello there', unarmed('')).line).toBe(EN.inpage.noPlaceToWrite)
    expect(inpageStep(session(), 'hello there', NO_BOX).line).toBe(ET.inpage.pickField)
    expect(inpageStep(session(), 'hello there', NO_BOX).ask).toBe(true)
  })

  it.each(['kustuta viimane sõna', 'mitte kolm vaid neli', 'punkt', 'uus rida', 'võta tagasi', 'undo'])('repair "%s" needs an armed box', (u) => {
    const step = inpageStep(session({ undo: ['Tere'] }), u, unarmed('Ma tulen kell kolm.'))
    expect(step.commands).toEqual([])
    expect(step.line).toBe(ET.inpage.noPlaceToWrite)
  })

  it('send needs an armed box; an absent box still says there is nothing to send', () => {
    const step = inpageStep(session(), 'saada', unarmed('Tere'))
    expect(step.commands).toEqual([])
    expect(step.line).toBe(ET.inpage.noPlaceToWrite)
    expect(inpageStep(session(), 'saada', NO_BOX).line).toBe(ET.inpage.nothingToSend)
  })

  it('the preview never types into an unarmed field', () => {
    expect(inpagePreview(session(), 'Ma jõuan homme kell', unarmed(''))).toBeNull()
    expect(inpagePreview(session(), 'Ma jõuan homme kell', box(''))).toBe('Ma jõuan homme kell')
  })

  it('the armed box takes dictation, repairs, undo and send as before', () => {
    expect(setTextOf(inpageStep(session(), 'kuidas läheb', box('Tere')).commands)).toBe('Tere kuidas läheb')
    expect(setTextOf(inpageStep(session(), 'kustuta viimane sõna', box('Tere Mari')).commands)).toBe('Tere')
    expect(inpageStep(session(), 'saada', box('Tere')).commands).toEqual(only({ kind: 'pressSend' }))
  })

  it('the one-breath form and opening a conversation do not look at the box', () => {
    expect(inpageStep(session(), 'kirjuta Marile, et tulen', unarmed('x')).commands).toEqual([
      { kind: 'openConversation', name: 'Mari' },
      { kind: 'setText', text: 'Tulen.' },
    ])
    expect(inpageStep(session(), 'kirjuta Marile', unarmed('x')).commands).toEqual(only({ kind: 'openConversation', name: 'Mari' }))
    expect(inpageStep(session(), 'keri alla', unarmed('x')).commands).toEqual(only({ kind: 'scroll', direction: 'down' }))
  })
})

describe('M7 "tagasi" takes the words back when there are words to take back', () => {
  it.each(['tagasi', 'Tagasi.', 'back', 'go back'])('"%s" with text and an undo entry is undo', (u) => {
    const step = inpageStep(session({ undo: ['a', 'Tere'] }), u, box('Tere kõik'))
    expect(step.commands).toEqual(only({ kind: 'setText', text: 'Tere' }))
    expect(step.line).toBe(ET.inpage.undoing)
    expect(inpageInstant(session({ undo: ['Tere'] }), u)).toBe(true)
  })

  it.each<[string, BoxState]>([
    ['an empty box', box('')],
    ['a box of spaces', box('  ')],
  ])('with %s and an undo entry it is still undo: the words just cleared come back, the page stays', (_what, b) => {
    for (const u of ['tagasi', 'back', 'go back']) {
      const step = inpageStep(session({ undo: ['Tere'] }), u, b)
      expect(step.commands).toEqual(only({ kind: 'setText', text: 'Tere' }))
      expect(step.line).toBe(ET.inpage.undoing)
    }
  })

  it('with words in the armed box and nothing to undo it says so and never leaves the page', () => {
    for (const u of ['tagasi', 'back', 'go back']) {
      const step = inpageStep(session({ undo: [] }), u, box('Tere kõik'))
      expect(step.commands).toEqual([])
      expect(step.line).toBe(ET.nothingToUndo)
    }
  })

  it.each<[string, BoxState, string[]]>([
    ['an empty armed box and nothing to undo', box(''), []],
    ['an unarmed field', unarmed('Tere kõik'), ['Tere']],
    ['no box', NO_BOX, ['Tere']],
  ])('with %s it is the page history', (_what, b, undo) => {
    for (const u of ['tagasi', 'back', 'go back']) {
      const step = inpageStep(session({ undo }), u, b)
      expect(step.commands).toEqual(only({ kind: 'history', direction: 'back' }))
      expect(step.line).toBe(ET.browserDoing({ kind: 'history', direction: 'back' }))
      expect(step.session.undo).toEqual([])
    }
  })

  it('"võta tagasi" stays undo whatever the box, "mine tagasi" stays the page history', () => {
    expect(inpageStep(session({ undo: ['Tere'] }), 'võta tagasi', box('')).commands).toEqual(only({ kind: 'setText', text: 'Tere' }))
    expect(inpageStep(session({ undo: ['Tere'] }), 'mine tagasi', box('Tere kõik')).commands).toEqual(only({ kind: 'history', direction: 'back' }))
  })

  it.each(['go bak', 'tagasy', 'go backk'])('"%s", one letter off, is never an undo: dictation', (u) => {
    const step = inpageStep(session({ undo: ['Tere'] }), u, box('Tere kõik'))
    expect(step.line).not.toBe(ET.inpage.undoing)
    expect(step.commands).not.toEqual(only({ kind: 'history', direction: 'back' }))
    expect(step.ask).toBe(true)
  })
})

describe('M7 soft words: one ordinary word while he is writing is a word of the message', () => {
  it.each(SOFT_WORDS)('"%s" with words in the armed box is dictation, asked of the model', (u) => {
    const step = inpageStep(session(), u, box('Tulen'))
    expect(step.commands).toEqual(only({ kind: 'setText', text: `Tulen ${u}` }))
    expect(step.ask).toBe(true)
  })

  it.each(['aitab', 'lõpeta'])('"%s" while writing is a word of the message', (u) => {
    expect(inpageStep(session(), u, box('Tulen homme')).commands[0]?.kind).toBe('setText')
  })

  it.each(['stopp', 'seis'])('"%s" always stops a scroll, even while writing; with the labels showing "stopp" hides them', (u) => {
    expect(inpageStep(session(), u, box('Tulen homme')).commands).toEqual(only({ kind: 'scroll', direction: 'down', mode: 'stop' }))
    expect(inpageStep(session({ hints: true }), 'stopp', box('Tulen homme')).commands).toEqual(only({ kind: 'hideHints' }))
  })

  it.each(['välja', 'siia', 'enter', 'sulge', 'edasi'])('"%s" with an empty, unarmed or absent box is the command', (u) => {
    for (const b of [box(''), box('  '), unarmed('Tere'), NO_BOX]) {
      const step = inpageStep(session(), u, b)
      expect(step.commands).toHaveLength(1)
      expect(step.commands[0]?.kind).not.toBe('setText')
      expect(step.ask).toBeUndefined()
    }
  })

  it('a two-word phrase is a command whatever the box ("pane kinni", "kirjuta siia")', () => {
    expect(inpageStep(session(), 'pane kinni', box('Tulen')).commands).toEqual(only({ kind: 'pressKey', key: 'Escape' }))
    expect(inpageStep(session(), 'kirjuta siia', box('Tulen')).commands).toEqual(only({ kind: 'arm', on: true }))
  })
})
