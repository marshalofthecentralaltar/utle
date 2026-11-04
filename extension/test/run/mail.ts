// Mail: the compose window, composeTo from a CV page, a saved contact (moved from extension/test/run.ts, round 13)
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { STRINGS } from '../../../src/core/strings.ts'
import { initialInpage, inpageStep } from '../../../src/core/inpage.ts'
import { inpageResult } from '../../../src/core/inpage.ts'
import { savedFrom } from '../../../src/core/saved.ts'
import { copyFileSync } from 'node:fs'
import { extensionDir, repoRoot, GMAIL_PREFIX, T, line, check, describe } from './harness.ts'
import type { Result, Shared } from './harness.ts'

export async function compose(s: Shared): Promise<void> {
  const { pageAt, send } = s
  let { items } = s
  let r: Result | 'timeout'
  // ---------- M7: a compose window (Gmail-like stand-in) ----------
  await send({ kind: 'goTo', url: `${T}/gmail.html` })
  const gmail = pageAt(`${T}/gmail.html`)
  if (!gmail) throw new Error('gmail page not found')
  r = await send({ kind: 'readPage' })
  const mail = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
  const mailHas = (role: string, text: string): boolean => mail.some((i) => i.role === role && i.text === text)
  const composeFirst = mail.length > 0 && mail.every((i, k) => i.text.startsWith('[dialog] ') === k < mail.filter((x) => x.text.startsWith('[dialog] ')).length)
  line(
    'readPage',
    'compose dialog first; fields named by <label for>; title names the icon button',
    r !== 'timeout' && r.ok && composeFirst && mailHas('field', '[dialog] Saaja') && mailHas('field', '[dialog] Teema') && mailHas('field', '[dialog] Sõnum') && mailHas('button', '[dialog] Saada') && mailHas('button', '[dialog] Loobu') && mailHas('row', 'Mari Maasikas') && mailHas('other', '[pealkiri] Postkast'),
    `${describe(r)} items=${JSON.stringify(mail)}`,
  )
  const bodyId = mail.find((i) => i.text === '[dialog] Sõnum')?.id ?? -1
  r = await send({ kind: 'focusItem', id: bodyId })
  const gmailFocus = await gmail.evaluate(() => document.activeElement?.id ?? '')
  line('focusItem', 'the message body: armed, kind composer (a send button beside it)', r !== 'timeout' && r.ok && r.box?.armed === true && r.box.kind === 'composer' && gmailFocus === 'body', `${describe(r)} focused=${gmailFocus}`)
  const toId = mail.find((i) => i.text === '[dialog] Saaja')?.id ?? -1
  r = await send({ kind: 'clickItem', id: toId })
  await send({ kind: 'setText', text: 'mari@example.com' })
  const toValue = await gmail.evaluate(() => (document.getElementById('to') as HTMLInputElement).value)
  check('clickItem + setText: the To field, by its label', toValue === 'mari@example.com', `to=${JSON.stringify(toValue)}`)
  r = await send({ kind: 'scroll', direction: 'down' })
  line('scroll', 'page that does not scroll -> failed', r !== 'timeout' && !r.ok && r.code === 'failed', describe(r))
  r = await send({ kind: 'readBox' })
  // Round 8 (29.3.5): To of a compose window is an address field, whatever its own name says.
  check('readBox: the To field is single, fieldKind email (a compose window, 29.3.5), label from <label for>', r !== 'timeout' && r.ok && r.box?.single === true && r.box.fieldKind === 'email' && r.box.label === 'Saaja', describe(r))
  Object.assign(s, { gmail, items })
}

export async function mailTo(s: Shared): Promise<void> {
  const { ctx, send, sw, tabCount } = s
  let { clicks } = s
  let r: Result | 'timeout'
  // ---------- mail (29.3): addresses off a CV page, composeTo into the Gmail stand-in, Send ----------
  // The engine's Gmail is the stand-in: mailHome points the compose address at fixtures/gmail.html,
  // which reads to, su and body from ?view=cm as Gmail does (29.3.4).
  await sw.evaluate((home) => chrome.storage.local.set({ mailHome: home }), GMAIL_PREFIX)
  await send({ kind: 'goTo', url: `${T}/cv.html` })
  r = await send({ kind: 'readPage' })
  const contacts = r !== 'timeout' && r.ok ? r.page?.contacts ?? [] : []
  const contactValues = contacts.map((c) => `${c.kind} ${c.value}`)
  line(
    'readPage',
    `cv contacts: ${contactValues.join(', ')}`,
    contacts.length === 3 && contactValues[0] === 'email mari.maasikas@example.ee' && contactValues[1] === 'email mari.tookoht@firma.ee' && contactValues[2] === 'tel +37251234567',
    `length=${contacts.length} (3 wanted; no version, ID code, price, street number, date or hidden address) ${JSON.stringify(contacts)}`,
  )
  const firstAddress = contacts.find((c) => c.kind === 'email')?.value ?? ''
  const tabsBeforeMail = await tabCount()
  r = await send({ kind: 'composeTo', address: firstAddress, subject: 'Teie CV' })
  const mailTab = ctx.pages().find((p) => p.url().startsWith(`${GMAIL_PREFIX}?view=cm`))
  if (!mailTab) throw new Error('the Gmail stand-in did not open')
  const mailValue = async (id: string): Promise<string> => mailTab.evaluate((i) => (document.getElementById(i) as HTMLInputElement | null)?.value ?? '(none)', id)
  const toFilled = await mailValue('to')
  line(
    'composeTo',
    'a new tab at the compose address: To and Subject filled, the body armed',
    r !== 'timeout' && r.ok && r.box?.armed === true && r.box.kind === 'composer' && toFilled === firstAddress && (await mailValue('subject')) === 'Teie CV' && (await tabCount()) === tabsBeforeMail + 1,
    `${describe(r)} url=${mailTab.url()} to=${JSON.stringify(toFilled)}`,
  )
  r = await send({ kind: 'setText', text: 'Tere! Tulen homme kell kümme.' })
  const bodyNow = await mailTab.evaluate(() => document.getElementById('body')?.innerText ?? '')
  check('setText: the dictated body is in the mail', r !== 'timeout' && r.ok && bodyNow === 'Tere! Tulen homme kell kümme.', JSON.stringify(bodyNow))
  await mkdir(join(extensionDir, 'test/out'), { recursive: true })
  await mailTab.screenshot({ path: join(extensionDir, 'test/out/mail.png') })
  copyFileSync(join(extensionDir, 'test/out/mail.png'), join(repoRoot, 'docs/proof/r8-mail.png'))
  // "saada" is pressSend (src/core/mail.test.ts): in a compose window it clicks Send, never Enter.
  r = await send({ kind: 'pressSend' })
  const mailRecord = async (): Promise<{ mails: Array<{ to: string; cc: string; subject: string; body: string }>; clicks: string[] }> =>
    mailTab.evaluate(() => {
      const w = window as unknown as { sentMails: Array<{ to: string; cc: string; subject: string; body: string }>; clicks: string[] }
      return { mails: w.sentMails, clicks: w.clicks }
    })
  let record = await mailRecord()
  line(
    'pressSend',
    '"saada": the stand-in recorded the Send click with To, subject and body',
    r !== 'timeout' && r.ok && record.clicks.includes('send') && record.mails.length === 1 && record.mails[0]?.to === firstAddress && record.mails[0].subject === 'Teie CV' && record.mails[0].body === 'Tere! Tulen homme kell kümme.',
    `${describe(r)} ${JSON.stringify(record)}`,
  )
  // compose on Gmail: no window open now, so Compose ("Koosta") is clicked; To is armed and reports kind email.
  r = await send({ kind: 'compose' })
  record = await mailRecord()
  line('compose', 'on Gmail with no window: Koosta clicked, To armed, single, fieldKind email, mail', r !== 'timeout' && r.ok && record.clicks.includes('koosta') && r.box?.armed === true && r.box.single === true && r.box.fieldKind === 'email' && r.box.label === 'Saaja' && r.box.mail === true, `${describe(r)} clicks=${JSON.stringify(record.clicks)}`)
  await send({ kind: 'setText', text: 'Mari' })
  // "valmis" in To is pressKey Tab (src/core/mail.test.ts): the next field of the group, Subject.
  r = await send({ kind: 'pressKey', key: 'Tab' })
  check('pressKey Tab ("valmis") in To: Subject armed, single, fieldKind text, mail', r !== 'timeout' && r.ok && r.box?.armed === true && r.box.single === true && r.box.fieldKind === 'text' && r.box.label === 'Teema' && r.box.mail === true, describe(r))
  r = await send({ kind: 'mailField', field: 'subject', text: 'Koosolek' })
  line('mailField', '"teema: Koosolek": Subject typed, the body armed next', r !== 'timeout' && r.ok && (await mailValue('subject')) === 'Koosolek' && r.box?.armed === true && r.box.kind === 'composer', `${describe(r)} subject=${JSON.stringify(await mailValue('subject'))}`)
  r = await send({ kind: 'mailField', field: 'cc' })
  record = await mailRecord()
  line('mailField', '"lisa koopia": the Cc button clicked, the Cc field armed, fieldKind email', r !== 'timeout' && r.ok && record.clicks.includes('cc') && r.box?.armed === true && r.box.fieldKind === 'email' && r.box.label === 'Koopia', `${describe(r)} clicks=${JSON.stringify(record.clicks)}`)
  // compose to a name with a body, while the window in front is written in: a fresh window.
  r = await send({ kind: 'compose', to: 'Jaan', body: 'Tere, Jaan!' })
  record = await mailRecord()
  const freshTo = await mailValue('to')
  const freshBody = await mailTab.evaluate(() => document.getElementById('body')?.innerText ?? '')
  line('compose', '"kirjuta meil Jaanile, et …" on a written window: a fresh one, To and body filled, body armed', r !== 'timeout' && r.ok && record.clicks.filter((c) => c === 'koosta').length === 2 && freshTo === 'Jaan' && freshBody === 'Tere, Jaan!' && r.box?.kind === 'composer' && r.box.armed === true, `${describe(r)} to=${JSON.stringify(freshTo)} body=${JSON.stringify(freshBody)}`)
  Object.assign(s, { mailValue, clicks })
}

export async function savedContact(s: Shared): Promise<void> {
  const { mailValue, send, sw } = s
  let r: Result | 'timeout'
  // ---------- Round 11 (F5, 26.8): a saved contact and "vale" on the Gmail stand-in ----------
  // The contact is saved as the options page saves it (savedValues); the utterances go through the
  // real rules (inpageStep, inpageResult) with the box the page reports, and the commands run on the page.
  {
    await sw.evaluate(async (item) => chrome.storage.local.set({ savedValues: [item] }), { id: 'k1', name: 'Nadim', value: 'nadim.naide@example.com', kind: 'contact' })
    const stored = savedFrom(await sw.evaluate(async () => (await chrome.storage.local.get('savedValues')).savedValues))
    r = await send({ kind: 'compose' })
    const toBox = r !== 'timeout' && r.ok ? r.box : undefined
    let mailSession = { ...initialInpage('et'), saved: stored }
    const step = inpageStep(mailSession, 'kirjuta Nadimile', toBox ?? { present: false, text: '', armed: false })
    const [typed] = step.commands
    r = typed === undefined ? 'timeout' : await send(typed)
    const after = r !== 'timeout' ? inpageResult(step.session, step.commands, r) : null
    const toNow = await mailValue('to')
    line(
      'contact',
      '"kirjuta Nadimile" with a saved contact: the address in To, the bar reads the name back, no model',
      r !== 'timeout' && r.ok && toBox?.fieldKind === 'email' && step.ask === undefined && toNow === 'nadim.naide@example.com' && after?.line === STRINGS.et.inpage.insertedContact('Nadim', 'nadim.naide@example.com') && after.line.startsWith('Saaja: Nadim'),
      `${describe(r)} to=${JSON.stringify(toNow)} line=${JSON.stringify(after?.line)} commands=${JSON.stringify(step.commands)}`,
    )
    mailSession = after?.session ?? step.session
    // "vale": the read-back was wrong; the field is cleared and the next utterance is spelled.
    r = await send({ kind: 'readBox' })
    const wrong = inpageStep(mailSession, 'vale', r !== 'timeout' && r.ok && r.box ? r.box : { present: false, text: '', armed: false })
    const [cleared] = wrong.commands
    r = cleared === undefined ? 'timeout' : await send(cleared)
    const wrongLine = r !== 'timeout' ? inpageResult(wrong.session, wrong.commands, r).line : ''
    const emptied = await mailValue('to')
    line('contact', '"vale" after the read-back: To cleared, "Kustutasin. Ütle tähthaaval."', r !== 'timeout' && r.ok && emptied === '' && wrongLine === 'Kustutasin. Ütle tähthaaval.' && wrong.session.spellNext === 'email', `${describe(r)} to=${JSON.stringify(emptied)} line=${JSON.stringify(wrongLine)}`)
    r = await send({ kind: 'readBox' })
    const spelled = inpageStep(wrong.session, 'n a d i m punkt naide ät example punkt com', r !== 'timeout' && r.ok && r.box ? r.box : { present: false, text: '', armed: false })
    const [spelledText] = spelled.commands
    r = spelledText === undefined ? 'timeout' : await send(spelledText)
    const spelledTo = await mailValue('to')
    line('contact', 'the next utterance spelled letter by letter: nadim.naide@example.com in To, no model', r !== 'timeout' && r.ok && spelled.ask === undefined && spelledTo === 'nadim.naide@example.com', `${describe(r)} to=${JSON.stringify(spelledTo)}`)
    await sw.evaluate(() => chrome.storage.local.remove('savedValues'))
  }
  await send({ kind: 'closeTab' })
  await sw.evaluate(() => chrome.storage.local.remove('mailHome'))
}
