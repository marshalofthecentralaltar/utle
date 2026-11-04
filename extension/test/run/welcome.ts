// The first run: the welcome page, its steps, the demo box and the help page (moved from extension/test/run.ts, round 13)
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { ENROL_PHRASES } from '../../../src/core/enrolPhrases.ts'
import { STRINGS } from '../../../src/core/strings.ts'
import { initialInpage, inpageStep } from '../../../src/core/inpage.ts'
import type { BoxState } from '../../../src/browser/protocol.ts'
import { createUtleServer } from '../../../server/app.ts'
import { repoRoot, SERVE_TOKEN, line, check, waitUntil, describe } from './harness.ts'
import type { Result, Shared } from './harness.ts'

export async function firstRun(s: Shared): Promise<void> {
  const { ctx, send, sw, utle } = s
  let r: Result | 'timeout'
  // ---------- the first run (30.1, ONBOARD lane): the welcome page, its server step, the demo box, the dot, the menu ----------
  {
    const welcomeBase = await sw.evaluate(() => chrome.runtime.getURL('welcome.html'))
    const NOTHING = { present: false, text: '', armed: false }
    const fromWords = (words: string, box: BoxState = NOTHING): ReturnType<typeof inpageStep> => inpageStep(initialInpage('et'), words, box)
    const welcomePage = async (): Promise<Page | undefined> => {
      await waitUntil(async () => ctx.pages().some((p) => p.url().startsWith(welcomeBase)), 5000)
      return ctx.pages().find((p) => p.url().startsWith(welcomeBase))
    }
    const welcomeTabId = async (): Promise<number> => sw.evaluate(async (base) => (await chrome.tabs.query({})).find((t) => (t.url ?? '').startsWith(base))?.id ?? -1, welcomeBase)
    type StripM = { connection: string; connectionWord: string; micState: string }
    const stripOn = async (tabId: number): Promise<StripM | null> => sw.evaluate(async (id) => (await chrome.tabs.sendMessage(id, { type: 'utle-strip-measure' }).catch(() => null)) as StripM | null, tabId)

    // By voice: "ava juhend" from the real rules opens it in the window being driven.
    const open = fromWords('ava juhend').commands[0]
    r = await send(open)
    const page = await welcomePage()
    if (!page) throw new Error('the welcome page did not open')
    await page.waitForSelector('#stepReady', { timeout: 5000 })
    line('openSettings', '"ava juhend" -> welcome.html, seven cards', r !== 'timeout' && r.ok && JSON.stringify(open) === '{"kind":"openSettings","section":"welcome"}' && (await page.locator('section.step').count()) === 7, `${describe(r)} command=${JSON.stringify(open)}`)
    const cards = await page.evaluate(() => [...document.querySelectorAll('section.step .head .titles')].map((t) => [t.children[0]?.textContent ?? '', t.children[1]?.textContent ?? '']))
    // Round 10 (31.7): the voice first: after the microphone and the server, the phrases, the voice test and the choice.
    check('welcome: seven cards in order, the voice before the demo, Estonian with English under', JSON.stringify(cards) === JSON.stringify([['Mikrofon', 'Microphone'], ['Kõneserver', 'The speech server'], ['Õpeta mu hääl', 'Teach it my voice'], ['Proovi minu häält', 'Check my voice'], ['Kuula ainult mind', 'Listen only to me'], ['Proovi', 'Try it'], ['Valmis', 'Ready']]), JSON.stringify(cards))
    const tabId = await welcomeTabId()
    check('welcome: the strip is mounted on it once', (await page.evaluate(() => document.querySelectorAll('utle-strip').length)) === 1 && (await stripOn(tabId)) !== null)
    const micDone = await waitUntil(async () => (await page.getAttribute('#stepMic', 'data-done')) === 'true', 5000)
    check('welcome: step 1 ticks once the microphone is allowed', micDone, (await page.locator('#stepMicResult').textContent()) ?? '')

    // ---------- round 10 (31.7, VOICE lane): the voice first, step by step ----------
    // The offscreen document publishes what the server says (enrolPhrases, enrolProblem, enrolOutcome,
    // voiceTest) into the strip's state; here the state is set as the server would, and each card is read.
    {
      const W10 = STRINGS.et.welcome
      const S10 = STRINGS.et.strip
      const setState = async (patch: Record<string, unknown>): Promise<void> => {
        await sw.evaluate(async (p) => {
          const now = (await chrome.storage.session.get('stripState')).stripState as Record<string, unknown> | undefined
          await chrome.storage.session.set({ stripState: { ...now, ...p } })
        }, patch)
        await page.waitForTimeout(250)
      }
      const text = async (id: string): Promise<string> => (await page.locator(`#${id}`).textContent()) ?? ''
      const doneOf = async (id: string): Promise<string> => (await page.getAttribute(`#${id}`, 'data-done')) ?? ''
      const shot = async (id: string, name: string): Promise<void> => {
        await page.locator(`#${id}`).scrollIntoViewIfNeeded()
        await page.locator(`#${id}`).screenshot({ path: join(repoRoot, `docs/proof/r10-voice-${name}.png`) })
      }
      await shot('stepMic', '1-microphone')
      // The server's side is played through the state: the page's voice requests stop here, so the
      // offscreen document starts no real enrolment or test (it has no speech server in this suite).
      await page.evaluate(() => {
        const w = window as unknown as { __realSend?: typeof chrome.runtime.sendMessage }
        w.__realSend = chrome.runtime.sendMessage.bind(chrome.runtime)
        const drop = new Set(['utle-enrol-script', 'utle-enrol-finish', 'utle-voice-test'])
        chrome.runtime.sendMessage = ((message: { type?: string }, ...rest: unknown[]) => (drop.has(message?.type ?? '') ? Promise.resolve(undefined) : (w.__realSend as (...a: unknown[]) => Promise<unknown>)(message, ...rest))) as typeof chrome.runtime.sendMessage
      })
      // ---------- Round 11 (F1, 31.5 and 31.7): the first run cannot lock him out ----------
      {
        type Guard = { onlyOwner?: unknown; onlyOwnerWanted?: unknown }
        const guardNow = async (): Promise<Guard> => sw.evaluate(async () => (await chrome.storage.local.get(['onlyOwner', 'onlyOwnerWanted'])) as Guard)
        type StripG = { foreign?: string; line?: string; voiceReady?: string }
        const stripG = async (): Promise<StripG> => sw.evaluate(async () => ((await chrome.storage.session.get('stripState')).stripState ?? {}) as StripG)
        // As the offscreen document publishes: through the service worker's utle-state, so its readiness rule runs.
        const publishState = async (patch: Record<string, unknown>): Promise<void> => {
          await page.evaluate(async (pt) => {
            const w = window as unknown as { __realSend: (m: unknown) => Promise<unknown> }
            await w.__realSend({ type: 'utle-state', patch: pt }).catch(() => undefined)
          }, patch)
          await page.waitForTimeout(500)
        }
        // A fresh profile chooses "Lülita sisse" with no voice taught (enrolment skipped).
        await sw.evaluate(async () => chrome.storage.local.remove(['onlyOwner', 'onlyOwnerWanted']))
        await page.mouse.move(0, 0)
        await page.click('#guardOn')
        await page.waitForTimeout(400)
        const waiting = { result: await text('stepGuardResult'), stored: await guardNow() }
        check('welcome-guard: "Lülita sisse" with no voice keeps the wish (onlyOwnerWanted), onlyOwner stays false, the card says it waits', waiting.result === S10.guardWaiting && waiting.stored.onlyOwner === false && waiting.stored.onlyOwnerWanted === true, JSON.stringify(waiting))
        // The demo's state: only-my-voice stored on from before, no voice on the server. The offscreen
        // document's drop (foreignNotice of profile_missing) and the readiness, as the server sends them.
        await sw.evaluate(async () => chrome.storage.local.set({ onlyOwner: true }))
        await publishState({ foreign: S10.voiceNoProfile, line: S10.voiceNoProfileHow, voiceReady: 'no_profile' })
        await waitUntil(async () => (await guardNow()).onlyOwner === false, 3000)
        const locked = { strip: await stripG(), stored: await guardNow() }
        check(
          'welcome-guard: a profile_missing drop shows "Õpeta mulle enne oma hääl.", never the retrain line; no_profile turns onlyOwner off, the wish stays',
          locked.strip.foreign === 'Õpeta mulle enne oma hääl.' && locked.strip.foreign !== S10.foreignRetrain && locked.strip.line !== S10.foreignRetrain && locked.strip.line === S10.guardWaiting && locked.stored.onlyOwner === false && locked.stored.onlyOwnerWanted === true,
          JSON.stringify(locked),
        )
        // Once the voice is ready the wish is put in force.
        await publishState({ voiceReady: 'ready' })
        await waitUntil(async () => (await guardNow()).onlyOwner === true, 3000)
        const back = await guardNow()
        check('welcome-guard: readiness ready puts the wish in force (onlyOwner true)', back.onlyOwner === true && back.onlyOwnerWanted === true, JSON.stringify(back))
        await sw.evaluate(async () => chrome.storage.local.remove(['onlyOwner', 'onlyOwnerWanted']))
        await setState({ voiceReady: '', foreign: '', line: '' })
      }
      await page.mouse.move(0, 0)
      await page.click('#voiceStart')
      await page.waitForTimeout(400)
      await setState({ enrolPhrases: 0, enrolProblem: '' })
      const first = { step: await text('voiceStep'), phrase: await text('voicePhrase') }
      check('welcome-voice: "Alusta lugemist" shows phrase 1 / 12', first.step === 'Lause 1 / 12' && first.phrase === ENROL_PHRASES[0], JSON.stringify(first))
      await setState({ enrolPhrases: 2, enrolProblem: 'too_quiet' })
      const refused = { phrase: await text('voicePhrase'), feedback: await text('voiceFeedback') }
      check('welcome-voice: a phrase refused as too quiet stays, with the reason and "loe see uuesti"', refused.phrase === ENROL_PHRASES[2] && refused.feedback === S10.phraseProblem.too_quiet, JSON.stringify(refused))
      await shot('stepVoice', '2-phrases')
      await setState({ enrolPhrases: -1, enrolProblem: '', enrolOutcome: 'held_out_failed', line: S10.enrolFailedWhy.held_out_failed })
      const failed = { done: await doneOf('stepVoice'), result: await text('stepVoiceResult') }
      check('welcome-voice: a candidate that fails the held-out check does not tick; the old voice is kept', failed.done === 'false' && failed.result.includes('Senine hääl jäi alles'), JSON.stringify(failed))
      await page.mouse.move(0, 0)
      await page.click('#voiceStart')
      await page.waitForTimeout(400)
      await setState({ enrolPhrases: 11, enrolProblem: '' })
      await setState({ enrolPhrases: -1, enrolOutcome: 'ok', line: S10.enrolVerified(10, 2) })
      const learnt = { done: await doneOf('stepVoice'), result: await text('stepVoiceResult') }
      check('welcome-voice: a verified enrolment ticks: "õpitud 10 lausest ja kontrollitud 2 uuel lausel"', learnt.done === 'true' && learnt.result === S10.enrolVerified(10, 2), JSON.stringify(learnt))
      await shot('stepVoice', '3-voice-learnt')
      await page.mouse.move(0, 0)
      await page.click('#guardOn')
      await page.waitForTimeout(300)
      const early = { result: await text('stepGuardResult'), stored: await sw.evaluate(async () => (await chrome.storage.local.get('onlyOwner')).onlyOwner) }
      // Round 11 (F1): before the voice test the wish is kept and the mode waits (it no longer refuses).
      check('welcome-guard: "Lülita sisse" before the voice test waits: onlyOwner stays off', early.result === S10.guardWaiting && early.stored !== true, JSON.stringify(early))
      const tests = (await sw.evaluate(async () => ((await chrome.storage.session.get('stripState')).stripState as { voiceTests?: number } | undefined)?.voiceTests ?? 0)) as number
      await page.mouse.move(0, 0)
      await page.click('#checkStart')
      await page.waitForTimeout(300)
      await setState({ voiceTest: 'too_short', voiceTests: tests + 1 })
      const short = { done: await doneOf('stepCheck'), result: await text('stepCheckResult') }
      check('welcome-check: "Proovi minu häält" too short says so and does not tick', short.done === 'false' && short.result === S10.voiceTest.too_short, JSON.stringify(short))
      await setState({ voiceTest: 'recognised', voiceTests: tests + 2 })
      const known = { done: await doneOf('stepCheck'), result: await text('stepCheckResult') }
      check('welcome-check: recognised ticks "Tundsin su ära."', known.done === 'true' && known.result === S10.voiceTest.recognised, JSON.stringify(known))
      await shot('stepCheck', '4-check')
      await page.mouse.move(0, 0)
      await page.click('#guardOn')
      await page.waitForTimeout(400)
      const on = { result: await text('stepGuardResult'), done: await doneOf('stepGuard'), stored: await sw.evaluate(async () => (await chrome.storage.local.get('onlyOwner')).onlyOwner) }
      check('welcome-guard: after the test knew him, "Lülita sisse" stores onlyOwner and says so', on.result === W10.guardOnDone && on.done === 'true' && on.stored === true, JSON.stringify(on))
      await shot('stepGuard', '5-guard')
      // The rest of the suite runs with every voice, as before; the enrolment "Alusta lugemist" really started is ended.
      await sw.evaluate(async () => chrome.storage.local.remove('onlyOwner'))
      await page.evaluate(() => {
        const w = window as unknown as { __realSend?: typeof chrome.runtime.sendMessage }
        if (w.__realSend) chrome.runtime.sendMessage = w.__realSend
      })
      const relearn = fromWords('õpi mu hääl uuesti').commands[0]
      check('welcome-voice: "õpi mu hääl uuesti" is the voice card of the welcome page', JSON.stringify(relearn) === '{"kind":"openSettings","section":"voice"}', JSON.stringify(relearn))
      await page.evaluate(() => window.scrollTo(0, 0))
    }
    // Every head and button is a dwell target: 1 s on "Kirjuta siia" focuses the demo box.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.mouse.move(0, 0)
    await page.locator('#demoArm').hover()
    const filling = await page.evaluate(() => document.getElementById('demoArm')?.classList.contains('dwelling') === true)
    await page.waitForTimeout(1300)
    check('welcome: a 1 s dwell on a button fires it (amber fill, then the action)', filling && (await page.evaluate(() => document.activeElement?.id === 'demo')))
    await page.mouse.move(0, 0)
    // "näita numbreid" numbers what is on screen: page commands reach this extension page as on the new-tab page.
    r = await send(fromWords('näita numbreid').commands[0])
    const labels = r !== 'timeout' && r.ok ? (r.hints ?? 0) : 0
    line('showHints', 'on welcome.html numbers its cards and buttons', labels >= 4, describe(r))
    await send({ kind: 'hideHints' })

    // Step 2 against a server of its own: 401 then 200.
    const WPORT = 5198
    const wserver = createUtleServer({ root: repoRoot, asr: false, env: { ...process.env, UTLE_TOKEN: `ralf:${SERVE_TOKEN}`, UTLE_DATA_DIR: mkdtempSync(join(tmpdir(), 'utle-profiles-')) } })
    await new Promise<void>((ok) => wserver.listen(WPORT, ok))
    try {
      const result = async (): Promise<string> => (await page.locator('#stepServerResult').textContent()) ?? ''
      await page.mouse.move(0, 0)
      await page.click('#serverHosted')
      const fieldsShown = await page.evaluate(() => document.getElementById('serverFields')?.hidden === false)
      const testWith = async (secret: string): Promise<string> => {
        await page.fill('#asrUrl', `ws://localhost:${WPORT}/api/asr`)
        await page.fill('#serverToken', secret)
        await page.evaluate(() => {
          const el = document.getElementById('stepServerResult')
          if (el) el.textContent = ''
        })
        await page.mouse.move(0, 0)
        await page.click('#serverTest')
        await waitUntil(async () => !['', 'Proovin…'].includes(await result()), 5000)
        return result()
      }
      // The dot starts from what the worker last knew; set it to connecting to see all three.
      await sw.evaluate(async () => {
        const now = (await chrome.storage.session.get('stripState')).stripState as Record<string, unknown> | undefined
        await chrome.storage.session.set({ stripState: { ...now, connection: 'connecting' } })
      })
      await page.waitForTimeout(300)
      const amber = await stripOn(tabId)
      const wrong = await testWith('vale')
      await page.waitForTimeout(400)
      const red = await stripOn(tabId)
      check('welcome-server: "Teises arvutis" shows the fields; a wrong token reads "Vale võti."', fieldsShown && wrong === 'Vale võti.' && (await page.getAttribute('#stepServer', 'data-done')) === 'false', JSON.stringify(wrong))
      const right = await testWith(SERVE_TOKEN)
      await page.waitForTimeout(400)
      const green = await stripOn(tabId)
      const okClass = await page.evaluate(() => document.getElementById('stepServerResult')?.classList.contains('ok') === true)
      check('welcome-server: the right token reads "Ühendus töötab" and the profile line, green; the card ticks', right.startsWith('Ühendus töötab') && right.endsWith('Profiil: ralf, hääl õpetamata.') && okClass && (await page.getAttribute('#stepServer', 'data-done')) === 'true', JSON.stringify(right))
      check('connection dot: data-connection connecting / down / connected, with the Estonian word', amber?.connection === 'connecting' && amber.connectionWord === 'Ühendan' && red?.connection === 'down' && red.connectionWord === 'Server ei vasta' && green?.connection === 'connected' && green.connectionWord === 'Ühendatud', JSON.stringify([amber, red, green]))
      // Tall enough that the card sits whole above the strip along the bottom.
      await page.setViewportSize({ width: 1280, height: 1500 })
      await page.locator('#stepServer').evaluate((el) => el.scrollIntoView({ block: 'start' }))
      await page.waitForTimeout(200)
      await page.locator('#stepServer').screenshot({ path: join(repoRoot, 'docs/proof/r9-welcome-server.png') })
      // The dot, with its word shown while the pointer is on the microphone (moved off before the 1 s dwell).
      const m = (await sw.evaluate(async (id) => chrome.tabs.sendMessage(id, { type: 'utle-strip-measure' }), tabId)) as { mic: { left: number; top: number; width: number; height: number } }
      await page.mouse.move(m.mic.left + m.mic.width / 2, m.mic.top + m.mic.height / 2)
      await page.waitForTimeout(400)
      await page.screenshot({ path: join(repoRoot, 'docs/proof/r9-strip-connection.png'), clip: { x: 0, y: Math.max(0, m.mic.top - 40), width: 900, height: m.mic.height + 56 } })
      await page.mouse.move(640, 100)
      await page.waitForTimeout(200)
      // "Samas arvutis" clears the address and the token.
      await page.click('#serverLocal')
      await page.waitForTimeout(500)
      const cleared = await sw.evaluate(() => chrome.storage.local.get(['asrUrl', 'serverToken']))
      check('welcome-server: "Samas arvutis" clears the address and the token, the fields hide', cleared.asrUrl === undefined && cleared.serverToken === undefined && (await page.inputValue('#asrUrl')) === '' && (await page.evaluate(() => document.getElementById('serverFields')?.hidden === true)), JSON.stringify(cleared))
    } finally {
      wserver.close()
    }

    // Step 3: "tere" as the engine acts on a final: the real rules with the box the page reports, through the bridge.
    await page.mouse.move(0, 0)
    await page.click('#demoArm')
    const read = await send({ kind: 'readBox' })
    const box = read !== 'timeout' && read.ok && read.box ? (read.box as BoxState) : NOTHING
    const step = fromWords('tere', box)
    let typed = true
    for (const command of step.commands) {
      const answer = await send(command)
      typed &&= answer !== 'timeout' && answer.ok
    }
    const demoText = await page.inputValue('#demo')
    const ticked = await waitUntil(async () => (await page.getAttribute('#stepTry', 'data-done')) === 'true', 4000)
    const works = (await page.locator('#stepTryResult').textContent()) ?? ''
    line('setText', 'welcome: "tere" into the armed demo box, card ticks', box.armed && typed && demoText.trim().toLowerCase().replace(/[^\p{L}]/gu, '') === 'tere' && ticked && works === 'Töötab.', `box=${JSON.stringify(box)} commands=${JSON.stringify(step.commands)} demo=${JSON.stringify(demoText)} result=${JSON.stringify(works)}`)
    // The whole page in one viewport, so the strip is at the bottom where it belongs (fullPage would draw it mid-page).
    const tall = await page.evaluate(() => document.documentElement.scrollHeight)
    await page.setViewportSize({ width: 1280, height: Math.min(tall, 4000) })
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(repoRoot, 'docs/proof/r9-welcome.png') })
    // Round 10 (31.7): the last card says how the voice is set.
    const readyLine = (await page.locator('#stepReadyResult').textContent()) ?? ''
    check('welcome-ready: the last card says only-owner is on after he chose it', readyLine.endsWith(STRINGS.et.welcome.guardOnDone), JSON.stringify(readyLine))
    await page.locator('#stepReady').screenshot({ path: join(repoRoot, 'docs/proof/r10-voice-6-ready.png') })
    await page.setViewportSize({ width: 1280, height: 800 })

    // The toolbar menu's handler: Alustamine, Seaded, Abi.
    const callMenu = async (id: string): Promise<void> => sw.evaluate(async (item) => (globalThis as unknown as { __utleMenu: (i: string) => Promise<void> }).__utleMenu(item), id)
    const tabsNow = async (): Promise<string[]> => sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.pendingUrl ?? t.url ?? ''))
    await callMenu('utle-welcome')
    const welcomeTabs = (await tabsNow()).filter((u) => u.startsWith(welcomeBase)).length
    const activeIsWelcome = await sw.evaluate(async (id) => (await chrome.tabs.get(id)).active, tabId)
    await callMenu('utle-options')
    const optionsBase = await sw.evaluate(() => chrome.runtime.getURL('options.html'))
    const optionsOpen = await waitUntil(async () => (await tabsNow()).some((u) => u.startsWith(optionsBase)), 3000)
    const helpBase = await sw.evaluate(() => chrome.runtime.getURL('help.html'))
    await callMenu('utle-help')
    const helpOpen = await waitUntil(async () => (await tabsNow()).some((u) => u.startsWith(helpBase) || u.startsWith('https://github.com/marshalofthecentralaltar/utle')), 3000)
    check('menu: Alustamine fronts the open welcome tab, Seaded opens settings, Abi opens help', welcomeTabs === 1 && activeIsWelcome && optionsOpen && helpOpen, JSON.stringify(await tabsNow()))
    await sw.evaluate(async (bases) => {
      for (const t of await chrome.tabs.query({})) {
        const u = t.pendingUrl ?? t.url ?? ''
        if (t.id !== undefined && bases.some((b) => u.startsWith(b))) await chrome.tabs.remove(t.id)
      }
    }, [welcomeBase, optionsBase, helpBase, 'https://github.com/'])
    await utle.waitForTimeout(300)
  }
}
