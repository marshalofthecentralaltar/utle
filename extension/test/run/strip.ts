// The strip: it survives navigation, follows the bar state, and keeps off a page's bottom layer (moved from extension/test/run.ts, round 13)
import { join } from 'node:path'
import { repoRoot, T, line, check, waitUntil, describe } from './harness.ts'
import type { Result, Shared } from './harness.ts'

export async function stripNavigation(s: Shared): Promise<void> {
  const { first, sw } = s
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
}

export async function bar(s: Shared): Promise<void> {
  const { send, sw } = s
  let r: Result | 'timeout'
  // ---------- bar: handled by the worker, every strip follows the stored state ----------
  const stripHidden = async (): Promise<boolean> => sw.evaluate(async () => ((await chrome.storage.session.get('stripState')).stripState as { hidden?: boolean } | undefined)?.hidden === true)
  r = await send({ kind: 'bar', show: false })
  line('bar', 'show false: stripState.hidden true', r !== 'timeout' && r.ok && (await stripHidden()), describe(r))
  r = await send({ kind: 'bar', show: true })
  line('bar', 'show true: stripState.hidden false', r !== 'timeout' && r.ok && !(await stripHidden()), describe(r))
}

export async function stripConsent(s: Shared): Promise<void> {
  const { pageAt, send, sw } = s
  let r: Result | 'timeout'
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
  void r // the section sends for the side effects; no check here reads the answer
}
