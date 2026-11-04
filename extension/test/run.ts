// End-to-end test of the extension in Playwright's bundled Chromium.
// Run from the repository root: npx tsx extension/test/run.ts
//
// The fake Ütle page is served at http://localhost:5183 (the configured Ütle origin) and the
// target pages at http://127.0.0.1:5183, a different origin on the same server.

import { mkdtemp, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import type { BrowserContext } from 'playwright'
import { buildExtension } from '../../scripts/ext.ts'
import { extensionDir, failures, headed, repoRoot, serve } from './run/harness.ts'
import type { Shared } from './run/harness.ts'
import { install, openHarness } from './run/context.ts'
import { stripNavigation, bar, stripConsent } from './run/strip.ts'
import { ping, tabs, zoom } from './run/tabs.ts'
import { labels, insertText, boxText } from './run/box.ts'
import { scroll } from './run/scroll.ts'
import { openConversation, whatsapp, whatsappRows, whatsappMessages } from './run/messaging.ts'
import { videoPage, realPages, linkAsButton } from './run/page.ts'
import { compose, mailTo, savedContact } from './run/mail.ts'
import { loginFields } from './run/fields.ts'
import { editing, documentMode } from './run/editing.ts'
import { minuAndmed, serverSettings, scriptedEnrolment } from './run/settings.ts'
import { places } from './run/places.ts'
import { readingAloud } from './run/reading.ts'
import { firstRun } from './run/welcome.ts'
import { failurePaths, everyKind } from './run/failures.ts'

/** Every case, in the order they run: each leaves on `s` what the later ones read. */
const CASES: Array<(s: Shared) => Promise<void>> = [
  install, stripNavigation, openHarness, ping, tabs, labels, insertText, boxText, scroll, openConversation, whatsapp,
  whatsappRows, whatsappMessages, videoPage, compose, mailTo, savedContact, loginFields, editing, documentMode, bar,
  zoom, minuAndmed, places, readingAloud, realPages, linkAsButton, firstRun, stripConsent, failurePaths, everyKind,
  serverSettings, scriptedEnrolment,
]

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
    const s = { ctx } as Shared
    for (const run of CASES) await run(s)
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
