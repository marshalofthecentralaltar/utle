// Page commands: readPage, clickItem, focusItem, siteSearch, media, pressKey on the video page and real pages (moved from extension/test/run.ts, round 13)
import { join } from 'node:path'
import { initialInpage, inpageStep } from '../../../src/core/inpage.ts'
import { inpageResult } from '../../../src/core/inpage.ts'
import { applyIntent } from '../../../src/core/inpage.ts'
import type { BoxState, BrowserResult } from '../../../src/browser/protocol.ts'
import { repoRoot, T, line, check, describe } from './harness.ts'
import type { Result, Shared } from './harness.ts'

export async function videoPage(s: Shared): Promise<void> {
  const { pageAt, send, timed } = s
  let { ms } = s
  let r: Result | 'timeout'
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
  Object.assign(s, { items, clicks, cards, ms })
}

export async function realPages(s: Shared): Promise<void> {
  const { send, sw } = s
  let { items } = s
  let r: Result | 'timeout'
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
  Object.assign(s, { items })
}

export async function linkAsButton(s: Shared): Promise<void> {
  const { pageAt, send } = s
  let { clicks } = s
  let r: Result | 'timeout'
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
  Object.assign(s, { clicks })
}
