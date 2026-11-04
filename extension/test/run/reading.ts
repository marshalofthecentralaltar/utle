// Reading aloud (moved from extension/test/run.ts, round 13)
import { mkdir } from 'node:fs/promises'
import { copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { initialInpage, inpageStep } from '../../../src/core/inpage.ts'
import { PHRASE_GROUPS, phraseSentence } from '../../../src/core/phrases.ts'
import { readingText } from '../../../src/core/reading.ts'
import { here, repoRoot, T, line, check, waitUntil, describe } from './harness.ts'
import type { Result, Shared } from './harness.ts'

export async function readingAloud(s: Shared): Promise<void> {
  const { ctx, pageAt, send, sw, utle } = s
  let r: Result | 'timeout'
  // ---------- reading aloud (29.5) ----------
  // The suite's Chromium has no Estonian voice, so a fake speechSynthesis (one et-EE voice, onstart
  // and onend 50 ms apart) is put into the offscreen document over the DevTools protocol: Playwright
  // lists no offscreen page. The commands go through the same bridge `send` as every case above; the
  // suite has no spoken-utterance path.
  {
    type StripNow = { reading?: boolean; micMuted?: boolean; line?: string }
    const stripNow = async (): Promise<StripNow> => sw.evaluate(async () => ((await chrome.storage.session.get('stripState')).stripState ?? {}) as StripNow)
    // A stop with no reading makes sure the offscreen document exists (and is the one the next read uses).
    await send({ kind: 'read', what: 'stop' })
    const cdp = await ctx.newCDPSession(utle)
    const { targetInfos } = await cdp.send('Target.getTargets')
    const offscreenTarget = targetInfos.find((t) => t.url.includes('/offscreen.html'))
    check('read: the offscreen document is reachable over the DevTools protocol', offscreenTarget !== undefined, JSON.stringify(targetInfos.map((t) => `${t.type} ${t.url}`)))
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: offscreenTarget?.targetId ?? '', flatten: false })
    let nextId = 0
    const inOffscreen = (expression: string): Promise<unknown> =>
      new Promise((resolve) => {
        nextId += 1
        const id = nextId
        const onMessage = (event: { message: string }): void => {
          const reply = JSON.parse(event.message) as { id?: number; result?: { result?: { value?: unknown } } }
          if (reply.id !== id) return
          cdp.off('Target.receivedMessageFromTarget', onMessage)
          resolve(reply.result?.result?.value)
        }
        cdp.on('Target.receivedMessageFromTarget', onMessage)
        void cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }) })
      })
    const installed = await inOffscreen(`(() => {
      const log = { spoken: [], cancels: 0, endMs: 50 }
      let current = null
      const fake = {
        speaking: false, pending: false, paused: false,
        getVoices: () => [{ name: 'Fake Anu', lang: 'et-EE', localService: false, default: false, voiceURI: 'fake-anu' }],
        speak(u) {
          current = u
          log.spoken.push(u.text)
          setTimeout(() => {
            if (current !== u) return
            if (u.onstart) u.onstart(new Event('start'))
            setTimeout(() => {
              if (current !== u) return
              current = null
              if (u.onend) u.onend(new Event('end'))
            }, log.endMs)
          }, 50)
        },
        cancel() { log.cancels += 1; current = null },
      }
      Object.defineProperty(globalThis, 'speechSynthesis', { value: fake, configurable: true })
      globalThis.__fakeSpeech = log
      return speechSynthesis.getVoices()[0].lang
    })()`)
    check('read: a fake speechSynthesis with one et-EE voice is in the offscreen document', installed === 'et-EE', JSON.stringify(installed))

    await send({ kind: 'goTo', url: `${T}/news.html` })
    const news = pageAt(`${T}/news.html`)
    if (!news) throw new Error('news page not found')
    const norm = (s: string): string => s.replace(/\s+/g, ' ').trim()
    const expected = norm(await news.evaluate(() => ['h1', '#p1', '#p2', '#p3'].map((s) => (document.querySelector(s) as HTMLElement | null)?.innerText ?? '').join(' ')))

    // 1. The whole article, read to the end.
    const seen = { reading: false, mutedWhileReading: false, line: '' }
    r = await send({ kind: 'read', what: 'page' })
    const readResult = r
    const ended = await waitUntil(async () => {
      const s = await stripNow()
      if (s.reading === true) seen.reading = true
      if (s.reading === true && s.micMuted === true) seen.mutedWhileReading = true
      if (s.reading === true && s.line !== undefined) seen.line = s.line
      return seen.reading && s.reading === false && s.micMuted !== true
    }, 15_000)
    const spoken = ((await inOffscreen('globalThis.__fakeSpeech.spoken')) ?? []) as string[]
    const said = norm(spoken.join(' '))
    const markers = ['Nõustun', 'Loetuimad', 'Kontakt', 'Menüü', 'Tsitaat', 'Maasikas']
    const leaked = markers.filter((m) => said.includes(m))
    line(
      'read',
      'loe ette on news.html: headline + 3 paragraphs only',
      readResult !== 'timeout' && readResult.ok && ended && said === expected && leaked.length === 0,
      `${describe(readResult)} sentences=${spoken.length} first 60: ${JSON.stringify(said.slice(0, 60))} equals headline+paragraphs=${said === expected} markers ${markers.join('/')} absent=${leaked.length === 0}${leaked.length > 0 ? ` (found ${leaked.join(',')})` : ''}`,
    )
    check('read: the strip state showed reading: true and the amber line "Loen ette…" while reading', seen.reading && seen.line === 'Loen ette…', JSON.stringify(seen))
    check('read: the microphone stays live while an article is read (micMuted false throughout)', seen.reading && !seen.mutedWhileReading && ended, JSON.stringify(seen))

    // 2. A slow voice: read again, screenshot while reading, then "stopp" as the command.
    await inOffscreen('globalThis.__fakeSpeech.endMs = 4000')
    const before = ((await inOffscreen('globalThis.__fakeSpeech.cancels')) ?? 0) as number
    const spokenBefore = spoken.length
    await send({ kind: 'read', what: 'page' })
    const reading = await waitUntil(async () => (await stripNow()).reading === true, 5000)
    await news.waitForTimeout(400)
    await mkdir(join(here, 'out'), { recursive: true })
    await news.screenshot({ path: join(here, 'out/read.png') })
    await copyFile(join(here, 'out/read.png'), join(repoRoot, 'docs/proof/r8-read.png'))
    const t0 = performance.now()
    r = await send({ kind: 'read', what: 'stop' })
    const answered = performance.now() - t0
    const cancels = ((await inOffscreen('globalThis.__fakeSpeech.cancels')) ?? 0) as number
    await news.waitForTimeout(300)
    const afterStop = await stripNow()
    const stoppedSpoken = (((await inOffscreen('globalThis.__fakeSpeech.spoken')) ?? []) as string[]).length
    line(
      'read',
      '"stopp" (read stop) cancels within 300 ms',
      reading && r !== 'timeout' && r.ok && cancels > before && answered <= 300 && afterStop.reading === false && afterStop.micMuted === false,
      `cancel() called, the stop answered in ${Math.round(answered)} ms (performance.now() difference, an upper bound); 300 ms later reading=${afterStop.reading} micMuted=${afterStop.micMuted} line=${JSON.stringify(afterStop.line)}`,
    )

    // 3. "loe edasi" goes on from the next sentence.
    await inOffscreen('globalThis.__fakeSpeech.endMs = 50')
    r = await send({ kind: 'read', what: 'continue' })
    await waitUntil(async () => (await stripNow()).reading === false, 15_000)
    const continued = ((await inOffscreen('globalThis.__fakeSpeech.spoken')) ?? []) as string[]
    check('read: continue after the stop starts at the next sentence and reads to the end', r !== 'timeout' && r.ok && continued[stoppedSpoken] === spoken[stoppedSpoken - spokenBefore] && continued.length === spokenBefore + spoken.length, `next=${JSON.stringify(continued[stoppedSpoken]?.slice(0, 40))} total=${continued.length}`)
    r = await send({ kind: 'read', what: 'continue' })
    check('read: continue after the end fails not_found ("Lugemine on lõppenud.")', r !== 'timeout' && !r.ok && r.code === 'not_found' && (await stripNow()).line === 'Lugemine on lõppenud.', describe(r))

    // 4. "Loe riba ette" on: a bar line is spoken, and the microphone is muted only while it speaks.
    await sw.evaluate(() => chrome.storage.local.set({ readBar: true }))
    await news.waitForTimeout(300)
    await inOffscreen('globalThis.__fakeSpeech.endMs = 1500')
    await send({ kind: 'read', what: 'continue' })
    const barMuted = await waitUntil(async () => (await stripNow()).micMuted === true, 3000)
    const barSpoken = (((await inOffscreen('globalThis.__fakeSpeech.spoken')) ?? []) as string[]).at(-1)
    const barUnmuted = await waitUntil(async () => (await stripNow()).micMuted === false, 5000)
    line('read', 'Loe riba ette: a bar line mutes the microphone', barMuted && barSpoken === 'Lugemine on lõppenud.' && barUnmuted, `spoken=${JSON.stringify(barSpoken)} micMuted true while it spoke=${barMuted}, false after=${barUnmuted}`)
    await sw.evaluate(() => chrome.storage.local.remove('readBar'))

    // ---------- help inside the product (round 9, HELP lane, 30.2) ----------
    // The commands come from the real rules, as the engine would get them from his words.
    {
      const NOBOX = { present: false, text: '', armed: false }
      const fromWords = (words: string, hints = false): unknown => inpageStep({ ...initialInpage('et'), hints }, words, NOBOX).commands[0]
      const helpBase = await sw.evaluate(() => chrome.runtime.getURL('help.html'))
      const helpTabs = async (): Promise<number> => sw.evaluate(async (base) => (await chrome.tabs.query({})).filter((t) => (t.url ?? t.pendingUrl ?? '').startsWith(base)).length, helpBase)
      const helpPage = async (hash: string): Promise<Page | undefined> => {
        await waitUntil(async () => ctx.pages().some((p) => p.url() === `${helpBase}${hash}`), 5000)
        return ctx.pages().find((p) => p.url().startsWith(helpBase))
      }
      const openGroup = async (page: Page | undefined, name: string): Promise<{ heading: string; cards: number; pressed: string }> => {
        await page?.waitForFunction((n) => document.querySelector('#open h2')?.textContent === n, name, { timeout: 5000 }).catch(() => undefined)
        const none = { heading: '(no page)', cards: 0, pressed: '' }
        if (!page) return none
        return page.evaluate(() => ({
          heading: document.querySelector('#open h2')?.textContent ?? '',
          cards: document.querySelectorAll('#groups .choice').length,
          pressed: document.querySelector('#groups .choice[aria-pressed="true"]')?.textContent ?? '',
        }))
      }
      const openCommand = fromWords('abi kerimine')
      r = await send(openCommand)
      let help = await helpPage('#kerimine')
      let shown = await openGroup(help, 'Kerimine')
      line('openHelp', '"abi kerimine" -> help.html#kerimine, 14 cards, Kerimine open', r !== 'timeout' && r.ok && JSON.stringify(openCommand) === '{"kind":"openHelp","group":"kerimine"}' && help?.url() === `${helpBase}#kerimine` && shown.cards === 14 && shown.heading === 'Kerimine' && shown.pressed.startsWith('Kerimine'), `${describe(r)} command=${JSON.stringify(openCommand)} url=${help?.url() ?? '(none)'} ${JSON.stringify(shown)}`)
      r = await send(fromWords('abi vormid'))
      help = await helpPage('#vormid')
      shown = await openGroup(help, 'Vormid')
      line('openHelp', '"abi vormid" with the page open -> the same tab, Vormid open', r !== 'timeout' && r.ok && (await helpTabs()) === 1 && shown.heading === 'Vormid', `${describe(r)} tabs=${await helpTabs()} ${JSON.stringify(shown)}`)
      const plain = fromWords('abi')
      r = await send(plain)
      help = await helpPage('')
      shown = await openGroup(help, 'Sõnumid')
      line('openHelp', '"abi" -> help.html, the first group (Sõnumid) open', r !== 'timeout' && r.ok && JSON.stringify(plain) === '{"kind":"openHelp"}' && (await helpTabs()) === 1 && shown.heading === 'Sõnumid', `${describe(r)} url=${help?.url() ?? '(none)'} ${JSON.stringify(shown)}`)
      r = await send(fromWords('abi kerimine'))
      help = await helpPage('#kerimine')
      shown = await openGroup(help, 'Kerimine')
      await help?.waitForTimeout(300)
      await help?.screenshot({ path: join(repoRoot, 'docs/proof/r9-help.png'), fullPage: true })
      const inView = (await help?.evaluate(() => {
        const b = document.querySelector('#open h2')?.getBoundingClientRect()
        return b !== undefined && b.top >= 0 && b.bottom < window.innerHeight
      })) === true
      check('help: "abi kerimine" scrolls the open group into view', inView)

      // "loe ette" on the help page reads the open group, sentence by sentence (30.2.4).
      await inOffscreen('globalThis.__fakeSpeech.endMs = 50')
      const spokenBefore = (((await inOffscreen('globalThis.__fakeSpeech.spoken')) ?? []) as string[]).length
      const group = PHRASE_GROUPS.find((g) => g.id === 'kerimine')
      const expected = readingText(group ? [group.name, group.intro, ...group.phrases.map(phraseSentence)] : []).sentences
      r = await send(fromWords('loe ette'))
      const readDone = await waitUntil(async () => ((((await inOffscreen('globalThis.__fakeSpeech.spoken')) ?? []) as string[]).length - spokenBefore >= expected.length && (await stripNow()).reading === false), 15_000)
      const heard = (((await inOffscreen('globalThis.__fakeSpeech.spoken')) ?? []) as string[]).slice(spokenBefore)
      const same = JSON.stringify(heard) === JSON.stringify(expected)
      line(
        'read',
        'loe ette on help.html#kerimine: the open group only, sentence by sentence',
        r !== 'timeout' && r.ok && readDone && same && !heard.some((h) => /Sõnumid|Scrolling|scroll down/u.test(h)),
        `${describe(r)} sentences=${heard.length}/${expected.length} first two: ${JSON.stringify(heard.slice(0, 2))}${same ? '' : ` expected: ${JSON.stringify(expected)} heard: ${JSON.stringify(heard)}`}`,
      )

      // Numbers on the help page: the cards come first; "viis" presses the fifth card, Kerimine.
      r = await send(fromWords('abi'))
      help = await helpPage('')
      await openGroup(help, 'Sõnumid')
      r = await send(fromWords('näita numbreid'))
      const helpHints = r !== 'timeout' && r.ok ? (r.hints ?? 0) : 0
      r = await send(fromWords('viis', true))
      shown = await openGroup(help, 'Kerimine')
      line('clickHint', 'help.html: "näita numbreid" numbers the cards, "viis" opens the fifth (Kerimine)', helpHints >= 14 && r !== 'timeout' && r.ok && shown.heading === 'Kerimine' && help?.url() === `${helpBase}#kerimine`, `hints=${helpHints} ${describe(r)} ${JSON.stringify(shown)}`)
      await send({ kind: 'hideHints' })
      await help?.close()

      // Round 13 (EDGES, report.ts): "Mis juhtus" lists the failures the service worker caught, newest first, hidden while there are none.
      await sw.evaluate(() => chrome.storage.session.remove('utleReports'))
      r = await send(fromWords('abi'))
      help = await helpPage('')
      await help?.waitForSelector('#happenedTitle', { state: 'attached', timeout: 5000 }).catch(() => undefined)
      await help?.waitForTimeout(300)
      const empty = await help?.evaluate(() => ({ hidden: document.getElementById('happened')?.hidden ?? false, rows: document.querySelectorAll('#happenedList li').length, title: document.getElementById('happenedTitle')?.textContent ?? '' }))
      line('openHelp', 'help.html: "Mis juhtus" is hidden while nothing was caught', r !== 'timeout' && r.ok && empty?.hidden === true && empty.rows === 0 && empty.title === 'Mis juhtus', JSON.stringify(empty))
      // A real failure through a real command: goTo with an address that is not one; background.ts's webAddress catches it and reports it.
      const bad = await send({ kind: 'goTo', url: 'http://[not-an-address' })
      await help?.waitForFunction(() => document.querySelectorAll('#happenedList li').length > 0, undefined, { timeout: 5000 }).catch(() => undefined)
      const caught = await help?.evaluate(() => ({ hidden: document.getElementById('happened')?.hidden ?? true, first: document.querySelector('#happenedList li')?.textContent ?? '' }))
      line('goTo', 'help.html: a goTo to a non-address is reported and "Mis juhtus" shows it first, while the page is open', bad !== 'timeout' && !bad.ok && bad.code === 'not_allowed' && caught?.hidden === false && (caught.first.includes('webAddress: not an address') && caught.first.includes('Invalid URL')), `${describe(bad)} ${JSON.stringify(caught)}`)
      await help?.close()

      // Numbers on the settings page (G7): "näita numbreid" labels the choices; "kolm" presses the third, Suur (192).
      r = await send(fromWords('ava seaded'))
      const optionsBase = await sw.evaluate(() => chrome.runtime.getURL('options.html'))
      await waitUntil(async () => ctx.pages().some((p) => p.url().startsWith(optionsBase)), 5000)
      const settings = ctx.pages().find((p) => p.url().startsWith(optionsBase))
      await settings?.waitForSelector('.choice', { timeout: 5000 }).catch(() => undefined)
      // Whatever the third button changes is put back afterwards.
      const storedBefore = await sw.evaluate(() => chrome.storage.local.get(null))
      // The labels go on what is on screen, in page order; the third such button is the one "kolm" must press.
      await settings?.evaluate(() => {
        window.scrollTo(0, 0)
        const w = window as unknown as { clicked: string[] }
        w.clicked = []
        document.addEventListener('click', (e) => w.clicked.push(((e.target as Element | null)?.closest('button, a, input') as HTMLElement | null)?.innerText ?? '(none)'), true)
      })
      r = await send(fromWords('näita numbreid'))
      const optionHints = r !== 'timeout' && r.ok ? (r.hints ?? 0) : 0
      await settings?.waitForTimeout(300)
      await settings?.screenshot({ path: join(repoRoot, 'docs/proof/r9-options-numbers.png') })
      const third = await settings?.evaluate(() => {
        const onScreen = [...document.querySelectorAll<HTMLElement>('main button, main a[href], main input, main select, main textarea')].filter((el) => {
          const b = el.getBoundingClientRect()
          return b.width > 0 && b.height > 0 && b.bottom > 0 && b.top < window.innerHeight && el.checkVisibility()
        })
        return onScreen[2]?.innerText ?? '(none)'
      })
      r = await send(fromWords('kolm', true))
      await settings?.waitForTimeout(300)
      const clicked = ((await settings?.evaluate(() => (window as unknown as { clicked: string[] }).clicked)) ?? []) as string[]
      line('clickHint', 'options.html: "näita numbreid" labels the buttons, "kolm" presses the third on screen', optionHints >= 3 && r !== 'timeout' && r.ok && clicked.length === 1 && clicked[0] === third, `hints=${optionHints} third on screen=${JSON.stringify(third)} clicked=${JSON.stringify(clicked)} ${describe(r)}`)
      await send({ kind: 'hideHints' })
      await settings?.close()
      // Only the keys the press changed are put back, so nothing else hears a change.
      await sw.evaluate(async (all) => {
        const now = await chrome.storage.local.get(null)
        const added = Object.keys(now).filter((k) => !(k in all))
        const changed = Object.fromEntries(Object.entries(all).filter(([k, v]) => JSON.stringify(now[k]) !== JSON.stringify(v)))
        if (added.length > 0) await chrome.storage.local.remove(added)
        if (Object.keys(changed).length > 0) await chrome.storage.local.set(changed)
      }, storedBefore)
    }
    await cdp.detach().catch(() => undefined)
  }
}
