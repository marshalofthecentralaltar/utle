// Editing inside a field, and document mode (moved from extension/test/run.ts, round 13)
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { STRINGS } from '../../../src/core/strings.ts'
import { initialInpage, inpageStep } from '../../../src/core/inpage.ts'
import { inpageResult } from '../../../src/core/inpage.ts'
import type { BoxState, BrowserResult } from '../../../src/browser/protocol.ts'
import { copyFileSync } from 'node:fs'
import { here, repoRoot, T, line, check, describe } from './harness.ts'
import type { Result, Shared } from './harness.ts'

export async function editing(s: Shared): Promise<void> {
  const { pageAt, send } = s
  let { selected } = s
  let r: Result | 'timeout'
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
  Object.assign(s, { essay, selected })
}

export async function documentMode(s: Shared): Promise<void> {
  const { ctx, essay, pageAt, send } = s
  let { sent } = s
  let r: Result | 'timeout'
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
  Object.assign(s, { sent })
}
