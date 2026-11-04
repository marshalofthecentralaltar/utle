// What a browser command is doing, has done or why it failed, as the strip says it (round 13,
// EDGES): one set of functions over a DoingLines table per language, which et.ts and en.ts hold as
// data. A line's {0}, {1} are filled in order by fill().

import type { BrowserCommand, BrowserFailure, FormatStyle, MediaAction, PressableKey } from '../../browser/protocol.ts'
import { dialogButtons } from '../../browser/protocol.ts'
import { PHRASE_GROUPS } from '../phrases.ts'
import { placeOf } from './placeOf.ts'

type Kind = BrowserCommand['kind']
type Command<K extends Kind> = Extract<BrowserCommand, { kind: K }>
/** The commands whose doing line never changes (savedEntry says nothing). */
export type PlainKind = 'ping' | 'newTab' | 'closeTab' | 'reload' | 'showHints' | 'hideHints' | 'insertText' | 'readBox' | 'setText' | 'pressSend' | 'readPage' | 'clickItem' | 'focusItem' | 'hover' | 'contextMenu' | 'scrollTo' | 'caret' | 'select' | 'typeText' | 'clearField' | 'savedEntry'

/** The reading-aloud lines the browser lines use (Strings['read']). */
export interface ReadingLines {
  now: string
  onward: string
  stopped: string
  noVoice: string
  ended: string
  nothing: string
  failed: string
}

export interface DoingLines {
  /** Commands whose doing line never changes. */
  plain: Record<PlainKind, string>
  tabNext: string
  tabPrevious: string
  /** {0}: the tab's number. */
  tabIndex: string
  /** {0}: the words looked for. */
  tabQuery: string
  /** {0}: the search; {0}: the host. */
  search: string
  open: string
  back: string
  forward: string
  scrollStop: string
  /** Round 10 (33.4): {0} the direction word (up, down), {1} the amount of time. */
  scrollTimed: string
  up: string
  down: string
  slowUp: string
  slowDown: string
  scroll: Record<'down' | 'up' | 'top' | 'bottom', string>
  /** {0}: the number; the name; the query. */
  clickHint: string
  openConversation: string
  siteSearch: string
  media: Record<MediaAction, string>
  /** Round 8 (29.1): a seek by an amount, {0} the amount. */
  seekBack: string
  seekForward: string
  /** An amount of time (a seek, 29.1; a timed scroll, 33.4): {0} the count. */
  amount: { minute: string; minutes: string; second: string; seconds: string }
  keys: Record<PressableKey, string>
  armOn: string
  armOff: string
  barShow: string
  barHide: string
  zoomIn: string
  zoomOut: string
  zoomReset: string
  settings: { andmed: string; welcome: string; voice: string; other: string }
  help: string
  /** {0}: the group's name, in this language (helpName names the field). */
  helpGroup: string
  helpName: 'name' | 'nameEn'
  format: Record<FormatStyle, string>
  /** Mail (29.3): {0} the address. */
  compose: string
  composeTo: string
  /** {0}: the subject; trimmed when it is empty. */
  subject: string
  cc: string
  /** Round 8 (29.4.3): {0} the noun. */
  savePlace: string
  removePlace: string
  done: {
    /** {0}: the tab's title. */
    newTab: string
    newTabUntitled: string
    closeTab: string
    switchTab: string
    goTo: string
    back: string
    forward: string
    reload: string
    /** {0}: how many numbers. */
    hints: string
    hintsUncounted: string
    hideHints: string
    clickHint: string
    clickItem: string
    picked: string
    siteSearch: string
    clearField: string
  }
  failed: {
    noExtension: string
    noTarget: string
    notAllowed: string
    failed: string
    /** not_found for a command not named below. */
    notFound: string
    /** not_found whose line never changes, by command. */
    plain: Partial<Record<Kind, string>>
    /** {0}: the number; the name. */
    clickHint: string
    openConversation: string
    noSearch: string
    /** Lane EXIT (finding 5): an open dialog is in front of the search; {0} two of its buttons. */
    searchBehind: string
    searchBehindSay: string
    /** How a dialog button is quoted ({0}), the word between two, and whether it is said in lower case. */
    dialogButton: string
    dialogOr: string
    dialogLower: boolean
  }
}

/** The line with {0}, {1}, ... replaced by the values in order. */
export function fill(line: string, ...values: readonly (string | number)[]): string {
  return line.replace(/\{(\d)\}/gu, (whole, index: string) => {
    const value = values[Number(index)]
    return value === undefined ? whole : String(value)
  })
}

/** "üks minut", "2 minutit", "90 sekundit". */
function amount(lines: DoingLines, seconds: number): string {
  const a = lines.amount
  return seconds === 60 ? a.minute : seconds % 60 === 0 ? fill(a.minutes, seconds / 60) : seconds === 1 ? a.second : fill(a.seconds, seconds)
}

function scrollDoing(lines: DoingLines, command: Command<'scroll'>): string {
  if (command.mode === 'stop') return lines.scrollStop
  // Round 10 (33.4): a timed one says how long and the word that stops it, for as long as it runs.
  if (command.mode === 'slow' && command.seconds !== undefined) return fill(lines.scrollTimed, command.direction === 'up' ? lines.up : lines.down, amount(lines, command.seconds))
  if (command.mode === 'slow') return command.direction === 'up' ? lines.slowUp : lines.slowDown
  return lines.scroll[command.direction]
}

function tabDoing(lines: DoingLines, command: Command<'switchTab'>): string {
  const to = command.to
  if (to === 'next') return lines.tabNext
  if (to === 'previous') return lines.tabPrevious
  return 'index' in to ? fill(lines.tabIndex, to.index) : fill(lines.tabQuery, to.query)
}

/** The lines of the commands that show something of the command, in the two groups below. */
function pageDoing(lines: DoingLines, command: BrowserCommand): string | null {
  switch (command.kind) {
    case 'switchTab':
      return tabDoing(lines, command)
    case 'goTo': {
      const place = placeOf(command.url)
      return place.search !== null ? fill(lines.search, place.search) : fill(lines.open, place.host)
    }
    case 'history':
      return command.direction === 'back' ? lines.back : lines.forward
    case 'scroll':
      return scrollDoing(lines, command)
    case 'clickHint':
      return fill(lines.clickHint, command.number)
    case 'openConversation':
      return fill(lines.openConversation, command.name)
    case 'siteSearch':
      return fill(lines.siteSearch, command.query)
    case 'media':
      return command.seconds === undefined ? lines.media[command.action] : fill(command.action === 'back' ? lines.seekBack : lines.seekForward, amount(lines, command.seconds))
    case 'pressKey':
      return lines.keys[command.key]
    case 'arm':
      return command.on ? lines.armOn : lines.armOff
    case 'bar':
      return command.show ? lines.barShow : lines.barHide
    case 'zoom':
      return command.direction === 'in' ? lines.zoomIn : command.direction === 'out' ? lines.zoomOut : lines.zoomReset
    default:
      return null
  }
}

function appDoing(lines: DoingLines, reading: ReadingLines, command: BrowserCommand): string {
  switch (command.kind) {
    case 'openSettings': {
      const s = lines.settings
      return command.section === 'andmed' ? s.andmed : command.section === 'welcome' ? s.welcome : command.section === 'voice' ? s.voice : s.other
    }
    case 'openHelp': {
      const group = PHRASE_GROUPS.find((g) => g.id === command.group)
      return group ? fill(lines.helpGroup, group[lines.helpName]) : lines.help
    }
    case 'format':
      return lines.format[command.style]
    // ---------- mail (29.3) ----------
    case 'compose':
      return command.to ? fill(lines.composeTo, command.to) : lines.compose
    case 'composeTo':
      return fill(lines.composeTo, command.address)
    case 'mailField':
      return command.field === 'subject' ? fill(lines.subject, command.text ?? '').trim() : lines.cc
    // Round 8 (29.4.3): the engine says these itself, with the address.
    case 'savePlace':
      return fill(lines.savePlace, command.noun)
    case 'removePlace':
      return fill(lines.removePlace, command.noun)
    // ---------- reading aloud (29.5) ----------
    case 'read':
      return command.what === 'continue' ? reading.onward : command.what === 'stop' ? reading.stopped : reading.now
    // The plain ones were said before this (browserDoing).
    default:
      return ''
  }
}

/** What the command is doing, said before it runs. */
export function browserDoing(lines: DoingLines, reading: ReadingLines, command: BrowserCommand): string {
  if (isPlain(lines, command.kind)) return lines.plain[command.kind]
  return pageDoing(lines, command) ?? appDoing(lines, reading, command)
}

function isPlain(lines: DoingLines, kind: Kind): kind is PlainKind {
  return Object.hasOwn(lines.plain, kind)
}

/** What the command did; tabTitle is the tab's after it, hints how many numbers are showing. */
export function browserDone(lines: DoingLines, reading: ReadingLines, command: BrowserCommand, tabTitle: string | null, hints: number | null): string {
  const d = lines.done
  switch (command.kind) {
    case 'newTab':
      return tabTitle ? fill(d.newTab, tabTitle) : d.newTabUntitled
    case 'closeTab':
      return d.closeTab
    case 'switchTab':
      return tabTitle ? fill(d.switchTab, tabTitle) : browserDoing(lines, reading, command)
    case 'goTo':
      return tabTitle ? fill(d.goTo, tabTitle) : browserDoing(lines, reading, command)
    case 'history':
      return tabTitle ? fill(command.direction === 'back' ? d.back : d.forward, tabTitle) : browserDoing(lines, reading, command)
    case 'reload':
      return d.reload
    case 'showHints':
      return hints === null ? d.hintsUncounted : fill(d.hints, hints)
    case 'hideHints':
      return d.hideHints
    case 'clickHint':
      return fill(d.clickHint, command.number)
    case 'clickItem':
      return d.clickItem
    case 'focusItem':
    case 'arm':
      return command.kind === 'arm' && !command.on ? lines.armOff : d.picked
    case 'siteSearch':
      return fill(d.siteSearch, command.query)
    case 'clearField':
      return d.clearField
    default:
      return browserDoing(lines, reading, command)
  }
}

/** Lane EXIT (finding 5): the search field is there, but an open dialog (a cookie consent) is in front of it. */
function searchMissing(lines: DoingLines, message: string | undefined): string {
  const f = lines.failed
  const buttons = dialogButtons(message)
  if (!buttons) return f.noSearch
  const say = buttons
    .slice(0, 2)
    .map((b) => fill(f.dialogButton, f.dialogLower ? b.toLowerCase() : b))
    .join(f.dialogOr)
  return say === '' ? f.searchBehind : fill(f.searchBehindSay, say)
}

function notFound(lines: DoingLines, command: BrowserCommand, message: string | undefined): string {
  const f = lines.failed
  if (command.kind === 'clickHint') return fill(f.clickHint, command.number)
  if (command.kind === 'openConversation') return fill(f.openConversation, command.name)
  if (command.kind === 'siteSearch') return searchMissing(lines, message)
  return f.plain[command.kind] ?? f.notFound
}

/** Why the command failed, from the failure's code (and, for a search, its message). */
export function browserFailed(lines: DoingLines, reading: ReadingLines, command: BrowserCommand, code: BrowserFailure, message?: string): string {
  // ---------- reading aloud (29.5) ----------
  if (command.kind === 'read' && code === 'not_allowed') return reading.noVoice
  if (command.kind === 'read' && code === 'not_found') return command.what === 'continue' ? reading.ended : reading.nothing
  if (command.kind === 'read' && code === 'failed') return reading.failed
  const f = lines.failed
  switch (code) {
    case 'no_extension':
      return f.noExtension
    case 'no_target':
      return f.noTarget
    case 'not_found':
      return notFound(lines, command, message)
    case 'not_allowed':
      return f.notAllowed
    case 'failed':
      return f.failed
  }
}
