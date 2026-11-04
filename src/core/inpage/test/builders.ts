// The in-page rules tests: sessions, boxes, pages and the phrase lists (moved from src/core/inpage.test.ts, round 13)
import type { BoxState, BrowserCommand, BrowserResult, PageContext } from '../../../browser/protocol.ts'
import { initialInpage } from '../../inpage.ts'
import type { InpageSession } from '../../inpage.ts'
import { inpagePreview } from '../../inpage.ts'
import { STRINGS } from '../../strings.ts'
import { deepFreeze } from '../../testUtil.ts'

export const ET = STRINGS.et

export const EN = STRINGS.en

export function session(over: Partial<InpageSession> = {}): InpageSession {
  return deepFreeze({ ...initialInpage('et'), ...over })
}

export function box(text: string): BoxState {
  return { present: true, text, armed: true }
}

export const NO_BOX: BoxState = { present: false, text: '', armed: false }

export const EMPTY: BoxState = box('')

/** A field the page focused by itself (a search bar): present, not armed. */
export function unarmed(text: string): BoxState {
  return { present: true, text, armed: false, kind: 'search', label: 'Search' }
}

export function page(b: BoxState, over: Partial<PageContext> = {}): PageContext {
  return { url: 'https://www.youtube.com/', title: 'YouTube', box: b, items: [], media: null, hints: false, ...over }
}

export function only(command: BrowserCommand): BrowserCommand[] {
  return [command]
}

export function setTextOf(commands: readonly BrowserCommand[]): string {
  const c = commands[0]
  if (commands.length !== 1 || c?.kind !== 'setText') throw new Error(`expected one setText, got ${JSON.stringify(commands)}`)
  return c.text
}

export const OK: BrowserResult = { ok: true }

export const COMMAND_PHRASES = [
  'puhka', 'ära kuula', 'maga', 'sleep', 'stop listening', 'ärka üles', 'wake up',
  'vajuta viis', 'click five', 'näita numbreid', 'peida numbrid', 'show numbers',
  'järgmine vaheleht', 'eelmine vaheleht', 'kolmas vaheleht', 'ava uus vaheleht', 'sulge vaheleht', 'ava messenger',
  'otsi ilm', 'keri alla', 'keri üles', 'laadi uuesti', 'tagasi', 'edasi', 'järgmine', 'eelmine', 'back', 'go back',
  'forward', 'next', 'previous', 'next tab', 'scroll down',
  'keri natuke alla', 'natuke üles', 'keri aeglaselt alla', 'keri tasa alla', 'stopp', 'seis', 'aitab', 'lõpeta', 'saadake', 'saadame',
  'ava vestlus Mariga', 'ava Mari vestlus', 'kirjuta Marile', 'sõnum Marile', 'open chat with Mari', 'message Mari',
  'uus sõnum',
  'saada', 'saada ära', 'saada sõnum', 'send', 'send it',
  'mitte kolm, vaid neli', 'mitte kolm vaid neli', 'kolme asemel neli', 'asenda kolm sõnaga neli', 'not three but four',
  'replace three with four', 'change three to four',
  'kustuta viimane sõna', 'kustuta viimane lause', 'kustuta kõik', 'tühjenda', 'alusta uuesti', 'delete the last word',
  'delete the last sentence', 'delete everything', 'clear',
  'võta tagasi', 'undo', 'uus rida', 'new line', 'punkt', 'koma', 'küsimärk', 'hüüumärk', 'full stop', 'comma', 'question mark',
  // M7 (section 22).
  'uus leht', 'ava uus leht', 'uus aken', 'ava uus aken', 'new page', 'new window', 'open a new page',
  'sulge', 'close', 'peida riba', 'peida ütle', 'hide the bar', 'näita riba', 'show the bar',
  'kirjuta siia', 'siia', 'write here', 'type here', 'ära kirjuta siia', 'do not write here',
  'tühjenda otsing', 'kustuta otsing', 'tühjenda kast', 'clear the search', 'clear the field',
  'sulge aken', 'pane kinni', 'välja', 'escape', 'close this', 'enter', 'sisesta',
  'otsi googlest ilm', 'guugelda ilm', 'google weather', "otsi youtube'ist kassid", 'otsi youtubest kassid', 'search youtube for cats',
  'mängi', 'esita', 'play', 'paus', 'peata', 'pause', 'stop the video', 'vaigista', 'heli maha', 'mute', 'heli tagasi', 'heli peale',
  'unmute', 'heli valjemaks', 'valjemaks', 'kõvemaks', 'louder', 'volume up', 'heli vaiksemaks', 'vaiksemaks', 'quieter', 'volume down',
  'pane heli vaiksemaks', 'täisekraan', 'full screen', 'välju täisekraanist', 'exit full screen', 'keri edasi', 'keri tagasi',
  // Round 5: the page's size.
  'suurenda', 'suurenda lehte', 'suumi sisse', 'tee suuremaks', 'suurem tekst', 'tee tekst suuremaks', 'zoom in', 'make it bigger',
  'vähenda', 'suumi välja', 'tee väiksemaks', 'väiksem kiri', 'zoom out', 'make it smaller', 'tavaline suurus', 'suumi tagasi', 'reset zoom',
  // Round 3 (editing): the fixed phrases and the counted ones; the ones with a word need that word in the box (below).
  'mine algusesse', 'teksti lõppu', 'rea algusesse', 'rea lõppu', 'lause algusesse', 'lause lõppu', 'sõna tagasi', 'sõna edasi',
  'go to the start', 'go to the end', 'word back', 'vali kõik', 'vali see sõna', 'vali see lause', 'vali viimane sõna', 'vali viimane lause',
  'select all', 'select the word', 'kustuta täht', 'kustuta üks täht', 'kustuta kolm tähte', 'kustuta valitud', 'kustuta see', 'kustuta ees',
  'delete a letter', 'delete three letters', 'vasakule', 'paremale', 'vasakule kolm korda', 'kolm paremale', 'üks rida üles', 'üks rida alla',
  'kaks rida alla', 'line up', 'tee uuesti', 'redo', 'järgmine väli', 'next field', 'kolm sõna tagasi', 'two words forward',
  'kirjuta siia vahele homme', 'lisa siia homme', 'sisesta homme', 'insert homme',
]

/** One-word fixed phrases that are ordinary words of a message: commands only with an empty or unarmed box (section 22). */
export const SOFT_WORDS = ['välja', 'siia', 'edasi', 'sulge', 'enter', 'sisesta', 'kinnita', 'paus', 'peata', 'mängi', 'esita', 'close', 'play', 'pause', 'forward', 'escape', 'aitab', 'lõpeta']

// ---------------------------------------------------------------------------------------------
// Section 21.3: live words (inpagePreview), site names with endings, one-letter mishearings.

export function preview(partial: string, before: string | BoxState = '', s: InpageSession = session()): string | null {
  return inpagePreview(s, partial, typeof before === 'string' ? box(before) : before)
}

export function prefixes(phrase: string): string[] {
  const words = phrase.split(' ')
  return words.map((_, i) => words.slice(0, i + 1).join(' '))
}

// ---------------------------------------------------------------------------------------------
// Round 5 (the fields lane): form fields, number words as digits, careful one-line boxes.

/** A one-line form field he armed (a real click or a number). */
export function field(text: string, fieldKind: BoxState['fieldKind'], label = ''): BoxState {
  return { present: true, text, armed: true, kind: 'field', fieldKind, single: true, label }
}
