// Editing inside the field (round 3, the edit lane): the text model, caret and select, typeText.

import type { BrowserResult, CaretTarget, SelectTarget } from '../../../src/browser/protocol.ts'
import type { Site } from '../sites.ts'
import { boxState } from '../box.ts'
import { fail, ok, sleep } from './common.ts'
import type { Span } from './span.ts'
import { DOCS_MISSING, docsEditor, editTarget, isSpace, lastWordsOf, lineEndOf, lineStartOf, modelOf, paragraphAt, setSpan, spanOf } from './span.ts'
import { dispatchKey, docsSelectDocument, docsType } from './keys.ts'
import { typeAtSelection } from './typing.ts'

// The text rules: pure functions of the text and an offset.

const WORD_CHAR = /[\p{L}\p{N}'’-]/u
const isWordChar = (ch: string | undefined): boolean => ch !== undefined && WORD_CHAR.test(ch)
const SENTENCE_MARK = /[.!?…]/u

/** The start of the sentence the caret is in; from a sentence's very start, the one before. */
function sentenceStartOf(text: string, pos: number): number {
  let i = pos
  while (i > 0 && /[\s.!?…]/u.test(text.charAt(i - 1))) i--
  while (i > 0 && !/[.!?…\n]/u.test(text.charAt(i - 1))) i--
  while (i < pos && isSpace(text.charAt(i))) i++
  return i
}

/** Just after the sentence's closing mark (or marks), or at the line break or the end. */
function sentenceEndOf(text: string, pos: number): number {
  let i = pos
  while (i < text.length && !SENTENCE_MARK.test(text.charAt(i)) && text.charAt(i) !== '\n') i++
  while (i < text.length && SENTENCE_MARK.test(text.charAt(i))) i++
  return i
}

function wordBackOf(text: string, pos: number): number {
  let i = pos
  while (i > 0 && !isWordChar(text.charAt(i - 1))) i--
  while (i > 0 && isWordChar(text.charAt(i - 1))) i--
  return i
}

function wordForwardOf(text: string, pos: number): number {
  let i = pos
  while (i < text.length && !isWordChar(text.charAt(i))) i++
  while (i < text.length && isWordChar(text.charAt(i))) i++
  return i
}

/** The span plus the spaces after it, or, when none follow, the spaces before: deleting it leaves no double space. */
function withSpace(text: string, span: Span): Span {
  let end = span.end
  while (isSpace(text.charAt(end))) end++
  if (end > span.end) return { start: span.start, end }
  let start = span.start
  while (start > 0 && isSpace(text.charAt(start - 1))) start--
  return { start, end }
}

/** The word at the caret, else the word before it. */
function wordAt(text: string, pos: number): Span {
  let start = pos
  let end = pos
  while (start > 0 && isWordChar(text.charAt(start - 1))) start--
  while (end < text.length && isWordChar(text.charAt(end))) end++
  if (start === end) {
    end = wordBackOf(text, pos)
    start = end
    while (end < text.length && isWordChar(text.charAt(end))) end++
  }
  return withSpace(text, { start, end })
}

function sentenceAt(text: string, pos: number): Span {
  return withSpace(text, { start: sentenceStartOf(text, pos), end: sentenceEndOf(text, pos) })
}

/** The last word with its attached punctuation and the spaces before it (what "kustuta viimane sõna" takes). */
function lastWordOf(text: string): Span {
  const m = /[ \t]*\S+[ \t]*$/u.exec(text)
  return m ? { start: m.index, end: text.length } : { start: text.length, end: text.length }
}

/** Everything after the sentence end before the final one (what "kustuta viimane lause" takes). */
function lastSentenceOf(text: string): Span {
  const body = text.replace(/[\s.!?…]+$/u, '')
  const end = Math.max(...['.', '!', '?', '…', '\n'].map((mark) => body.lastIndexOf(mark)))
  return { start: end < 0 ? 0 : end + 1, end: text.length }
}

function escapeForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The nearest match of the spoken words: the last one before the caret, else the first after it.
 * Whole words first (case-insensitive, any spaces between words), then for one word the word in the
 * text that it extends, or that extends it, by one or two letters (the genitive: "kooli" finds "kool",
 * and "Koolid"), then a substring.
 */
function findSpan(text: string, pos: number, spoken: string): Span | null {
  const needle = spoken.trim()
  if (needle === '') return null
  const body = needle.split(/\s+/).map(escapeForRegExp).join('\\s+')
  let found = [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'giu'))].map((m) => ({ start: m.index, end: m.index + m[0].length }))
  if (found.length === 0 && !/\s/u.test(needle)) {
    const lower = needle.toLocaleLowerCase()
    found = [...text.matchAll(/[\p{L}\p{N}]+/gu)]
      .filter((m) => {
        const word = m[0].toLocaleLowerCase()
        const extra = lower.length - word.length
        return (word.length >= 3 && extra >= 1 && extra <= 2 && lower.startsWith(word)) || (lower.length >= 3 && extra <= -1 && extra >= -2 && word.startsWith(lower))
      })
      .map((m) => ({ start: m.index, end: m.index + m[0].length }))
  }
  if (found.length === 0) found = [...text.matchAll(new RegExp(body, 'giu'))].map((m) => ({ start: m.index, end: m.index + m[0].length }))
  if (found.length === 0) return null
  const before = found.filter((f) => f.start < pos)
  return before.at(-1) ?? found[0] ?? null
}

/** True when offset starts a sentence: the start of the text, or after . ! ? … or a line break (spaces between). */
function startsSentence(text: string, offset: number): boolean {
  const before = text.slice(0, offset).replace(/[ \t]+$/u, '')
  return before === '' || /[.!?…\n]$/u.test(before)
}

/** The spoken text as it goes in at the caret: a space before and after where letters meet, a capital at a sentence start, else a small first letter. */
function joinAtCaret(text: string, span: Span, spoken: string): string {
  const before = text.slice(0, span.start)
  const after = text.slice(span.end)
  const prev = before.at(-1)
  const next = after.charAt(0)
  const startsWithMark = /^[.,!?;:…)»”“]/u.test(spoken)
  const spaceBefore = prev !== undefined && !/\s/u.test(prev) && !startsWithMark
  const spaceAfter = next !== '' && /[\p{L}\p{N}(«„"']/u.test(next) && !/\s$/u.test(spoken)
  const first = spoken.charAt(0)
  const keeps = /\p{Lu}/u.test(spoken.slice(1).split(/\s/)[0] ?? '') || /^I(?:['’]|\s|$)/u.test(spoken)
  const body = startsSentence(text, span.start) ? first.toLocaleUpperCase() + spoken.slice(1) : keeps ? spoken : first.toLocaleLowerCase() + spoken.slice(1)
  return `${spaceBefore ? ' ' : ''}${body}${spaceAfter ? ' ' : ''}`
}
const DOCS_NO_TEXT = 'Google Docs has no text Ütle can read. Say the keys instead: "sõna tagasi", "rea algusesse", "kustuta täht", "võta tagasi".'

/** On Docs the caret moves by keys: start and end of the text (Ctrl+Home/End), of the line (Home/End), a word (Ctrl+Arrow). */
function docsCaret(el: HTMLElement, to: CaretTarget): BrowserResult {
  if (typeof to === 'object' || to === 'sentenceStart' || to === 'sentenceEnd') return fail('failed', DOCS_NO_TEXT)
  const keys: Record<Exclude<CaretTarget, object | 'sentenceStart' | 'sentenceEnd'>, [string, boolean]> = {
    start: ['Home', true], end: ['End', true], lineStart: ['Home', false], lineEnd: ['End', false], wordBack: ['ArrowLeft', true], wordForward: ['ArrowRight', true],
  }
  const [key, ctrl] = keys[to]
  el.focus()
  dispatchKey(el, key, { ctrl })
  return ok()
}

function docsSelect(el: HTMLElement, what: SelectTarget): BrowserResult {
  el.focus()
  if (what === 'all') {
    dispatchKey(el, 'SelectAll')
    return ok()
  }
  if (what === 'word') {
    dispatchKey(el, 'ArrowLeft', { ctrl: true })
    dispatchKey(el, 'ArrowRight', { ctrl: true, shift: true })
    return ok()
  }
  if (what === 'lastWord') {
    dispatchKey(el, 'ArrowLeft', { ctrl: true, shift: true })
    return ok()
  }
  if (what === 'line') {
    dispatchKey(el, 'Home')
    dispatchKey(el, 'End', { shift: true })
    return ok()
  }
  const more = docsSelectDocument(el, what)
  if (more !== null) return more
  return fail('failed', DOCS_NO_TEXT)
}

export async function caret(to: CaretTarget, site: Site | null): Promise<BrowserResult> {
  const docs = docsEditor()
  if (docs === 'missing') return fail('failed', DOCS_MISSING)
  if (docs !== null) return docsCaret(docs, to)
  const el = editTarget(site)
  if (!el) return fail('not_found', 'No field is picked to write in.')
  const model = modelOf(el)
  const { text } = model
  const span = spanOf(el, model)
  let pos: number
  if (typeof to === 'object') {
    const found = findSpan(text, span.start, to.find)
    if (!found) return fail('not_found', 'That text is not in the field.')
    pos = to.where === 'before' ? found.start : found.end
  } else {
    switch (to) {
      case 'start':
        pos = 0
        break
      case 'end':
        pos = text.length
        break
      case 'lineStart':
        pos = lineStartOf(text, span.start)
        break
      case 'lineEnd':
        pos = lineEndOf(text, span.end)
        break
      case 'sentenceStart':
        pos = sentenceStartOf(text, span.start)
        break
      case 'sentenceEnd':
        pos = sentenceEndOf(text, span.end)
        break
      case 'wordBack':
        pos = wordBackOf(text, span.start)
        break
      case 'wordForward':
        pos = wordForwardOf(text, span.end)
        break
    }
  }
  await setSpan(el, model, { start: pos, end: pos })
  return ok({ box: boxState(el, site) })
}

export async function select(what: SelectTarget, site: Site | null): Promise<BrowserResult> {
  const docs = docsEditor()
  if (docs === 'missing') return fail('failed', DOCS_MISSING)
  if (docs !== null) return docsSelect(docs, what)
  const el = editTarget(site)
  if (!el) return fail('not_found', 'No field is picked to write in.')
  const model = modelOf(el)
  const { text } = model
  const span = spanOf(el, model)
  let chosen: Span | null
  if (typeof what === 'object' && 'find' in what) {
    chosen = findSpan(text, span.start, what.find)
    if (!chosen) return fail('not_found', 'That text is not in the field.')
  } else if (typeof what === 'object') {
    chosen = lastWordsOf(text, what.lastWords)
  } else {
    switch (what) {
      case 'all':
        chosen = { start: 0, end: text.length }
        break
      case 'word':
        chosen = wordAt(text, span.start)
        break
      case 'sentence':
        chosen = sentenceAt(text, span.start)
        break
      case 'line':
        chosen = { start: lineStartOf(text, span.start), end: lineEndOf(text, span.end) }
        break
      case 'lastWord':
        chosen = lastWordOf(text)
        break
      case 'lastSentence':
        chosen = lastSentenceOf(text)
        break
      case 'paragraph':
        chosen = paragraphAt(text, span.start)
        break
    }
  }
  await setSpan(el, model, chosen)
  return ok({ box: boxState(el, site) })
}

/** Types at the caret, replacing a selection, through the same typing path as setText, with the join rules of joinAtCaret. */
export async function typeText(text: string, site: Site | null): Promise<BrowserResult> {
  const docs = docsEditor()
  if (docs === 'missing') return fail('failed', DOCS_MISSING)
  if (docs !== null) {
    docsType(docs, text)
    return ok()
  }
  const el = editTarget(site)
  if (!el) return fail('not_found', 'No field is picked to write in.')
  const model = modelOf(el)
  const span = spanOf(el, model)
  // A selection elsewhere on the page means the caret is nowhere in the field: the end.
  await setSpan(el, model, span)
  await typeAtSelection(el, joinAtCaret(model.text, span, text.trim()))
  await sleep(60)
  return ok({ box: boxState(el, site) })
}
