// Keys as a keyboard sends them, and the field a key or a clear acts on (round 13: out of field.ts, edit.ts and document.ts).

import type { Site } from '../sites.ts'
import { armedElement, boxState, findMessageBox, focusedTextField, isTextField } from '../box.ts'
import type { BrowserResult, PressableKey, SelectTarget } from '../../../src/browser/protocol.ts'
import { ok } from './common.ts'

/** The user's armed field, else the focused text field, else the site's composer. */
export function fieldToClear(site: Site | null): HTMLElement | null {
  const chosen = armedElement()
  if (chosen && isTextField(chosen)) return chosen
  const active = focusedTextField()
  if (active) return active
  const box = findMessageBox(site)
  return box && boxState(box, site).armed ? box : null
}

const KEY_CODES: Record<PressableKey, number> = {
  Escape: 27, Enter: 13, Tab: 9, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowRight: 39, ArrowUp: 38, ArrowDown: 40, Home: 36, End: 35, Undo: 90, Redo: 89, SelectAll: 65,
}

/** A key event as the page sees it. ctrl, shift: the modifiers (Undo is Ctrl+Z, a word step is Ctrl+Arrow). */
/** True when the page let the key through (nobody called preventDefault on the keydown). */
export function dispatchKey(target: Element, key: PressableKey | string, modifiers: { ctrl?: boolean; shift?: boolean } = {}): boolean {
  const named = key === 'Undo' ? 'z' : key === 'Redo' ? 'y' : key === 'SelectAll' ? 'a' : key
  const code = KEY_CODES[key as PressableKey] ?? (named.length === 1 ? named.toUpperCase().charCodeAt(0) : 0)
  const ctrl = modifiers.ctrl === true || key === 'Undo' || key === 'Redo' || key === 'SelectAll'
  const codeName = named.length === 1 ? (named === ' ' ? 'Space' : `Key${named.toUpperCase()}`) : named
  const init = { key: named, code: codeName, keyCode: code, which: code, charCode: 0, ctrlKey: ctrl, shiftKey: modifiers.shift === true, bubbles: true, cancelable: true, composed: true }
  const through = target.dispatchEvent(new KeyboardEvent('keydown', init))
  if (key === 'Enter') target.dispatchEvent(new KeyboardEvent('keypress', { ...init, charCode: 13 }))
  target.dispatchEvent(new KeyboardEvent('keyup', init))
  return through
}

/** Types into Docs' keyboard target one character at a time, as Docs reads keypress events. */
export function docsType(el: HTMLElement, text: string): void {
  el.focus()
  for (const ch of text) {
    if (ch === '\n') {
      dispatchKey(el, 'Enter')
      continue
    }
    const code = ch.codePointAt(0) ?? 0
    const init = { key: ch, code: '', keyCode: code, which: code, charCode: code, bubbles: true, cancelable: true, composed: true }
    el.dispatchEvent(new KeyboardEvent('keydown', { ...init, charCode: 0 }))
    el.dispatchEvent(new KeyboardEvent('keypress', init))
    el.dispatchEvent(new KeyboardEvent('keyup', { ...init, charCode: 0 }))
  }
}

/** On Docs (unverified): the paragraph by Ctrl+Up then Ctrl+Shift+Down, the last words by Ctrl+Shift+Left. Null for the other targets. */
export function docsSelectDocument(el: HTMLElement, what: SelectTarget): BrowserResult | null {
  if (what === 'paragraph') {
    dispatchKey(el, 'ArrowUp', { ctrl: true })
    dispatchKey(el, 'ArrowDown', { ctrl: true, shift: true })
    return ok()
  }
  if (typeof what === 'object' && 'lastWords' in what) {
    for (let i = 0; i < Math.max(1, Math.min(what.lastWords, 50)); i++) dispatchKey(el, 'ArrowLeft', { ctrl: true, shift: true })
    return ok()
  }
  return null
}
