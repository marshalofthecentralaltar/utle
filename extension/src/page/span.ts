// The text model under every field and document: offsets, spans, lines, and the Docs editor (round 13: out of edit.ts and document.ts, so the page modules import downwards only).

import { sleep } from './common.ts'
import type { PressableKey } from '../../../src/browser/protocol.ts'
import type { Site } from '../sites.ts'
import { fieldToClear } from './keys.ts'
import { findMessageBox } from '../box.ts'

//
// Every editing command works on one text model of the field: a value for input and textarea, and for
// a contenteditable the text of its text nodes in order with a line break for <br> and between blocks.
// Character offsets in that text map to DOM positions and back, so the caret, a selection and typing
// at the caret behave the same in both kinds of field. Google Docs has no text we can read (its editor
// is a canvas); there the keys and typing go to its keyboard target, and the rest answers failed.

/** Character offsets in the field's text: start <= end. */
export interface Span {
  start: number
  end: number
}

interface TextModel {
  text: string
  /** Contenteditable only: the text nodes in order, each with its offset in text. */
  segments: { node: Text; start: number }[]
}

const BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'TR', 'SECTION', 'ARTICLE', 'DD', 'DT'])

export function modelOf(el: HTMLElement): TextModel {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return { text: el.value, segments: [] }
  const segments: TextModel['segments'] = []
  let text = ''
  const walk = (node: Node): void => {
    if (node instanceof Text) {
      segments.push({ node, start: text.length })
      text += node.data
      return
    }
    if (!(node instanceof Element)) return
    if (node instanceof HTMLBRElement) {
      text += '\n'
      return
    }
    const block = BLOCK_TAGS.has(node.tagName)
    if (block && text !== '' && !text.endsWith('\n')) text += '\n'
    for (const child of node.childNodes) walk(child)
    if (block && text !== '' && !text.endsWith('\n')) text += '\n'
  }
  for (const child of el.childNodes) walk(child)
  // Trailing breaks (an editor's final <br>) are not positions he can mean.
  return { text: text.replace(/\n+$/, ''), segments }
}

/** The DOM position of a character offset: inside the text node that holds it, else the start of the next one. */
function domPosition(el: HTMLElement, model: TextModel, offset: number): { node: Node; offset: number } {
  for (const seg of model.segments) {
    const end = seg.start + seg.node.data.length
    if (offset >= seg.start && offset <= end) return { node: seg.node, offset: offset - seg.start }
  }
  const next = model.segments.find((seg) => seg.start >= offset)
  if (next) return { node: next.node, offset: 0 }
  const last = model.segments.at(-1)
  if (last) return { node: last.node, offset: last.node.data.length }
  return { node: el, offset: 0 }
}

/** The character offset of a DOM position: in its text node, else the first text node after it. */
function offsetOf(model: TextModel, node: Node, offset: number): number {
  for (const seg of model.segments) if (seg.node === node) return seg.start + offset
  try {
    const point = document.createRange()
    point.setStart(node, offset)
    point.collapse(true)
    for (const seg of model.segments) if (point.comparePoint(seg.node, 0) === 1) return seg.start
  } catch {
    // a node outside the document: the end
  }
  return model.text.length
}

/** The field's selection as offsets; the end of the text when the selection is elsewhere. */
export function spanOf(el: HTMLElement, model: TextModel): Span {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const start = el.selectionStart ?? model.text.length
    const end = el.selectionEnd ?? start
    return { start: Math.min(start, end), end: Math.max(start, end) }
  }
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0 || !selection.anchorNode || !selection.focusNode || !el.contains(selection.anchorNode) || !el.contains(selection.focusNode)) {
    return { start: model.text.length, end: model.text.length }
  }
  const a = offsetOf(model, selection.anchorNode, selection.anchorOffset)
  const b = offsetOf(model, selection.focusNode, selection.focusOffset)
  return { start: Math.min(a, b), end: Math.max(a, b) }
}

/** Selects the offsets in the field (a collapsed span is the caret). Editors read the selection on a task, so a moment is given. */
export async function setSpan(el: HTMLElement, model: TextModel, span: Span): Promise<void> {
  el.focus()
  const start = Math.max(0, Math.min(span.start, model.text.length))
  const end = Math.max(start, Math.min(span.end, model.text.length))
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    try {
      el.setSelectionRange(start, end)
    } catch {
      // number and email inputs have no selection range
    }
    return
  }
  const selection = window.getSelection()
  if (!selection) return
  const range = document.createRange()
  const from = domPosition(el, model, start)
  const to = domPosition(el, model, end)
  range.setStart(from.node, from.offset)
  range.setEnd(to.node, to.offset)
  selection.removeAllRanges()
  selection.addRange(range)
  await sleep(30)
}

export const isSpace = (ch: string | undefined): boolean => ch === ' ' || ch === '\t'

export function lineStartOf(text: string, pos: number): number {
  return text.lastIndexOf('\n', pos - 1) + 1
}

export function lineEndOf(text: string, pos: number): number {
  const i = text.indexOf('\n', pos)
  return i < 0 ? text.length : i
}

/** The caret after one arrow, Home or End: lines by the text's line breaks, keeping the column. */
export function moveBy(text: string, span: Span, key: PressableKey): number {
  const collapsed = span.start === span.end
  switch (key) {
    case 'ArrowLeft':
      return collapsed ? Math.max(0, span.start - 1) : span.start
    case 'ArrowRight':
      return collapsed ? Math.min(text.length, span.end + 1) : span.end
    case 'Home':
      return lineStartOf(text, span.start)
    case 'End':
      return lineEndOf(text, span.end)
    case 'ArrowUp': {
      const start = lineStartOf(text, span.start)
      if (start === 0) return 0
      const above = lineStartOf(text, start - 1)
      return Math.min(above + (span.start - start), start - 1)
    }
    case 'ArrowDown': {
      const end = lineEndOf(text, span.end)
      if (end >= text.length) return text.length
      const below = end + 1
      return Math.min(below + (span.end - lineStartOf(text, span.end)), lineEndOf(text, below))
    }
    default:
      return span.end
  }
}

/** The field the editing commands act on: the armed one, else the focused one, else the box in front. */
export function editTarget(site: Site | null): HTMLElement | null {
  return fieldToClear(site) ?? findMessageBox(site)
}

export const DOCS_MISSING = 'The Google Docs editor was not found. Click into the document first.'

/**
 * Google Docs draws its page on a canvas; its keyboard target is a contenteditable inside the
 * `.docs-texteventtarget-iframe` document. null off Docs; 'missing' on Docs when it is not there.
 */
export function docsEditor(): HTMLElement | null | 'missing' {
  if (location.hostname !== 'docs.google.com') return null
  try {
    const frame = document.querySelector<HTMLIFrameElement>('iframe.docs-texteventtarget-iframe')
    const doc = frame?.contentDocument ?? null
    const el = doc?.querySelector<HTMLElement>('[contenteditable="true"], [contenteditable]') ?? doc?.body ?? null
    return el ?? 'missing'
  } catch {
    return 'missing'
  }
}

/** "vali lõik": the paragraph at the caret, from one line break to the next. */
export function paragraphAt(text: string, pos: number): Span {
  return { start: lineStartOf(text, pos), end: lineEndOf(text, pos) }
}

/** "vali viimased kolm sõna": the last n words with their marks, and the spaces before them on that line. */
export function lastWordsOf(text: string, n: number): Span {
  let pos = text.length
  while (pos > 0 && /\s/u.test(text.charAt(pos - 1))) pos--
  for (let i = 0; i < Math.max(1, Math.min(n, 50)); i++) {
    if (i > 0) while (pos > 0 && /\s/u.test(text.charAt(pos - 1))) pos--
    while (pos > 0 && !/\s/u.test(text.charAt(pos - 1))) pos--
  }
  while (pos > 0 && isSpace(text.charAt(pos - 1))) pos--
  return { start: pos, end: text.length }
}
