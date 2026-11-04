// Failure paths, and every kind in the contract (moved from extension/test/run.ts, round 13)
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { repoRoot, UTLE, T, kindsSeen, line, check, describe } from './harness.ts'
import type { Result, Shared } from './harness.ts'

export async function failurePaths(s: Shared): Promise<void> {
  const { pageAt, send, sw, targetWindowId, utle, utleUntouched } = s
  let r: Result | 'timeout'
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
}

export async function everyKind(_s: Shared): Promise<void> {
  // ---------- every kind in the contract ----------
  const contract = readFileSync(join(repoRoot, 'src/browser/protocol.ts'), 'utf8')
  const kinds = [...contract.matchAll(/kind: '(\w+)'/g)].map((m) => m[1] ?? '')
  const missing = kinds.filter((k) => !kindsSeen.has(k))
  check(`every protocol kind exercised (${kinds.length})`, missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : kinds.join(' '))
}
