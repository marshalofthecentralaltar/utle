// The messaging stand-ins: openConversation, WhatsApp rows, messages, hover and the message menu (moved from extension/test/run.ts, round 13)
import { join } from 'node:path'
import { repoRoot, WA_PREFIX, PORT, T, M, ESTONIAN, line, check, reachable, describe } from './harness.ts'
import type { Result, Shared } from './harness.ts'

export async function openConversation(s: Shared): Promise<void> {
  const { activeTab, ctx, send, sw, targetWindowId } = s
  let r: Result | 'timeout'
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
  Object.assign(s, { timed, tabCount, ms })
}

export async function whatsapp(s: Shared): Promise<void> {
  const { pageAt, send, sw, timed } = s
  let { ms } = s
  let r: Result | 'timeout'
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
  Object.assign(s, { wa, ms })
}

export async function whatsappRows(s: Shared): Promise<void> {
  const { send, timed, wa } = s
  let { ms } = s
  let r: Result | 'timeout'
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
  Object.assign(s, { waHeader, ms })
}

export async function whatsappMessages(s: Shared): Promise<void> {
  const { send, timed, wa, waHeader } = s
  let { ms } = s
  let r: Result | 'timeout'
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
  Object.assign(s, { selected, ms })
}
