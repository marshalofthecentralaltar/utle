// In-page rules: the M7 phrases, numbers and applyIntent (moved from src/core/inpage.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import type { BrowserCommand } from '../../../browser/protocol.ts'
import { applyIntent, inpageInstant, inpageStep } from '../../inpage.ts'
import type { PageIntent } from '../../pageIntent.ts'
import { inpagePreview } from '../../inpage.ts'
import { ET, EN, session, box, NO_BOX, EMPTY, unarmed, page, only } from './builders.ts'

describe('M7 the new phrases', () => {
  const YT = (q: string): BrowserCommand => ({ kind: 'goTo', url: `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}` })
  const G = (q: string): BrowserCommand => ({ kind: 'goTo', url: `https://www.google.com/search?q=${encodeURIComponent(q)}` })
  it.each<[string, BrowserCommand]>([
    ['uus leht', { kind: 'newTab' }],
    ['Ava uus leht.', { kind: 'newTab' }],
    ['uus aken', { kind: 'newTab' }],
    ['ava uus aken', { kind: 'newTab' }],
    ['new page', { kind: 'newTab' }],
    ['new window', { kind: 'newTab' }],
    ['open a new page', { kind: 'newTab' }],
    ['open a new window', { kind: 'newTab' }],
    ['sulge', { kind: 'closeTab' }],
    ['Sulge.', { kind: 'closeTab' }],
    ['close', { kind: 'closeTab' }],
    ['peida riba', { kind: 'bar', show: false }],
    ['peida ütle', { kind: 'bar', show: false }],
    ['hide the bar', { kind: 'bar', show: false }],
    ['näita riba', { kind: 'bar', show: true }],
    ['show the bar', { kind: 'bar', show: true }],
    ['kirjuta siia', { kind: 'arm', on: true }],
    ['Kirjuta siia.', { kind: 'arm', on: true }],
    ['siia', { kind: 'arm', on: true }],
    ['write here', { kind: 'arm', on: true }],
    ['type here', { kind: 'arm', on: true }],
    ['ära kirjuta siia', { kind: 'arm', on: false }],
    ['do not write here', { kind: 'arm', on: false }],
    ["don't write here", { kind: 'arm', on: false }],
    ['tühjenda otsing', { kind: 'clearField' }],
    ['kustuta otsing', { kind: 'clearField' }],
    ['tühjenda kast', { kind: 'clearField' }],
    ['clear the search', { kind: 'clearField' }],
    ['clear the field', { kind: 'clearField' }],
    ['sulge aken', { kind: 'pressKey', key: 'Escape' }],
    ['pane kinni', { kind: 'pressKey', key: 'Escape' }],
    ['välja', { kind: 'pressKey', key: 'Escape' }],
    ['escape', { kind: 'pressKey', key: 'Escape' }],
    ['close this', { kind: 'pressKey', key: 'Escape' }],
    ['enter', { kind: 'pressKey', key: 'Enter' }],
    ['sisesta', { kind: 'pressKey', key: 'Enter' }],
    ['otsi kassid', { kind: 'siteSearch', query: 'kassid' }],
    ['Otsi ilm Tallinnas.', { kind: 'siteSearch', query: 'ilm tallinnas' }],
    ['search for cats', { kind: 'siteSearch', query: 'cats' }],
    ['search cats', { kind: 'siteSearch', query: 'cats' }],
    ['otsi googlest ilm tallinnas', G('ilm tallinnas')],
    ['otsi google ilm', G('ilm')],
    ['guugelda ilm tallinnas', G('ilm tallinnas')],
    ['google ilm tallinnas', G('ilm tallinnas')],
    ['search google for bus times', G('bus times')],
    ["otsi youtube'ist kassid", YT('kassid')],
    ['otsi youtube’ist kassid', YT('kassid')],
    ['otsi youtubest kassid', YT('kassid')],
    ['otsi youtubeist kassid', YT('kassid')],
    ['search youtube for cats', YT('cats')],
    ['mängi', { kind: 'media', action: 'play' }],
    ['esita', { kind: 'media', action: 'play' }],
    ['play', { kind: 'media', action: 'play' }],
    ['paus', { kind: 'media', action: 'pause' }],
    ['peata', { kind: 'media', action: 'pause' }],
    ['pause', { kind: 'media', action: 'pause' }],
    ['stop the video', { kind: 'media', action: 'pause' }],
    ['vaigista', { kind: 'media', action: 'mute' }],
    ['heli maha', { kind: 'media', action: 'mute' }],
    ['mute', { kind: 'media', action: 'mute' }],
    ['heli tagasi', { kind: 'media', action: 'unmute' }],
    ['heli peale', { kind: 'media', action: 'unmute' }],
    ['unmute', { kind: 'media', action: 'unmute' }],
    ['heli valjemaks', { kind: 'media', action: 'volumeUp' }],
    ['valjemaks', { kind: 'media', action: 'volumeUp' }],
    ['kõvemaks', { kind: 'media', action: 'volumeUp' }],
    ['louder', { kind: 'media', action: 'volumeUp' }],
    ['volume up', { kind: 'media', action: 'volumeUp' }],
    ['heli vaiksemaks', { kind: 'media', action: 'volumeDown' }],
    ['pane heli vaiksemaks', { kind: 'media', action: 'volumeDown' }],
    ['vaiksemaks', { kind: 'media', action: 'volumeDown' }],
    ['quieter', { kind: 'media', action: 'volumeDown' }],
    ['volume down', { kind: 'media', action: 'volumeDown' }],
    ['täisekraan', { kind: 'media', action: 'fullscreen' }],
    ['full screen', { kind: 'media', action: 'fullscreen' }],
    ['välju täisekraanist', { kind: 'media', action: 'exitFullscreen' }],
    ['exit full screen', { kind: 'media', action: 'exitFullscreen' }],
    ['keri edasi', { kind: 'media', action: 'forward' }],
    ['keri tagasi', { kind: 'media', action: 'back' }],
    // Round 5: the page's size.
    ['suurenda', { kind: 'zoom', direction: 'in' }],
    ['Tee suuremaks.', { kind: 'zoom', direction: 'in' }],
    ['suurem kiri', { kind: 'zoom', direction: 'in' }],
    ['zoom in', { kind: 'zoom', direction: 'in' }],
    ['vähenda', { kind: 'zoom', direction: 'out' }],
    ['tee väiksemaks', { kind: 'zoom', direction: 'out' }],
    ['zoom out', { kind: 'zoom', direction: 'out' }],
    ['tavaline suurus', { kind: 'zoom', direction: 'reset' }],
    ['reset zoom', { kind: 'zoom', direction: 'reset' }],
  ])('"%s"', (u, command) => {
    // An empty armed box: with words in it the soft one-word phrases are dictation (below).
    const step = inpageStep(session({ undo: ['Tere'] }), u, box(''))
    expect(step.commands).toEqual(only(command))
    expect(step.line).toBe(ET.browserDoing(command))
    expect(step.ask).toBeUndefined()
    expect(inpageInstant(session(), u)).toBe(true)
    expect(inpagePreview(session(), u, box('Tere'))).toBeNull()
  })

  it('the new phrases work without any box', () => {
    expect(inpageStep(session(), 'uus leht', NO_BOX).commands).toEqual(only({ kind: 'newTab' }))
    expect(inpageStep(session(), 'paus', unarmed('')).commands).toEqual(only({ kind: 'media', action: 'pause' }))
  })

  it('media, bar, arm and zoom leave the labels and the undo texts; a search or a key does not', () => {
    const s = session({ hints: true, undo: ['a'] })
    for (const u of ['paus', 'heli valjemaks', 'peida riba', 'kirjuta siia', 'tühjenda kast', 'suurenda', 'tavaline suurus']) {
      const step = inpageStep(s, u, box(''))
      expect(step.session.hints, u).toBe(true)
      expect(step.session.undo, u).toEqual(['a'])
    }
    for (const u of ['otsi kassid', 'sulge aken', 'enter', 'sulge']) {
      const step = inpageStep(s, u, box(''))
      expect(step.session.hints, u).toBe(false)
      expect(step.session.undo, u).toEqual([])
    }
  })

  it.each(['Ava aken', 'Sulgen akna', 'Mängin homme', 'Selge pilt', 'Sulle ka', 'Tulen siis homme', 'Uus aasta', 'Siia ma ei tule', 'Pane see kinni homme'])(
    '"%s" is still dictation',
    (u) => {
      const step = inpageStep(session(), u, box('Tere.'))
      expect(step.commands[0]?.kind).toBe('setText')
      expect(step.ask).toBe(true)
    },
  )

  it.each(['kirjuta siis', 'pane kinn'])('"%s" is never corrected into arming or a key', (u) => {
    const step = inpageStep(session(), u, EMPTY)
    expect(step.commands.some((c) => c.kind === 'arm' || c.kind === 'pressKey')).toBe(false)
  })

  it('a misheard new phrase is corrected and named', () => {
    const step = inpageStep(session(), 'heli valjemas', EMPTY)
    expect(step.commands).toEqual(only({ kind: 'media', action: 'volumeUp' }))
    expect(step.line).toBe(`${ET.inpage.understood('heli valjemaks')} ${ET.browserDoing({ kind: 'media', action: 'volumeUp' })}`)
  })
})

describe('M7 numbers while labels show', () => {
  it.each<[string, number]>([
    ['number viis', 5],
    ['vajuta viis', 5],
    ['vajuta number viis', 5],
    ['ava viis', 5],
    ['vali viis', 5],
    ['ava 12', 12],
    ['Vali 7.', 7],
    ['12.', 12],
    ['3,', 3],
    ['üksteist', 11],
    ['kaksteist', 12],
    ['Kolmteist.', 13],
    ['üheksateist', 19],
    ['kakskümmend', 20],
    ['kakskümmend üks', 21],
    ['kaks kümmend üks', 21],
    ['kakskümmend üheksa', 29],
    ['kolmkümmend', 30],
    ['ava kakskümmend kaks', 22],
    ['twenty one', 21],
    ['open five', 5],
    ['choose 4', 4],
  ])('"%s" clicks %i', (u, n) => {
    const step = inpageStep(session({ hints: true }), u, unarmed(''))
    expect(step.commands).toEqual(only({ kind: 'clickHint', number: n }))
    expect(step.session.hints).toBe(false)
    expect(inpageInstant(session({ hints: true }), u)).toBe(true)
    expect(inpagePreview(session({ hints: true }), u, box('Tere'))).toBeNull()
  })

  it.each(['ava viis', 'vali viis', 'üksteist', 'kakskümmend üks'])('without labels "%s" is not a click', (u) => {
    expect(inpageStep(session(), u, box('')).commands.some((c) => c.kind === 'clickHint')).toBe(false)
  })

  it.each(['stopp', 'stop', 'Stopp.', 'lõpeta'])('"%s" while labels show hides them', (u) => {
    const step = inpageStep(session({ hints: true }), u, box('Tere'))
    expect(step.commands).toEqual(only({ kind: 'hideHints' }))
    expect(step.session.hints).toBe(false)
    expect(inpageInstant(session({ hints: true }), u)).toBe(true)
  })

  it.each(['stopp', 'stop', 'lõpeta', 'seis', 'aitab'])('"%s" without labels stops a slow scroll (23.2)', (u) => {
    const step = inpageStep(session(), u, box(''))
    expect(step.commands).toEqual(only({ kind: 'scroll', direction: 'down', mode: 'stop' }))
    expect(step.ask).toBeUndefined()
  })
})

describe('M7 applyIntent: the model\'s intent goes through the same act as the rules', () => {
  const intent = (i: PageIntent): PageIntent => i

  it('dictation into the armed box', () => {
    const step = applyIntent(session(), intent({ kind: 'dictate', text: ' kuidas  läheb ' }), page(box('Tere')))
    expect(step.commands).toEqual(only({ kind: 'setText', text: 'Tere kuidas läheb' }))
    expect(step.session.undo).toEqual(['Tere'])
    expect(step.line).toBe(ET.browserDoing({ kind: 'setText', text: 'Tere kuidas läheb' }))
    expect(step.ask).toBeUndefined()
  })

  it('dictation into an unarmed field is refused', () => {
    const s = session()
    const step = applyIntent(s, intent({ kind: 'dictate', text: 'kassid' }), page(unarmed('')))
    expect(step.commands).toEqual([])
    expect(step.line).toBe(ET.inpage.noPlaceToWrite)
    expect(step.session).toEqual(s)
    expect(applyIntent(s, intent({ kind: 'dictate', text: 'kassid' }), page(NO_BOX)).line).toBe(ET.inpage.pickField)
  })

  it.each<BrowserCommand>([
    { kind: 'media', action: 'volumeDown' },
    { kind: 'clickItem', id: 3 },
    { kind: 'siteSearch', query: 'kassid' },
    { kind: 'newTab' },
    { kind: 'bar', show: false },
    { kind: 'zoom', direction: 'in' },
  ])('command %j is one browser command with its line', (command) => {
    const step = applyIntent(session({ hints: true }), intent({ kind: 'command', command }), page(unarmed('')))
    expect(step.commands).toEqual(only(command))
    expect(step.line).toBe(ET.browserDoing(command))
  })

  it('a command that changes the page clears the labels and the undo texts', () => {
    const step = applyIntent(session({ hints: true, undo: ['a'] }), intent({ kind: 'command', command: { kind: 'clickItem', id: 3 } }), page(box('b')))
    expect(step.session.hints).toBe(false)
    expect(step.session.undo).toEqual([])
  })

  it('edit: undo and replace', () => {
    const undo = applyIntent(session({ undo: ['Tere'] }), intent({ kind: 'edit', edit: { kind: 'undo' } }), page(box('Tere kõik')))
    expect(undo.commands).toEqual(only({ kind: 'setText', text: 'Tere' }))
    expect(undo.line).toBe(ET.inpage.undoing)
    const replace = applyIntent(session(), intent({ kind: 'edit', edit: { kind: 'replace', from: 'kolm', to: 'neli' } }), page(box('Kell kolm.')))
    expect(replace.commands).toEqual(only({ kind: 'setText', text: 'Kell neli.' }))
    expect(replace.session.undo).toEqual(['Kell kolm.'])
    const unarmedEdit = applyIntent(session({ undo: ['x'] }), intent({ kind: 'edit', edit: { kind: 'clear' } }), page(unarmed('Tere')))
    expect(unarmedEdit.commands).toEqual([])
    expect(unarmedEdit.line).toBe(ET.inpage.noPlaceToWrite)
  })

  it('send, sleep and wake', () => {
    expect(applyIntent(session(), intent({ kind: 'send' }), page(box('Tere'))).commands).toEqual(only({ kind: 'pressSend' }))
    expect(applyIntent(session(), intent({ kind: 'send' }), page(unarmed('Tere'))).line).toBe(ET.inpage.noPlaceToWrite)
    expect(applyIntent(session(), intent({ kind: 'sleep' }), page(EMPTY)).session.asleep).toBe(true)
    expect(applyIntent(session({ asleep: true }), intent({ kind: 'wake' }), page(EMPTY)).session.asleep).toBe(false)
  })

  it('unclear gives its say, or the fixed line when it has none', () => {
    const s = session({ undo: ['a'] })
    const step = applyIntent(s, intent({ kind: 'unclear', say: 'Kas sa mõtlesid videot?' }), page(box('Tere')))
    expect(step.commands).toEqual([])
    expect(step.line).toBe('Kas sa mõtlesid videot?')
    expect(step.session).toEqual(s)
    expect(applyIntent(s, intent({ kind: 'unclear', say: '' }), page(box('Tere'))).line).toBe(ET.inpage.notUnderstood)
    expect(applyIntent(session({ lang: 'en' }), intent({ kind: 'unclear', say: '' }), page(box('Tere'))).line).toBe(EN.inpage.notUnderstood)
  })

  it('say comes first as "Sain aru: …"', () => {
    const command: BrowserCommand = { kind: 'newTab' }
    const step = applyIntent(session(), intent({ kind: 'command', command }), page(EMPTY), 'ava uus leht')
    expect(step.line).toBe(`${ET.inpage.understood('ava uus leht')} ${ET.browserDoing(command)}`)
    expect(step.line.startsWith('Sain aru: „ava uus leht“.')).toBe(true)
    const en = applyIntent(session({ lang: 'en' }), intent({ kind: 'command', command }), page(EMPTY), 'new tab')
    expect(en.line).toBe(`${EN.inpage.understood('new tab')} ${EN.browserDoing(command)}`)
  })
})
