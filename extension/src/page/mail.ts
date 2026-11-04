// Mail (29.3): compose, the compose window's fields, the contacts.

import type { BrowserResult, MailField } from '../../../src/browser/protocol.ts'
import { boxState, onScreenRect, readText, subjectIn } from '../box.ts'
import { MAIL, MAIL_NAMES } from '../sites.ts'
import { fail, ok, sleep } from './common.ts'
import { focusNext } from './field.ts'
import { hideHints } from './hints.ts'
import { isOurs, pick } from './items.ts'
import { mailFieldIn, namedControl } from './mailParts.ts'
import { emptyField, typeAtSelection, waitFor } from './typing.ts'
import { dispatchKey } from './keys.ts'
import { activate } from './pointer.ts'

// Gmail's compose window (docs/ARCHITECTURE.md 29.3.1, 29.3.5). The selectors are in sites.ts MAIL,
// all unverified on real Gmail; the controls are also found by their names (MAIL_NAMES), which is
// what the stand-in proves.

/** How long a compose window may take to appear after Compose, or after the compose page loaded. */
const MAIL_WINDOW_MS = 4000
/** How long Gmail may take to show contact suggestions under To. */
const MAIL_SUGGEST_MS = 800
/** How long the Cc field may take to appear after its button. */
const MAIL_CC_MS = 1500

/** The compose windows on screen, newest (last in the page) last. */
function composeWindows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(MAIL.window)].filter((w) => !isOurs(w) && onScreenRect(w) !== null && subjectIn(w) !== null)
}

/** A window nobody has written in yet: To, Subject and the body all empty. */
function emptyWindow(win: HTMLElement): boolean {
  return (['to', 'subject', 'body'] as const).every((part) => {
    const field = mailFieldIn(win, part)
    return field === null || readText(field).trim() === ''
  })
}

/** Replaces what the field holds with text, as setText does. */
async function typeInto(el: HTMLElement, text: string): Promise<void> {
  pick(el)
  await emptyField(el)
  await typeAtSelection(el, text)
  await sleep(60)
}

/** A name or an address in To or Cc: Enter on Gmail's first suggestion when one shows, else Tab out of the field. */
async function confirmRecipient(field: HTMLElement): Promise<void> {
  const suggestion = await waitFor(() => [...document.querySelectorAll<HTMLElement>(MAIL.suggestion)].find((el) => onScreenRect(el) !== null) ?? null, MAIL_SUGGEST_MS)
  if (suggestion) dispatchKey(field, 'Enter')
  else focusNext(field)
  await sleep(60)
}

export async function compose(to: string | undefined, body: string | undefined): Promise<BrowserResult> {
  hideHints()
  const open = composeWindows()
  let win = open.findLast((w) => emptyWindow(w)) ?? null
  if (win === null) {
    const button = [...document.querySelectorAll<HTMLElement>(MAIL.composeButton)].find((el) => !isOurs(el) && onScreenRect(el) !== null) ?? namedControl(MAIL_NAMES.compose)
    if (button) {
      activate(button)
      win = await waitFor(() => composeWindows().find((w) => !open.includes(w)) ?? null, MAIL_WINDOW_MS)
      if (win === null) return fail('failed', 'Compose was clicked, but no new message opened.')
    } else {
      // Gmail's compose page (background.ts opened it) draws its window a moment after the load.
      win = await waitFor(() => composeWindows().find((w) => emptyWindow(w)) ?? null, MAIL_WINDOW_MS)
      if (win === null) return fail('not_found', 'There is no Compose button on this page.')
    }
  }
  const toField = mailFieldIn(win, 'to')
  if (to !== undefined && to.trim() !== '') {
    if (!toField) return fail('not_found', 'The new message has no To field.')
    await typeInto(toField, to.trim())
    await confirmRecipient(toField)
  }
  const bodyField = mailFieldIn(win, 'body')
  if (body !== undefined && body.trim() !== '' && bodyField) await typeInto(bodyField, body.trim())
  // The body is next once someone is in To; else To.
  const filled = toField !== null && readText(toField).trim() !== ''
  const target = (filled || toField === null ? bodyField : toField) ?? toField ?? bodyField
  if (!target) return fail('not_found', 'The new message has no field to write in.')
  pick(target)
  return ok({ box: boxState(target, null) })
}

/** composeTo on the compose page background.ts opened: To is filled from the address; the body is armed. */
export async function composeOpened(): Promise<BrowserResult> {
  const win = await waitFor(() => composeWindows().at(-1) ?? null, MAIL_WINDOW_MS)
  if (win === null) return fail('not_found', 'The new message did not open.')
  const body = mailFieldIn(win, 'body')
  if (!body) return fail('not_found', 'The new message has no message body.')
  pick(body)
  return ok({ box: boxState(body, null) })
}

export async function mailField(field: MailField, text: string | undefined): Promise<BrowserResult> {
  const win = composeWindows().at(-1) ?? null
  if (win === null) return fail('not_found', 'There is no open message on this page.')
  hideHints()
  if (field === 'subject') {
    const subject = mailFieldIn(win, 'subject')
    if (!subject) return fail('not_found', 'The message has no Subject field.')
    if (text === undefined || text.trim() === '') {
      pick(subject)
      return ok({ box: boxState(subject, null) })
    }
    await typeInto(subject, text.trim())
    // The subject is written: the body is next.
    const body = mailFieldIn(win, 'body') ?? subject
    pick(body)
    return ok({ box: boxState(body, null) })
  }
  let cc = mailFieldIn(win, 'cc')
  if (!cc) {
    const button = namedControl(MAIL_NAMES.cc, win)
    if (!button) return fail('not_found', 'The message has no Cc.')
    activate(button)
    cc = await waitFor(() => mailFieldIn(win, 'cc'), MAIL_CC_MS)
    if (!cc) return fail('failed', 'Cc was clicked, but no Cc field opened.')
  }
  if (text !== undefined && text.trim() !== '') {
    await typeInto(cc, text.trim())
    await confirmRecipient(cc)
    // A name in Cc is done; he goes on in the body.
    const body = mailFieldIn(win, 'body') ?? cc
    pick(body)
    return ok({ box: boxState(body, null) })
  }
  pick(cc)
  return ok({ box: boxState(cc, null) })
}
