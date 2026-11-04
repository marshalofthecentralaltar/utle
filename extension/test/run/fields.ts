// Fields and login: one-line fields of every kind (moved from extension/test/run.ts, round 13)
import { T, line, check, describe } from './harness.ts'
import type { Result, Shared } from './harness.ts'

export async function loginFields(s: Shared): Promise<void> {
  const { ctx, pageAt, send, timed } = s
  let { ms } = s
  let { value } = s
  let r: Result | 'timeout'
  // ---------- Round 5 (fields): a Smart-ID-like login, one-line fields of every kind ----------
  await send({ kind: 'goTo', url: `${T}/login.html` })
  const login = pageAt(`${T}/login.html`)
  if (!login) throw new Error('login page not found')
  const loginValue = async (id: string): Promise<string> => login.evaluate((i) => (document.getElementById(i) as HTMLInputElement).value, id)
  const loginFocus = async (): Promise<string> => login.evaluate(() => document.activeElement?.id ?? '')
  await login.click('#isikukood')
  r = await send({ kind: 'readBox' })
  line('readBox', 'login: Isikukood (inputmode numeric, label) is single, kind code, armed by the click', r !== 'timeout' && r.ok && r.box?.single === true && r.box.fieldKind === 'code' && r.box.armed === true && r.box.kind === 'field' && r.box.label === 'Isikukood', describe(r))
  r = await send({ kind: 'setText', text: '39002100001' })
  line('setText', 'login: the converted digits into the code field, read back', r !== 'timeout' && r.ok && (await loginValue('isikukood')) === '39002100001' && r.box?.text === '39002100001' && r.box.single === true, `${describe(r)} value=${JSON.stringify(await loginValue('isikukood'))}`)
  r = await send({ kind: 'setText', text: '39002100002' })
  check('setText: a one-line field is replaced whole, never appended to', r !== 'timeout' && r.ok && (await loginValue('isikukood')) === '39002100002', `value=${JSON.stringify(await loginValue('isikukood'))}`)
  r = await send({ kind: 'pressKey', key: 'Tab' })
  line('pressKey', 'login: Tab ("valmis") lands in the phone field and arms it', r !== 'timeout' && r.ok && (await loginFocus()) === 'phone' && r.box?.armed === true && r.box.fieldKind === 'tel', `${describe(r)} focused=${await loginFocus()}`)
  r = await send({ kind: 'setText', text: '+37251234567' })
  check('setText: a phone number into the tel field', r !== 'timeout' && r.ok && (await loginValue('phone')) === '+37251234567' && r.box?.fieldKind === 'tel' && r.box.single === true, describe(r))
  await login.click('#email')
  r = await send({ kind: 'readBox' })
  check('readBox: type=email is fieldKind email, label E-post', r !== 'timeout' && r.ok && r.box?.fieldKind === 'email' && r.box.single === true && r.box.label === 'E-post', describe(r))
  r = await send({ kind: 'setText', text: 'ralf.sepp@gmail.com' })
  check('setText: an address into the email field', r !== 'timeout' && r.ok && (await loginValue('email')) === 'ralf.sepp@gmail.com' && r.box?.text === 'ralf.sepp@gmail.com', describe(r))
  await login.click('#amount')
  r = await send({ kind: 'readBox' })
  check('readBox: inputmode decimal is fieldKind number', r !== 'timeout' && r.ok && r.box?.fieldKind === 'number' && r.box.single === true, describe(r))
  await login.click('#pin')
  r = await send({ kind: 'readBox' })
  check('readBox: type=password is fieldKind password', r !== 'timeout' && r.ok && r.box?.fieldKind === 'password' && r.box.single === true && r.box.label === 'PIN1', describe(r))
  r = await send({ kind: 'setText', text: '1234' })
  check('setText: digits into the PIN field', r !== 'timeout' && r.ok && (await loginValue('pin')) === '1234', describe(r))
  r = await send({ kind: 'pressKey', key: 'Enter' })
  const submits = await login.evaluate(() => (window as unknown as { submits: number }).submits)
  check('pressKey Enter ("kinnita") submits the form once', r !== 'timeout' && r.ok && submits === 1, `${describe(r)} submits=${submits}`)
  await login.click('#notes')
  r = await send({ kind: 'readBox' })
  check('readBox: the textarea is not single and has no fieldKind', r !== 'timeout' && r.ok && r.box?.armed === true && r.box.single === undefined && r.box.fieldKind === undefined && r.box.label === 'Märkused', describe(r))

  await send({ kind: 'goTo', url: `${T}/page-one.html` })
  r = await send({ kind: 'siteSearch', query: 'kassid' })
  line('siteSearch', 'page without a search field -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))
  // F3 (30.3): a search whose Enter navigates within the 600 ms wait (here after 100 ms) answers ok, not failed.
  await send({ kind: 'goTo', url: `${T}/search-nav.html` })
  ;[r, ms] = await timed({ kind: 'siteSearch', query: 'kassid' })
  {
    const landed = ctx.pages().some((p) => p.url() === `${T}/page-two.html?q=kassid`)
    line('siteSearch', 'search-navigates: Enter leaves the page, the answer is ok', r !== 'timeout' && r.ok && landed, `${describe(r)} (${ms} ms) landed=${landed}`)
  }
  r = await send({ kind: 'media', action: 'pause' })
  line('media', 'page without a video -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))
  r = await send({ kind: 'clearField' })
  line('clearField', 'nothing armed or focused -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))
  Object.assign(s, { ms, value })
}
