// Gmail's parts the other page modules look up: the send button, the next field, the contacts (round 13: out of mail.ts).

import { clean, isOurs, pick } from './items.ts'
import type { MailPart } from '../box.ts'
import { composeWindowOf, isTextField, mailPartOf, onScreenRect } from '../box.ts'
import { MAIL, MAIL_NAMES } from '../sites.ts'
import type { PageContact } from '../../../src/browser/protocol.ts'
import type { ContactSource } from '../../../src/core/contacts.ts'
import { collectContacts } from '../../../src/core/contacts.ts'

const MAIL_CONTROLS = 'button, [role="button"], [role="link"], a'

/** readContacts reads at most this many text nodes, so a huge page answers in time. */
const CONTACT_NODES = 20_000

/** A visible control inside within whose name (aria-label, text or title) matches. */
export function namedControl(names: RegExp, within: ParentNode = document): HTMLElement | null {
  for (const el of within.querySelectorAll<HTMLElement>(MAIL_CONTROLS)) {
    if (isOurs(el) || onScreenRect(el) === null) continue
    const name = clean(el.getAttribute('aria-label') || el.innerText || el.textContent || el.getAttribute('title'))
    if (names.test(name) || names.test(clean(el.getAttribute('title')))) return el
  }
  return null
}

/** One field of a compose window, by what box.ts takes it to be. */
export function mailFieldIn(win: HTMLElement, part: MailPart): HTMLElement | null {
  const fields = [...win.querySelectorAll<HTMLElement>('input, textarea, [contenteditable="true"], [contenteditable=""]')]
  return fields.find((el) => isTextField(el) && onScreenRect(el) !== null && mailPartOf(el) === part) ?? null
}

/** The window's Send button, by Gmail's selector or its name. */
function mailSendIn(win: HTMLElement): HTMLElement | null {
  const hit = [...win.querySelectorAll<HTMLElement>(MAIL.send)].find((el) => onScreenRect(el) !== null)
  return hit ?? namedControl(MAIL_NAMES.send, win)
}

/** The Send button of the compose window el is in, or null outside one. */
export function mailSendFor(el: HTMLElement): HTMLElement | null {
  const win = composeWindowOf(el)
  return win === null ? null : mailSendIn(win)
}

/** The order "valmis" walks a compose window in: To, Cc, Subject, the body. */
const MAIL_ORDER: readonly MailPart[] = ['to', 'cc', 'subject', 'body']

/** Tab from a field of a compose window: the next field of the group, focused and armed; null outside one or after the body. */
export function mailNextField(from: Element): HTMLElement | null {
  if (!(from instanceof HTMLElement)) return null
  const win = composeWindowOf(from)
  const part = mailPartOf(from)
  if (win === null || part === null) return null
  for (const next of MAIL_ORDER.slice(MAIL_ORDER.indexOf(part) + 1)) {
    const field = mailFieldIn(win, next)
    if (field) {
      pick(field)
      return field
    }
  }
  return null
}

/** The page's e-mail addresses and phone numbers (29.3.3): its text and its mailto:/tel: links. */
export function readContacts(): PageContact[] {
  const found: Array<{ node: Node; source: ContactSource }> = []
  for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href^="mailto:" i], a[href^="tel:" i]')) {
    if (isOurs(a) || a.getClientRects().length === 0) continue
    found.push({ node: a, source: { href: a.getAttribute('href') ?? '', label: clean(a.innerText || a.textContent), visible: onScreenRect(a) !== null } })
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  let seen = 0
  for (let node = walker.nextNode(); node !== null && seen < CONTACT_NODES; node = walker.nextNode()) {
    seen += 1
    const text = node.textContent ?? ''
    if (!/[@\d]/.test(text)) continue
    const parent = node.parentElement
    if (!parent || parent.closest('script, style, noscript, template, textarea, [contenteditable="true"], utle-strip, utle-hints') !== null) continue
    if (parent.getClientRects().length === 0 || !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    found.push({ node, source: { text, visible: onScreenRect(parent) !== null } })
  }
  // In the page's reading order (a link before the text inside it), then the visible ones first (collectContacts).
  found.sort((a, b) => (a.node === b.node ? 0 : a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
  return collectContacts(found.map((f) => f.source))
}
