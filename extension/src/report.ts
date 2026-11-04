// The failure channel (round 13, EDGES): a caught error that the product goes on without is
// reported here instead of vanishing. The last REPORT_RING are kept in the session area, which the
// browser holds in memory while it runs (so they survive the service worker sleeping and are gone
// at the next start), and the help page lists them under "Mis juhtus". Only the error's message and
// where it was caught are kept, never what he said or typed.

import { REPORTS_KEY } from './messages.ts'
import type { Reported } from './messages.ts'
import { read, write } from './settings.ts'

/** How many failures are kept. */
export const REPORT_RING = 50

/** The error's message: an Error's own, else the value as text. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The ring with one more row at the end, the oldest dropped past `cap`. */
export function reportsWith(rows: readonly Reported[] | undefined, row: Reported, cap = REPORT_RING): Reported[] {
  return [...(Array.isArray(rows) ? rows : []), row].slice(-cap)
}

/** One write at a time, so two reports arriving together both land. */
let queue: Promise<void> = Promise.resolve()

/** Keeps one failure: where it was caught (the function, and what was being done) and the error. */
export function report(where: string, error: unknown): Promise<void> {
  const row: Reported = { at: Date.now(), where, message: messageOf(error) }
  queue = queue
    .then(async () => {
      await write({ [REPORTS_KEY]: reportsWith(await read(REPORTS_KEY), row) })
    })
    // The channel itself cannot report: a failed write leaves the ring as it was.
    .catch(() => undefined)
  return queue
}

/** The kept failures, newest first. */
export async function reports(): Promise<Reported[]> {
  const rows = await read(REPORTS_KEY)
  return Array.isArray(rows) ? [...rows].reverse() : []
}
