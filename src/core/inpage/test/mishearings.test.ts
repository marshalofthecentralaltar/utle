// In-page rules: site names, mishearings and short messages (moved from src/core/inpage.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import type { BrowserCommand } from '../../../browser/protocol.ts'
import { inpageInstant, inpageStep } from '../../inpage.ts'
import { inpagePreview } from '../../inpage.ts'
import { browserIntent } from '../../browserIntent.ts'
import { ET, EN, session, box, EMPTY, only, setTextOf, preview } from './builders.ts'

describe('site names with Estonian endings', () => {
  const WA = 'https://web.whatsapp.com/'
  it.each([
    ['mine whatsappi', WA],
    ['mine WhatsAppi', WA],
    ['Mine WhatsAppi.', WA],
    ['ava messengeri', 'https://www.messenger.com/'],
    ['mine gmaili', 'https://mail.google.com/'],
    ['mine facebooki', 'https://www.facebook.com/'],
    ["mine youtube'i", 'https://www.youtube.com/'],
    ['mine youtube’i', 'https://www.youtube.com/'],
    ['mine postimehesse', 'https://www.postimees.ee/'],
    ['mine delfisse', 'https://www.delfi.ee/'],
    ['mine googlesse', 'https://www.google.com/'],
    ['ava youtube', 'https://www.youtube.com/'],
    ['ava vatsap', WA],
    ['ava vatsapp', WA],
    ['mine vatsappi', WA],
    ['ava whats app', WA],
    ['mine whats appi', WA],
    ['ava whatsup', WA],
    ['ava votsap', WA],
    ['mine votsapi', WA],
  ])('"%s" goes to %s', (u, url) => {
    const command: BrowserCommand = { kind: 'goTo', url }
    const step = inpageStep(session(), u, box('Tere'))
    expect(step.commands).toEqual(only(command))
    expect(step.line.endsWith(ET.browserDoing(command))).toBe(true)
    expect(inpageInstant(session(), u)).toBe(true)
    expect(browserIntent(u)).toEqual(command)
  })

  it('an ending that was taken off is named in the line', () => {
    const command: BrowserCommand = { kind: 'goTo', url: 'https://web.whatsapp.com/' }
    expect(inpageStep(session(), 'mine whatsappi', EMPTY).line).toBe(`${ET.inpage.understood('mine whatsapp')} ${ET.browserDoing(command)}`)
    expect(inpageStep(session(), 'ava whatsapp', EMPTY).line).toBe(ET.browserDoing(command))
  })

  it.each(['mine koju', 'ava aken', 'mine sinna', 'mine poodi'])('"%s" is not a site', (u) => {
    expect(browserIntent(u)).toBeNull()
  })
})

describe('one-letter mishearings', () => {
  it.each<[string, string, BrowserCommand]>([
    ['Mina whatsappi', 'mine whatsappi', { kind: 'goTo', url: 'https://web.whatsapp.com/' }],
    ['mina WhatsAppi.', 'mine whatsappi', { kind: 'goTo', url: 'https://web.whatsapp.com/' }],
    ['keeri alla', 'keri alla', { kind: 'scroll', direction: 'down' }],
    ['keri allla', 'keri alla', { kind: 'scroll', direction: 'down' }],
    ['kerri üles', 'keri üles', { kind: 'scroll', direction: 'up' }],
    ['näite numbreid', 'näita numbreid', { kind: 'showHints' }],
    ['näita numbreit', 'näita numbreid', { kind: 'showHints' }],
    ['peida numbreid', 'peida numbrid', { kind: 'hideHints' }],
    ['järgmine vahelehte', 'järgmine vaheleht', { kind: 'switchTab', to: 'next' }],
    ['eelmine vahelehte', 'eelmine vaheleht', { kind: 'switchTab', to: 'previous' }],
    ['sulge vahe leht', 'sulge vaheleht', { kind: 'closeTab' }],
    ['laadi uuesi', 'laadi uuesti', { kind: 'reload' }],
    ['lehe lõpu', 'lehe lõppu', { kind: 'scroll', direction: 'bottom' }],
    ['ava mesenger', 'ava messenger', { kind: 'goTo', url: 'https://www.messenger.com/' }],
    ['scroll dawn', 'scroll down', { kind: 'scroll', direction: 'down' }],
    ['nest tab', 'next tab', { kind: 'switchTab', to: 'next' }],
    ['go forwad', 'go forward', { kind: 'history', direction: 'forward' }],
  ])('"%s" is "%s"', (u, understood, command) => {
    const step = inpageStep(session(), u, box('Tere'))
    expect(step.commands).toEqual(only(command))
    expect(inpageInstant(session(), u)).toBe(true)
    expect(step.line).toBe(`${ET.inpage.understood(understood)} ${ET.browserDoing(command)}`)
    expect(preview(u, 'Tere')).toBeNull()
  })

  it('"kirjutta Marile" opens the conversation and says what it understood', () => {
    const step = inpageStep(session(), 'kirjutta Marile', box('Tere'))
    expect(step.commands).toEqual(only({ kind: 'openConversation', name: 'Mari' }))
    expect(step.line.startsWith(ET.inpage.understood('kirjuta marile'))).toBe(true)
    expect(inpageInstant(session(), 'kirjutta Marile')).toBe(true)
  })

  it('a repair heard one letter off', () => {
    const step = inpageStep(session(), 'kustuta viimane sona', box('Ma tulen kell kolm.'))
    expect(setTextOf(step.commands)).toBe('Ma tulen kell')
    expect(step.line).toBe(`${ET.inpage.understood('kustuta viimane sõna')} ${ET.inpage.deletingWord}`)
    expect(inpageInstant(session(), 'kustuta viimane sona')).toBe(true)
  })

  it('English session, English line', () => {
    const command: BrowserCommand = { kind: 'scroll', direction: 'down' }
    expect(inpageStep(session({ lang: 'en' }), 'keeri alla', EMPTY).line).toBe(`${EN.inpage.understood('keri alla')} ${EN.browserDoing(command)}`)
  })

  it('a single word is never corrected', () => {
    expect(inpageInstant(session(), 'kama')).toBe(false)
    expect(inpageInstant(session(), 'tagasy')).toBe(false)
  })
})

const SHORT_ET = [
  'Mina tulen ka', 'Mina ei tea', 'Tere hommikust', 'Aitäh sulle', 'Kell kolm', 'Ma tulen', 'Olen kodus', 'Jah, sobib',
  'Ei saa', 'Saadan homme', 'Tulen tagasi kell viis', 'Otsin sind', 'Kus sa oled', 'Mina ka', 'Kohe tulen', 'Selge, aitäh',
  'Tore kuulda', 'Head ööd', 'Näeme homme', 'Olen teel', 'Mis kell', 'Jõuan varsti', 'Võtan tagasi', 'Kustutan kõik',
  'Kirjutan hiljem', 'Sulle ka', 'Lähen koju', 'Mine magama', 'Ava aken', 'Pole viga', 'Kõik hästi', 'Armastan sind',
  'Uus aasta', 'Järgmine kord', 'Helista mulle', 'Vasta palun', 'Ootan sind', 'Mina sinna', 'Lahe uudis', 'Kama on otsas',
  'Selge pilt', 'Kirjutas Marile', 'Otsid mind', 'Sulgen akna',
  // Round 3 (23.2): near the sound-alike rule and not commands.
  'Sul on õigus', 'Tere kass', 'Kass magab', 'Aita mind', 'Kass on kadunud', 'Saada mulle pilt', 'Sada eurot', 'Ala on suur',
]

const SHORT_EN = ['See you soon', 'Thank you', 'On my way', 'Love you too', 'Call me later', 'Next time maybe', 'I am back home', 'Sounds good', 'Text me', 'Clean the room']

describe('short real messages are not taken for commands', () => {
  it.each([...SHORT_ET, ...SHORT_EN])('"%s" is dictation', (u) => {
    const step = inpageStep(session(), u, box('Tere.'))
    expect(step.commands).toHaveLength(1)
    expect(step.commands[0]?.kind).toBe('setText')
    expect(inpageInstant(session(), u)).toBe(false)
  })
})

describe('send, sleep, wake and undo are never corrected', () => {
  it.each([
    'saadan', 'saadab', 'sada', 'puhkan', 'ärkan', 'saadan ära', 'sada ära', 'saadab sõnumi', 'saata sõnum', 'puhkan nüüd',
    'ärkan üles', 'võtan tagasi', 'võtta tagasi', 'sennd it', 'wake upp',
  ])('"%s" is dictation', (u) => {
    const step = inpageStep(session(), u, box('Tere.'))
    expect(step.commands).toHaveLength(1)
    expect(step.commands[0]?.kind).toBe('setText')
    expect(step.session.asleep).toBe(false)
    expect(inpageInstant(session(), u)).toBe(false)
  })

  it.each(['ei lõpeta', 'lõpeta ja', 'ma lõpeta', 'teeb kolm', 'kolm teeb', 'ta teeb kolm'])('round 3 review: "%s" is dictation, not a sound-alike command', (u) => {
    const step = inpageStep(session(), u, box('Tere.'))
    expect(step.commands).toHaveLength(1)
    expect(step.commands[0]?.kind).toBe('setText')
  })

  it('asleep, a phrase one letter from the wake phrase stays ignored', () => {
    expect(inpageStep(session({ asleep: true }), 'ärkan üles', box('Tere')).session.asleep).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------
// Round 3 (section 23.2): sound-alike commands.

describe('sound-alike commands (23.2)', () => {
  it.each<[string, string, BrowserCommand]>([
    ['aga whatsapp', 'ava whatsapp', { kind: 'goTo', url: 'https://web.whatsapp.com/' }],
    ['Aga WhatsApp.', 'ava whatsapp', { kind: 'goTo', url: 'https://web.whatsapp.com/' }],
    ['keri ala', 'keri alla', { kind: 'scroll', direction: 'down' }],
    ['keri natuke ala', 'keri natuke alla', { kind: 'scroll', direction: 'down', mode: 'little' }],
    ['keri aeglaselt ala', 'keri aeglaselt alla', { kind: 'scroll', direction: 'down', mode: 'slow' }],
    ['geri alla', 'keri alla', { kind: 'scroll', direction: 'down' }],
    ['näida numbreid', 'näita numbreid', { kind: 'showHints' }],
    ['mina juutuubi', 'mine juutuubi', { kind: 'goTo', url: 'https://www.youtube.com/' }],
  ])('"%s" is "%s"', (u, understood, command) => {
    const step = inpageStep(session(), u, box('Tere'))
    expect(step.commands).toEqual(only(command))
    expect(inpageInstant(session(), u)).toBe(true)
    expect(step.line).toBe(`${ET.inpage.understood(understood)} ${ET.browserDoing(command)}`)
    expect(inpagePreview(session(), u, box('Tere'))).toBeNull()
  })

  it.each<[string, string]>([
    ['ava juutuba', 'https://www.youtube.com/'],
    ['ava jutuub', 'https://www.youtube.com/'],
    ['mine juutuubi', 'https://www.youtube.com/'],
    ['ava vatsap', 'https://web.whatsapp.com/'],
    ['ava gugel', 'https://www.google.com/'],
    ['ava gmeil', 'https://mail.google.com/'],
    ['ava fäisbuk', 'https://www.facebook.com/'],
    ['ava mesendžer', 'https://www.messenger.com/'],
    ['ava postimehes', 'https://www.postimees.ee/'],
    ['mine delfis', 'https://www.delfi.ee/'],
  ])('"%s" opens %s', (u, url) => {
    expect(inpageStep(session(), u, box('Tere')).commands).toEqual(only({ kind: 'goTo', url }))
    expect(inpageInstant(session(), u)).toBe(true)
  })

  it.each(['saadake', 'Saadake.', 'saadake ära', 'saadame', 'saada ära'])('"%s" sends', (u) => {
    const step = inpageStep(session(), u, box('Tere'))
    expect(step.commands).toEqual(only({ kind: 'pressSend' }))
  })

  it.each(['sada', 'saata', 'saadan', 'sada ära', 'saata ära', 'saada mulle pilt', 'Sada eurot', 'kass', 'kass magab', 'tere kass', 'Kass on kadunud', 'kass kast'])(
    '"%s" is dictation: send is literal, "kass" is never a command',
    (u) => {
      const step = inpageStep(session(), u, box('Tere.'))
      expect(step.commands).toHaveLength(1)
      expect(step.commands[0]?.kind).toBe('setText')
      expect(inpageInstant(session(), u)).toBe(false)
    },
  )

  it('a single word is never corrected, phonetically either', () => {
    expect(inpageInstant(session(), 'ala')).toBe(false)
    expect(inpageInstant(session(), 'juutuba')).toBe(false)
    expect(inpageInstant(session(), 'aga')).toBe(false)
  })

  it('two different commands possible: dictation', () => {
    // "mine" and "mina"; "ala" is "alla", but there is no "mine alla" command, so only "mina alla" could be, which is none.
    expect(inpageInstant(session(), 'mina ala')).toBe(false)
  })

  it('"stopp" with the labels showing still hides them; "aitab" scrolls to a stop and keeps them', () => {
    expect(inpageStep(session({ hints: true }), 'stopp', box('')).commands).toEqual(only({ kind: 'hideHints' }))
    const step = inpageStep(session({ hints: true }), 'aitab', box(''))
    expect(step.commands).toEqual(only({ kind: 'scroll', direction: 'down', mode: 'stop' }))
    expect(step.session.hints).toBe(true)
  })

  it('numbers spoken as digits with endings still click', () => {
    expect(inpageStep(session({ hints: true }), 'vajuta 5.', box('')).commands).toEqual(only({ kind: 'clickHint', number: 5 }))
    expect(inpageStep(session({ hints: true }), 'number viis.', box('')).commands).toEqual(only({ kind: 'clickHint', number: 5 }))
    expect(inpageStep(session({ hints: true }), '12.', box('')).commands).toEqual(only({ kind: 'clickHint', number: 12 }))
  })
})
