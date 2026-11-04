// The box: numbered labels, insertText, readBox, setText, pressSend (moved from extension/test/run.ts, round 13)
import { join } from 'node:path'
import { repoRoot, T, ESTONIAN, line, check, describe } from './harness.ts'
import type { Result, Shared } from './harness.ts'

export async function labels(s: Shared): Promise<void> {
  const { pageAt, send } = s
  let r: Result | 'timeout'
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
  Object.assign(s, { target })
}

export async function insertText(s: Shared): Promise<void> {
  const { send, target } = s
  let r: Result | 'timeout'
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
  Object.assign(s, { sent })
}

export async function boxText(s: Shared): Promise<void> {
  const { send, target } = s
  let { sent } = s
  let r: Result | 'timeout'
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
  Object.assign(s, { value, sent })
}
