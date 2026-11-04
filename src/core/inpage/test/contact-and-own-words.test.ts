// In-page rules: contact, "vale" and the owner's own words (round 11) (moved from src/core/inpage.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import type { BoxState, BrowserCommand } from '../../../browser/protocol.ts'
import { inpageResult, inpageStep } from '../../inpage.ts'
import type { SavedItem } from '../../saved.ts'
import { ET, EN, session, box, NO_BOX, EMPTY, unarmed, only, OK } from './builders.ts'

// Round 11 (F5, ARCHITECTURE 26.8): a saved contact puts its address into To; "vale" in a read-back
// clears the field and the next utterance is spelled letter by letter.
describe('round 11: contact (26.8)', () => {
  const NADIM: SavedItem = { id: 'k1', name: 'Nadim', value: 'nadim.naide@example.com', kind: 'contact' }
  const EMAIL: SavedItem = { id: 'e1', name: 'minu e-post', value: 'ralf.tamm@gmail.com', kind: 'email' }
  const withContact = session({ saved: [EMAIL, NADIM] })
  const to = (text = ''): BoxState => ({ present: true, text, armed: true, kind: 'field', fieldKind: 'email', single: true, label: 'Saaja', mail: true })
  const chat: BoxState = { present: true, text: '', armed: true, kind: 'composer', label: 'Sõnum' }

  for (const phrase of ['kirjuta Nadimile', 'saada meil Nadimile', 'kirjuta Nadim', 'kirjuta meil Natimile']) {
    it(`contact: "${phrase}" in an armed To field types the address whole, reads the name back, asks no model`, () => {
      const step = inpageStep(withContact, phrase, to('natim'))
      expect(step.commands).toEqual([{ kind: 'setText', text: 'nadim.naide@example.com' }])
      expect(step.ask).toBeUndefined()
      expect(step.line).toBe(ET.inpage.insertedContact('Nadim', 'nadim.naide@example.com'))
      expect(step.line.startsWith('Saaja: Nadim')).toBe(true)
    })
  }

  // Review 2 (ruling): a contact by its bare name is the mail only where the mail is in front (an armed
  // mail field); elsewhere the phrase needs a mail word, so "kirjuta Marile" on WhatsApp stays Mari's chat.
  it('contact: with a contact "Mari" saved and no box, "kirjuta Marile" gives the same commands as on main (the chat)', () => {
    const MARI: SavedItem = { id: 'k2', name: 'Mari', value: 'mari@example.com', kind: 'contact' }
    const before = inpageStep(session(), 'kirjuta Marile', NO_BOX)
    expect(before.commands).toEqual([{ kind: 'openConversation', name: 'Mari' }])
    expect(inpageStep(session({ saved: [MARI] }), 'kirjuta Marile', NO_BOX).commands).toEqual(before.commands)
  })

  it('contact: a mail word after the name is the mail too: "kirjuta Nadimile meil", "kirjuta Nadimile e-kiri", "email Nadim"', () => {
    for (const phrase of ['kirjuta Nadimile meil', 'kirjuta Nadimile e-kiri', 'email Nadim']) {
      expect(inpageStep(withContact, phrase, NO_BOX).commands).toEqual([{ kind: 'compose', to: 'nadim.naide@example.com' }])
    }
  })

  it('contact: with no compose open, "saada meil Nadimile, et tulen homme" opens a mail to the address with the body', () => {
    const step = inpageStep(withContact, 'saada meil Nadimile, et tulen homme', NO_BOX)
    expect(step.commands).toEqual([{ kind: 'compose', to: 'nadim.naide@example.com', body: 'Tulen homme.' }])
    expect(step.ask).toBeUndefined()
    const done = inpageResult(withContact, step.commands, OK)
    expect(done.line).toBe(ET.inpage.contactMail('Nadim', 'nadim.naide@example.com'))
  })

  it('contact: in a chat composer the bare "kirjuta Nadimile" stays a chat; "saada meil Nadimile" is the mail', () => {
    expect(inpageStep(withContact, 'kirjuta Nadimile', chat).commands).not.toEqual([{ kind: 'compose', to: 'nadim.naide@example.com' }])
    expect(inpageStep(withContact, 'saada meil Nadimile', chat).commands).toEqual([{ kind: 'compose', to: 'nadim.naide@example.com' }])
  })

  it('contact: without a saved contact "kirjuta meil Nadimile" is the mail to the name, as before (29.3: only -le comes off)', () => {
    expect(inpageStep(session({ saved: [EMAIL] }), 'kirjuta meil Nadimile', NO_BOX).commands).toEqual([{ kind: 'compose', to: 'Nadimi' }])
  })
})

describe('round 11: "vale" in a read-back (26.8)', () => {
  const to = (text: string): BoxState => ({ present: true, text, armed: true, kind: 'field', fieldKind: 'email', single: true, label: 'Saaja', mail: true })
  const name = (text: string): BoxState => ({ present: true, text, armed: true, kind: 'field', fieldKind: 'text', single: true, label: 'Nimi' })

  for (const phrase of ['vale', 'valesti', 'see on vale', 'ei, vale', 'Vale.']) {
    it(`vale: "${phrase}" after a read-back clears the field, says so, arms spelling`, () => {
      const step = inpageStep(session(), phrase, to('natim.naide@example.com'))
      expect(step.commands).toEqual([{ kind: 'setText', text: '' }])
      expect(step.line).toBe('Kustutasin. Ütle tähthaaval.')
      expect(step.session.spellNext).toBe('email')
      expect(step.session.undo).toEqual(['natim.naide@example.com'])
    })
  }

  it('vale: the next utterance is spelled: "n a d i m punkt naide ät example punkt com" is the address', () => {
    const cleared = inpageStep(session(), 'vale', to('natim.naide@example.com'))
    const spelled = inpageStep(cleared.session, 'n a d i m punkt naide ät example punkt com', to(''))
    expect(spelled.commands).toEqual([{ kind: 'setText', text: 'nadim.naide@example.com' }])
    expect(spelled.ask).toBeUndefined()
    expect(spelled.session.spellNext ?? null).toBeNull()
    expect(spelled.line).toBe(ET.inpage.typedInto('nadim.naide@example.com'))
  })

  it('vale: in a text field the letters are joined too', () => {
    const cleared = inpageStep(session(), 'vale', name('Natim'))
    expect(cleared.session.spellNext).toBe('text')
    expect(inpageStep(cleared.session, 'n a d i m', name('')).commands).toEqual([{ kind: 'setText', text: 'nadim' }])
  })

  it('vale: English "wrong", and the English line', () => {
    const step = inpageStep(session({ lang: 'en' }), 'wrong', to('x@y.ee'))
    expect(step.commands).toEqual([{ kind: 'setText', text: '' }])
    expect(step.line).toBe(EN.inpage.wrongCleared)
    expect(EN.inpage.wrongCleared).toBe('Deleted. Spell it letter by letter.')
  })

  it('vale: "edasi" and "valmis" are unchanged; "vale" with an empty field, or outside a one-line field, is not the read-back answer', () => {
    expect(inpageStep(session(), 'edasi', to('a@b.ee')).commands).toEqual([{ kind: 'pressKey', key: 'Tab' }])
    expect(inpageStep(session(), 'valmis', to('a@b.ee')).commands).toEqual([{ kind: 'pressKey', key: 'Tab' }])
    expect(inpageStep(session(), 'vale', to('')).commands).not.toEqual([{ kind: 'setText', text: '' }])
    expect(inpageStep(session(), 'vale', box('Tere')).commands).not.toEqual([{ kind: 'setText', text: '' }])
  })

  it('vale: a command after "vale" is still a command, and the spelling is dropped', () => {
    const cleared = inpageStep(session(), 'vale', to('x@y.ee'))
    const next = inpageStep(cleared.session, 'edasi', to(''))
    expect(next.commands).toEqual([{ kind: 'pressKey', key: 'Tab' }])
    expect(next.session.spellNext ?? null).toBeNull()
  })

  it('read-back: the lines offer "vale"', () => {
    expect(ET.inpage.typedInto('a@b.ee')).toBe('Kirjutasin: a@b.ee (ütle „edasi“, „valmis“ või „vale“)')
    expect(ET.inpage.insertedSaved('a@b.ee', 'minu e-post')).toBe('Kirjutasin: a@b.ee (minu e-post). Ütle „valmis“, „edasi“ või „vale“.')
  })
})

describe('round 11 (F4, lane WORDS): the owner\'s own words for the core commands are rules', () => {
  const first = (u: string, b: BoxState = NO_BOX): BrowserCommand | undefined => inpageStep(session(), u, b).commands[0]
  const asks = (u: string, b: BoxState = NO_BOX): boolean => inpageStep(session(), u, b).ask === true

  it('back: "mine tagasi eelmisele lehele" and its kin, as the recogniser wrote them, also with words in the box', () => {
    for (const u of ['mine tagasi eelmisele lehele', 'Mine tagasi eelmisele lehele?', 'mine tagasi eelmisele leheküljele', 'mine tagasi', 'mine eelmisele lehele']) {
      expect(first(u), u).toEqual({ kind: 'history', direction: 'back' })
      expect(first(u, box('Tulen homme')), u).toEqual({ kind: 'history', direction: 'back' })
      expect(asks(u), u).toBe(false)
    }
    // The demo's first try: "mine" heard as "mina", one letter away.
    const step = inpageStep(session(), 'Mina tagasi eelmisele lehele.', NO_BOX)
    expect(step.commands).toEqual(only({ kind: 'history', direction: 'back' }))
    expect(step.line.startsWith(ET.inpage.understood('mine tagasi eelmisele lehele'))).toBe(true)
  })

  it('forward, the mirror of back', () => {
    for (const u of ['mine järgmisele lehele', 'mine edasi']) expect(first(u), u).toEqual({ kind: 'history', direction: 'forward' })
  })

  it('a new tab: "mine uuele vahelehele", "uuele vahelehele", "mine uuele lehele", "ava uus vaheleht"', () => {
    for (const u of ['mine uuele vahelehele', 'Mine uuele vahelehele.', 'uuele vahelehele', 'mine uuele lehele', 'ava uus vaheleht']) {
      expect(first(u), u).toEqual({ kind: 'newTab' })
      expect(asks(u), u).toBe(false)
    }
  })

  it('a known site: "ma tahan X-i minna", "ma tahan minna X-i", "mine X-sse"', () => {
    const rows: Array<[string, string]> = [
      ['ma tahan töötukassasse minna', 'https://www.tootukassa.ee/'],
      ["ma tahan youtube'i minna", 'https://www.youtube.com/'],
      ['ma tahan gmaili minna', 'https://mail.google.com/'],
      ["Ma tahan minna youtube'i.", 'https://www.youtube.com/'],
      ['tahan töötukassasse minna', 'https://www.tootukassa.ee/'],
      ['mine töötukassasse', 'https://www.tootukassa.ee/'],
      ["mine youtube'i", 'https://www.youtube.com/'],
      ['mine gmaili', 'https://mail.google.com/'],
    ]
    for (const [u, url] of rows) {
      expect(first(u), u).toEqual({ kind: 'goTo', url })
      expect(first(u, unarmed('')), u).toEqual({ kind: 'goTo', url })
    }
  })

  it('a known site\'s name alone opens it when nothing is being written ("Töötukassa", ". Youtube")', () => {
    expect(first('Töötukassa')).toEqual({ kind: 'goTo', url: 'https://www.tootukassa.ee/' })
    expect(first('. Youtube')).toEqual({ kind: 'goTo', url: 'https://www.youtube.com/' })
    expect(first('Gmail', unarmed(''))).toEqual({ kind: 'goTo', url: 'https://mail.google.com/' })
  })

  it('while he writes (an armed box), the name alone and "ma tahan X-i minna" are words of the message, and the model is asked', () => {
    for (const u of ['Youtube', 'Töötukassa', "ma tahan youtube'i minna", 'ma tahan minna gmaili']) {
      for (const b of [EMPTY, box('Tere')]) {
        const step = inpageStep(session(), u, b)
        expect(step.commands[0]?.kind, u).toBe('setText')
        expect(step.ask, u).toBe(true)
      }
    }
  })

  it('a bare word one letter from a site name does nothing (the name alone must be exact; the wish form has a verb)', () => {
    for (const u of ['gmai', 'delf', 'you tubee', 'you tub', 'linked ín', 'Töötukass']) {
      expect(first(u)?.kind, u).not.toBe('goTo')
    }
    // With the verb a correction still reaches the site: "ma tahan juutuubi minna" by sound.
    expect(first('ma tahan juutuubi minna')).toEqual({ kind: 'goTo', url: 'https://www.youtube.com/' })
  })

  it('what no rule may guess stays with the model: an unknown place, a wish with no place, "where I was before" (34.2)', () => {
    for (const u of ['ma tahan koju minna', 'ma tahan minna', 'ma tahan magama minna', 'mine tagasi sinna kus ma olin', 'Ei, ma mõtlen sinna, kus ma olin ennem töötukassat', 'ma tahan kirjutada enda sõbrale e-maili']) {
      expect(asks(u), u).toBe(true)
    }
  })
})
