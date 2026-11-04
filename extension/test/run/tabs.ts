// Tabs and zoom: ping, newTab, closeTab, switchTab, goTo, history, reload, zoom (moved from extension/test/run.ts, round 13)
import { T, line, check, describe } from './harness.ts'
import type { Result, Shared } from './harness.ts'

export async function ping(s: Shared): Promise<void> {
  const { send } = s
  // ---------- 1. ping ----------
  let r = await send({ kind: 'ping' })
  line('ping', 'answers at once', r !== 'timeout' && r.ok, describe(r))
}

export async function tabs(s: Shared): Promise<void> {
  const { activeTab, pageAt, send, sw, targetWindowId, utleUntouched } = s
  let r: Result | 'timeout'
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
  Object.assign(s, { three })
}

export async function zoom(s: Shared): Promise<void> {
  const { send, sw, targetWindowId } = s
  let r: Result | 'timeout'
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
}
