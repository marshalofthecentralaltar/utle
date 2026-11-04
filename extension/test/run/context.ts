// The context every case runs in: the install and the harness page that sends commands (moved from extension/test/run.ts, round 13)
import type { Page, Worker } from 'playwright'
import { UTLE, T, check, waitUntil } from './harness.ts'
import type { Result, Shared } from './harness.ts'

export async function install(s: Shared): Promise<void> {
  const { ctx } = s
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
  Object.assign(s, { sw, first })
}

export async function openHarness(s: Shared): Promise<void> {
  const { ctx, sw } = s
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
  Object.assign(s, { utle, targetWindowId, send, activeTab, utleUntouched, pageAt })
}
