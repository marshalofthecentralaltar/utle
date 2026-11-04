// End-to-end test of the extension in Playwright's bundled Chromium.
// Run from the repository root: npx tsx extension/test/run.ts
//
// The fake Ütle page is served at http://localhost:5183 (the configured Ütle origin) and the
// target pages at http://127.0.0.1:5183, a different origin on the same server.

import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { readFile, mkdtemp, rm, mkdir } from 'node:fs/promises'
// ---------- reading aloud (29.5) ----------
import { copyFile } from 'node:fs/promises'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, extname, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import type { BrowserContext, Page, Worker } from 'playwright'
import { buildExtension } from '../../scripts/ext.ts'
import { ENROL_PHRASES } from '../../src/core/enrolPhrases.ts'
import { STRINGS } from '../../src/core/strings.ts'
import { initialInpage, inpageStep } from '../../src/core/inpage.ts'
import { inpageResult } from '../../src/core/inpage.ts'
// Round 11 (F5, 26.8): the contact case.
import { savedFrom } from '../../src/core/saved.ts'
// Round 10 (#5, 34.4): the tie, through the real core.
import { applyIntent } from '../../src/core/inpage.ts'
import type { BoxState, BrowserResult } from '../../src/browser/protocol.ts'
import { copyFileSync } from 'node:fs'
// ---------- wake word and places (29.4) ----------
import { placeCommand, placeRowsFrom, placeVoice, placesFrom } from '../../src/core/places.ts'
import { PHRASE_GROUPS, phraseSentence } from '../../src/core/phrases.ts'
import { readingText } from '../../src/core/reading.ts'
// ---------- end of wake word and places ----------
import { createUtleServer } from '../../server/app.ts'

const here = dirname(fileURLToPath(import.meta.url))
const extensionDir = resolve(here, '..')
const repoRoot = resolve(extensionDir, '..')
// The WhatsApp stand-in: the test maps this address prefix to the whatsapp entry of sites.ts.
const WA_PREFIX = `http://127.0.0.1:5183/fixtures/whatsapp`
/** mail (29.3.4): the mailHome setting points Gmail's compose address at the stand-in. */
const GMAIL_PREFIX = `http://127.0.0.1:5183/fixtures/gmail.html`
const PORT = 5183
const UTLE = `http://localhost:${PORT}/fixtures/utle.html`
const T = `http://127.0.0.1:${PORT}/fixtures`
// The messaging site: another origin on the same server (IPv6 loopback).
const M = `http://[::1]:${PORT}/fixtures`
const ESTONIAN = 'Tere! Jõuan homme kell kolm.'
/** The hosted server's stand-in (27.3): `PORT=5197 UTLE_TOKEN=t1 npm run serve` when it runs, else the same server in this process. */
const SERVE_PORT = 5197
const SERVE_TOKEN = 't1'
// Headed: Playwright's headless Chromium crashes as soon as the extension's service worker is evaluated.
const headed = true

type BoxInfo = { present: boolean; text: string; armed: boolean; kind?: string; label?: string; fieldKind?: string; single?: boolean; mail?: boolean }
type PageInfo = { url: string; title: string; box: BoxInfo; items: { id: number; role: string; text: string; color?: string }[]; media: { playing: boolean; muted: boolean; volume: number; fullscreen: boolean } | null; hints: boolean; contacts?: { kind: string; value: string; label: string }[] }
type Result = { ok: true; tab?: { title: string; url: string }; hints?: number; box?: BoxInfo; page?: PageInfo } | { ok: false; code: string; message: string }

const kindsSeen = new Set<string>()
let failures = 0

function line(kind: string, label: string, pass: boolean, detail: string): void {
  kindsSeen.add(kind)
  if (!pass) failures++
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${kind.padEnd(16)} ${label.padEnd(44)} ${detail}`)
}

function check(label: string, pass: boolean, detail = ''): void {
  if (!pass) failures++
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${'(assert)'.padEnd(16)} ${label.padEnd(44)} ${detail}`)
}

function serve(): Promise<Server> {
  const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webm': 'video/webm' }
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)
    // The video stand-in links its cards to watch?v=N, as YouTube does: the same page answers there.
    const file = resolve(here, path === '/fixtures/watch' ? './fixtures/video.html' : `.${path}`)
    if (!file.startsWith(here)) {
      res.writeHead(403).end()
      return
    }
    readFile(file).then(
      (body) => res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(body),
      () => res.writeHead(404).end('not found'),
    )
  })
  return new Promise((ok) => server.listen(PORT, () => ok(server)))
}

/** True when the address answers; the IPv6 loopback is missing in some containers. */
async function reachable(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) })
    return res.ok
  } catch {
    return false
  }
}

async function waitUntil(test: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await test()) return true
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return test()
}

function describe(r: Result | 'timeout'): string {
  if (r === 'timeout') return 'no answer'
  if (r.ok) return `ok${r.hints !== undefined ? ` hints=${r.hints}` : ''}${r.tab ? ` tab="${r.tab.title}" ${r.tab.url}` : ''}${r.box ? ` box=${JSON.stringify(r.box)}` : ''}${r.page ? ` page: ${r.page.items.length} items, box=${JSON.stringify(r.page.box)}, media=${JSON.stringify(r.page.media)}` : ''}`
  return `${r.code}: ${r.message}`
}

async function main(): Promise<void> {
  await buildExtension()
  const server = await serve()
  const profile = await mkdtemp(join(tmpdir(), 'utle-ext-'))
  let context: BrowserContext | null = null
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: !headed,
      viewport: null,
      // Playwright turns the back/forward cache off by default; the strip must survive it.
      ignoreDefaultArgs: ['--disable-back-forward-cache'],
      args: [
        `--disable-extensions-except=${extensionDir}`,
        `--load-extension=${extensionDir}`,
        // The permission page that opens on install grants itself and closes.
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
      ],
    })
    const ctx = context
    const sw: Worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))
    await sw.evaluate((url) => chrome.storage.local.set({ utleUrl: url }), UTLE)

    // Round 9 (30.1): the install opens the welcome page (the microphone is its step 1). It is closed
    // here, as the old permission page closed itself, so the first window's tab is the target; the
    // welcome section further down opens it again by voice.
    const welcomeOnInstall = await waitUntil(async () => (await sw.evaluate(async () => (await chrome.tabs.query({})).filter((t) => (t.url ?? t.pendingUrl ?? '').includes('/welcome.html')).length)) === 1, 8000)
    const permissionOnInstall = await sw.evaluate(async () => (await chrome.tabs.query({})).filter((t) => (t.url ?? t.pendingUrl ?? '').includes('/permission.html')).length)
    check('welcome: install opens welcome.html, not the bare permission page', welcomeOnInstall && permissionOnInstall === 0, `permission tabs=${permissionOnInstall}`)
    await sw.evaluate(async () => {
      for (const t of await chrome.tabs.query({})) if (t.id !== undefined && (t.url ?? t.pendingUrl ?? '').includes('/welcome.html')) await chrome.tabs.remove(t.id)
    })

    const first = ctx.pages()[0] ?? (await ctx.newPage())
    await first.goto(`${T}/page-one.html`)

    // ---------- the strip survives navigation (21.3) ----------
    const hosts = async (): Promise<number> => first.evaluate(() => document.querySelectorAll('utle-strip').length)
    const showHeard = async (heard: string): Promise<void> => {
      await sw.evaluate(async (h) => {
        const now = (await chrome.storage.session.get('stripState')).stripState as Record<string, unknown> | undefined
        await chrome.storage.session.set({ stripState: { ...now, heard: h } })
      }, heard)
    }
    const stripHeard = async (): Promise<string> =>
      sw.evaluate(async (url) => {
        const t = (await chrome.tabs.query({})).find((x) => x.url === url)
        if (t?.id === undefined) return '(no tab)'
        const m = (await chrome.tabs.sendMessage(t.id, { type: 'utle-strip-measure' }).catch(() => null)) as { heard: string } | null
        return m?.heard ?? '(no strip)'
      }, first.url())
    await first.addInitScript(() => {
      window.addEventListener('pageshow', (e) => {
        ;(window as unknown as { restored: boolean }).restored = e.persisted
      })
    })
    await first.goto(`${T}/page-two.html`)
    await showHeard('pärast laadimist')
    await first.waitForTimeout(300)
    let heardNow = await stripHeard()
    line('(strip)', 'full navigation: one strip, current state', (await hosts()) === 1 && heardNow === 'pärast laadimist', `hosts=${await hosts()} heard=${JSON.stringify(heardNow)}`)
    await first.evaluate(() => history.pushState({}, '', '?vestlus=2'))
    await showHeard('pärast pushState')
    await first.waitForTimeout(300)
    heardNow = await stripHeard()
    line('(strip)', 'pushState navigation: one strip, current state', first.url().endsWith('?vestlus=2') && (await hosts()) === 1 && heardNow === 'pärast pushState', `hosts=${await hosts()} heard=${JSON.stringify(heardNow)} url=${first.url()}`)
    await first.goto(`${T}/page-three.html`)
    await showHeard('tagasi tulles')
    await first.goBack({ waitUntil: 'commit' })
    await first.waitForTimeout(500)
    heardNow = await stripHeard()
    const restored = await first.evaluate(() => (window as unknown as { restored?: boolean }).restored === true)
    line('(strip)', 'back from the bfcache: one strip, current state', restored && (await hosts()) === 1 && heardNow === 'tagasi tulles', `restored from bfcache=${restored} hosts=${await hosts()} heard=${JSON.stringify(heardNow)}`)
    await first.goto(`${T}/page-one.html`)

    // The section 20 page is now only a development harness: open it in a window of its own,
    // so the first window is the target.
    const harness = ctx.waitForEvent('page', (p) => p.url().startsWith(UTLE))
    harness.catch(() => undefined)
    await sw.evaluate(async (url) => {
      await chrome.windows.create({ url, focused: true })
    }, UTLE)
    const utle: Page = await harness
    await utle.waitForLoadState('load')
    const targetWindowId = await sw.evaluate(async (url) => {
      const all = await chrome.windows.getAll({ populate: true })
      return all.find((w) => !(w.tabs ?? []).some((t) => t.url === url))?.id ?? -1
    }, UTLE)

    const send = async (command: unknown): Promise<Result | 'timeout'> => utle.evaluate((c) => (window as unknown as { bridge: (c: unknown) => Promise<Result | 'timeout'> }).bridge(c), command)
    const activeTab = async (): Promise<{ title: string; url: string } | null> =>
      sw.evaluate(async (windowId) => {
        const [t] = await chrome.tabs.query({ active: true, windowId })
        return t ? { title: t.title ?? '', url: t.url ?? '' } : null
      }, targetWindowId)
    const utleUntouched = (): boolean => utle.url() === UTLE && !utle.isClosed()
    const pageAt = (url: string): Page | undefined => ctx.pages().find((p) => p.url() === url)

    // ---------- 1. ping ----------
    let r = await send({ kind: 'ping' })
    line('ping', 'answers at once', r !== 'timeout' && r.ok, describe(r))

    // ---------- 2. tabs ----------
    r = await send({ kind: 'newTab', url: `${T}/page-two.html` })
    line('newTab', 'with url opens in the target window', r !== 'timeout' && r.ok && r.tab?.title === 'Page two' && pageAt(`${T}/page-two.html`) !== undefined && utleUntouched(), describe(r))
    const tabsInWindow = await sw.evaluate(async (windowId) => (await chrome.tabs.query({ windowId })).length, targetWindowId)
    check('newTab: target window now has 2 tabs', tabsInWindow === 2, `tabs=${tabsInWindow}`)

    r = await send({ kind: 'newTab' })
    line('newTab', 'without url opens an empty tab', r !== 'timeout' && r.ok, describe(r))
    // That tab is the extension's new-tab page (21.3): page commands reach it through a message.
    r = await send({ kind: 'showHints' })
    line('showHints', 'on the new-tab page numbers the tiles (13, at least 9 on a narrow window)', r !== 'timeout' && r.ok && r.hints !== undefined && r.hints >= 9 && r.hints <= 13, describe(r))
    r = await send({ kind: 'hideHints' })
    line('hideHints', 'on the new-tab page', r !== 'timeout' && r.ok, describe(r))
    r = await send({ kind: 'history', direction: 'back' })
    line('history', 'back on a fresh tab -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))
    r = await send({ kind: 'closeTab' })
    line('closeTab', 'closes the empty tab, page two is active', r !== 'timeout' && r.ok && r.tab?.title === 'Page two' && utleUntouched(), describe(r))

    r = await send({ kind: 'switchTab', to: 'previous' })
    line('switchTab', 'previous -> page one', r !== 'timeout' && r.ok && r.tab?.title === 'Page one' && (await activeTab())?.title === 'Page one', describe(r))
    r = await send({ kind: 'switchTab', to: 'next' })
    line('switchTab', 'next -> page two', r !== 'timeout' && r.ok && r.tab?.title === 'Page two' && (await activeTab())?.title === 'Page two', describe(r))
    r = await send({ kind: 'switchTab', to: { index: 1 } })
    line('switchTab', 'index 1 -> page one', r !== 'timeout' && r.ok && r.tab?.title === 'Page one', describe(r))
    r = await send({ kind: 'switchTab', to: { query: 'TWO' } })
    line('switchTab', 'query "TWO" -> page two', r !== 'timeout' && r.ok && r.tab?.title === 'Page two', describe(r))
    r = await send({ kind: 'switchTab', to: { index: 9 } })
    line('switchTab', 'index 9 -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))

    r = await send({ kind: 'goTo', url: `${T}/page-three.html` })
    line('goTo', 'page two -> page three', r !== 'timeout' && r.ok && r.tab?.title === 'Page three' && pageAt(`${T}/page-three.html`) !== undefined && utleUntouched(), describe(r))
    r = await send({ kind: 'goTo', url: 'javascript:alert(1)' })
    line('goTo', 'javascript: address -> not_allowed', r !== 'timeout' && !r.ok && r.code === 'not_allowed', describe(r))
    r = await send({ kind: 'history', direction: 'back' })
    line('history', 'back -> page two', r !== 'timeout' && r.ok && r.tab?.title === 'Page two' && utleUntouched(), describe(r))
    r = await send({ kind: 'history', direction: 'forward' })
    line('history', 'forward -> page three', r !== 'timeout' && r.ok && r.tab?.title === 'Page three', describe(r))
    const three = pageAt(`${T}/page-three.html`)
    await three?.evaluate(() => {
      ;(window as unknown as { marker: number }).marker = 1
    })
    r = await send({ kind: 'reload' })
    const markerGone = await three?.evaluate(() => (window as unknown as { marker?: number }).marker === undefined)
    line('reload', 'reloads page three (marker gone)', r !== 'timeout' && r.ok && r.tab?.title === 'Page three' && markerGone === true && utleUntouched(), describe(r))

    // ---------- 3. numbered labels ----------
    r = await send({ kind: 'goTo', url: `${T}/target.html` })
    const target = pageAt(`${T}/target.html`)
    if (!target) throw new Error('target page not found')
    await target.waitForFunction(() => (window as unknown as { lexicalReady?: boolean }).lexicalReady === true)
    r = await send({ kind: 'showHints' })
    // 3 links, 2 buttons, input, textarea, editor = 8; the hidden and the off-screen button do not count.
    line('showHints', 'counts only visible actionable elements', r !== 'timeout' && r.ok && r.hints === 8, describe(r))
    await target.screenshot({ path: join(repoRoot, 'docs/proof/ext-hints.png') })
    const layers = async (): Promise<number> => target.evaluate(() => document.querySelectorAll('utle-hints').length)
    check('labels survive until used', (await layers()) === 1)
    r = await send({ kind: 'hideHints' })
    line('hideHints', 'removes the labels', r !== 'timeout' && r.ok && (await layers()) === 0, describe(r))

    await send({ kind: 'showHints' })
    r = await send({ kind: 'clickHint', number: 6 })
    const focusedId = await target.evaluate(() => document.activeElement?.id)
    line('clickHint', '6 focuses the input, labels gone', r !== 'timeout' && r.ok && focusedId === 'name' && (await layers()) === 0, `${describe(r)} focused=${focusedId}`)
    r = await send({ kind: 'clickHint', number: 3 })
    line('clickHint', 'with no labels -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))

    // ---------- 4. insertText ----------
    r = await send({ kind: 'insertText', text: ESTONIAN, submit: false })
    const inputValue = await target.evaluate(() => (document.getElementById('name') as HTMLInputElement).value)
    line('insertText', 'into the focused input', r !== 'timeout' && r.ok && inputValue === ESTONIAN, `${describe(r)} value=${JSON.stringify(inputValue)}`)

    await send({ kind: 'showHints' })
    await send({ kind: 'clickHint', number: 7 })
    r = await send({ kind: 'insertText', text: ESTONIAN, submit: false })
    const areaValue = await target.evaluate(() => (document.getElementById('notes') as HTMLTextAreaElement).value)
    line('insertText', 'into the focused textarea', r !== 'timeout' && r.ok && areaValue === ESTONIAN, `${describe(r)} value=${JSON.stringify(areaValue)}`)

    r = await send({ kind: 'readBox' })
    line('readBox', 'textarea picked by number is armed, kind field', r !== 'timeout' && r.ok && r.box?.armed === true && r.box.kind === 'field' && r.box.label === 'A textarea', describe(r))
    r = await send({ kind: 'arm', on: false })
    line('arm', 'off releases the textarea picked by number', r !== 'timeout' && r.ok && r.box?.present === true && r.box.armed === false, describe(r))
    await target.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    r = await send({ kind: 'insertText', text: ESTONIAN, submit: true })
    const sent = await target.evaluate(() => [...document.querySelectorAll('#sent li')].map((li) => li.textContent))
    const leftover = await target.evaluate(() => (window as unknown as { lexicalText: () => string }).lexicalText())
    line('insertText', 'Lexical message box + Enter sends once', r !== 'timeout' && r.ok && sent.length === 1 && sent[0] === ESTONIAN && leftover === '', `${describe(r)} sent=${JSON.stringify(sent)} editor=${JSON.stringify(leftover)}`)
    await target.screenshot({ path: join(repoRoot, 'docs/proof/ext-sent.png') })

    // ---------- readBox / setText / pressSend (in-page mode) ----------
    const EXACT = 'Õunad, äädikas ja öölill: üle kõige! (5 tk?)'
    const focus = async (id: string): Promise<void> => {
      await target.evaluate((i) => document.getElementById(i)?.focus(), id)
    }
    const lexical = async (): Promise<string> => target.evaluate(() => (window as unknown as { lexicalText: () => string }).lexicalText())
    const sentList = async (): Promise<string[]> => target.evaluate(() => [...document.querySelectorAll('#sent li')].map((li) => li.textContent ?? ''))

    await focus('name')
    r = await send({ kind: 'setText', text: EXACT })
    let value = await target.evaluate(() => (document.getElementById('name') as HTMLInputElement).value)
    line('setText', 'input: replaces existing text exactly', r !== 'timeout' && r.ok && value === EXACT && r.box?.text === EXACT, `${describe(r)} value=${JSON.stringify(value)}`)
    r = await send({ kind: 'readBox' })
    line('readBox', 'input: reads the text back', r !== 'timeout' && r.ok && r.box?.present === true && r.box.text === EXACT, describe(r))

    await focus('notes')
    r = await send({ kind: 'setText', text: 'Rida üks.\nRida kaks.' })
    value = await target.evaluate(() => (document.getElementById('notes') as HTMLTextAreaElement).value)
    line('setText', 'textarea: two lines replace the old text', r !== 'timeout' && r.ok && value === 'Rida üks.\nRida kaks.', `${describe(r)} value=${JSON.stringify(value)}`)
    r = await send({ kind: 'setText', text: '' })
    value = await target.evaluate(() => (document.getElementById('notes') as HTMLTextAreaElement).value)
    line('setText', 'textarea: empty text clears', r !== 'timeout' && r.ok && value === '' && r.box?.text === '', `${describe(r)} value=${JSON.stringify(value)}`)

    await target.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    const sentBefore = (await sentList()).length
    r = await send({ kind: 'insertText', text: 'vana tekst', submit: false })
    r = await send({ kind: 'setText', text: EXACT })
    let editorText = await lexical()
    line('setText', 'Lexical: replaces existing text exactly', r !== 'timeout' && r.ok && editorText === EXACT && r.box?.text === EXACT, `${describe(r)} editor=${JSON.stringify(editorText)}`)
    r = await send({ kind: 'readBox' })
    line('readBox', 'Lexical: reads the text back', r !== 'timeout' && r.ok && r.box?.present === true && r.box.text === EXACT, describe(r))
    r = await send({ kind: 'setText', text: 'Esimene rida.\nTeine rida.' })
    editorText = await lexical()
    const afterTwoLines = (await sentList()).length
    line('setText', 'Lexical: two lines arrive as two lines, unsent', r !== 'timeout' && r.ok && editorText === 'Esimene rida.\nTeine rida.' && afterTwoLines === sentBefore, `${describe(r)} editor=${JSON.stringify(editorText)} sent ${sentBefore}->${afterTwoLines}`)
    await target.screenshot({ path: join(repoRoot, 'docs/proof/ext-two-lines.png') })
    r = await send({ kind: 'setText', text: '' })
    editorText = await lexical()
    line('setText', 'Lexical: empty text clears', r !== 'timeout' && r.ok && editorText === '', `${describe(r)} editor=${JSON.stringify(editorText)}`)
    r = await send({ kind: 'pressSend' })
    line('pressSend', 'empty box -> failed, nothing sent', r !== 'timeout' && !r.ok && r.code === 'failed' && (await sentList()).length === sentBefore, describe(r))
    await send({ kind: 'setText', text: EXACT })
    r = await send({ kind: 'pressSend' })
    const sentAfter = await sentList()
    line('pressSend', 'Lexical: sends once, box empty', r !== 'timeout' && r.ok && sentAfter.length === sentBefore + 1 && sentAfter[sentAfter.length - 1] === EXACT && (await lexical()) === '' && r.box?.text === '', `${describe(r)} sent=${JSON.stringify(sentAfter.slice(sentBefore))}`)

    // ---------- scroll ----------
    const scrollY = async (): Promise<number> => target.evaluate(() => window.scrollY)
    const viewHeight = await target.evaluate(() => window.innerHeight)
    await send({ kind: 'scroll', direction: 'top' })
    r = await send({ kind: 'scroll', direction: 'down' })
    const afterDown = await scrollY()
    line('scroll', 'down: smooth, settled at 80% of the view', r !== 'timeout' && r.ok && Math.abs(afterDown - Math.round(viewHeight * 0.8)) <= 2, `${describe(r)} y=${afterDown} view=${viewHeight}`)
    r = await send({ kind: 'scroll', direction: 'up' })
    line('scroll', 'up', r !== 'timeout' && r.ok && (await scrollY()) < afterDown, `${describe(r)} y=${await scrollY()}`)
    r = await send({ kind: 'scroll', direction: 'bottom' })
    const atBottom = await scrollY()
    line('scroll', 'bottom', r !== 'timeout' && r.ok && atBottom > 2500, `${describe(r)} y=${atBottom}`)
    r = await send({ kind: 'scroll', direction: 'top' })
    line('scroll', 'top', r !== 'timeout' && r.ok && (await scrollY()) === 0, `${describe(r)} y=${await scrollY()}`)
    // Round 3 (23.2): a little, slowly, stop.
    r = await send({ kind: 'scroll', direction: 'down', mode: 'little' })
    const afterLittle = await scrollY()
    line('scroll', 'little: a third of the view', r !== 'timeout' && r.ok && Math.abs(afterLittle - Math.round(viewHeight / 3)) <= 2, `${describe(r)} y=${afterLittle} view=${viewHeight}`)
    await send({ kind: 'scroll', direction: 'top' })
    r = await send({ kind: 'scroll', direction: 'down', mode: 'slow' })
    await target.waitForTimeout(500)
    const slowFirst = await scrollY()
    await target.waitForTimeout(500)
    const slowSecond = await scrollY()
    const slowRate = (slowSecond - slowFirst) * 2
    line('scroll', 'slow: a steady 90 px/s', r !== 'timeout' && r.ok && slowFirst > 0 && slowRate >= 50 && slowRate <= 130, `${describe(r)} y=${slowFirst}->${slowSecond} (${slowRate} px/s)`)
    r = await send({ kind: 'scroll', direction: 'down', mode: 'stop' })
    const atStop = await scrollY()
    await target.waitForTimeout(500)
    const afterStop = await scrollY()
    line('scroll', 'stop: the slow scroll ends', r !== 'timeout' && r.ok && afterStop === atStop, `${describe(r)} y=${atStop}->${afterStop}`)
    r = await send({ kind: 'scroll', direction: 'down', mode: 'stop' })
    line('scroll', 'stop with nothing moving -> ok', r !== 'timeout' && r.ok, describe(r))
    r = await send({ kind: 'scroll', direction: 'up', mode: 'slow' })
    await target.waitForTimeout(300)
    r = await send({ kind: 'scroll', direction: 'top' })
    await target.waitForTimeout(300)
    line('scroll', 'another scroll ends the slow one', r !== 'timeout' && r.ok && (await scrollY()) === 0, `${describe(r)} y=${await scrollY()}`)
    // Round 10 (33.4): "keri alla N sekundit" is a slow scroll that ends by itself; "stopp" ends it sooner.
    r = await send({ kind: 'scroll', direction: 'down', mode: 'slow', seconds: 1 })
    await target.waitForTimeout(600)
    const timedMid = await scrollY()
    await target.waitForTimeout(900)
    const timedEnd = await scrollY()
    await target.waitForTimeout(700)
    const timedAfter = await scrollY()
    line('scroll', 'timed: slow for 1 s, then it stops by itself', r !== 'timeout' && r.ok && timedMid > 0 && timedEnd > timedMid && timedAfter === timedEnd && timedEnd <= 140, `${describe(r)} y=${timedMid}->${timedEnd}->${timedAfter}`)
    await send({ kind: 'scroll', direction: 'top' })
    r = await send({ kind: 'scroll', direction: 'down', mode: 'slow', seconds: 30 })
    await target.waitForTimeout(500)
    await send({ kind: 'scroll', direction: 'down', mode: 'stop' })
    const timedStopped = await scrollY()
    await target.waitForTimeout(500)
    line('scroll', 'timed: "stopp" ends a 30 s scroll at once', r !== 'timeout' && r.ok && timedStopped > 0 && (await scrollY()) === timedStopped, `${describe(r)} y=${timedStopped}->${await scrollY()}`)
    await send({ kind: 'scroll', direction: 'top' })

    // clickHint on a link navigates (last, since it leaves the page)
    await send({ kind: 'showHints' })
    r = await send({ kind: 'clickHint', number: 2 })
    line('clickHint', '2 follows "Link two"', r !== 'timeout' && r.ok && r.tab?.title === 'Page two' && utleUntouched(), describe(r))

    // ---------- 5. openConversation on the messaging site ----------
    const timed = async (command: unknown): Promise<[Result | 'timeout', number]> => {
      const t0 = Date.now()
      const res = await send(command)
      return [res, Date.now() - t0]
    }
    const tabCount = async (): Promise<number> => sw.evaluate(async (windowId) => (await chrome.tabs.query({ windowId })).length, targetWindowId)
    let ms = 0

    if (await reachable(`${M}/login.html`)) {
      // A messaging home with no conversation list (a login page).
      await send({ kind: 'goTo', url: `${T}/page-one.html` })
      await sw.evaluate((url) => chrome.storage.local.set({ messagingHome: url }), `${M}/login.html`)
      ;[r, ms] = await timed({ kind: 'openConversation', name: 'mari' })
      line('openConversation', 'home is a login page -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found' && /logging in/.test(r.message), `${describe(r)} (${ms} ms)`)

      // Not on the messaging site, no messaging tab: the target tab goes to the home; the list arrives 1.5 s after load.
      await send({ kind: 'goTo', url: `${T}/page-one.html` })
      await sw.evaluate((url) => chrome.storage.local.set({ messagingHome: url }), `${M}/messenger.html`)
      const tabsBefore = await tabCount()
      ;[r, ms] = await timed({ kind: 'openConversation', name: 'mari' })
      line('openConversation', 'from page-one -> home, late list, Mari', r !== 'timeout' && r.ok && r.tab?.url === `${M}/t/mari` && (await tabCount()) === tabsBefore, `${describe(r)} (${ms} ms) tabs ${tabsBefore}->${await tabCount()}`)
      const messenger = ctx.pages().find((p) => p.url().startsWith(`http://[::1]:${PORT}/`))
      if (!messenger) throw new Error('messaging page not found')

      // A same-document switch: the old composer goes at once, the new one appears 800 ms later.
      ;[r, ms] = await timed({ kind: 'openConversation', name: 'Märt' })
      line('openConversation', '"Märt" -> Märt Tamm (pushState)', r !== 'timeout' && r.ok && r.tab?.url === `${M}/t/mart`, `${describe(r)} (${ms} ms)`)
      ;[r, ms] = await timed({ kind: 'insertText', text: ESTONIAN, submit: true })
      const toMart = await messenger.evaluate(() => (window as unknown as { sentTo: (id: string) => string[] }).sentTo('mart'))
      const toMari = await messenger.evaluate(() => (window as unknown as { sentTo: (id: string) => string[] }).sentTo('mari'))
      line('insertText', 'lands in Märt list, not in Mari list', r !== 'timeout' && r.ok && toMart.length === 1 && toMart[0] === ESTONIAN && toMari.length === 0, `${describe(r)} (${ms} ms) mart=${JSON.stringify(toMart)} mari=${JSON.stringify(toMari)}`)
      await messenger.screenshot({ path: join(repoRoot, 'docs/proof/ext-messenger-sent.png') })

      for (const [spoken, id, who] of [['Jaani', 'jaan', 'Jaan Tamm'], ['Märdi', 'mart', 'Märt Tamm'], ['Peetri', 'peeter', 'Peeter Kask'], ['Mari', 'mari', 'Mari Maasikas']] as const) {
        ;[r, ms] = await timed({ kind: 'openConversation', name: spoken })
        line('openConversation', `"${spoken}" -> ${who}`, r !== 'timeout' && r.ok && r.tab?.url === `${M}/t/${id}`, `${describe(r)} (${ms} ms)`)
      }
      ;[r, ms] = await timed({ kind: 'openConversation', name: 'nobody' })
      line('openConversation', '"nobody" -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', `${describe(r)} (${ms} ms)`)
      ;[r, ms] = await timed({ kind: 'openConversation', name: 'Broken Link' })
      line('openConversation', 'click that does not open -> failed', r !== 'timeout' && !r.ok && r.code === 'failed', `${describe(r)} (${ms} ms)`)

      // Not on the messaging site, but a messaging tab is open in the window: switch to it.
      await send({ kind: 'newTab', url: `${T}/page-one.html` })
      const tabsWithTwo = await tabCount()
      ;[r, ms] = await timed({ kind: 'openConversation', name: 'Märt' })
      const active = await activeTab()
      line('openConversation', 'messaging tab exists -> it becomes active', r !== 'timeout' && r.ok && r.tab?.url === `${M}/t/mart` && active?.url === `${M}/t/mart` && (await tabCount()) === tabsWithTwo, `${describe(r)} (${ms} ms) tabs ${tabsWithTwo}->${await tabCount()}`)

    } else {
      console.log(`SKIP  ${'(messenger)'.padEnd(16)} ${'the IPv6 loopback is unreachable here: the Messenger stand-in is skipped'.padEnd(44)}`)
    }

    // ---------- WhatsApp stand-in ----------
    await sw.evaluate((prefix) => chrome.storage.local.set({ siteOverrides: { [prefix]: 'whatsapp' } }), WA_PREFIX)
    await send({ kind: 'goTo', url: `${T}/whatsapp.html` })
    const wa = pageAt(`${T}/whatsapp.html`)
    if (!wa) throw new Error('whatsapp page not found')
    const sentToWa = async (name: string): Promise<string[]> => wa.evaluate((n) => (window as unknown as { sentTo: (n: string) => string[] }).sentTo(n), name)
    ;[r, ms] = await timed({ kind: 'openConversation', name: 'Marile' })
    line('openConversation', 'WhatsApp: "Marile" opens Mari Maasikas row', r !== 'timeout' && r.ok, `${describe(r)} (${ms} ms)`)
    r = await send({ kind: 'setText', text: 'Tere, Mari! Jõuan kell kolm.' })
    line('setText', 'WhatsApp: into the opened chat composer', r !== 'timeout' && r.ok && r.box?.text === 'Tere, Mari! Jõuan kell kolm.', describe(r))
    r = await send({ kind: 'pressSend' })
    const toWaMari = await sentToWa('Mari Maasikas')
    line('pressSend', 'WhatsApp: send button, lands in Mari list', r !== 'timeout' && r.ok && toWaMari.length === 1 && toWaMari[0] === 'Tere, Mari! Jõuan kell kolm.', `${describe(r)} mari=${JSON.stringify(toWaMari)}`)
    ;[r, ms] = await timed({ kind: 'openConversation', name: 'Kalle' })
    line('openConversation', 'WhatsApp: "Kalle" not listed -> found by search', r !== 'timeout' && r.ok, `${describe(r)} (${ms} ms)`)
    await send({ kind: 'setText', text: 'Tere, Kalle!' })
    r = await send({ kind: 'pressSend' })
    const toKalle = await sentToWa('Kalle Kuusk')
    const toMariAgain = await sentToWa('Mari Maasikas')
    line('pressSend', 'WhatsApp: lands in Kalle list only', r !== 'timeout' && r.ok && toKalle.length === 1 && toKalle[0] === 'Tere, Kalle!' && toMariAgain.length === 1, `${describe(r)} kalle=${JSON.stringify(toKalle)} mari=${JSON.stringify(toMariAgain)}`)
    await wa.screenshot({ path: join(repoRoot, 'docs/proof/ext-whatsapp-sent.png') })
    ;[r, ms] = await timed({ kind: 'openConversation', name: 'nobody' })
    line('openConversation', 'WhatsApp: "nobody" -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', `${describe(r)} (${ms} ms)`)

    // ---------- M7 on the WhatsApp stand-in: readPage rows, clickItem on a row, siteSearch ----------
    // The last search left "nobody" in the search box: empty it the way the page would, so the list is back.
    await wa.evaluate(() => {
      const field = document.querySelector<HTMLInputElement>('#side input')
      if (field) {
        field.value = ''
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }
    })
    await wa.waitForTimeout(500)
    r = await send({ kind: 'readPage' })
    const waItems = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    const waRows = waItems.filter((i) => i.role === 'row').map((i) => i.text)
    line('readPage', 'WhatsApp: chat rows as role row with the names', r !== 'timeout' && r.ok && ['Mari Maasikas', 'Jaan Tamm', 'Peeter Kask'].every((n) => waRows.includes(n)), `${describe(r)} rows=${JSON.stringify(waRows)}`)
    check('readPage: WhatsApp open chat composer is armed', r !== 'timeout' && r.ok && r.page?.box.kind === 'composer' && r.page.box.armed === true, describe(r))
    const waHeader = async (): Promise<string> => wa.evaluate(() => document.querySelector('#main header span[title]')?.getAttribute('title') ?? '')
    const jaanId = waItems.find((i) => i.role === 'row' && i.text === 'Jaan Tamm')?.id ?? -1
    ;[r, ms] = await timed({ kind: 'clickItem', id: jaanId })
    line('clickItem', 'WhatsApp: the Jaan Tamm row opens the chat', r !== 'timeout' && r.ok && (await waHeader()) === 'Jaan Tamm', `${describe(r)} (${ms} ms) header=${await waHeader()}`)
    r = await send({ kind: 'readBox' })
    line('readBox', 'WhatsApp: the opened composer is armed', r !== 'timeout' && r.ok && r.box?.armed === true && r.box.kind === 'composer', describe(r))
    ;[r, ms] = await timed({ kind: 'siteSearch', query: 'Peeter' })
    line('siteSearch', 'WhatsApp: filters the list to one row and opens it', r !== 'timeout' && r.ok && (await waHeader()) === 'Peeter Kask', `${describe(r)} (${ms} ms) header=${await waHeader()}`)
    r = await send({ kind: 'readBox' })
    check('siteSearch: WhatsApp composer armed afterwards, search box not the box', r !== 'timeout' && r.ok && r.box?.armed === true && r.box.kind === 'composer', describe(r))
    // WhatsApp focuses its chat search by itself: the open chat's composer is still the box.
    await wa.evaluate(() => document.querySelector<HTMLElement>('#side input')?.focus())
    r = await send({ kind: 'readBox' })
    line('readBox', 'WhatsApp: search focused by the page, the composer is still the box', r !== 'timeout' && r.ok && r.box?.kind === 'composer' && r.box.armed === true && r.box.label === 'Type a message', describe(r))
    await wa.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    r = await send({ kind: 'readPage' })
    const waOpen = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    line('readPage', 'WhatsApp: the open chat is an item "[vestlus] Peeter Kask"', r !== 'timeout' && r.ok && waOpen.some((i) => i.role === 'other' && i.text === '[vestlus] Peeter Kask') && r.page?.box.kind === 'composer' && r.page.box.armed === true, `${describe(r)} items=${JSON.stringify(waOpen.map((i) => i.text))}`)

    // ---------- Round 4 on the WhatsApp stand-in: messages as text items, hover, the message menu, the dialog ----------
    ;[r, ms] = await timed({ kind: 'openConversation', name: 'Karin' })
    line('openConversation', 'WhatsApp: "Karin" found by search, the chat opens', r !== 'timeout' && r.ok && (await waHeader()) === 'Karin Mägi', `${describe(r)} (${ms} ms) header=${await waHeader()}`)
    await wa.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    r = await send({ kind: 'readPage' })
    let chat = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    const messages = (): { id: number; role: string; text: string }[] => chat.filter((i) => i.text.startsWith('[sõnum] '))
    const lastActionable = (): number => Math.max(0, ...chat.filter((i) => i.role !== 'text' && i.role !== 'other').map((i) => i.id))
    const karinLast = messages().filter((i) => !i.text.startsWith('[sõnum] mina: ')).at(-1)
    line(
      'readPage',
      'WhatsApp: the open chat\'s messages are "[sõnum] …" text items, last ones in view, mine marked',
      r !== 'timeout' &&
        r.ok &&
        messages().length === 5 &&
        messages().every((i) => i.role === 'text' && i.id > lastActionable()) &&
        messages().at(-1)?.text === '[sõnum] mina: Selge, teen nii.' &&
        karinLast?.text === '[sõnum] Võta sülearvuti kaasa, palun.' &&
        messages()[0]?.text === '[sõnum] mina: Jõuan küll, umbes kell kolm.' &&
        !chat.some((i) => i.role === 'row' && /Selge|sülearvuti/.test(i.text)) &&
        chat.some((i) => i.role === 'other' && i.text === '[vestlus] Karin Mägi'),
      `${describe(r)} items=${JSON.stringify(chat.map((i) => `${i.id}:${i.role}:${i.text}`))}`,
    )
    check('readPage: the hover-only arrow is not listed before a hover', !chat.some((i) => i.text === 'sõnumi menüü'), JSON.stringify(chat.filter((i) => i.role === 'button').map((i) => i.text)))
    const cutOff = messages()[0]
    const paneScroll = async (): Promise<number> => wa.evaluate(() => document.querySelector('#main .msgs')?.scrollTop ?? -1)
    const cutOffPlace = async (): Promise<{ top: number; paneTop: number; paneBottom: number }> =>
      wa.evaluate(() => {
        const pane = document.querySelector('#main .msgs')?.getBoundingClientRect()
        const row = [...document.querySelectorAll('#main .msgs [role="row"]')].find((r) => r.textContent?.includes('Jõuan küll'))?.getBoundingClientRect()
        return { top: row?.top ?? -1, paneTop: pane?.top ?? -1, paneBottom: pane?.bottom ?? -1 }
      })
    const placeBefore = await cutOffPlace()
    const scrollBefore = await paneScroll()
    r = await send({ kind: 'scrollTo', id: cutOff?.id ?? -1 })
    const placeAfter = await cutOffPlace()
    line(
      'scrollTo',
      'WhatsApp: the message cut off at the top of the pane is scrolled to the middle',
      r !== 'timeout' && r.ok && cutOff?.text === '[sõnum] mina: Jõuan küll, umbes kell kolm.' && placeBefore.top < placeBefore.paneTop && placeAfter.top > placeAfter.paneTop && placeAfter.top < (placeAfter.paneTop + placeAfter.paneBottom) / 2 && (await paneScroll()) < scrollBefore,
      `${describe(r)} before=${JSON.stringify(placeBefore)} after=${JSON.stringify(placeAfter)} scrollTop ${scrollBefore}->${await paneScroll()}`,
    )
    r = await send({ kind: 'readPage' })
    chat = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    check('readPage: after the scroll the first message is in view too', messages()[0]?.text === '[sõnum] Tere! Kas sa jõuad homme?', JSON.stringify(messages().map((i) => i.text)))
    r = await send({ kind: 'clickItem', id: messages()[0]?.id ?? -1 })
    const selected = await wa.evaluate(() => document.querySelector('#main .selected .selectable-text')?.textContent ?? '')
    line('clickItem', 'WhatsApp: a click on a message selects it', r !== 'timeout' && r.ok && selected === 'Tere! Kas sa jõuad homme?', `${describe(r)} selected=${JSON.stringify(selected)}`)
    // Back to the latest messages, as he would scroll (or WhatsApp would on a new message).
    await wa.evaluate(() => {
      const pane = document.querySelector('#main .msgs')
      if (pane) pane.scrollTop = pane.scrollHeight
    })
    r = await send({ kind: 'readPage' })
    chat = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    const karinLastAgain = messages().filter((i) => !i.text.startsWith('[sõnum] mina: ')).at(-1)
    check('readPage: scrolled back to the bottom, Karin\'s last message is listed again', karinLastAgain?.text === '[sõnum] Võta sülearvuti kaasa, palun.', JSON.stringify(messages().map((i) => i.text)))
    const waEvents = async (): Promise<{ menus: number; contextMenus: number; replies: number; deleted: string[] }> => wa.evaluate(() => (window as unknown as { events: { menus: number; contextMenus: number; replies: number; deleted: string[] } }).events)
    const rowCount = async (): Promise<number> => wa.evaluate(() => document.querySelectorAll('#main .msgs [role="row"]').length)
    r = await send({ kind: 'hover', id: karinLastAgain?.id ?? -1 })
    line('hover', 'WhatsApp: resting on Karin\'s last message', r !== 'timeout' && r.ok, describe(r))
    r = await send({ kind: 'readPage' })
    chat = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    const arrows = chat.filter((i) => i.text === 'sõnumi menüü')
    line('readPage', 'WhatsApp: after the hover the message\'s arrow is a button "sõnumi menüü"', r !== 'timeout' && r.ok && arrows.length === 1 && arrows[0]?.role === 'button', `${describe(r)} buttons=${JSON.stringify(chat.filter((i) => i.role === 'button').map((i) => i.text))}`)
    r = await send({ kind: 'clickItem', id: arrows[0]?.id ?? -1 })
    r = await send({ kind: 'readPage' })
    chat = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    const menuItems = chat.filter((i) => i.role === 'option').map((i) => i.text)
    line('clickItem', 'WhatsApp: the arrow opens the menu; its items are listed', r !== 'timeout' && r.ok && (await waEvents()).menus === 1 && ['Vasta', 'Edasta', 'Kustuta sõnum'].every((t) => menuItems.includes(t)), `${describe(r)} options=${JSON.stringify(menuItems)}`)
    r = await send({ kind: 'clickItem', id: chat.find((i) => i.role === 'option' && i.text === 'Kustuta sõnum')?.id ?? -1 })
    r = await send({ kind: 'readPage' })
    chat = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    const dialogButtons = chat.filter((i) => i.text.startsWith('[dialog] ')).map((i) => i.text)
    const dialogFirstWa = chat.length > 0 && chat.every((i, k) => i.text.startsWith('[dialog] ') === k < dialogButtons.length)
    line(
      'readPage',
      'WhatsApp: the confirmation dialog first, its div[role=button]s named by their text',
      r !== 'timeout' && r.ok && dialogFirstWa && ['[dialog] Kustuta minu jaoks', '[dialog] Kustuta kõigi jaoks', '[dialog] Tühista'].every((t) => chat.some((i) => i.role === 'button' && i.text === t)) && messages().length === 0,
      `${describe(r)} items=${JSON.stringify(chat.map((i) => `${i.role}:${i.text}`))}`,
    )
    r = await send({ kind: 'clickItem', id: chat.find((i) => i.text === '[dialog] Kustuta kõigi jaoks')?.id ?? -1 })
    const deleted = (await waEvents()).deleted
    line('clickItem', 'WhatsApp: "Kustuta kõigi jaoks" removes Karin\'s last message', r !== 'timeout' && r.ok && deleted.length === 1 && deleted[0] === 'Võta sülearvuti kaasa, palun.' && (await rowCount()) === 5, `${describe(r)} deleted=${JSON.stringify(deleted)} rows=${await rowCount()}`)
    r = await send({ kind: 'readPage' })
    chat = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    check('readPage: the deleted message is gone from the items, the dialog too', !chat.some((i) => i.text.includes('sülearvuti') || i.text.startsWith('[dialog] ')), JSON.stringify(messages().map((i) => i.text)))
    const mine = messages().find((i) => i.text === '[sõnum] mina: Sobib. Kas võtan midagi kaasa?')
    r = await send({ kind: 'contextMenu', id: mine?.id ?? -1 })
    const afterContext = await waEvents()
    line('contextMenu', 'WhatsApp: a right click on a message opens the page\'s own menu', r !== 'timeout' && r.ok && afterContext.contextMenus === 1 && afterContext.menus === 2, `${describe(r)} events=${JSON.stringify(afterContext)}`)
    r = await send({ kind: 'readPage' })
    chat = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    r = await send({ kind: 'clickItem', id: chat.find((i) => i.role === 'option' && i.text === 'Vasta')?.id ?? -1 })
    check('clickItem: "Vasta" in the context menu', r !== 'timeout' && r.ok && (await waEvents()).replies === 1, describe(r))
    r = await send({ kind: 'hover', id: 999 })
    line('hover', '999 -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))
    r = await send({ kind: 'contextMenu', id: 999 })
    line('contextMenu', '999 -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))
    r = await send({ kind: 'scrollTo', id: 999 })
    line('scrollTo', '999 -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))

    // ---------- M7: a video page (YouTube-like stand-in) ----------
    await send({ kind: 'goTo', url: `${T}/video.html` })
    const video = pageAt(`${T}/video.html`)
    if (!video) throw new Error('video page not found')
    await video.waitForFunction(() => (document.getElementById('v') as HTMLVideoElement).readyState >= 2)
    // The cookie banner is there first: its items come first, marked [dialog]; accepting it removes it.
    r = await send({ kind: 'readPage' })
    const banner = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    const dialogItems = banner.filter((i) => i.text.startsWith('[dialog] '))
    const dialogFirst = banner.every((i, k) => i.text.startsWith('[dialog] ') === k < dialogItems.length)
    line('readPage', 'cookie banner: its items first, marked [dialog]', r !== 'timeout' && r.ok && dialogItems.length === 2 && dialogFirst && dialogItems.some((i) => i.role === 'button' && i.text === '[dialog] Nõustu'), `${describe(r)} items=${JSON.stringify(banner.map((i) => i.text))}`)
    check('readPage: nothing under the banner is listed (the comment field is covered)', !banner.some((i) => i.text === 'Lisa kommentaar'))
    const acceptId = banner.find((i) => i.text === '[dialog] Nõustu')?.id ?? -1
    r = await send({ kind: 'clickItem', id: acceptId })
    const bannerGone = await video.evaluate(() => document.getElementById('cookies') === null)
    line('clickItem', '"[dialog] Nõustu" removes the cookie banner', r !== 'timeout' && r.ok && bannerGone, `${describe(r)} gone=${bannerGone}`)

    r = await send({ kind: 'readPage' })
    const afterBanner = r
    const items = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    const has = (role: string, text: string): boolean => items.some((i) => i.role === role && i.text === text)
    line(
      'readPage',
      'lists links, buttons, fields, the video and a pointer card',
      r !== 'timeout' && r.ok && has('video', 'Esimene video') && has('button', 'Vaata hiljem') && has('field', 'Otsi') && has('field', 'Lisa kommentaar') && has('video', 'praegune video') && has('other', 'Esitusloend') && has('link', 'Mektory') && !items.some((i) => i.text.startsWith('[dialog] ')),
      `${describe(r)} items=${JSON.stringify(items)}`,
    )
    check('readPage: one item per video card, named by its title (thumbnail, title and duration merged)', items.filter((i) => i.text === 'Esimene video').length === 1 && !items.some((i) => /^\d+:\d+$/.test(i.text)), JSON.stringify(items.filter((i) => i.role === 'video').map((i) => i.text)))
    check('readPage: aria-labelledby names the icon button "Loo video"', has('button', 'Loo video'))
    check('readPage: the page heading is an item "[pealkiri] Kevad Mektorys"', has('other', '[pealkiri] Kevad Mektorys'))
    const near = items.filter((i) => i.text.startsWith('[allpool] '))
    const firstNear = near[0]?.id ?? -1
    check('readPage: items below the fold come after the visible ones, marked [allpool]', near.length > 0 && near.length <= 30 && near.some((i) => i.text === '[allpool] Kümnes video') && items.filter((i) => !i.text.startsWith('[allpool] ') && !i.text.startsWith('[pealkiri] ')).every((i) => i.id < firstNear), `near=${JSON.stringify(near.map((i) => i.text))}`)
    r = await send({ kind: 'showHints' })
    line('showHints', 'numbers only the visible items (the [allpool] ids start after them)', r !== 'timeout' && r.ok && r.hints === firstNear - 1, `${describe(r)} first near id=${firstNear}`)
    await video.screenshot({ path: join(repoRoot, 'docs/proof/ext-video-hints.png') })
    await send({ kind: 'hideHints' })
    const tenthId = near.find((i) => i.text === '[allpool] Kümnes video')?.id ?? -1
    r = await send({ kind: 'clickItem', id: tenthId })
    const afterNear = await video.evaluate(() => ({ y: window.scrollY, clicks: (window as unknown as { clicks: string[] }).clicks, url: location.href }))
    line('clickItem', 'an [allpool] item is scrolled to and clicked', r !== 'timeout' && r.ok && afterNear.y > 0 && afterNear.clicks.includes('watch?v=10'), `${describe(r)} ${JSON.stringify(afterNear)}`)
    await send({ kind: 'scroll', direction: 'top' })
    r = await send({ kind: 'readPage' })
    const afterScroll = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    const subscribeId = afterScroll.find((i) => i.text === 'Telli')?.id ?? -1
    r = await send({ kind: 'clickItem', id: subscribeId })
    const subscribeText = await video.evaluate(() => document.getElementById('subscribe')?.textContent)
    line('clickItem', 'a tile that reacts to Enter only: the keyboard fallback', r !== 'timeout' && r.ok && subscribeText === 'Tellitud', `${describe(r)} tile=${JSON.stringify(subscribeText)}`)
    r = await send({ kind: 'readPage' })
    items.splice(0, items.length, ...(r !== 'timeout' && r.ok ? r.page?.items ?? [] : []))
    line('readPage', 'auto-focused search box: kind search, not armed', afterBanner !== 'timeout' && afterBanner.ok && afterBanner.page?.box.kind === 'search' && afterBanner.page.box.armed === false && afterBanner.page.box.label === 'Otsi', describe(afterBanner))
    check('readPage: items ordered top to bottom (search before the comment field)', (items.find((i) => i.text === 'Otsi')?.id ?? 99) < (items.find((i) => i.text === 'Lisa kommentaar')?.id ?? 0))
    check('readPage: hints false, media present', r !== 'timeout' && r.ok && r.page?.hints === false && r.page.media !== null, describe(r))

    const activeId = async (): Promise<string> => video.evaluate(() => document.activeElement?.id || document.activeElement?.tagName || '')
    const commentId = items.find((i) => i.text === 'Lisa kommentaar')?.id ?? -1
    r = await send({ kind: 'focusItem', id: commentId })
    line('focusItem', 'comment field: focused and armed, kind composer', r !== 'timeout' && r.ok && r.box?.armed === true && r.box.kind === 'composer' && (await activeId()) === 'comment', `${describe(r)} focused=${await activeId()}`)
    r = await send({ kind: 'readBox' })
    line('readBox', 'the armed comment field is the box', r !== 'timeout' && r.ok && r.box?.armed === true && r.box.kind === 'composer' && r.box.label === 'Lisa kommentaar', describe(r))
    const commentValue = async (): Promise<string> => video.evaluate(() => (document.getElementById('comment') as HTMLTextAreaElement).value)
    r = await send({ kind: 'setText', text: 'Tore video!' })
    check('setText: into the armed comment field', r !== 'timeout' && r.ok && (await commentValue()) === 'Tore video!', describe(r))
    r = await send({ kind: 'clearField' })
    line('clearField', 'empties the armed comment field', r !== 'timeout' && r.ok && r.box?.text === '' && (await commentValue()) === '', describe(r))
    await send({ kind: 'setText', text: 'Tore video!' })
    r = await send({ kind: 'pressKey', key: 'Enter' })
    const comments = await video.evaluate(() => [...document.querySelectorAll('#comments li')].map((li) => li.textContent))
    line('pressKey', 'Enter posts the comment', r !== 'timeout' && r.ok && comments.length === 1 && comments[0] === 'Tore video!', `${describe(r)} comments=${JSON.stringify(comments)}`)
    r = await send({ kind: 'pressKey', key: 'Escape' })
    line('pressKey', 'Escape blurs the field', r !== 'timeout' && r.ok && (await activeId()) === 'BODY', `${describe(r)} focused=${await activeId()}`)

    r = await send({ kind: 'arm', on: true })
    line('arm', 'on with nothing focused -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))
    await video.evaluate(() => document.getElementById('q')?.focus())
    r = await send({ kind: 'arm', on: true })
    line('arm', 'on arms the focused search box', r !== 'timeout' && r.ok && r.box?.armed === true && r.box.kind === 'search', describe(r))
    r = await send({ kind: 'arm', on: false })
    line('arm', 'off releases it (still present, not armed)', r !== 'timeout' && r.ok && r.box?.present === true && r.box.armed === false, describe(r))
    // A real click (trusted, as an eye tracker's dwell sends it) into a field arms it; "ära kirjuta siia" releases it.
    await video.click('#q')
    r = await send({ kind: 'readBox' })
    line('readBox', 'a real click into the search box arms it', r !== 'timeout' && r.ok && r.box?.armed === true && r.box.kind === 'search' && r.box.label === 'Otsi', describe(r))
    r = await send({ kind: 'arm', on: false })
    line('arm', 'off releases the clicked field', r !== 'timeout' && r.ok && r.box?.present === true && r.box.armed === false, describe(r))
    await video.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())

    const laterId = items.find((i) => i.text === 'Vaata hiljem')?.id ?? -1
    r = await send({ kind: 'clickItem', id: laterId })
    const laterText = await video.evaluate(() => document.getElementById('later')?.textContent)
    line('clickItem', '"Vaata hiljem" is clicked', r !== 'timeout' && r.ok && laterText === 'Lisatud', `${describe(r)} button=${JSON.stringify(laterText)}`)
    const cardId = items.find((i) => i.text === 'Esitusloend')?.id ?? -1
    r = await send({ kind: 'clickItem', id: cardId })
    const clicks = await video.evaluate(() => (window as unknown as { clicks: string[] }).clicks)
    line('clickItem', 'the pointer-cursor card is clicked', r !== 'timeout' && r.ok && clicks.includes('playlist'), `${describe(r)} clicks=${JSON.stringify(clicks)}`)
    r = await send({ kind: 'clickItem', id: 999 })
    line('clickItem', '999 -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))
    r = await send({ kind: 'focusItem', id: laterId })
    line('focusItem', 'a button -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))

    const vstate = async (): Promise<{ paused: boolean; muted: boolean; volume: number; time: number }> =>
      video.evaluate(() => {
        const v = document.getElementById('v') as HTMLVideoElement
        return { paused: v.paused, muted: v.muted, volume: v.volume, time: v.currentTime }
      })
    r = await send({ kind: 'media', action: 'play' })
    line('media', 'play', r !== 'timeout' && r.ok && !(await vstate()).paused, `${describe(r)} ${JSON.stringify(await vstate())}`)
    r = await send({ kind: 'media', action: 'pause' })
    line('media', 'pause', r !== 'timeout' && r.ok && (await vstate()).paused, `${describe(r)} ${JSON.stringify(await vstate())}`)
    r = await send({ kind: 'media', action: 'toggle' })
    line('media', 'toggle resumes', r !== 'timeout' && r.ok && !(await vstate()).paused, `${describe(r)} ${JSON.stringify(await vstate())}`)
    r = await send({ kind: 'media', action: 'unmute' })
    line('media', 'unmute', r !== 'timeout' && r.ok && !(await vstate()).muted, `${describe(r)} ${JSON.stringify(await vstate())}`)
    r = await send({ kind: 'media', action: 'mute' })
    line('media', 'mute', r !== 'timeout' && r.ok && (await vstate()).muted, `${describe(r)} ${JSON.stringify(await vstate())}`)
    r = await send({ kind: 'media', action: 'volumeDown' })
    line('media', 'volumeDown: 1 -> 0.8', r !== 'timeout' && r.ok && Math.abs((await vstate()).volume - 0.8) < 0.01, `${describe(r)} ${JSON.stringify(await vstate())}`)
    r = await send({ kind: 'media', action: 'volumeUp' })
    line('media', 'volumeUp: back to 1 and unmuted', r !== 'timeout' && r.ok && Math.abs((await vstate()).volume - 1) < 0.01 && !(await vstate()).muted, `${describe(r)} ${JSON.stringify(await vstate())}`)
    await video.evaluate(() => {
      ;(document.getElementById('v') as HTMLVideoElement).currentTime = 1
    })
    r = await send({ kind: 'media', action: 'forward' })
    const afterForward = (await vstate()).time
    line('media', 'forward: +10 s', r !== 'timeout' && r.ok && afterForward >= 10 && afterForward < 15, `${describe(r)} t=${afterForward}`)
    r = await send({ kind: 'media', action: 'back' })
    line('media', 'back: -10 s', r !== 'timeout' && r.ok && (await vstate()).time < 5, `${describe(r)} t=${(await vstate()).time}`)
    // Round 8 (29.1): seek by an amount. The fixture video is about 20 s, so 60 s forward clamps to
    // its end; a 5 s seek checks the amount itself. Paused, so the looping video stays where it lands.
    const duration = await video.evaluate(() => (document.getElementById('v') as HTMLVideoElement).duration)
    await video.evaluate(() => {
      const v = document.getElementById('v') as HTMLVideoElement
      v.pause()
      v.currentTime = 1
    })
    r = await send({ kind: 'media', action: 'forward', seconds: 5 })
    const seek5 = (await vstate()).time
    line('media', 'seek forward seconds 5: 1 -> 6 (+-1)', r !== 'timeout' && r.ok && Math.abs(seek5 - 6) <= 1, `${describe(r)} t=${seek5}`)
    r = await send({ kind: 'media', action: 'forward', seconds: 60 })
    const seek60 = (await vstate()).time
    line('media', `seek forward seconds 60: clamped to the end (duration ${duration.toFixed(3)} s)`, r !== 'timeout' && r.ok && Math.abs(seek60 - duration) < 0.05, `${describe(r)} t=${seek60} duration=${duration}`)
    r = await send({ kind: 'media', action: 'back', seconds: 5 })
    const back5 = (await vstate()).time
    line('media', 'seek back seconds 5: end -> end - 5 (+-1)', r !== 'timeout' && r.ok && Math.abs(back5 - (duration - 5)) <= 1, `${describe(r)} t=${back5}`)
    r = await send({ kind: 'media', action: 'back', seconds: 60 })
    const back60 = (await vstate()).time
    line('media', 'seek back seconds 60: clamped to 0', r !== 'timeout' && r.ok && back60 === 0, `${describe(r)} t=${back60}`)
    await video.evaluate(() => (document.getElementById('v') as HTMLVideoElement).play())
    r = await send({ kind: 'media', action: 'exitFullscreen' })
    line('media', 'exitFullscreen when not fullscreen is fine', r !== 'timeout' && r.ok, describe(r))
    r = await send({ kind: 'readPage' })
    check('readPage: media state follows the element', r !== 'timeout' && r.ok && r.page?.media?.playing === true && r.page.media.muted === false && Math.abs(r.page.media.volume - 1) < 0.01, describe(r))

    // Round 4: a card's menu button shows on hover only; the page's heading is a marker, not a text item twice.
    r = await send({ kind: 'readPage' })
    const cards = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    check('readPage: the cards\' hover-only menu buttons are not listed before a hover', !cards.some((i) => i.text === 'Toimingute menüü'), JSON.stringify(cards.filter((i) => i.role === 'button').map((i) => i.text)))
    check('readPage: the heading is listed once (as [pealkiri], not again as text)', cards.filter((i) => i.text.includes('Kevad Mektorys')).length === 1, JSON.stringify(cards.filter((i) => i.role === 'text' || i.role === 'other').map((i) => i.text)))
    r = await send({ kind: 'hover', id: cards.find((i) => i.role === 'video' && i.text === 'Esimene video')?.id ?? -1 })
    r = await send({ kind: 'readPage' })
    const hoveredCards = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
    const menus = hoveredCards.filter((i) => i.text === 'Toimingute menüü')
    line('hover', 'a video card: its menu button appears, one only', r !== 'timeout' && r.ok && menus.length === 1 && menus[0]?.role === 'button', `${describe(r)} buttons=${JSON.stringify(hoveredCards.filter((i) => i.role === 'button').map((i) => i.text))}`)

    // The search leaves the page (a hash change here): last on this page.
    ;[r, ms] = await timed({ kind: 'siteSearch', query: 'kassid' })
    line('siteSearch', 'types into the header search and submits', r !== 'timeout' && r.ok && video.url().endsWith('#otsing=kassid'), `${describe(r)} (${ms} ms) url=${video.url()}`)
    r = await send({ kind: 'readBox' })
    check('siteSearch: the search box is present but not armed', r !== 'timeout' && r.ok && r.box?.present === true && r.box.armed === false && r.box.kind === 'search', describe(r))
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

    // ---------- round 3: editing inside the field (essay.html: a contenteditable and a textarea with the same text) ----------
    await send({ kind: 'goTo', url: `${T}/essay.html` })
    const essay = pageAt(`${T}/essay.html`)
    if (!essay) throw new Error('essay page not found')
    const ORIGINAL = [
      'Eesti suvi on lühike. Päike paistab hilisõhtuni ja metsad on täis marju. Lapsed ujuvad järves.',
      'Sügis toob vihma. Lehed langevad puudelt ja õhtud lähevad pimedaks. Koolid alustavad septembris.',
      'Talv on pikk ja pime. Lumi katab maa ja järved jäätuvad.',
    ].join('\n')
    for (const id of ['essay-area', 'essay'] as const) {
      const kind = id === 'essay' ? 'contenteditable' : 'textarea'
      const textOf = async (): Promise<string> => essay.evaluate((i) => (window as unknown as { textOf: (id: string) => string }).textOf(i), id)
      const selected = async (): Promise<string | null> => essay.evaluate((i) => (window as unknown as { selectedText: (id: string) => string | null }).selectedText(i), id)
      const caretAt = async (): Promise<number> => essay.evaluate((i) => (window as unknown as { caretAt: (id: string) => number }).caretAt(i), id)
      await essay.evaluate((i) => document.getElementById(i)?.focus(), id)
      r = await send({ kind: 'arm', on: true })
      check(`${kind}: armed`, r !== 'timeout' && r.ok && r.box?.armed === true && r.box.text === ORIGINAL, describe(r))

      r = await send({ kind: 'caret', to: { find: 'vihma', where: 'after' } })
      r = await send({ kind: 'typeText', text: 'ja tuult' })
      let text = await textOf()
      line('typeText', `${kind}: after a found word, a space before, none before the full stop`, r !== 'timeout' && r.ok && text.includes('Sügis toob vihma ja tuult. Lehed') && r.box?.text === text, `${describe(r)}`)
      r = await send({ kind: 'caret', to: { find: 'metsad', where: 'before' } })
      line('caret', `${kind}: find before`, r !== 'timeout' && r.ok && (await caretAt()) === ORIGINAL.indexOf('metsad'), `${describe(r)} caret=${await caretAt()}`)
      r = await send({ kind: 'typeText', text: 'Suured' })
      text = await textOf()
      line('typeText', `${kind}: mid-sentence, a small first letter, spaces on both sides`, r !== 'timeout' && r.ok && text.includes('ja suured metsad on täis marju.'), describe(r))

      r = await send({ kind: 'caret', to: { find: 'puudelt', where: 'before' } })
      r = await send({ kind: 'select', what: 'sentence' })
      line('select', `${kind}: the sentence at the caret with its trailing space`, r !== 'timeout' && r.ok && (await selected()) === 'Lehed langevad puudelt ja õhtud lähevad pimedaks. ', `${describe(r)} selected=${JSON.stringify(await selected())}`)
      r = await send({ kind: 'pressKey', key: 'Backspace' })
      text = await textOf()
      line('pressKey', `${kind}: Backspace removes the selected sentence`, r !== 'timeout' && r.ok && text.includes('Sügis toob vihma ja tuult. Koolid alustavad septembris.'), describe(r))

      r = await send({ kind: 'select', what: 'lastWord' })
      line('select', `${kind}: the last word with the space before it`, r !== 'timeout' && r.ok && (await selected()) === ' jäätuvad.', `${describe(r)} selected=${JSON.stringify(await selected())}`)
      await send({ kind: 'pressKey', key: 'Backspace' })
      text = await textOf()
      check(`${kind}: Backspace removes the last word`, text.endsWith('Lumi katab maa ja järved'), JSON.stringify(text.slice(-40)))

      r = await send({ kind: 'caret', to: { find: 'paistab', where: 'after' } })
      r = await send({ kind: 'caret', to: 'sentenceStart' })
      line('caret', `${kind}: sentenceStart`, r !== 'timeout' && r.ok && (await caretAt()) === ORIGINAL.indexOf('Päike'), `${describe(r)} caret=${await caretAt()}`)
      r = await send({ kind: 'caret', to: 'sentenceEnd' })
      line('caret', `${kind}: sentenceEnd is after the full stop`, r !== 'timeout' && r.ok && (await caretAt()) === (await textOf()).indexOf('marju.') + 'marju.'.length, `${describe(r)} caret=${await caretAt()}`)
      r = await send({ kind: 'caret', to: 'wordBack' })
      r = await send({ kind: 'caret', to: 'wordBack' })
      r = await send({ kind: 'caret', to: 'wordBack' })
      r = await send({ kind: 'typeText', text: 'väga' })
      text = await textOf()
      line('caret', `${kind}: wordBack three times, then typing lands before "on"`, r !== 'timeout' && r.ok && text.includes('ja suured metsad väga on täis marju.'), describe(r))
      r = await send({ kind: 'pressKey', key: 'Undo' })
      text = await textOf()
      line('pressKey', `${kind}: Undo takes the typed word back`, r !== 'timeout' && r.ok && text.includes('ja suured metsad on täis marju.') && !text.includes('väga'), `${describe(r)} text=${JSON.stringify(text.slice(0, 120))}`)
      r = await send({ kind: 'pressKey', key: 'Redo' })
      text = await textOf()
      line('pressKey', `${kind}: Redo brings it back`, r !== 'timeout' && r.ok && text.includes('metsad väga on'), describe(r))

      r = await send({ kind: 'caret', to: 'end' })
      r = await send({ kind: 'pressKey', key: 'Backspace', times: 3 })
      text = await textOf()
      line('pressKey', `${kind}: Backspace times 3 deletes three letters`, r !== 'timeout' && r.ok && text.endsWith('ja jär'), `${describe(r)} end=${JSON.stringify(text.slice(-12))}`)
      r = await send({ kind: 'caret', to: 'lineStart' })
      r = await send({ kind: 'typeText', text: 'Lõpuks:' })
      text = await textOf()
      line('caret', `${kind}: lineStart, typing before the line`, r !== 'timeout' && r.ok && text.includes('\nLõpuks: Talv on pikk'), describe(r))
      r = await send({ kind: 'caret', to: 'start' })
      r = await send({ kind: 'pressKey', key: 'ArrowDown' })
      r = await send({ kind: 'pressKey', key: 'ArrowRight', times: 5 })
      line('pressKey', `${kind}: ArrowDown then ArrowRight times 5`, r !== 'timeout' && r.ok && (await caretAt()) === (await textOf()).indexOf('\n') + 6, `${describe(r)} caret=${await caretAt()}`)
      r = await send({ kind: 'pressKey', key: 'End' })
      r = await send({ kind: 'pressKey', key: 'ArrowUp' })
      r = await send({ kind: 'pressKey', key: 'Home' })
      line('pressKey', `${kind}: End, ArrowUp, Home is the start`, r !== 'timeout' && r.ok && (await caretAt()) === 0, `${describe(r)} caret=${await caretAt()}`)
      r = await send({ kind: 'select', what: { find: 'Talv' } })
      line('select', `${kind}: find selects the word`, r !== 'timeout' && r.ok && (await selected()) === 'Talv', `${describe(r)} selected=${JSON.stringify(await selected())}`)
      r = await send({ kind: 'pressKey', key: 'Delete' })
      text = await textOf()
      // innerText collapses the two spaces left behind in the contenteditable; the textarea keeps both.
      line('pressKey', `${kind}: Delete removes the selection`, r !== 'timeout' && r.ok && /Lõpuks:\s{1,2}on pikk/u.test(text), describe(r))
      r = await send({ kind: 'select', what: { find: 'kooli' } })
      line('select', `${kind}: "kooli" finds "Koolid" (one word, a case ending)`, r !== 'timeout' && r.ok && (await selected()) === 'Koolid', `${describe(r)} selected=${JSON.stringify(await selected())}`)
      r = await send({ kind: 'caret', to: { find: 'kartul', where: 'before' } })
      line('caret', `${kind}: a word that is not there -> not_found`, r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))
      r = await send({ kind: 'select', what: 'all' })
      r = await send({ kind: 'typeText', text: 'kõik uus' })
      text = await textOf()
      line('typeText', `${kind}: over select all, capitalised at the start`, r !== 'timeout' && r.ok && text === 'Kõik uus' && r.box?.text === 'Kõik uus', describe(r))
      await send({ kind: 'arm', on: false })
    }
    await essay.evaluate(() => document.getElementById('essay')?.focus())
    r = await send({ kind: 'pressKey', key: 'Tab' })
    const tabbedTo = await essay.evaluate(() => document.activeElement?.id ?? '')
    line('pressKey', 'Tab moves to the next field and arms it', r !== 'timeout' && r.ok && tabbedTo === 'essay-area' && r.box?.armed === true && r.box.label === 'Kirjand tekstina', `${describe(r)} focused=${tabbedTo}`)
    await send({ kind: 'arm', on: false })
    await essay.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    // ---------- round 8, document mode (29.2): two paragraphs, a sentence made italic; the Docs key path and M5 ----------
    {
      // The engine's loop for one utterance, with the real rules: the box, the step, its commands, the result.
      let docSession = initialInpage('et')
      const speakTo = async (utterance: string): Promise<ReturnType<typeof inpageStep>> => {
        const read = await send({ kind: 'readBox' })
        const box = read !== 'timeout' && read.ok && read.box ? (read.box as BoxState) : { present: false, text: '', armed: false }
        const step = inpageStep(docSession, utterance, box)
        let last: BrowserResult = { ok: true }
        for (const command of step.commands) {
          const answer = await send(command)
          last = answer === 'timeout' ? { ok: false, code: 'failed', message: 'timeout' } : (answer as BrowserResult)
          if (!last.ok) break
        }
        docSession = inpageResult(step.session, step.commands, last).session
        return step
      }
      const isDocumentBox = (x: Result | 'timeout'): boolean => x !== 'timeout' && x.ok && (x.box as { document?: boolean } | undefined)?.document === true

      // The essay editor emptied to one paragraph, as an editor starts: a textbox of blocks, so a document.
      await essay.evaluate(() => {
        const el = document.getElementById('essay')
        if (el) el.innerHTML = '<div><br></div>'
        el?.focus()
      })
      r = await send({ kind: 'arm', on: true })
      check('document mode: the emptied essay editor is a document', isDocumentBox(r), describe(r))
      for (const u of ['eesti suvi on lühike', 'punkt', 'päike paistab hilisõhtuni', 'punkt', 'uus lõik', 'sügis toob vihma', 'punkt', 'lehed langevad puudelt', 'punkt']) await speakTo(u)
      const ESSAY = 'Eesti suvi on lühike. Päike paistab hilisõhtuni.\nSügis toob vihma. Lehed langevad puudelt.'
      const essayText = async (): Promise<string> => essay.evaluate(() => (window as unknown as { textOf: (id: string) => string }).textOf('essay'))
      const blocks = await essay.evaluate(() => [...(document.getElementById('essay')?.children ?? [])].map((c) => c.textContent))
      line('format', 'essay: two paragraphs dictated ("punkt", "uus lõik")', (await essayText()) === ESSAY && blocks.length >= 2, `${JSON.stringify(await essayText())} blocks=${JSON.stringify(blocks)}`)
      await speakTo('mine sõna paistab ette')
      const selectStep = await speakTo('vali see lause')
      const italicStep = await speakTo('kaldkirja')
      const styled = await essay.evaluate(() => {
        const el = document.getElementById('essay')
        const marks = [...(el?.querySelectorAll('i, em, [style*="italic"]') ?? [])]
        return { count: marks.length, text: marks.map((m) => m.textContent ?? '').join('|'), html: el?.innerHTML ?? '' }
      })
      line(
        'format',
        'essay: "vali see lause", "kaldkirja": <i> around exactly sentence 2',
        selectStep.commands[0]?.kind === 'select' && italicStep.commands[0]?.kind === 'format' && styled.count === 1 && styled.text === 'Päike paistab hilisõhtuni.',
        JSON.stringify(styled),
      )
      check('essay: the words are unchanged by the formatting', (await essayText()) === ESSAY, JSON.stringify(await essayText()))
      await essay.locator('#essay').screenshot({ path: join(here, 'out/essay.png') })
      copyFileSync(join(here, 'out/essay.png'), join(repoRoot, 'docs/proof/r8-essay.png'))
      // A textarea has no italics: the page says so instead of doing nothing.
      await send({ kind: 'arm', on: false })
      await essay.evaluate(() => document.getElementById('essay-area')?.focus())
      r = await send({ kind: 'format', style: 'bold' })
      line('format', 'textarea: bold refused, the box untouched', r !== 'timeout' && !r.ok && r.code === 'failed', describe(r))
      // F2 (30.3): the same textarea at 600 characters is a document; given a Send button beside it, it is a message box and "saada" presses Send.
      await essay.evaluate(() => {
        const area = document.getElementById('essay-area')
        if (area instanceof HTMLTextAreaElement) area.value = 'Eesti suvi on lühike ja päike paistab. '.repeat(16).trim()
      })
      r = await send({ kind: 'arm', on: true })
      const longChars = await essay.evaluate(() => (document.getElementById('essay-area') as HTMLTextAreaElement | null)?.value.length ?? 0)
      check('F2: a 600-character textarea with no send button is a document', longChars >= 600 && isDocumentBox(r), `${longChars} chars ${describe(r)}`)
      await essay.evaluate(() => {
        const area = document.getElementById('essay-area')
        if (!(area instanceof HTMLTextAreaElement)) return
        const button = document.createElement('button')
        button.id = 'f2-send'
        button.type = 'button'
        button.textContent = 'Send'
        button.addEventListener('click', () => {
          ;(window as unknown as { f2Sent?: string }).f2Sent = area.value
          area.value = ''
        })
        area.after(button)
        area.focus()
      })
      docSession = initialInpage('et')
      r = await send({ kind: 'readBox' })
      check('F2: with a Send button beside it the long textarea is not a document', r !== 'timeout' && r.ok && !isDocumentBox(r) && (r.box as { send?: boolean } | undefined)?.send === true, describe(r))
      const f2Step = await speakTo('saada')
      const f2Sent = await essay.evaluate(() => (window as unknown as { f2Sent?: string }).f2Sent ?? '')
      line('pressSend', 'F2: long textarea with a Send button: "saada" sends', f2Step.commands[0]?.kind === 'pressSend' && f2Sent.length >= 600, `commands=${JSON.stringify(f2Step.commands.map((c) => c.kind))} sent=${f2Sent.length} chars line=${JSON.stringify(f2Step.line)}`)
      await essay.evaluate(() => document.getElementById('f2-send')?.remove())
      await send({ kind: 'arm', on: false })
      await essay.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())

      // Lane EXIT, finding 5 (review 2): a search while YouTube's cookie consent covers the page (the stand-in
      // trimmed from the real one), a dialog that covers nothing on a page without a search, and the search once
      // the consent is answered.
      const youtubeHtml = readFileSync(join(here, 'fixtures/youtube.html'), 'utf8')
      const dialogNoSearch =
        '<!doctype html><html lang="et"><head><meta charset="utf-8"><title>Teade</title></head><body><main><h1>Leht ilma otsinguta</h1><p>Siin ei ole otsingukasti.</p></main>' +
        '<div role="dialog" aria-label="Teade" style="position:fixed;right:16px;bottom:16px;width:260px;padding:12px;background:#fff;border:1px solid #888"><p>Uus teade</p><button>Sulge</button></div></body></html>'
      await ctx.route('https://www.youtube.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: youtubeHtml }))
      await ctx.route('https://dialog.stand-in.test/**', (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: dialogNoSearch }))
      const searchKids = { kind: 'siteSearch', query: 'lastelaulud' } as const
      const searchLine = (res: Result | 'timeout'): string => (res !== 'timeout' && !res.ok ? STRINGS.et.browserFailed(searchKids, res.code, res.message) : '')
      const youtubeTab = (): Page | undefined => ctx.pages().find((p) => !p.isClosed() && p.url().startsWith('https://www.youtube.com'))
      const consentUp = async (p: Page | undefined): Promise<boolean> => (await p?.evaluate(() => (globalThis as unknown as { consentShown?: () => boolean }).consentShown?.() === true).catch(() => false)) === true
      await send({ kind: 'goTo', url: 'https://www.youtube.com/' })
      await youtubeTab()?.waitForFunction(() => (globalThis as unknown as { consentShown?: () => boolean }).consentShown?.() === true, undefined, { timeout: 5000 })
      r = await send(searchKids)
      const behindLine = searchLine(r)
      line('siteSearch', 'EXIT 5 (i): behind YouTube’s consent the line says to answer the window, naming its buttons', behindLine.startsWith('Otsing on lehe akna taga') && behindLine.includes('„nõustu kõigiga“') && behindLine.includes('„keeldu kõigist“'), `${describe(r)} line=${JSON.stringify(behindLine)} consent=${await consentUp(youtubeTab())}`)
      await send({ kind: 'goTo', url: 'https://dialog.stand-in.test/' })
      r = await send(searchKids)
      line('siteSearch', 'EXIT 5 (ii): a dialog that covers nothing, no search field: the old line, not the window line', searchLine(r) === 'Sellel lehel ei ole otsingut. Ütle „otsi googlest“.', `${describe(r)} line=${JSON.stringify(searchLine(r))}`)
      await send({ kind: 'goTo', url: 'https://www.youtube.com/' })
      const answered = youtubeTab()
      await answered?.click('#accept', { timeout: 5000 }).catch(() => undefined)
      await new Promise((resolve) => setTimeout(resolve, 800))
      await answered?.waitForLoadState('domcontentloaded').catch(() => undefined)
      const consentAfter = await consentUp(answered)
      r = await send(searchKids)
      await answered?.waitForURL(/\/results\?search_query=lastelaulud/, { timeout: 5000 }).catch(() => undefined)
      line('siteSearch', 'EXIT 5 (iii): with the consent answered the search runs (results for lastelaulud)', !consentAfter && /\/results\?search_query=lastelaulud/.test(answered?.url() ?? ''), `${describe(r)} consent=${consentAfter} url=${answered?.url() ?? '-'}`)

      // The Google Docs stand-in, served at docs.google.com (page.ts recognises Docs by its hostname).
      const DOCS = 'https://docs.google.com/document/d/stand-in/edit'
      const docsHtml = readFileSync(join(here, 'fixtures/docs.html'), 'utf8')
      await ctx.route('https://docs.google.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: docsHtml }))
      await send({ kind: 'goTo', url: DOCS })
      const docsPage = pageAt(DOCS)
      if (!docsPage) throw new Error('docs stand-in not found')
      await docsPage.waitForFunction(() => document.querySelector('iframe')?.contentDocument?.querySelector('[contenteditable]')?.getAttribute('data-wired') === '1', undefined, { timeout: 5000 })
      const received = async (): Promise<string> => docsPage.evaluate(() => (window as unknown as { docsReceived: string }).docsReceived)
      const chords = async (): Promise<string[]> => docsPage.evaluate(() => (window as unknown as { docsChords: string[] }).docsChords)
      docSession = initialInpage('et')
      r = await send({ kind: 'readBox' })
      check('Docs stand-in: readBox is Google Docs, a document', isDocumentBox(r) && r !== 'timeout' && r.ok && r.box?.label === 'Google Docs', describe(r))
      await speakTo('tere')
      await speakTo('punkt')
      // REVIEW-R3 M5: past DOCS_TYPED_RESET_MS (4 s) the memory of what Ütle typed used to empty, and the next sentence was glued on.
      await new Promise((resolve) => setTimeout(resolve, 4500))
      await speakTo('uus lause on siin')
      line('setText', 'Docs M5: after the 4 s reset, "Tere. Uus lause on siin"', (await received()) === 'Tere. Uus lause on siin', JSON.stringify(await received()))
      const CHORDS: ReadonlyArray<readonly [string, string]> = [
        ['paksuks', 'Ctrl+B'],
        ['kaldkirja', 'Ctrl+I'],
        ['allajoonitud', 'Ctrl+U'],
        ['pealkirjaks', 'Ctrl+Alt+1'],
        ['tavaline tekst', 'Ctrl+Alt+0'],
        ['loendiks', 'Ctrl+Shift+8'],
      ]
      for (const [u, want] of CHORDS) {
        const before = (await chords()).length
        await speakTo(u)
        const now = await chords()
        line('format', `Docs: "${u}" sends ${want}`, now.length === before + 1 && now.at(-1) === want, JSON.stringify(now.slice(before)))
      }
      await speakTo('uus lõik')
      await speakTo('teine lõik')
      line('format', 'Docs: "uus lõik" is Enter Enter; the paragraph starts', (await received()) === 'Tere. Uus lause on siin\n\nTeine lõik', JSON.stringify(await received()))
      const sendStep = await speakTo('saada')
      check('Docs: "saada" runs nothing and says so', sendStep.commands.length === 0 && sendStep.line === 'Dokumendis ei saadeta.', sendStep.line)
      await docsPage.screenshot({ path: join(here, 'out/docs.png') })
      await ctx.unroute('https://docs.google.com/**')
    }
    await send({ kind: 'goTo', url: `${T}/page-one.html` })
    r = await send({ kind: 'typeText', text: 'tere' })
    line('typeText', 'page without a field -> not_found', r !== 'timeout' && !r.ok && r.code === 'not_found', describe(r))

    // ---------- bar: handled by the worker, every strip follows the stored state ----------
    const stripHidden = async (): Promise<boolean> => sw.evaluate(async () => ((await chrome.storage.session.get('stripState')).stripState as { hidden?: boolean } | undefined)?.hidden === true)
    r = await send({ kind: 'bar', show: false })
    line('bar', 'show false: stripState.hidden true', r !== 'timeout' && r.ok && (await stripHidden()), describe(r))
    r = await send({ kind: 'bar', show: true })
    line('bar', 'show true: stripState.hidden false', r !== 'timeout' && r.ok && !(await stripHidden()), describe(r))

    // ---------- zoom: Chrome's tab zoom, stepped by the worker; the strip scales with the page ----------
    const zoomNow = async (): Promise<number> =>
      sw.evaluate(async (windowId) => {
        const [t] = await chrome.tabs.query({ active: true, windowId })
        return t?.id === undefined ? -1 : Math.round((await chrome.tabs.getZoom(t.id)) * 100) / 100
      }, targetWindowId)
    const stripSize = async (): Promise<{ height: number; heardPx: number } | null> =>
      sw.evaluate(async (windowId) => {
        const [t] = await chrome.tabs.query({ active: true, windowId })
        if (t?.id === undefined) return null
        const m = (await chrome.tabs.sendMessage(t.id, { type: 'utle-strip-measure' }).catch(() => null)) as { strip: { height: number }; heardPx: number } | null
        return m ? { height: m.strip.height, heardPx: m.heardPx } : null
      }, targetWindowId)
    const sizeAtOne = await stripSize()
    r = await send({ kind: 'zoom', direction: 'in' })
    line('zoom', 'in from 100% -> 110%', r !== 'timeout' && r.ok && (await zoomNow()) === 1.1, `${describe(r)} zoom=${await zoomNow()}`)
    r = await send({ kind: 'zoom', direction: 'in' })
    line('zoom', 'in again -> 125%', r !== 'timeout' && r.ok && (await zoomNow()) === 1.25, `${describe(r)} zoom=${await zoomNow()}`)
    r = await send({ kind: 'zoom', direction: 'in' })
    line('zoom', 'in again -> 150%', r !== 'timeout' && r.ok && (await zoomNow()) === 1.5, `${describe(r)} zoom=${await zoomNow()}`)
    const sizeAtOneAndAHalf = await stripSize()
    // The strip is drawn in the page's CSS pixels, so it zooms with the page: the same CSS size, 1.5 times as big on screen.
    check(
      'strip still measures at 150% (same CSS size as at 100%)',
      sizeAtOne !== null && sizeAtOneAndAHalf !== null && sizeAtOneAndAHalf.height === sizeAtOne.height && sizeAtOneAndAHalf.heardPx === sizeAtOne.heardPx && sizeAtOne.height > 0,
      `at 100%=${JSON.stringify(sizeAtOne)} at 150%=${JSON.stringify(sizeAtOneAndAHalf)}`,
    )
    r = await send({ kind: 'zoom', direction: 'out' })
    line('zoom', 'out from 150% -> 125%', r !== 'timeout' && r.ok && (await zoomNow()) === 1.25, `${describe(r)} zoom=${await zoomNow()}`)
    r = await send({ kind: 'zoom', direction: 'reset' })
    line('zoom', 'reset -> 100%', r !== 'timeout' && r.ok && (await zoomNow()) === 1, `${describe(r)} zoom=${await zoomNow()}`)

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

    // ---------- wake word and places (29.4): a place saved by voice and opened by its noun, Minu kohad on the settings page, the wake mode's wiring ----------
    {
      const extensionId = new URL(sw.url()).host
      const storedPlaces = async (): Promise<unknown> => sw.evaluate(async () => (await chrome.storage.local.get('places')).places)
      // On page two he says "lisa koht uudised": the real rules of places.ts make the command the engine sends.
      const newsPage = `${T}/page-two.html`
      await send({ kind: 'goTo', url: newsPage })
      const voice = placeVoice('lisa koht uudised', false)
      const saveCommand = voice?.noun ? { kind: 'savePlace', noun: voice.noun } : null
      r = saveCommand === null ? 'timeout' : await send(saveCommand)
      const savedRows = placeRowsFrom(await storedPlaces())
      line('savePlace', '"lisa koht uudised" on page two -> his row', r !== 'timeout' && r.ok && r.tab?.url === newsPage && JSON.stringify(savedRows) === JSON.stringify([{ noun: 'uudised', url: newsPage }]), `${describe(r)} command=${JSON.stringify(saveCommand)} rows=${JSON.stringify(savedRows)}`)
      // Elsewhere, "vaata uudiseid" opens it.
      await send({ kind: 'goTo', url: `${T}/page-three.html` })
      const place = placeCommand('vaata uudiseid', placesFrom(await storedPlaces()))
      r = place === null ? 'timeout' : await send({ kind: 'goTo', url: place.url })
      const opened = await activeTab()
      line('goTo', '"vaata uudiseid" from page three -> page two', r !== 'timeout' && r.ok && opened?.url === newsPage && opened.title === 'Page two', `${describe(r)} place=${JSON.stringify(place)} tab=${JSON.stringify(opened)}`)

      const options = await ctx.newPage()
      await options.setViewportSize({ width: 1280, height: 1100 })
      await options.goto(`chrome-extension://${extensionId}/options.html#kohad`)
      await options.waitForSelector('#placeList .place-item', { timeout: 5000 }).catch(() => undefined)
      const listed = await options.evaluate(() => [...document.querySelectorAll<HTMLElement>('#placeList .place-item')].map((e) => e.dataset.noun ?? ''))
      const shownVoice = await options.evaluate(() => document.querySelector('#placeList .place-item[data-noun="uudised"] .place-url')?.textContent ?? '')
      check('kohad: the settings page lists the seven places, uudised as saved by voice', JSON.stringify(listed) === JSON.stringify(['uudised', 'raadio', 'ilm', 'mail', 'kalender', 'kaart', 'video']) && shownVoice === newsPage, `${JSON.stringify(listed)} uudised=${shownVoice}`)
      // The helper's path: the form adds a place that has no default.
      const bank = `${T}/page-one.html`
      await options.mouse.move(0, 0)
      await options.fill('#placeNoun', 'pank')
      await options.fill('#placeUrl', bank)
      await options.click('#placeAdd')
      const twoRows = await waitUntil(async () => placeRowsFrom(await storedPlaces()).length === 2, 3000)
      const shownBank = await options.evaluate(() => document.querySelector('#placeList .place-item[data-noun="pank"] .place-url')?.textContent ?? '')
      check('kohad: the form adds a place of his own (pank)', twoRows && shownBank === bank, `rows=${JSON.stringify(placeRowsFrom(await storedPlaces()))} shown=${shownBank}`)
      // The page keeps the strip's height free at its end (options.html pads <main>): scrolled to the bottom,
      // the last of the page ends above the bar, so nothing on it stays hidden under the strip.
      await options.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await options.waitForTimeout(200)
      const clear = await options.evaluate(() => {
        const end = document.querySelector('main')?.lastElementChild?.getBoundingClientRect().bottom ?? -1
        const pad = Number.parseFloat(getComputedStyle(document.documentElement).paddingBottom) || 0
        return { pageEnd: Math.round(end), barTop: Math.round(window.innerHeight - pad), pad }
      })
      check('kohad: scrolled to the end, the settings page ends above the strip', clear.pad >= 96 && clear.pageEnd > 0 && clear.pageEnd <= clear.barTop, JSON.stringify(clear))
      await mkdir(join(extensionDir, 'test/out'), { recursive: true })
      // The whole section in one picture: a tall window, so the strip sits below it.
      await options.setViewportSize({ width: 1280, height: 1900 })
      await options.evaluate(() => document.getElementById('kohad')?.scrollIntoView({ block: 'start' }))
      await options.waitForTimeout(200)
      await options.locator('#kohad').screenshot({ path: join(extensionDir, 'test/out/places.png') })
      await options.setViewportSize({ width: 1280, height: 1100 })

      // Wake mode: the choice shows the word's field, the word is stored, and the offscreen document is made with it.
      const wakeChoice = options.locator('#listenMode .choice').nth(2)
      await wakeChoice.scrollIntoViewIfNeeded()
      await options.mouse.move(0, 0)
      await wakeChoice.click()
      const panelShown = await waitUntil(async () => (await options.evaluate(() => document.getElementById('wakePanel')?.hidden === false)) === true, 3000)
      await options.fill('#wakeWord', 'Kuule')
      await options.mouse.move(0, 0)
      await options.click('#wakeWordSave')
      const offscreenUrl = async (): Promise<string> =>
        sw.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] }))[0]?.documentUrl ?? '')
      const wakeDoc = await waitUntil(async () => (await offscreenUrl()).includes('&wake=Kuule'), 5000)
      const word = await sw.evaluate(async () => (await chrome.storage.local.get('wakeWord')).wakeWord)
      check('wake: the mode shows the word field, stores the word, and the offscreen document gets &wake=', panelShown && word === 'Kuule' && wakeDoc, `panel=${panelShown} word=${JSON.stringify(word)} offscreen=${await offscreenUrl()}`)
      await options.locator('#listenMode').screenshot({ path: join(extensionDir, 'test/out/wake-settings.png') })
      // Back to the toggle: the document made for wake mode is replaced by one without the gate.
      await options.mouse.move(0, 0)
      await options.locator('#listenMode .choice').nth(0).click()
      const replaced = await waitUntil(async () => {
        const url = await offscreenUrl()
        return url.includes('/offscreen.html?') && !url.includes('&wake=')
      }, 5000)
      check('wake: back to the toggle, a new offscreen document without &wake=', replaced, `offscreen=${await offscreenUrl()}`)
      await options.close()

      // "eemalda koht uudised": his row hides it, so the default is gone too.
      r = await send({ kind: 'removePlace', noun: 'uudised' })
      const afterRemove = placesFrom(await storedPlaces())
      line('removePlace', '"eemalda koht uudised" -> no uudised place', r !== 'timeout' && r.ok && !afterRemove.some((p) => p.noun === 'uudised') && placeCommand('vaata uudiseid', afterRemove) === null, `${describe(r)} nouns=${afterRemove.map((p) => p.noun).join(',')}`)
      await sw.evaluate(() => chrome.storage.local.remove(['places', 'wakeWord']))
    }
    // ---------- end of wake word and places ----------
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

    // ---------- real pages (round 9, 30.4): faults the measurement on the real sites showed, on their trimmed markup ----------
    {
      /** The page's own `read page` answer (the sentences the reader would speak), run as background.ts runInPage does. */
      const readSentences = async (url: string): Promise<string[]> =>
        (await sw.evaluate(`(async () => {
          const tab = (await chrome.tabs.query({})).find((t) => t.url === ${JSON.stringify(url)})
          if (!tab || tab.id === undefined) return []
          await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['dist/page.js'] })
          const [frame] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: (c) => globalThis.__utle.run(c), args: [{ kind: 'read', what: 'page', site: null }] })
          return (frame && frame.result && frame.result.reading && frame.result.reading.sentences) || []
        })()`)) as string[]

      await send({ kind: 'goTo', url: `${T}/real-err.html` })
      const errSaid = await readSentences(`${T}/real-err.html`)
      line('read', 'err.ee: the lead opening with the headline is not read twice', errSaid[0] === 'Veebikasiinode maksulangetus pole seni toonud lubatud lisaraha' && errSaid[1]?.startsWith('Kultuurkapital hoiatab') === true, JSON.stringify(errSaid.slice(0, 3)))

      await send({ kind: 'goTo', url: `${T}/real-postimees.html` })
      const pmSaid = await readSentences(`${T}/real-postimees.html`)
      const teaser = pmSaid.filter((s) => /Tellijana|lugemisõigus|Digiajakirjad|Digipakett/.test(s))
      line('read', 'postimees.ee: the subscriber teaser is not read', teaser.length === 0 && pmSaid[2]?.startsWith('Venemaa presidendi') === true, `first three ${JSON.stringify(pmSaid.slice(0, 3))} teaser=${JSON.stringify(teaser)}`)
      check('read: postimees.ee: the article\'s own list next to a Jaga button is still read', pmSaid.some((s) => s.startsWith('Esimene tähelepanek')) && pmSaid.some((s) => s.startsWith('Teine tähelepanek')), JSON.stringify(pmSaid.slice(-3)))

      await send({ kind: 'goTo', url: `${T}/real-delfi.html` })
      r = await send({ kind: 'readPage' })
      const delfiItems = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
      const delfiDialog = delfiItems.filter((i) => i.text.startsWith('[dialog] '))
      line('readPage', 'delfi.ee: a page-covering banner lists only its own items', delfiDialog.length === 3 && delfiItems.filter((i) => i.role !== 'text').length === 3 && delfiDialog.some((i) => i.text === '[dialog] Nõustun kõigiga'), `items=${JSON.stringify(delfiItems.map((i) => i.text))}`)
    }

    // ---------- round 10 (#5, ARCHITECTURE 34): a link styled as a button, by its name and by its number; the tie ----------
    {
      await send({ kind: 'goTo', url: `${T}/gmail-verify.html` })
      const verifyPage = pageAt(`${T}/gmail-verify.html`)
      if (!verifyPage) throw new Error('gmail-verify page not found')
      const clicked = async (): Promise<string[]> => verifyPage.evaluate(() => (window as unknown as { clicks: string[] }).clicks.slice())
      const forget = async (): Promise<void> => verifyPage.evaluate(() => {
        ;(window as unknown as { clicks: string[] }).clicks.length = 0
      })
      r = await send({ kind: 'readPage' })
      const vItems = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
      const named = (text: string) => vItems.find((i) => i.text === text)
      const verifyItem = named('Verify email address')
      line(
        'readPage',
        'a link styled as a button: role button, its text, black; ordinary links stay links',
        verifyItem?.role === 'button' && verifyItem.color === 'black' && named('Saada uuesti')?.role === 'button' && named('Abikeskus')?.role === 'button' && named('Privacy Policy')?.role === 'link' && named('Anthropic PBC')?.role === 'link' && named('Ava kiri')?.role === 'link',
        JSON.stringify(vItems),
      )
      r = await send({ kind: 'clickItem', id: verifyItem?.id ?? -1 })
      line('clickItem', 'the verify button styled as a link, clicked by its name', r !== 'timeout' && r.ok && JSON.stringify(await clicked()) === '["verify"]', `${describe(r)} clicks=${JSON.stringify(await clicked())}`)
      // "näita numbreid" and its number, through the real rules: the labels number the visible items as readPage's ids.
      await forget()
      const noBox: BoxState = { present: false, text: '', armed: false }
      const shown = inpageStep(initialInpage('et'), 'näita numbreid', noBox)
      r = await send(shown.commands[0])
      const withHints = inpageResult(shown.session, shown.commands, r === 'timeout' ? { ok: false, code: 'failed', message: 'timeout' } : (r as BrowserResult)).session
      const pick = inpageStep(withHints, String(verifyItem?.id ?? 0), noBox)
      r = await send(pick.commands[0])
      line('clickHint', 'the verify button by "näita numbreid" and its number', JSON.stringify(shown.commands) === '[{"kind":"showHints"}]' && pick.commands[0]?.kind === 'clickHint' && r !== 'timeout' && r.ok && JSON.stringify(await clicked()) === '["verify"]', `${JSON.stringify(pick.commands)} ${describe(r)} clicks=${JSON.stringify(await clicked())}`)
      // The tie (34.4): "Ava" and "Ava kiri" both match; the model's choose asks with two numbers, "kaks" clicks the second.
      await forget()
      r = await send({ kind: 'readPage' })
      const tItems = r !== 'timeout' && r.ok ? r.page?.items ?? [] : []
      const avaId = tItems.find((i) => i.text === 'Ava')?.id ?? -1
      const avaKiriId = tItems.find((i) => i.text === 'Ava kiri')?.id ?? -1
      const asked = applyIntent(initialInpage('et'), { kind: 'choose', ids: [avaId, avaKiriId] }, { url: '', title: '', box: noBox, items: tItems, media: null, hints: false })
      const answered = inpageStep(asked.session, 'kaks', noBox)
      r = await send(answered.commands[0])
      line(
        'clickItem',
        'tie: "Kumb: 1 Ava, 2 Ava kiri?", then "kaks" clicks Ava kiri',
        asked.line === 'Kumb: 1 Ava, 2 Ava kiri?' && asked.commands.length === 0 && JSON.stringify(answered.commands) === JSON.stringify([{ kind: 'clickItem', id: avaKiriId }]) && r !== 'timeout' && r.ok && JSON.stringify(await clicked()) === '["ava-kiri"]',
        `${asked.line} ${JSON.stringify(answered.commands)} ${describe(r)} clicks=${JSON.stringify(await clicked())}`,
      )
    }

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

    // ---------- 30.1: the strip and a page's bottom layer (strip-consent) ----------
    {
      type Fold = { asking: boolean; barShown: boolean; hidden: boolean; pillTitle: string; pillTop: boolean; mic: { left: number; top: number; width: number; height: number }; pill: { left: number; top: number; width: number; height: number } }
      const foldOn = async (url: string): Promise<Fold | null> =>
        sw.evaluate(async (u) => {
          const t = (await chrome.tabs.query({})).find((x) => x.url === u)
          if (t?.id === undefined) return null
          return (await chrome.tabs.sendMessage(t.id, { type: 'utle-strip-measure' }).catch(() => null)) as Fold | null
        }, url)
      // A page with no such layer: the strip is shown.
      const PLAIN = `${T}/page-one.html`
      await send({ kind: 'goTo', url: PLAIN })
      await new Promise((ok) => setTimeout(ok, 1200))
      const plain = await foldOn(PLAIN)
      line('(strip)', 'strip-consent: a page without a layer keeps the bar', plain !== null && plain.barShown && !plain.asking, JSON.stringify(plain && { barShown: plain.barShown, asking: plain.asking }))

      const CONSENT = `${T}/real-consent.html`
      r = await send({ kind: 'goTo', url: CONSENT })
      const page = pageAt(CONSENT)
      if (!page) throw new Error('the consent fixture did not open')
      await waitUntil(async () => (await foldOn(CONSENT))?.asking === true, 3000)
      const at = await foldOn(CONSENT)
      line('(strip)', 'strip-consent: on load the strip folds to the pill, says why', at !== null && at.asking && !at.barShown && !at.hidden && at.pillTitle === 'Riba on peidus, kuni leht küsib.' && at.pillTop, JSON.stringify(at && { asking: at.asking, barShown: at.barShown, hidden: at.hidden, pillTitle: at.pillTitle, pillTop: at.pillTop, pill: at.pill }))
      await page.screenshot({ path: join(repoRoot, 'docs/proof/r9-strip-consent.png') })
      // The pointer reaches "Nõustun": Playwright's click fails on "<utle-strip> intercepts pointer events" when the strip lies over it.
      let clicked = ''
      try {
        await page.click('#accept', { timeout: 3000 })
        clicked = 'clicked by the pointer'
      } catch (error) {
        clicked = error instanceof Error ? error.message.split('\n')[0] ?? 'failed' : String(error)
      }
      const accepted = await page.evaluate(() => (window as unknown as { accepted: number }).accepted)
      const t0 = Date.now()
      const back = await waitUntil(async () => (await foldOn(CONSENT))?.barShown === true, 1500)
      const backMs = Date.now() - t0
      const after = await foldOn(CONSENT)
      line('(strip)', 'strip-consent: the pointer clicks "Nõustun"; the bar is back within 1 s', clicked === 'clicked by the pointer' && accepted === 1 && back && backMs <= 1000 && after?.asking === false, `${clicked}; accepted=${accepted}; back after ${backMs} ms`)

      // His own fold wins: "peida riba", a layer comes and goes, the strip stays folded.
      await send({ kind: 'bar', show: false })
      await page.evaluate(() => (window as unknown as { showBar: () => void }).showBar())
      await page.waitForTimeout(1500)
      const during = await foldOn(CONSENT)
      await page.evaluate(() => (window as unknown as { hideBar: () => void }).hideBar())
      await page.waitForTimeout(1500)
      const gone = await foldOn(CONSENT)
      check('strip-consent: after "peida riba" a layer coming and going leaves the strip folded', during?.hidden === true && !during.barShown && gone?.hidden === true && !gone.barShown && gone.asking === false, JSON.stringify({ during: during && { hidden: during.hidden, barShown: during.barShown }, gone: gone && { hidden: gone.hidden, barShown: gone.barShown } }))
      await send({ kind: 'bar', show: true })
      await page.waitForTimeout(500)
      // And a layer that appears later folds it, then unfolds it, by itself.
      await page.evaluate(() => (window as unknown as { showBar: () => void }).showBar())
      const late = await waitUntil(async () => (await foldOn(CONSENT))?.asking === true, 2500)
      await page.evaluate(() => (window as unknown as { hideBar: () => void }).hideBar())
      const lateBack = await waitUntil(async () => (await foldOn(CONSENT))?.barShown === true, 1500)
      check('strip-consent: a layer that appears later folds the strip, and it comes back when the layer goes', late && lateBack)
    }

    // ---------- 6. failure paths ----------
    await send({ kind: 'goTo', url: `${T}/attacker.html` })
    const attacker = pageAt(`${T}/attacker.html`)
    if (!attacker) throw new Error('attacker page not found')
    await attacker.evaluate(() => (window as unknown as { attack: () => void }).attack())
    await attacker.waitForTimeout(2000)
    const answers = await attacker.evaluate(() => (window as unknown as { answers: unknown[] }).answers.length)
    line('ping', 'from a non-Ütle origin gets no answer', answers === 0, `answers=${answers}`)

    // A request from another window of the same origin, or a malformed one, is ignored too.
    const before = await utle.evaluate(() => (window as unknown as { responses: unknown[] }).responses.length)
    await utle.evaluate(() => {
      window.postMessage({ source: 'utle-app', id: 'x', command: { kind: 'ping' } }, window.location.origin)
      window.postMessage({ source: 'someone', id: 99, command: { kind: 'ping' } }, window.location.origin)
    })
    await utle.waitForTimeout(1000)
    const after = await utle.evaluate(() => (window as unknown as { responses: unknown[] }).responses.length)
    check('malformed requests get no answer', after === before, `before=${before} after=${after}`)

    await sw.evaluate(async (windowId) => {
      const [t] = await chrome.tabs.query({ active: true, windowId })
      if (t?.id !== undefined) await chrome.tabs.update(t.id, { url: 'chrome://extensions' })
    }, targetWindowId)
    await utle.waitForTimeout(1000)
    r = await send({ kind: 'scroll', direction: 'down' })
    line('scroll', 'on chrome://extensions -> not_allowed', r !== 'timeout' && !r.ok && r.code === 'not_allowed', describe(r))
    r = await send({ kind: 'insertText', text: 'x', submit: false })
    line('insertText', 'on chrome://extensions -> not_allowed', r !== 'timeout' && !r.ok && r.code === 'not_allowed', describe(r))

    await sw.evaluate(async (url) => {
      for (const w of await chrome.windows.getAll({ windowTypes: ['normal'], populate: true })) {
        if (w.id !== undefined && !(w.tabs ?? []).some((t) => t.url === url)) await chrome.windows.remove(w.id)
      }
    }, UTLE)
    await utle.waitForTimeout(500)
    // The closed windows can take longer than 500 ms to go under load (round 9: two failures with lanes in parallel): wait until only Ütle's is left.
    for (let i = 0; i < 30 && (await sw.evaluate(async () => (await chrome.windows.getAll({ windowTypes: ['normal'] })).length)) > 1; i++) await utle.waitForTimeout(100)
    r = await send({ kind: 'showHints' })
    line('showHints', 'with no ordinary window -> no_target', r !== 'timeout' && !r.ok && r.code === 'no_target', describe(r))
    r = await send({ kind: 'newTab', url: `${T}/page-one.html` })
    line('newTab', 'with no ordinary window -> no_target', r !== 'timeout' && !r.ok && r.code === 'no_target', describe(r))
    check('Ütle page still open and unchanged', utleUntouched())

    // ---------- every kind in the contract ----------
    const contract = readFileSync(join(repoRoot, 'src/browser/protocol.ts'), 'utf8')
    const kinds = [...contract.matchAll(/kind: '(\w+)'/g)].map((m) => m[1] ?? '')
    const missing = kinds.filter((k) => !kindsSeen.has(k))
    check(`every protocol kind exercised (${kinds.length})`, missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : kinds.join(' '))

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
  } finally {
    await context?.close()
    server.close()
    await rm(profile, { recursive: true, force: true }).catch(() => undefined)
  }
  console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`)
  process.exitCode = failures === 0 ? 0 : 1
}

await mkdir(join(repoRoot, 'docs/proof'), { recursive: true })
main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
