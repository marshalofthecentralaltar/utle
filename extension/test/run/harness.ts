// The suite's helpers, constants and fixture server (moved from extension/test/run.ts, round 13)
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, extname, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserContext, Page, Worker } from 'playwright'

// ---------- reading aloud (29.5) ----------
// Round 11 (F5, 26.8): the contact case.
// Round 10 (#5, 34.4): the tie, through the real core.
// ---------- wake word and places (29.4) ----------
// ---------- end of wake word and places ----------

export const here = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const extensionDir = resolve(here, '..')
export const repoRoot = resolve(extensionDir, '..')
// The WhatsApp stand-in: the test maps this address prefix to the whatsapp entry of sites.ts.
export const WA_PREFIX = `http://127.0.0.1:5183/fixtures/whatsapp`
/** mail (29.3.4): the mailHome setting points Gmail's compose address at the stand-in. */
export const GMAIL_PREFIX = `http://127.0.0.1:5183/fixtures/gmail.html`
export const PORT = 5183
export const UTLE = `http://localhost:${PORT}/fixtures/utle.html`
export const T = `http://127.0.0.1:${PORT}/fixtures`
// The messaging site: another origin on the same server (IPv6 loopback).
export const M = `http://[::1]:${PORT}/fixtures`
export const ESTONIAN = 'Tere! Jõuan homme kell kolm.'
/** The hosted server's stand-in (27.3): `PORT=5197 UTLE_TOKEN=t1 npm run serve` when it runs, else the same server in this process. */
export const SERVE_PORT = 5197
export const SERVE_TOKEN = 't1'
// Headed: Playwright's headless Chromium crashes as soon as the extension's service worker is evaluated.
export const headed = true

export type BoxInfo = { present: boolean; text: string; armed: boolean; kind?: string; label?: string; fieldKind?: string; single?: boolean; mail?: boolean }
export type PageInfo = { url: string; title: string; box: BoxInfo; items: { id: number; role: string; text: string; color?: string }[]; media: { playing: boolean; muted: boolean; volume: number; fullscreen: boolean } | null; hints: boolean; contacts?: { kind: string; value: string; label: string }[] }
export type Result = { ok: true; tab?: { title: string; url: string }; hints?: number; box?: BoxInfo; page?: PageInfo } | { ok: false; code: string; message: string }

export const kindsSeen = new Set<string>()
export let failures = 0

export function line(kind: string, label: string, pass: boolean, detail: string): void {
  kindsSeen.add(kind)
  if (!pass) failures++
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${kind.padEnd(16)} ${label.padEnd(44)} ${detail}`)
}

export function check(label: string, pass: boolean, detail = ''): void {
  if (!pass) failures++
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${'(assert)'.padEnd(16)} ${label.padEnd(44)} ${detail}`)
}

export function serve(): Promise<Server> {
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
export async function reachable(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) })
    return res.ok
  } catch {
    return false
  }
}

export async function waitUntil(test: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await test()) return true
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return test()
}

export function describe(r: Result | 'timeout'): string {
  if (r === 'timeout') return 'no answer'
  if (r.ok) return `ok${r.hints !== undefined ? ` hints=${r.hints}` : ''}${r.tab ? ` tab="${r.tab.title}" ${r.tab.url}` : ''}${r.box ? ` box=${JSON.stringify(r.box)}` : ''}${r.page ? ` page: ${r.page.items.length} items, box=${JSON.stringify(r.page.box)}, media=${JSON.stringify(r.page.media)}` : ''}`
  return `${r.code}: ${r.message}`
}

/** What the cases leave for the cases after them (round 13: the sections of one main() became functions). */
export interface Shared {
  ctx: BrowserContext
  activeTab: () => Promise<{ title: string; url: string; } | null>
  afterStop: number
  cards: { id: number; role: string; text: string; color?: string | undefined; }[]
  clicks: string[]
  essay: Page
  first: Page
  gmail: Page
  items: { id: number; role: string; text: string; color?: string | undefined; }[]
  mailValue: (id: string) => Promise<string>
  ms: number
  pageAt: (url: string) => Page | undefined
  selected: string
  send: (command: unknown) => Promise<Result | "timeout">
  sent: string[]
  sw: Worker
  tabCount: () => Promise<number>
  target: Page
  targetWindowId: number
  three: Page | undefined
  timed: (command: unknown) => Promise<[Result | "timeout", number]>
  utle: Page
  utleUntouched: () => boolean
  value: string
  wa: Page
  waHeader: () => Promise<string>
}
