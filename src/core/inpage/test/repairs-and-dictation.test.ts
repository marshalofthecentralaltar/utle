// In-page rules: repairs and dictation (moved from src/core/inpage.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import { inpageResult, inpageStep } from '../../inpage.ts'
import { ET, EN, session, box, NO_BOX, EMPTY, only, setTextOf, OK } from './builders.ts'

describe('rule 6: repairs', () => {
  it.each([
    ['mitte kolm, vaid neli', 'Ma tulen kell kolm.', 'Ma tulen kell neli.'],
    ['Mitte kolm vaid neli.', 'Ma tulen kell kolm.', 'Ma tulen kell neli.'],
    ['kolm asemel neli', 'Ma tulen kell kolm.', 'Ma tulen kell neli.'],
    ['kolme asemel neli', 'Ma tulen kell kolm.', 'Ma tulen kell neli.'],
    ['asenda kolm sõnaga neli', 'Ma tulen kell kolm.', 'Ma tulen kell neli.'],
    ['not three but four', 'I come at three.', 'I come at four.'],
    ['replace three with four', 'I come at three.', 'I come at four.'],
    ['change three to four', 'I come at three.', 'I come at four.'],
    ['mitte kolm vaid neli', 'Kolm või kolm.', 'Kolm või neli.'],
    ['mitte KOLM vaid neli', 'Kell kolm.', 'Kell neli.'],
    ['mitte homme kell kolm vaid ülehomme', 'Tulen homme kell kolm.', 'Tulen ülehomme.'],
    ['mitte ma vaid sina', 'Ma tulen. Ma jään.', 'Ma tulen. Sina jään.'],
    ['mitte Kolm, vaid neli', 'kolm õuna ja kolmas', 'neli õuna ja kolmas'],
  ])('"%s" turns "%s" into "%s"', (u, before, after) => {
    const step = inpageStep(session(), u, box(before))
    expect(setTextOf(step.commands)).toBe(after)
    expect(step.session.undo).toEqual([before])
  })

  it('X not found: no command, the line quotes X', () => {
    const step = inpageStep(session(), 'mitte viis, vaid kuus', box('Ma tulen kell kolm.'))
    expect(step.commands).toEqual([])
    expect(step.line).toBe(ET.inpage.notInText('viis'))
  })

  it('whole words only: "kolm" is not found inside "kolmas"', () => {
    expect(inpageStep(session(), 'mitte kolm vaid neli', box('See on kolmas.')).commands).toEqual([])
  })

  it('"X asemel Y" with long sides is a dictated sentence', () => {
    const u = 'ma tulen täna bussi asemel hoopis rongiga'
    expect(inpageStep(session(), u, box('')).commands).toEqual(only({ kind: 'setText', text: 'Ma tulen täna bussi asemel hoopis rongiga.' }))
  })

  it.each([
    ['kustuta viimane sõna', 'Ma tulen kell kolm.', 'Ma tulen kell'],
    ['Kustuta viimane sõna.', 'Tere', ''],
    ['delete the last word', 'I come at three', 'I come at'],
    ['kustuta viimane lause', 'Tere. Ma tulen kell kolm.', 'Tere.'],
    ['kustuta viimane lause', 'Tere! Ma tulen', 'Tere!'],
    ['kustuta viimane lause', 'Tere\nMa tulen.', 'Tere\n'],
    ['kustuta viimane lause', 'Ma tulen.', ''],
    ['delete the last sentence', 'Hi. I come.', 'Hi.'],
    ['kustuta kõik', 'Tere. Ma tulen.', ''],
    ['tühjenda', 'Tere', ''],
    ['alusta uuesti', 'Tere', ''],
    ['katkesta sõnum', 'Tere', ''],
    ['delete everything', 'Hi', ''],
    ['clear', 'Hi', ''],
    ['uus rida', 'Tere', 'Tere\n'],
    ['new line', 'Hi', 'Hi\n'],
    ['punkt', 'Tere', 'Tere.'],
    ['Koma.', 'Tere', 'Tere,'],
    ['küsimärk', 'Kas tuled.', 'Kas tuled?'],
    ['hüüumärk', 'Tere ', 'Tere!'],
    ['question mark', 'Are you coming', 'Are you coming?'],
    ['full stop', 'Hi', 'Hi.'],
    ['comma', 'Hi', 'Hi,'],
  ])('"%s" turns %j into %j', (u, before, after) => {
    const step = inpageStep(session(), u, box(before))
    expect(setTextOf(step.commands)).toBe(after)
    expect(step.session.undo).toEqual([before])
  })

  it.each(['kustuta viimane sõna', 'kustuta viimane lause', 'kustuta kõik', 'punkt', 'mitte kolm vaid neli'])(
    '"%s" on an empty box says it is empty',
    (u) => {
      const step = inpageStep(session(), u, EMPTY)
      expect(step.commands).toEqual([])
      expect(step.line).toBe(ET.inpage.boxEmpty)
    },
  )

  it.each(['kustuta viimane sõna', 'uus rida', 'mitte kolm vaid neli', 'võta tagasi'])('"%s" without a box asks for one', (u) => {
    const step = inpageStep(session({ undo: ['a'] }), u, NO_BOX)
    expect(step.commands).toEqual([])
    expect(step.line).toBe(ET.inpage.pickField)
  })

  it.each(['võta tagasi', 'Võta tagasi.', 'undo', 'undo that'])('"%s" puts the previous text back', (u) => {
    const step = inpageStep(session({ undo: ['a', 'Tere'] }), u, box('Tere kõik'))
    expect(step.commands).toEqual(only({ kind: 'setText', text: 'Tere' }))
    expect(step.line).toBe(ET.inpage.undoing)
    // The entry leaves undo only when the setText succeeds.
    expect(step.session.undo).toEqual(['a', 'Tere'])
    expect(inpageResult(step.session, step.commands, OK).session.undo).toEqual(['a'])
  })

  it('nothing to undo', () => {
    const step = inpageStep(session(), 'võta tagasi', box('Tere'))
    expect(step.commands).toEqual([])
    expect(step.line).toBe(ET.nothingToUndo)
  })

  it('undo keeps at most 30 entries, dropping the oldest', () => {
    let s = session()
    let text = ''
    for (let i = 0; i < 35; i++) {
      const step = inpageStep(s, `sõna${i}`, box(text))
      text = setTextOf(step.commands)
      s = inpageResult(step.session, step.commands, OK).session
    }
    expect(s.undo).toHaveLength(30)
    expect(s.undo[0]).toBe('Sõna0 sõna1 sõna2 sõna3 sõna4')
    expect(s.undo.at(-1)).toBe(text.replace(/ sõna34$/, ''))
  })
})

describe('rule 7: dictation', () => {
  it.each([
    ['', 'Ma jõuan homme kell kolm', 'Ma jõuan homme kell kolm.'],
    ['', 'ma jõuan', 'Ma jõuan'],
    ['', 'Jah', 'Jah'],
    ['Tere', 'Kuidas läheb', 'Tere kuidas läheb'],
    ['Tere.', 'kuidas läheb', 'Tere. Kuidas läheb'],
    ['Tere!', 'kuidas läheb', 'Tere! Kuidas läheb'],
    ['Tere?', 'kuidas läheb', 'Tere? Kuidas läheb'],
    ['Tere\n', 'kuidas läheb', 'Tere\nKuidas läheb'],
    ['Tere   ', 'Kuidas', 'Tere kuidas'],
    ['Ma jõuan homme kell neli.', 'Ja võtan koogi kaasa', 'Ma jõuan homme kell neli ja võtan koogi kaasa.'],
    ['Ma ei tule.', 'Sest olen haige', 'Ma ei tule, sest olen haige.'],
    ['Ma tulen.', 'aga hiljem', 'Ma tulen, aga hiljem'],
    ['Nägin Mari juures', 'Mari ütles', 'Nägin Mari juures Mari ütles'],
    ['Kirjutasin Marile', 'Mari ei vastanud', 'Kirjutasin Marile mari ei vastanud.'],
    ['Ma nägin Marit ja', 'Marit', 'Ma nägin Marit ja Marit'],
    ['Vaatasin', 'ERR uudiseid', 'Vaatasin ERR uudiseid'],
    ['Yes', 'I will come', 'Yes I will come.'],
    ['Tere', 'Kas sa tuled?', 'Tere kas sa tuled?'],
    ['Tere', 'Kas sa tuled homme,', 'Tere kas sa tuled homme,'],
    ['Tere', 'Hästi', 'Tere hästi'],
  ])('%j + "%s" is %j', (before, u, after) => {
    const step = inpageStep(session(), u, box(before))
    expect(step.commands).toEqual(only({ kind: 'setText', text: after }))
    expect(step.session.undo).toEqual([before])
    expect(step.line).toBe(ET.browserDoing({ kind: 'setText', text: after }))
  })

  it('without a box, dictation asks for one', () => {
    const step = inpageStep(session(), 'Ma jõuan homme', NO_BOX)
    expect(step.commands).toEqual([])
    expect(step.line).toBe(ET.inpage.pickField)
    expect(inpageStep(session({ lang: 'en' }), 'hello there', NO_BOX).line).toBe(EN.inpage.pickField)
  })

  it('an empty utterance does nothing', () => {
    const step = inpageStep(session(), '  ', box('Tere'))
    expect(step.commands).toEqual([])
  })
})
