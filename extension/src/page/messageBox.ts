// The message box: typing into it, setText, insertText, pressSend.

import type { BrowserResult } from '../../../src/browser/protocol.ts'
import type { Site } from '../sites.ts'
import { boxState, boxText, composeWindowOf, findMessageBox, isDocument, readText, sendButtonBeside } from '../box.ts'
import { fail, ok, sleep } from './common.ts'
import { caretToEnd } from './items.ts'
import { caretAtEnd, documentCaretAtEnd, emptyField, exec, typeAtSelection, waitFor } from './typing.ts'
import { mailSendFor } from './mailParts.ts'
import { activate } from './pointer.ts'

/** insertText and setText keep looking this long for a message box (composers render late). */
const BOX_TIMEOUT_MS = 3000
/** After Enter, how long the text may stay in the box before the send button is tried. */
const ENTER_GRACE_MS = 500
/** pressSend waits this long for the box to empty. */
const SEND_TIMEOUT_MS = 2000

async function insertInto(el: HTMLElement, text: string): Promise<void> {
  caretToEnd(el)
  await typeAtSelection(el, text)
}

/** A line break that is never a send: insertLineBreak in a contenteditable (Shift+Enter), a newline in a textarea. */
async function lineBreak(el: HTMLElement): Promise<void> {
  if (el instanceof HTMLTextAreaElement) {
    await typeAtSelection(el, '\n')
    return
  }
  if (el instanceof HTMLInputElement) return
  // Rich editors (Lexical) take a beforeinput insertLineBreak, the event Shift+Enter produces. A
  // plain contenteditable does not handle it, so the browser's own line break follows.
  const handled = !el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType: 'insertLineBreak' }))
  if (!handled) exec('insertLineBreak')
  // Let the editor apply it and move the caret before the next line is typed.
  await sleep(30)
}

export async function setText(text: string, site: Site | null): Promise<BrowserResult> {
  const el = await waitFor(() => findMessageBox(site), BOX_TIMEOUT_MS)
  if (!el) return fail('not_found', 'There is no message box on this page.')
  // Live dictation (21.3) mostly adds words at the end: type only those, so the box never blanks.
  // Round 5: a one-line input is never previewed, so it is always selected and replaced whole,
  // with the text as the core converted it (digits, an address), never appended to.
  const current = boxText(el, site)
  const tail = text.slice(current.length)
  if (!(el instanceof HTMLInputElement) && current !== '' && text.startsWith(current) && !/[\r\n]/.test(tail)) {
    if (isDocument(el, site) ? documentCaretAtEnd(el) : caretAtEnd(el)) await sleep(30)
    if (tail !== '') await typeAtSelection(el, tail)
    await sleep(30)
    if (boxText(el, site) === text) return ok({ box: boxState(el, site) })
  }
  await emptyField(el)
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  for (const [i, line] of lines.entries()) {
    const target = el.isConnected ? el : findMessageBox(site) ?? el
    if (i > 0) await lineBreak(target)
    if (line !== '') await typeAtSelection(target, line)
  }
  // Let the page's editor commit its state before reading it back.
  await sleep(60)
  return ok({ box: boxState(el.isConnected ? el : findMessageBox(site), site) })
}

export function pressEnter(el: HTMLElement): void {
  const init = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, charCode: 0, bubbles: true, cancelable: true, composed: true }
  el.dispatchEvent(new KeyboardEvent('keydown', init))
  el.dispatchEvent(new KeyboardEvent('keypress', { ...init, charCode: 13 }))
  el.dispatchEvent(new KeyboardEvent('keyup', init))
}

function sendButton(site: Site | null): HTMLElement | null {
  if (!site) return null
  const hit = document.querySelector<HTMLElement>(site.sendButton)
  if (!hit) return null
  // An icon inside the button: click the button around it.
  return hit.closest<HTMLElement>('button, [role="button"]') ?? hit
}

/** Enter, then the site's send button, then the form. True once the text has left the box. */
async function send(el: HTMLElement, text: string, site: Site | null): Promise<boolean> {
  const gone = (): boolean => {
    const now = el.isConnected ? el : findMessageBox(site)
    return now === null || !readText(now).includes(text.trim())
  }
  // mail (29.3.1): in a compose window Send is clicked, never Enter (Enter is a new line in a mail).
  const mailSend = mailSendFor(el)
  if (mailSend) {
    activate(mailSend)
    return (await waitFor(() => (!el.isConnected || composeWindowOf(el) === null || readText(el).trim() === '' ? true : null), SEND_TIMEOUT_MS)) === true
  }
  pressEnter(el)
  if (await waitFor(() => (gone() ? true : null), ENTER_GRACE_MS)) return true
  // F2 (30.3): on a page Ütle has no site entry for, the send, post or reply button beside the box (the one that makes it a composer).
  const button = sendButton(site) ?? (el instanceof HTMLInputElement ? null : sendButtonBeside(el))
  if (button) activate(button)
  else if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.form) el.form.requestSubmit()
  else return false
  return (await waitFor(() => (gone() ? true : null), SEND_TIMEOUT_MS)) === true
}

export async function insertText(text: string, submit: boolean, site: Site | null): Promise<BrowserResult> {
  const el = await waitFor(() => findMessageBox(site), BOX_TIMEOUT_MS)
  if (!el) return fail('not_found', 'There is no message box on this page.')
  await insertInto(el, text)
  // Let the page's editor commit its state before Enter.
  await sleep(60)
  if (!submit) return ok()
  const target = el.isConnected ? el : findMessageBox(site) ?? el
  if (await send(target, text, site)) return ok()
  return fail('failed', 'The text is in the box, but pressing Enter did not send it.')
}

export async function pressSend(site: Site | null): Promise<BrowserResult> {
  const el = findMessageBox(site)
  if (!el) return fail('not_found', 'There is no message box on this page.')
  const text = readText(el)
  if (text.trim() === '') return fail('failed', 'The message box is empty.')
  if (await send(el, text, site)) return ok({ box: boxState(el.isConnected ? el : findMessageBox(site), site) })
  return fail('failed', 'The text is still in the box: it was not sent.')
}
