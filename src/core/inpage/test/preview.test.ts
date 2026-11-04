// In-page rules: inpagePreview (moved from src/core/inpage.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import { inpageStep } from '../../inpage.ts'
import { session, box, NO_BOX, EMPTY, setTextOf, COMMAND_PHRASES, preview, prefixes } from './builders.ts'

const LIVE_ET = [
  'Ma jõuan homme kell kolm koju',
  'Kas sa tuled täna õhtul kinno',
  'Ma olen natuke hiljaks jäämas',
  'Tänan sind väga abi eest',
  'Homme on ilus ilm ja päike paistab',
  'Ostsin poest leiba ja piima',
  'Kus sa praegu oled',
  'Ema helistas eile õhtul mulle',
  'Ma ootan sind bussipeatuses',
  'Kas me saame reedel kokku',
  'Mul on täna sünnipäev',
  'Vabandust et ma hiljaks jäin',
]

const LIVE_EN = ['I will be there at three', 'See you tomorrow at the station', 'Can you call me later today', 'Thanks for the lovely dinner']

describe('inpagePreview: the words grow in the box and agree with the final', () => {
  it.each([...LIVE_ET, ...LIVE_EN])('"%s"', (sentence) => {
    for (const before of ['', 'Tere, Mari!', 'Ma tulen homme']) {
      let last: string | null = null
      for (const [i, partial] of prefixes(sentence).entries()) {
        const p = preview(partial, before)
        if (i >= 3) expect(p, `${partial} after ${JSON.stringify(before)}`).not.toBeNull()
        if (p !== null) {
          expect(p.startsWith(before)).toBe(true)
          expect(p.endsWith('.')).toBe(false)
        }
        last = p
      }
      const final = setTextOf(inpageStep(session(), sentence, box(before)).commands)
      expect([last, `${last}.`]).toContain(final)
    }
  })

  it('the join rules are the dictation ones: capital, joining word, a name kept', () => {
    expect(preview('ma jõuan homme', '')).toBe('Ma jõuan homme')
    expect(preview('ma jõuan homme', 'Tere.')).toBe('Tere. Ma jõuan homme')
    expect(preview('Ja võtan koogi', 'Ma tulen.')).toBe('Ma tulen ja võtan koogi')
    expect(preview('Sest olen haige', 'Ma ei tule.')).toBe('Ma ei tule, sest olen haige')
    expect(preview('Kuidas läheb sul', 'Tere')).toBe('Tere kuidas läheb sul')
    expect(preview('uus rida tuleb', 'Tere\n')).toBe('Tere\nUus rida tuleb')
  })
})

const PATTERN_PREFIXES = [
  'mitte kolm, vaid neli',
  'mitte homme kell kolm vaid ülehomme',
  'kirjuta Marile, et ma jõuan homme',
  'kirjuta Mari Tammele',
  'ava vestlus Mariga',
  'ava vestlus koos Mari Tammega',
  'otsi ilmateade',
  'asenda kolm sõnaga neli',
  'kolme asemel neli',
  'sulge vaheleht',
  'mine järgmisele vahelehele',
  'mine kolmandale vahelehele',
  'vajuta number viis',
  'tell Mari that I am late',
  'write to Mari that I am late',
  'open the conversation with John Smith',
  'write a message to Mari',
  'mine lehele delfi',
  'Mina whatsappi',
  'keeri alla',
  'sulge vahe leht',
  'saada sõnum Marile',
]

const NEVER_FLASH = [...new Set([...COMMAND_PHRASES, ...PATTERN_PREFIXES].flatMap(prefixes))]

describe('inpagePreview: no command ever flashes in the box', () => {
  it.each(NEVER_FLASH)('"%s" previews nothing', (partial) => {
    expect(preview(partial, 'Tere')).toBeNull()
    expect(preview(partial, '')).toBeNull()
  })

  it.each(['Otsi', 'otsi ilm', 'Otsi mulle see raamat'])('"%s" is a search command, never a preview', (partial) => {
    expect(preview(partial, 'Tere')).toBeNull()
  })
})

describe('inpagePreview: a sentence that starts like a command previews once it outgrows it', () => {
  it.each([
    ['Saada mulle palun aadress', 2],
    ['Mine sa homme poodi', 4],
    ['Ava uks kui tuled', 4],
    // Round 3: "kustuta see" is a command (Backspace on the selection), so the words show from the third.
    ['Kustuta see pilt ära palun', 3],
    ['Tagasi tulen kell viis', 2],
    ['Järgmine nädal sobib', 2],
    ['Kirjuta mulle kui jõuad', 2],
    ['Mitte keegi ei tulnud täna kohale', 6],
  ])('"%s" first previews at word %i', (sentence, first) => {
    const at = prefixes(sentence).findIndex((p) => preview(p, '') !== null) + 1
    expect(at).toBe(first)
    expect(setTextOf(inpageStep(session(), sentence, EMPTY).commands).startsWith(preview(sentence, '') ?? '?')).toBe(true)
  })
})

describe('inpagePreview: null cases', () => {
  it('asleep, no box, an empty partial', () => {
    expect(preview('Ma jõuan homme kell kolm', '', session({ asleep: true }))).toBeNull()
    expect(preview('ärka üles', '', session({ asleep: true }))).toBeNull()
    expect(preview('Ma jõuan homme kell kolm', NO_BOX)).toBeNull()
    expect(preview('', 'Tere')).toBeNull()
    expect(preview('   ', 'Tere')).toBeNull()
  })

  it.each(['viis', '5', 'number viis', 'Kolm.', 'twelve'])('labels showing, the number "%s" previews nothing', (n) => {
    expect(preview(n, 'Tere', session({ hints: true }))).toBeNull()
  })
})
