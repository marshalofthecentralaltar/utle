// In-page rules: editing (round 3) (moved from src/core/inpage.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import type { BrowserCommand } from '../../../browser/protocol.ts'
import { applyIntent, inpageInstant, inpageResult, inpageStep } from '../../inpage.ts'
import { inpagePreview } from '../../inpage.ts'
import { ET, EN, session, box, NO_BOX, EMPTY, unarmed, page, only, setTextOf, preview, prefixes } from './builders.ts'

// Round 3, the edit lane: the caret, a selection, typing at the caret and the editing keys.

describe('Round 3 editing: the fixed phrases', () => {
  const ESSAY = box('Tere homme. Kõik hästi, kell kolm sobib.')
  it.each<[string, BrowserCommand]>([
    ['mine algusesse', { kind: 'caret', to: 'start' }],
    ['Teksti algusesse.', { kind: 'caret', to: 'start' }],
    ['go to the start', { kind: 'caret', to: 'start' }],
    ['mine lõppu', { kind: 'caret', to: 'end' }],
    ['teksti lõppu', { kind: 'caret', to: 'end' }],
    ['go to the end', { kind: 'caret', to: 'end' }],
    ['rea algusesse', { kind: 'caret', to: 'lineStart' }],
    ['start of the line', { kind: 'caret', to: 'lineStart' }],
    ['rea lõppu', { kind: 'caret', to: 'lineEnd' }],
    ['end of the line', { kind: 'caret', to: 'lineEnd' }],
    ['lause algusesse', { kind: 'caret', to: 'sentenceStart' }],
    ['mine lause algusesse', { kind: 'caret', to: 'sentenceStart' }],
    ['start of the sentence', { kind: 'caret', to: 'sentenceStart' }],
    ['lause lõppu', { kind: 'caret', to: 'sentenceEnd' }],
    ['end of the sentence', { kind: 'caret', to: 'sentenceEnd' }],
    ['sõna tagasi', { kind: 'caret', to: 'wordBack' }],
    ['üks sõna tagasi', { kind: 'caret', to: 'wordBack' }],
    ['word back', { kind: 'caret', to: 'wordBack' }],
    ['sõna edasi', { kind: 'caret', to: 'wordForward' }],
    ['word forward', { kind: 'caret', to: 'wordForward' }],
    ['vali kõik', { kind: 'select', what: 'all' }],
    ['select all', { kind: 'select', what: 'all' }],
    ['vali see sõna', { kind: 'select', what: 'word' }],
    ['vali sõna', { kind: 'select', what: 'word' }],
    ['select the word', { kind: 'select', what: 'word' }],
    ['vali see lause', { kind: 'select', what: 'sentence' }],
    ['select the sentence', { kind: 'select', what: 'sentence' }],
    ['vali see rida', { kind: 'select', what: 'line' }],
    ['select the line', { kind: 'select', what: 'line' }],
    ['vali viimane sõna', { kind: 'select', what: 'lastWord' }],
    ['select the last word', { kind: 'select', what: 'lastWord' }],
    ['vali viimane lause', { kind: 'select', what: 'lastSentence' }],
    ['select the last sentence', { kind: 'select', what: 'lastSentence' }],
    ['kustuta täht', { kind: 'pressKey', key: 'Backspace' }],
    ['Kustuta üks täht.', { kind: 'pressKey', key: 'Backspace' }],
    ['kustuta valitud', { kind: 'pressKey', key: 'Backspace' }],
    ['delete a letter', { kind: 'pressKey', key: 'Backspace' }],
    ['delete the selection', { kind: 'pressKey', key: 'Backspace' }],
    ['kustuta ees', { kind: 'pressKey', key: 'Delete' }],
    ['delete forward', { kind: 'pressKey', key: 'Delete' }],
    ['vasakule', { kind: 'pressKey', key: 'ArrowLeft' }],
    ['arrow left', { kind: 'pressKey', key: 'ArrowLeft' }],
    ['paremale', { kind: 'pressKey', key: 'ArrowRight' }],
    ['arrow right', { kind: 'pressKey', key: 'ArrowRight' }],
    ['üks rida üles', { kind: 'pressKey', key: 'ArrowUp' }],
    ['rida üles', { kind: 'pressKey', key: 'ArrowUp' }],
    ['line up', { kind: 'pressKey', key: 'ArrowUp' }],
    ['üks rida alla', { kind: 'pressKey', key: 'ArrowDown' }],
    ['line down', { kind: 'pressKey', key: 'ArrowDown' }],
    ['tee uuesti', { kind: 'pressKey', key: 'Redo' }],
    ['redo', { kind: 'pressKey', key: 'Redo' }],
    ['järgmine väli', { kind: 'pressKey', key: 'Tab' }],
    ['next field', { kind: 'pressKey', key: 'Tab' }],
    // Counts.
    ['kustuta kolm tähte', { kind: 'pressKey', key: 'Backspace', times: 3 }],
    ['kustuta 3 tähte', { kind: 'pressKey', key: 'Backspace', times: 3 }],
    ['kustuta kaksteist tähte', { kind: 'pressKey', key: 'Backspace', times: 12 }],
    ['delete three letters', { kind: 'pressKey', key: 'Backspace', times: 3 }],
    ['vasakule kolm korda', { kind: 'pressKey', key: 'ArrowLeft', times: 3 }],
    ['kolm korda vasakule', { kind: 'pressKey', key: 'ArrowLeft', times: 3 }],
    ['kolm vasakule', { kind: 'pressKey', key: 'ArrowLeft', times: 3 }],
    ['paremale viis korda', { kind: 'pressKey', key: 'ArrowRight', times: 5 }],
    ['kaks paremale', { kind: 'pressKey', key: 'ArrowRight', times: 2 }],
    ['left three times', { kind: 'pressKey', key: 'ArrowLeft', times: 3 }],
    ['three times right', { kind: 'pressKey', key: 'ArrowRight', times: 3 }],
    ['kaks rida üles', { kind: 'pressKey', key: 'ArrowUp', times: 2 }],
    ['kolm rida alla', { kind: 'pressKey', key: 'ArrowDown', times: 3 }],
    ['two lines down', { kind: 'pressKey', key: 'ArrowDown', times: 2 }],
    // Typing at the caret: the words as said, without the closing full stop.
    ['kirjuta siia vahele homme kell viis.', { kind: 'typeText', text: 'homme kell viis' }],
    ['Kirjuta siia vahele väga.', { kind: 'typeText', text: 'väga' }],
    ['lisa siia tere', { kind: 'typeText', text: 'tere' }],
    ['sisesta homme kell viis', { kind: 'typeText', text: 'homme kell viis' }],
    ['insert hello there', { kind: 'typeText', text: 'hello there' }],
    ['type here hello', { kind: 'typeText', text: 'hello' }],
  ])('"%s"', (u, command) => {
    const step = inpageStep(session({ undo: ['x'] }), u, ESSAY)
    expect(step.commands).toEqual(only(command))
    expect(step.line).toBe(ET.browserDoing(command))
    expect(step.ask).toBeUndefined()
    expect(inpageInstant(session(), u)).toBe(true)
    expect(inpagePreview(session(), u, ESSAY)).toBeNull()
  })

  it('"kirjuta siia" alone still arms, "sisesta" alone is still Enter', () => {
    expect(inpageStep(session(), 'kirjuta siia', EMPTY).commands).toEqual(only({ kind: 'arm', on: true }))
    expect(inpageStep(session(), 'sisesta', EMPTY).commands).toEqual(only({ kind: 'pressKey', key: 'Enter' }))
  })

  it('"kolm sõna tagasi" is the caret command three times', () => {
    const back: BrowserCommand = { kind: 'caret', to: 'wordBack' }
    const step = inpageStep(session(), 'kolm sõna tagasi', ESSAY)
    expect(step.commands).toEqual([back, back, back])
    expect(step.line).toBe(ET.browserDoing(back))
    const forward: BrowserCommand = { kind: 'caret', to: 'wordForward' }
    expect(inpageStep(session(), 'two words forward', ESSAY).commands).toEqual([forward, forward])
    expect(inpageStep(session(), 'kaks sõna edasi', ESSAY).commands).toEqual([forward, forward])
  })

  it('"mitte X, vaid Y" stays the whole-box replacement', () => {
    expect(inpageStep(session(), 'mitte kolm, vaid neli', ESSAY).commands).toEqual(only({ kind: 'setText', text: 'Tere homme. Kõik hästi, kell neli sobib.' }))
  })

  it('English lines in an English session', () => {
    const step = inpageStep(session({ lang: 'en' }), 'vali kõik', ESSAY)
    expect(step.line).toBe(EN.browserDoing({ kind: 'select', what: 'all' }))
  })
})

describe('Round 3 editing: by a word that is in the box', () => {
  const ESSAY = box('Tere homme. Kõik hästi, kell kolm sobib. Lähen kooli.')
  it.each<[string, BrowserCommand]>([
    ['mine sõna homme ette', { kind: 'caret', to: { find: 'homme', where: 'before' } }],
    ['Mine sõna homme juurde.', { kind: 'caret', to: { find: 'homme', where: 'before' } }],
    ['sõna homme ette', { kind: 'caret', to: { find: 'homme', where: 'before' } }],
    ['enne sõna homme', { kind: 'caret', to: { find: 'homme', where: 'before' } }],
    ['mine sõna homme taha', { kind: 'caret', to: { find: 'homme', where: 'after' } }],
    ['mine sõna homme järele', { kind: 'caret', to: { find: 'homme', where: 'after' } }],
    ['pärast sõna homme', { kind: 'caret', to: { find: 'homme', where: 'after' } }],
    ['mine homme juurde', { kind: 'caret', to: { find: 'homme', where: 'before' } }],
    ['mine kell kolm juurde', { kind: 'caret', to: { find: 'kell kolm', where: 'before' } }],
    ['mine sõna kell kolm taha', { kind: 'caret', to: { find: 'kell kolm', where: 'after' } }],
    ['mine homme taha', { kind: 'caret', to: { find: 'homme', where: 'after' } }],
    ['go before homme', { kind: 'caret', to: { find: 'homme', where: 'before' } }],
    ['go to before the word homme', { kind: 'caret', to: { find: 'homme', where: 'before' } }],
    ['go after homme', { kind: 'caret', to: { find: 'homme', where: 'after' } }],
    ['vali sõna homme', { kind: 'select', what: { find: 'homme' } }],
    ['Vali homme.', { kind: 'select', what: { find: 'homme' } }],
    ['vali kell kolm', { kind: 'select', what: { find: 'kell kolm' } }],
    ['select homme', { kind: 'select', what: { find: 'homme' } }],
    ['select the word homme', { kind: 'select', what: { find: 'homme' } }],
    // "mine kooli juurde": the genitive extends the word in the box by a letter.
    ['mine kooli juurde', { kind: 'caret', to: { find: 'kooli', where: 'before' } }],
    ['vali kooli', { kind: 'select', what: { find: 'kooli' } }],
  ])('"%s"', (u, command) => {
    const step = inpageStep(session({ undo: ['x'], hints: true }), u, ESSAY)
    expect(step.commands).toEqual(only(command))
    expect(step.line).toBe(ET.browserDoing(command))
    expect(step.ask).toBeUndefined()
    expect(step.session.undo).toEqual(['x'])
    expect(step.session.hints).toBe(true)
    expect(inpageInstant(session(), u)).toBe(true)
    expect(inpagePreview(session(), u, ESSAY)).toBeNull()
  })

  it('"kustuta sõna X" selects the word and presses Backspace, with the old text to take back', () => {
    const step = inpageStep(session(), 'kustuta sõna homme', ESSAY)
    expect(step.commands).toEqual([{ kind: 'select', what: { find: 'homme' } }, { kind: 'pressKey', key: 'Backspace' }])
    expect(step.line).toBe(ET.inpage.deletingNamed('homme'))
    expect(step.session.undo).toEqual([ESSAY.text])
    expect(inpageStep(session({ lang: 'en' }), 'delete the word homme', ESSAY).line).toBe(EN.inpage.deletingNamed('homme'))
    expect(inpageInstant(session(), 'kustuta sõna homme')).toBe(true)
  })

  it.each(['vali Eesti', 'mine kokkuvõtte juurde', 'go before lunch', 'kustuta sõna kass', 'select Estonia'])(
    '"%s", a word that is not in the box, goes to the model as dictation would',
    (u) => {
      const step = inpageStep(session(), u, ESSAY)
      expect(step.ask).toBe(true)
      expect(setTextOf(step.commands).startsWith(ESSAY.text)).toBe(true)
      expect(step.line).toBe(ET.browserDoing(step.commands[0] ?? { kind: 'ping' }))
      const none = inpageStep(session(), u, NO_BOX)
      expect(none.ask).toBe(true)
      expect(none.commands).toEqual([])
      expect(none.line).toBe(ET.inpage.pickField)
    },
  )

  it('a one-letter correction never reaches a word-bound command', () => {
    const step = inpageStep(session(), 'valy homme', ESSAY)
    expect(step.commands[0]?.kind).toBe('setText')
    expect(step.ask).toBe(true)
  })
})

describe('Round 3 editing: the box, the undo texts and the labels', () => {
  it.each(['mine algusesse', 'vali kõik', 'kustuta täht', 'vasakule', 'kirjuta siia vahele tere', 'kolm sõna tagasi', 'tee uuesti'])(
    '"%s" without any box says to pick a field and emits nothing',
    (u) => {
      const s = session({ undo: ['x'] })
      const step = inpageStep(s, u, NO_BOX)
      expect(step.commands).toEqual([])
      expect(step.line).toBe(ET.inpage.pickField)
      expect(step.session).toEqual(s)
      expect(step.ask).toBeUndefined()
    },
  )

  it('a field the page focused by itself can still be edited (the caret is where he is)', () => {
    expect(inpageStep(session(), 'mine algusesse', unarmed('abc')).commands).toEqual(only({ kind: 'caret', to: 'start' }))
  })

  it('typing at the caret and the deleting keys push the old text for "võta tagasi"; moving does not', () => {
    const b = box('Tere homme')
    expect(inpageStep(session(), 'kirjuta siia vahele kell viis', b).session.undo).toEqual(['Tere homme'])
    expect(inpageStep(session(), 'kustuta täht', b).session.undo).toEqual(['Tere homme'])
    expect(inpageStep(session(), 'kustuta kolm tähte', b).session.undo).toEqual(['Tere homme'])
    expect(inpageStep(session(), 'kustuta ees', b).session.undo).toEqual(['Tere homme'])
    for (const u of ['vasakule', 'mine algusesse', 'vali kõik', 'tee uuesti', 'kolm sõna tagasi']) {
      expect(inpageStep(session(), u, b).session.undo, u).toEqual([])
    }
    const typed = inpageStep(session(), 'kirjuta siia vahele kell viis', b)
    const undone = inpageStep(typed.session, 'võta tagasi', box('Tere kell viis homme'))
    expect(undone.commands).toEqual(only({ kind: 'setText', text: 'Tere homme' }))
  })

  it('a failed typeText or deletion drops the entry it pushed; a success keeps it', () => {
    const b = box('Tere homme')
    const typed = inpageStep(session(), 'kirjuta siia vahele kell viis', b)
    const failed = inpageResult(typed.session, typed.commands, { ok: false, code: 'not_found', message: 'x' })
    expect(failed.session.undo).toEqual([])
    expect(failed.line).toBe(ET.browserFailed({ kind: 'typeText', text: 'kell viis' }, 'not_found'))
    const fine = inpageResult(typed.session, typed.commands, { ok: true, box: box('Tere kell viis homme') })
    expect(fine.session.undo).toEqual(['Tere homme'])
    expect(fine.line).toBe(ET.browserDone({ kind: 'typeText', text: 'kell viis' }, null, null))
    const named = inpageStep(session(), 'kustuta sõna homme', b)
    expect(inpageResult(named.session, named.commands, { ok: false, code: 'not_found', message: 'x' }).session.undo).toEqual([])
    const moved = inpageStep(session({ undo: ['a'] }), 'vasakule', b)
    expect(inpageResult(moved.session, moved.commands, { ok: false, code: 'failed', message: 'x' }).session.undo).toEqual(['a'])
  })

  it('editing keeps the labels and the undo texts; Escape, Enter and Tab do not', () => {
    const s = session({ hints: true, undo: ['a'] })
    for (const u of ['mine algusesse', 'vali kõik', 'vasakule', 'tee uuesti', 'sõna tagasi', 'kirjuta siia vahele tere']) {
      const step = inpageStep(s, u, box('Tere'))
      expect(step.session.hints, u).toBe(true)
      expect(step.session.undo[0], u).toBe('a')
    }
    for (const u of ['järgmine väli', 'enter', 'pane kinni']) {
      const step = inpageStep(s, u, box(''))
      expect(step.session.hints, u).toBe(false)
      expect(step.session.undo, u).toEqual([])
    }
  })

  it('the model may answer with the editing commands; they go through the same refusal', () => {
    const command: BrowserCommand = { kind: 'select', what: { find: 'homme' } }
    const step = applyIntent(session(), { kind: 'command', command }, page(box('Tere homme')), 'vali homme')
    expect(step.commands).toEqual(only(command))
    expect(applyIntent(session(), { kind: 'command', command }, page(NO_BOX)).line).toBe(ET.inpage.pickField)
    const typed = applyIntent(session(), { kind: 'command', command: { kind: 'typeText', text: 'kell viis' } }, page(box('Tere homme')))
    expect(typed.session.undo).toEqual(['Tere homme'])
  })

  it.each(['mine sõna homme ette', 'kustuta kolm tähte', 'kirjuta siia vahele homme kell viis', 'kolm sõna tagasi', 'vali viimane lause', 'vasakule kolm korda', 'go before homme', 'delete three letters'])(
    'no prefix of "%s" is ever typed as a preview',
    (u) => {
      for (const p of prefixes(u)) expect(preview(p, 'Tere homme'), p).toBeNull()
    },
  )

  it.each(['kustuta tähht', 'kolm sõna tagasy'])('"%s", a letter off a key or a count, is not corrected into it', (u) => {
    const step = inpageStep(session(), u, box('Tere homme'))
    expect(step.commands.some((c) => c.kind === 'pressKey')).toBe(false)
  })

  it('a misheard fixed editing phrase is corrected and named', () => {
    const step = inpageStep(session(), 'mine algusese', box('Tere'))
    expect(step.commands).toEqual(only({ kind: 'caret', to: 'start' }))
    expect(step.line).toBe(`${ET.inpage.understood('mine algusesse')} ${ET.browserDoing({ kind: 'caret', to: 'start' })}`)
  })
})
