// In-page rules: saved values, settings and "kustuta see" (moved from src/core/inpage.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import type { BoxState, BrowserCommand } from '../../../browser/protocol.ts'
import { applyIntent, inpageInstant, inpageResult, inpageStep } from '../../inpage.ts'
import type { InpageSession } from '../../inpage.ts'
import { inpagePreview } from '../../inpage.ts'
import type { SavedItem } from '../../saved.ts'
import { ET, session, box, NO_BOX, EMPTY, unarmed, page, only, setTextOf, OK } from './builders.ts'

describe('round 6: Minu andmed, saved values by the rules (26.2)', () => {
  const EMAIL: SavedItem = { id: 'e1', name: 'minu e-post', value: 'ralf.tamm@gmail.com', kind: 'email' }
  const WORK: SavedItem = { id: 'e2', name: 'töö e-post', value: 'ralf@firma.ee', kind: 'email' }
  const PHONE: SavedItem = { id: 't1', name: 'minu telefon', value: '+37251234567', kind: 'tel' }
  const withSaved = (...saved: SavedItem[]): InpageSession => session({ saved })
  const emailField = (text = ''): BoxState => ({ present: true, text, armed: true, kind: 'field', fieldKind: 'email', single: true, label: 'E-post' })

  for (const phrase of ['pane mu email sinna', 'minu meil', 'kirjuta mu e-post', 'my email']) {
    it(`"${phrase}" types the one saved e-mail whole into the armed e-mail field, without asking`, () => {
      const step = inpageStep(withSaved(EMAIL, PHONE), phrase, emailField('vana'))
      expect(step.commands).toEqual([{ kind: 'setText', text: 'ralf.tamm@gmail.com' }])
      expect(step.ask).toBeUndefined()
      expect(step.line).toBe(ET.inpage.insertedSaved('ralf.tamm@gmail.com', 'minu e-post'))
      expect(step.line).toBe('Kirjutasin: ralf.tamm@gmail.com (minu e-post). Ütle „valmis“, „edasi“ või „vale“.')
      expect(step.session.undo).toEqual(['vana'])
    })
  }

  it('is instant and never previewed', () => {
    expect(inpageInstant(withSaved(EMAIL), 'minu meil')).toBe(true)
    expect(inpagePreview(withSaved(EMAIL), 'kirjuta mu e-post', box('Tere'))).toBeNull()
  })

  it('in a composer the value is appended after a space', () => {
    const step = inpageStep(withSaved(PHONE), 'kirjuta mu telefon', box('Mu number on'))
    expect(setTextOf(step.commands)).toBe('Mu number on +37251234567')
  })

  it('"sisesta minu telefon" is the saved number, not "sisesta X" at the caret', () => {
    const step = inpageStep(withSaved(PHONE), 'sisesta minu telefon', { ...emailField(), fieldKind: 'tel' })
    expect(step.commands).toEqual([{ kind: 'setText', text: '+37251234567' }])
  })

  it('with no armed box the rules do not resolve it: dictation, so the model is asked', () => {
    const step = inpageStep(withSaved(EMAIL), 'pane mu email sinna', unarmed(''))
    expect(step.commands).toEqual([])
    expect(step.ask).toBe(true)
  })

  it('nothing saved: the words are what they were before', () => {
    const step = inpageStep(session(), 'minu telefon', box(''))
    expect(step.ask).toBe(true)
    expect(setTextOf(step.commands)).toBe('Minu telefon')
  })

  it('"minu meil" with an e-mail saved and no armed box is asked about, never taken for "mine meil" (Gmail)', () => {
    const step = inpageStep(withSaved(EMAIL), 'minu meil', NO_BOX)
    expect(step.commands).toEqual([])
    expect(step.ask).toBe(true)
  })

  it('two e-mails and no name: nothing is typed, the bar asks which', () => {
    const step = inpageStep(withSaved(EMAIL, WORK), 'pane mu email sinna', emailField())
    expect(step.commands).toEqual([])
    expect(step.line).toBe('Kumb: minu e-post või töö e-post?')
    expect(step.session.choosing).toEqual(['e1', 'e2'])
    expect(step.ask).toBeUndefined()
  })

  it('the next utterance naming one answers: "töö e-post", "töö", "minu e-post", "esimene"', () => {
    const asked = inpageStep(withSaved(EMAIL, WORK), 'pane mu email sinna', emailField()).session
    expect(setTextOf(inpageStep(asked, 'töö e-post', emailField()).commands)).toBe('ralf@firma.ee')
    expect(setTextOf(inpageStep(asked, 'töö', emailField()).commands)).toBe('ralf@firma.ee')
    expect(setTextOf(inpageStep(asked, 'minu e-post', emailField()).commands)).toBe('ralf.tamm@gmail.com')
    expect(setTextOf(inpageStep(asked, 'esimene', emailField()).commands)).toBe('ralf.tamm@gmail.com')
    expect(inpageStep(asked, 'teine', emailField()).session.choosing ?? null).toBeNull()
  })

  it('any other utterance clears the question and is handled as usual', () => {
    const asked = inpageStep(withSaved(EMAIL, WORK), 'pane mu email sinna', emailField()).session
    const step = inpageStep(asked, 'keri alla', emailField())
    expect(step.commands).toEqual([{ kind: 'scroll', direction: 'down' }])
    expect(step.session.choosing ?? null).toBeNull()
  })

  it('the read-back after the page answered keeps the name', () => {
    const s = withSaved(EMAIL)
    const step = inpageStep(s, 'minu meil', emailField())
    const after = inpageResult(step.session, step.commands, { ok: true, box: { ...emailField('ralf.tamm@gmail.com') } })
    expect(after.line).toBe(ET.inpage.insertedSaved('ralf.tamm@gmail.com', 'minu e-post'))
  })

  it('the hint: a step that arms an e-mail field adds „minu e-post“ to its line', () => {
    const s = withSaved(EMAIL, PHONE)
    const after = inpageResult(s, [{ kind: 'focusItem', id: 3 }], { ok: true, box: emailField() })
    expect(after.line).toBe(`${ET.browserDone({ kind: 'focusItem', id: 3 }, null, null)} Või ütle „minu e-post“.`)
    const plain = inpageResult(session(), [{ kind: 'focusItem', id: 3 }], { ok: true, box: emailField() })
    expect(plain.line).toBe(ET.browserDone({ kind: 'focusItem', id: 3 }, null, null))
  })
})

describe('round 6: the model insertSaved (26.3)', () => {
  const EMAIL: SavedItem = { id: 'e1', name: 'minu e-post', value: 'ralf.tamm@gmail.com', kind: 'email' }
  const field: BoxState = { present: true, text: '', armed: true, kind: 'field', fieldKind: 'email', single: true }
  it('resolves the name to the local value and types it', () => {
    const step = applyIntent(session({ saved: [EMAIL] }), { kind: 'insertSaved', name: 'Minu e-post' }, page(field, { saved: ['minu e-post'] }))
    expect(step.commands).toEqual([{ kind: 'setText', text: 'ralf.tamm@gmail.com' }])
  })
  it('a name no longer saved types nothing and says so', () => {
    const step = applyIntent(session({ saved: [] }), { kind: 'insertSaved', name: 'minu e-post' }, page(field))
    expect(step.commands).toEqual([])
    expect(step.line).toBe(ET.inpage.savedMissing)
  })
  it('with no armed box it refuses as dictation does', () => {
    const step = applyIntent(session({ saved: [EMAIL] }), { kind: 'insertSaved', name: 'minu e-post' }, page(unarmed('')))
    expect(step.commands).toEqual([])
    expect(step.line).toBe(ET.inpage.noPlaceToWrite)
  })
})

describe('round 6: opening the settings by voice (26.4)', () => {
  const cases: [string, BrowserCommand][] = [
    ['ava minu andmed', { kind: 'openSettings', section: 'andmed' }],
    ['minu andmed', { kind: 'openSettings', section: 'andmed' }],
    ['my details', { kind: 'openSettings', section: 'andmed' }],
    ['ava seaded', { kind: 'openSettings' }],
    ['open settings', { kind: 'openSettings' }],
    ['lisa uus e-post', { kind: 'openSettings', section: 'andmed', add: 'email' }],
    ['salvesta mu e-post', { kind: 'openSettings', section: 'andmed', add: 'email' }],
    ['salvesta mu telefon', { kind: 'openSettings', section: 'andmed', add: 'tel' }],
    ['lisa uus isikukood', { kind: 'openSettings', section: 'andmed', add: 'code' }],
  ]
  for (const [phrase, command] of cases) {
    it(`"${phrase}" from any page`, () => {
      for (const b of [NO_BOX, EMPTY, unarmed('')]) {
        const step = inpageStep(session(), phrase, b)
        expect(step.commands).toEqual([command])
        expect(step.ask).toBeUndefined()
      }
      expect(inpageInstant(session(), phrase)).toBe(true)
    })
  }
  it('the lines', () => {
    expect(inpageStep(session(), 'ava minu andmed', NO_BOX).line).toBe('Avan minu andmed.')
    expect(inpageStep(session(), 'ava seaded', NO_BOX).line).toBe('Avan seaded.')
  })
  it('"seaded" with words in the armed box is a word of the message', () => {
    expect(inpageStep(session(), 'seaded', box('Need on mu')).ask).toBe(true)
  })
})

describe('review R3 M6: "kustuta see" / "delete this" takes back the last utterance, or deletes a selection', () => {
  const B = box('Tere homme kell viis')
  it.each(['kustuta see', 'Kustuta see.', 'delete this'])('"%s" with no select before it is the box undo of the last utterance', (u) => {
    const step = inpageStep(session({ undo: ['Tere homme'] }), u, B)
    expect(step.commands).toEqual(only({ kind: 'setText', text: 'Tere homme' }))
    expect(step.line).toBe(ET.inpage.undoing)
    expect(inpageInstant(session(), u)).toBe(true)
    expect(inpagePreview(session(), u, B)).toBeNull()
  })

  it('a dictation then "kustuta see" takes the dictated words back, never one letter', () => {
    const typed = inpageStep(session(), 'kell viis', box('Tere homme'))
    const done = inpageResult(typed.session, typed.commands, { ok: true, box: B })
    const step = inpageStep(done.session, 'kustuta see', B)
    expect(step.commands).toEqual(only({ kind: 'setText', text: 'Tere homme' }))
  })

  it('with nothing to undo it says so and presses no key', () => {
    const step = inpageStep(session({ undo: [] }), 'kustuta see', B)
    expect(step.commands).toEqual([])
    expect(step.line).toBe(ET.nothingToUndo)
  })

  it('after a select step it is Backspace on the selection, and pushes the old text', () => {
    const picked = inpageStep(session({ undo: ['Tere'] }), 'vali viimane sõna', B)
    const after = inpageResult(picked.session, picked.commands, OK)
    expect(after.session.lastWasSelect).toBe(true)
    const step = inpageStep(after.session, 'kustuta see', B)
    expect(step.commands).toEqual(only({ kind: 'pressKey', key: 'Backspace' }))
    expect(step.session.undo).toEqual(['Tere', 'Tere homme kell viis'])
    // The Backspace ran: the next "kustuta see" is the undo again.
    const deleted = inpageResult(step.session, step.commands, OK)
    expect(deleted.session.lastWasSelect).toBe(false)
    expect(inpageStep(deleted.session, 'delete this', box('Tere homme kell')).commands).toEqual(only({ kind: 'setText', text: 'Tere homme kell viis' }))
  })

  it('a select by the model counts too; any other step in between clears it', () => {
    const selected = inpageResult(session({ undo: ['Tere'] }), [{ kind: 'select', what: 'all' }], OK)
    expect(inpageStep(selected.session, 'kustuta see', B).commands).toEqual(only({ kind: 'pressKey', key: 'Backspace' }))
    const moved = inpageResult(selected.session, [{ kind: 'caret', to: 'end' }], OK)
    expect(inpageStep(moved.session, 'kustuta see', B).commands).toEqual(only({ kind: 'setText', text: 'Tere' }))
    const failed = inpageResult(selected.session, [{ kind: 'caret', to: 'end' }], { ok: false, code: 'not_found', message: 'x' })
    expect(failed.session.lastWasSelect).toBe(false)
  })

  it('without a box it says to pick a field; into an unarmed box it never writes', () => {
    expect(inpageStep(session({ undo: ['Tere'] }), 'kustuta see', NO_BOX).line).toBe(ET.inpage.pickField)
    expect(inpageStep(session({ undo: ['Tere'], lastWasSelect: true }), 'kustuta see', NO_BOX).commands).toEqual([])
    expect(inpageStep(session({ undo: ['Tere'] }), 'kustuta see', unarmed('abc')).commands).toEqual([])
  })

  it('"kustuta valitud" and "delete the selection" stay Backspace whatever came before', () => {
    for (const u of ['kustuta valitud', 'delete the selection', 'kustuta täht']) {
      expect(inpageStep(session({ undo: ['Tere'] }), u, B).commands, u).toEqual(only({ kind: 'pressKey', key: 'Backspace' }))
    }
  })
})
