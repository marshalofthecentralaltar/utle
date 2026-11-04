// The settings page: Minu andmed, the Server section, scripted enrolment (moved from extension/test/run.ts, round 13)
import { mkdir } from 'node:fs/promises'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { ENROL_PHRASES } from '../../../src/core/enrolPhrases.ts'
import { initialInpage, inpageStep } from '../../../src/core/inpage.ts'
import { createUtleServer } from '../../../server/app.ts'
import { here, extensionDir, repoRoot, SERVE_PORT, SERVE_TOKEN, line, check, reachable, waitUntil, describe } from './harness.ts'
import type { Result, Shared } from './harness.ts'

export async function minuAndmed(s: Shared): Promise<void> {
  const { ctx, send, sw, utle } = s
  let { items } = s
  let r: Result | 'timeout'
  // ---------- Minu andmed (round 6, 26.4 to 26.6): voice opens the page, the entry flow saves a value ----------
  {
    const NOTHING = { present: false, text: '', armed: false }
    // The commands come from the real rules, as the engine would get them from his words.
    const fromWords = (words: string): unknown => inpageStep(initialInpage('et'), words, NOTHING).commands[0]
    const optionsBase = await sw.evaluate(() => chrome.runtime.getURL('options.html'))
    const optionsPage = async (): Promise<Page | undefined> => {
      await waitUntil(async () => ctx.pages().some((p) => p.url().startsWith(optionsBase)), 5000)
      return ctx.pages().find((p) => p.url().startsWith(optionsBase))
    }
    const openCommand = fromWords('ava minu andmed')
    r = await send(openCommand)
    let options = await optionsPage()
    await options?.waitForSelector('#andmed .saved-list', { timeout: 5000 }).catch(() => undefined)
    const sectionShown = (await options?.evaluate(() => {
      const section = document.getElementById('andmed')
      const panel = document.getElementById('entry')
      return section !== null && section.getBoundingClientRect().height > 0 && panel?.hidden === true && document.getElementById('andmedTitle')?.textContent === 'Minu andmed'
    })) === true
    line('openSettings', '"ava minu andmed" -> options.html#andmed, section shown', r !== 'timeout' && r.ok && JSON.stringify(openCommand) === '{"kind":"openSettings","section":"andmed"}' && options?.url() === `${optionsBase}#andmed` && sectionShown, `${describe(r)} command=${JSON.stringify(openCommand)} url=${options?.url() ?? '(none)'}`)

    const addCommand = fromWords('lisa uus e-post')
    r = await send(addCommand)
    options = await optionsPage()
    const flowStarted = await waitUntil(async () => (await options?.evaluate(() => document.getElementById('entry')?.hidden === false && (document.getElementById('entryKind')?.textContent ?? '').startsWith('e-post'))) === true, 5000)
    const entryOn = await waitUntil(async () => (await sw.evaluate(async () => (await chrome.storage.session.get('savedEntryOn')).savedEntryOn === true)) === true, 3000)
    const tabCount = await sw.evaluate(async (base) => (await chrome.tabs.query({})).filter((t) => (t.url ?? '').startsWith(base)).length, optionsBase)
    line('openSettings', '"lisa uus e-post" -> the same page, the flow starts with kind email', r !== 'timeout' && r.ok && JSON.stringify(addCommand) === '{"kind":"openSettings","section":"andmed","add":"email"}' && flowStarted && entryOn && tabCount === 1, `${describe(r)} command=${JSON.stringify(addCommand)} flow=${flowStarted} entryOn=${entryOn} optionsTabs=${tabCount}`)

    // He spells it letter by letter; the engine sends each utterance as savedEntry while the flow runs.
    let walked = true
    for (const u of ['r', 'a', 'ell', 'f', 'punkt', 'tee', 'a', 'emm', 'm', 'gmail']) {
      r = await send({ kind: 'savedEntry', utterance: u })
      walked &&= r !== 'timeout' && r.ok
    }
    const chips = (await options?.evaluate(() => ({
      letters: [...document.querySelectorAll('#entryChips .chip:not(.suffix)')].map((c) => c.textContent ?? '').join(''),
      suffix: document.querySelector('#entryChips .chip.suffix')?.textContent ?? '',
    }))) ?? { letters: '', suffix: '' }
    line('savedEntry', 'spelled "r a ell f punkt tee a emm m", "gmail": chips', walked && chips.letters === 'ralf.tamm' && chips.suffix === '@gmail.com', JSON.stringify(chips))
    await mkdir(join(extensionDir, 'test/out'), { recursive: true })
    if (options) {
      await options.setViewportSize({ width: 1280, height: 1100 })
      await options.evaluate(() => document.getElementById('andmed')?.scrollIntoView({ block: 'start' }))
      await options.screenshot({ path: join(extensionDir, 'test/out/andmed.png') })
    }
    r = await send({ kind: 'savedEntry', utterance: 'valmis' })
    await waitUntil(async () => (await sw.evaluate(async () => ((await chrome.storage.local.get('savedValues')).savedValues as unknown[] | undefined)?.length ?? 0)) === 1, 3000)
    const stored = await sw.evaluate(async () => (await chrome.storage.local.get('savedValues')).savedValues as { name: string; value: string; kind: string }[] | undefined)
    const listed = await waitUntil(async () => (await options?.evaluate(() => [...document.querySelectorAll('.saved-say')].map((e) => e.textContent ?? '').includes('Ütle: minu e-post, mu meil'))) === true, 3000)
    const entryOff = await waitUntil(async () => (await sw.evaluate(async () => (await chrome.storage.session.get('savedEntryOn')).savedEntryOn === false)) === true, 3000)
    line('savedEntry', '"valmis" saves ralf.tamm@gmail.com as "minu e-post", listed with what to say', r !== 'timeout' && r.ok && stored?.length === 1 && stored[0]?.value === 'ralf.tamm@gmail.com' && stored[0].name === 'minu e-post' && stored[0].kind === 'email' && listed && entryOff, `${describe(r)} stored=${JSON.stringify(stored)} listed=${listed} entryOff=${entryOff}`)
    if (options) {
      // A second value by Tom's keyboard form, so the list shows two items with their "Ütle:" lines.
      await options.fill('#savedName', 'minu telefon')
      await options.selectOption('#savedKind', 'tel')
      await options.fill('#savedValue', '+37251234567')
      await options.click('#savedSave')
      await waitUntil(async () => (await options?.evaluate(() => document.querySelectorAll('.saved-item').length)) === 2, 3000)
      await options.evaluate(() => document.getElementById('andmed')?.scrollIntoView({ block: 'start' }))
      await options.screenshot({ path: join(extensionDir, 'test/out/andmed-saved.png') })
    }
    const two = await sw.evaluate(async () => ((await chrome.storage.local.get('savedValues')).savedValues as unknown[] | undefined)?.length ?? 0)
    check('Minu andmed: the keyboard form saves a second item', two === 2, `items=${two}`)

    // Away from the options page, savedEntry has nowhere to go: the engine ends entry mode on this answer.
    await sw.evaluate(async (base) => {
      for (const t of await chrome.tabs.query({})) if (t.id !== undefined && (t.url ?? '').startsWith(base)) await chrome.tabs.remove(t.id)
    }, optionsBase)
    await utle.waitForTimeout(300)
    r = await send({ kind: 'savedEntry', utterance: 'r' })
    line('savedEntry', 'with the options page closed -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))
  }
  Object.assign(s, { items })
}

export async function serverSettings(s: Shared): Promise<void> {
  const { ctx, sw } = s
  // ---------- the settings page's Server section (round 6, HOST lane, 27.3) ----------
  // Against `npm run serve` on 5197 when it is running; otherwise the same server (server/app.ts) is started here.
  const external = await reachable(`http://localhost:${SERVE_PORT}/healthz`)
  // Round 7 (27.6): the token is named, so the result names its profile; the profiles' folder is a fresh one.
  const hosted = external ? null : createUtleServer({ root: repoRoot, asr: false, env: { ...process.env, UTLE_TOKEN: `ralf:${SERVE_TOKEN}`, UTLE_DATA_DIR: mkdtempSync(join(tmpdir(), 'utle-profiles-')) } })
  if (hosted) await new Promise<void>((ok) => hosted.listen(SERVE_PORT, ok))
  try {
    const extensionId = new URL(sw.url()).host
    const options = await ctx.newPage()
    await options.goto(`chrome-extension://${extensionId}/options.html`)
    const section = options.locator('#server')
    await section.waitFor()
    const fieldsThere = (await options.locator('#server #asrUrl').count()) === 1 && (await options.locator('#server #serverToken').getAttribute('type')) === 'password'
    check('settings: Server section with the address, a password token field and the test button', fieldsThere && (await options.locator('#serverTest').count()) === 1)
    // A dwell reaches the field: resting the pointer on it for over a second focuses it.
    await options.locator('#asrUrl').hover()
    await options.waitForTimeout(1300)
    check('settings: a dwell on the address field focuses it', await options.evaluate(() => document.activeElement?.id === 'asrUrl'))
    const result = async (): Promise<string> => (await options.locator('#serverResult').textContent()) ?? ''
    const testWith = async (token: string): Promise<string> => {
      await options.fill('#asrUrl', `ws://localhost:${SERVE_PORT}/api/asr`)
      await options.fill('#serverToken', token)
      await options.evaluate(() => {
        const el = document.getElementById('serverResult')
        if (el) el.textContent = ''
      })
      // One click per hover acts (the dwell rule): the pointer leaves the button between tests, as a hand would.
      await options.mouse.move(0, 0)
      await options.click('#serverTest')
      await waitUntil(async () => !['', 'Proovin…'].includes(await result()), 5000)
      return result()
    }
    const wrong = await testWith('vale')
    check('settings: a wrong token reads "Vale võti"', wrong.startsWith('Vale võti'), JSON.stringify(wrong))
    const right = await testWith(SERVE_TOKEN)
    check(`settings: the right token reads "Ühendus töötab" (${external ? 'npm run serve' : 'in-process server'})`, right.startsWith('Ühendus töötab'), JSON.stringify(right))
    check('settings: the result names the token profile and whether its voice is learnt (round 7)', external ? /Profiil: \S+, hääl õpeta(tud|mata)\./.test(right) : right.endsWith('Profiil: ralf, hääl õpetamata.'), JSON.stringify(right))
    const saved = await sw.evaluate(() => chrome.storage.local.get(['asrUrl', 'serverToken']))
    check('settings: the address and the token are stored', saved.asrUrl === `ws://localhost:${SERVE_PORT}/api/asr` && saved.serverToken === SERVE_TOKEN, JSON.stringify({ asrUrl: saved.asrUrl, token: saved.serverToken === SERVE_TOKEN ? '(right)' : '(other)' }))
    await mkdir(join(here, 'out'), { recursive: true })
    // Centred, so the strip along the bottom of the window does not cover the result line.
    await section.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await section.screenshot({ path: join(here, 'out/server-settings.png') })
    await options.fill('#asrUrl', 'ws://localhost:6/api/asr')
    await options.evaluate(() => {
        const el = document.getElementById('serverResult')
        if (el) el.textContent = ''
      })
      // One click per hover acts (the dwell rule): the pointer leaves the button between tests, as a hand would.
      await options.mouse.move(0, 0)
      await options.click('#serverTest')
    await waitUntil(async () => !['', 'Proovin…'].includes(await result()), 6000)
    const down = await result()
    check('settings: no server reads "Ei saa ühendust"', down.startsWith('Ei saa ühendust'), JSON.stringify(down))
    await sw.evaluate(() => chrome.storage.local.remove(['asrUrl', 'serverToken']))
    await options.close()
  } finally {
    hosted?.close()
  }
}

export async function scriptedEnrolment(s: Shared): Promise<void> {
  const { ctx, sw } = s
  // ---------- scripted enrolment on the settings page (round 7, SPEECH lane, 24.2) ----------
  {
    const extensionId = new URL(sw.url()).host
    const options = await ctx.newPage()
    await options.goto(`chrome-extension://${extensionId}/options.html`)
    const start = options.locator('#teachScript')
    await start.waitFor()
    check('settings: Minu hääl has the scripted button and the free-speech fallback', (await options.locator('#teachFree').count()) === 1)
    await options.mouse.move(0, 0)
    await start.click()
    const panel = options.locator('#script')
    await panel.waitFor({ state: 'visible', timeout: 3000 })
    const step = (await options.locator('#scriptStep').textContent()) ?? ''
    const phrase = (await options.locator('#scriptPhrase').textContent()) ?? ''
    check('settings: scripted enrolment shows the first phrase and "1 / 12"', step === `1 / ${ENROL_PHRASES.length}` && ENROL_PHRASES.length === 12 && phrase === ENROL_PHRASES[0], JSON.stringify({ step, phrase }))
    await mkdir(join(here, 'out'), { recursive: true })
    const voice = options.locator('#onlyOwner')
    await voice.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await voice.screenshot({ path: join(here, 'out/enrol.png') })
    await options.mouse.move(0, 0)
    await options.click('#scriptFinish')
    await options.close()
  }
}
