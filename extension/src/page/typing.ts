// Typing into a field as a person would, emptying it, the caret at its end, and waiting for the page (round 13: out of messageBox.ts and document.ts).

import { readText } from '../box.ts'
import { sleep } from './common.ts'

/** How often the searches look again. */
const POLL_MS = 150

export function nativeSetValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (setter) setter.call(el, value)
  else el.value = value
}

export function exec(command: string, value?: string): boolean {
  try {
    return document.execCommand(command, false, value)
  } catch {
    return false
  }
}

/** Types text at the current selection the way a person would, with fallbacks for pages that refuse execCommand. */
export async function typeAtSelection(el: HTMLElement, text: string): Promise<void> {
  const before = readText(el)
  if (exec('insertText', text)) {
    if (readText(el) !== before) return
    // Editors that cancel the native edit (Lexical over a selection) apply it in their own update.
    await sleep(30)
    if (readText(el) !== before) return
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const start = el.selectionStart ?? el.value.length
    const end = el.selectionEnd ?? el.value.length
    nativeSetValue(el, el.value.slice(0, start) + text + el.value.slice(end))
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }))
    return
  }
  // Rich editors (Lexical, Draft, ProseMirror) handle beforeinput themselves.
  const event = new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: text })
  if (el.dispatchEvent(event)) {
    // Nobody handled it: insert at the caret and tell the page.
    const selection = window.getSelection()
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0)
      range.deleteContents()
      range.insertNode(document.createTextNode(text))
      range.collapse(false)
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }))
  }
}

export async function selectAllIn(el: HTMLElement): Promise<void> {
  el.focus()
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.select()
    return
  }
  const selection = window.getSelection()
  if (selection) {
    const range = document.createRange()
    range.selectNodeContents(el)
    selection.removeAllRanges()
    selection.addRange(range)
  }
  // Editors such as Lexical read the selection on selectionchange, which fires as a task.
  await sleep(30)
}

/** Selects everything in the field and deletes it, with fallbacks for editors that refuse execCommand. */
export async function emptyField(el: HTMLElement): Promise<void> {
  await selectAllIn(el)
  if (readText(el) === '') return
  const deleted = exec('delete')
  if (deleted && readText(el) !== '') await sleep(30)
  if (!deleted || readText(el) !== '') {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      nativeSetValue(el, '')
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContent' }))
    } else {
      el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType: 'deleteContentBackward' }))
    }
  }
  await sleep(30)
}

/** Puts the caret at the very end of el. True when it had to move (an editor needs a moment to see that). */
export function caretAtEnd(el: HTMLElement): boolean {
  el.focus()
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const end = el.value.length
    if (el.selectionStart === end && el.selectionEnd === end) return false
    try {
      el.setSelectionRange(end, end)
    } catch {
      // number and email inputs have no selection range
    }
    return false
  }
  const selection = window.getSelection()
  if (!selection) return false
  if (selection.rangeCount > 0 && selection.isCollapsed && el.contains(selection.anchorNode)) {
    const rest = document.createRange()
    rest.selectNodeContents(el)
    rest.setStart(selection.getRangeAt(0).endContainer, selection.getRangeAt(0).endOffset)
    if (rest.toString() === '') return false
  }
  const range = document.createRange()
  range.selectNodeContents(el)
  range.collapse(false)
  selection.removeAllRanges()
  selection.addRange(range)
  return true
}

export async function waitFor<T>(find: () => T | null, timeoutMs: number): Promise<T | null> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const found = find()
    if (found || Date.now() >= deadline) return found
    await sleep(POLL_MS)
  }
}

/**
 * The caret at the end of a document's text: inside its last text node, or before the <br> of an
 * empty last paragraph, so typing continues there and never starts a block of its own. True when it moved.
 */
export function documentCaretAtEnd(el: HTMLElement): boolean {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return caretAtEnd(el)
  el.focus()
  const selection = window.getSelection()
  if (!selection) return false
  if (selection.rangeCount > 0 && selection.isCollapsed && el.contains(selection.anchorNode)) {
    const rest = document.createRange()
    rest.selectNodeContents(el)
    rest.setStart(selection.getRangeAt(0).endContainer, selection.getRangeAt(0).endOffset)
    if (rest.toString() === '' && rest.cloneContents().querySelector('div, p, li, h1, h2, h3, h4, h5, h6') === null) return false
  }
  let node: Node = el
  while (node.lastChild !== null) node = node.lastChild
  const range = document.createRange()
  if (node instanceof Text) range.setStart(node, node.data.length)
  else if (node instanceof HTMLBRElement) range.setStartBefore(node)
  else range.setStart(node, node.childNodes.length)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
  return true
}
