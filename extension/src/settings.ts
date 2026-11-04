// Everything the extension keeps in the browser's storage (round 13, EDGES): every key, the area it
// lives in and the type it holds, and the only functions that reach the storage API. Every other
// file reads, writes and follows its keys through here. A read returns what was written, typed as
// written; storage outlives code, so the readers still check what they get (settingsFrom,
// connectionFrom, savedFrom, placeRowsFrom, ...), and those parsers hold the defaults of the
// values they read. The table's fallbacks are only for values every reader takes the same way
// when the key is missing.
//
// local: the settings page's choices and his data, kept across browser starts.
// session: held in memory while the browser runs; survives the service worker sleeping.

import type { PlaceRow } from '../../src/core/places.ts'
import type { SavedItem } from '../../src/core/saved.ts'
import type { SpendRecord } from '../../src/core/spend.ts'
import type { Reported, StripState } from './messages.ts'
import type { SiteName } from './sites.ts'

export type Area = 'local' | 'session'

/** Every stored key and what it holds. The constants elsewhere (STATE_KEY, SAVED_KEY, ...) name the same strings. */
export interface Stored {
  // ---------- local ----------
  /** Section 20's development page (options page, "Täpsemalt"). */
  utleUrl: string
  /** The server's socket address and token (27.3; CONNECTION_KEYS). */
  asrUrl: string
  serverToken: string
  /** Address prefixes that are a given site, and the messaging home (the browser suite sets both). */
  siteOverrides: Record<string, SiteName>
  messagingHome: string
  /** Gmail's address in the browser suite (29.3.4). */
  mailHome: string
  /** The strip's look and listening (SETTING_KEYS; strip.ts settingsFrom holds the defaults). */
  barHeight: number
  micSide: string
  barHiddenDefault: boolean
  listenMode: string
  gazeTarget: string
  /** Only my voice: the mode in force, and his wish (src/core/guard.ts). */
  onlyOwner: boolean
  onlyOwnerWanted: boolean
  /** "Loe riba ette" (29.5). */
  readBar: boolean
  /** WAKE_WORD_KEY (29.4.1). */
  wakeWord: string
  /** PLACES_KEY: his places (29.4.3). */
  places: PlaceRow[]
  /** SAVED_KEY: Minu andmed (26.5). */
  savedValues: SavedItem[]
  /** SPEND_KEY: the last tasks' spend records (30.5.4). */
  'utle-spend': SpendRecord[]
  // ---------- session ----------
  /** STATE_KEY: what every strip shows. */
  stripState: StripState
  /** The most recently focused ordinary windows, newest first. */
  recentWindows: number[]
  /** OFFSCREEN_CREATED_KEY: how many offscreen documents were made (the browser suite counts them). */
  offscreenCreated: number
  /** ENTRY_KEY: the settings page's entry flow runs (26.5). */
  savedEntryOn: boolean
  /** Listening was asked for while the microphone was blocked: start once it is granted. */
  wantListening: boolean
  /** REPORTS_KEY: the last failures (report.ts), newest last. */
  utleReports: Reported[]
}

export type Key = keyof Stored

const AREA: { readonly [K in Key]: Area } = {
  utleUrl: 'local',
  asrUrl: 'local',
  serverToken: 'local',
  siteOverrides: 'local',
  messagingHome: 'local',
  mailHome: 'local',
  barHeight: 'local',
  micSide: 'local',
  barHiddenDefault: 'local',
  listenMode: 'local',
  gazeTarget: 'local',
  onlyOwner: 'local',
  onlyOwnerWanted: 'local',
  readBar: 'local',
  wakeWord: 'local',
  places: 'local',
  savedValues: 'local',
  'utle-spend': 'local',
  stripState: 'session',
  recentWindows: 'session',
  offscreenCreated: 'session',
  savedEntryOn: 'session',
  wantListening: 'session',
  utleReports: 'session',
}

/** What a missing key reads as, where every reader takes it so; any other missing key reads as undefined. */
const FALLBACK: Partial<Stored> = {
  readBar: false,
  offscreenCreated: 0,
  savedEntryOn: false,
  wantListening: false,
}

/** The area a key lives in. */
export function areaOf(key: Key): Area {
  return AREA[key]
}

function storage(area: Area): chrome.storage.StorageArea {
  return area === 'local' ? chrome.storage.local : chrome.storage.session
}

/** One key's value, or its fallback when it is missing. */
export async function read<K extends Key>(key: K): Promise<Stored[K] | undefined> {
  const got = await storage(AREA[key]).get<Pick<Stored, K>>(key)
  const value = got[key]
  return value === undefined ? FALLBACK[key] : value
}

export type Values<K extends Key> = { [P in K]?: Stored[P] }

/** Several keys at once (from either area); a missing key without a fallback is absent from the answer. */
export async function readAll<K extends Key>(keys: readonly K[]): Promise<Values<K>> {
  const out: Values<K> = {}
  for (const area of ['local', 'session'] as const) {
    const here = keys.filter((key) => AREA[key] === area)
    if (here.length === 0) continue
    const got = await storage(area).get<Pick<Stored, K>>(here)
    for (const key of here) {
      const value = got[key] === undefined ? FALLBACK[key] : got[key]
      if (value !== undefined) out[key] = value
    }
  }
  return out
}

/** Writes the keys given, each to its own area. */
export async function write(patch: Partial<Stored>): Promise<void> {
  const local: Partial<Stored> = {}
  const session: Partial<Stored> = {}
  for (const key of Object.keys(patch).filter(isKey)) Object.assign(AREA[key] === 'local' ? local : session, { [key]: patch[key] })
  if (Object.keys(local).length > 0) await chrome.storage.local.set(local)
  if (Object.keys(session).length > 0) await chrome.storage.session.set(session)
}

/** Writes one key whose name is known only as a union (the settings page's choices). */
export async function writeKey<K extends Key>(key: K, value: Stored[K]): Promise<void> {
  await storage(AREA[key]).set({ [key]: value })
}

/** Removes the keys given (a missing key then reads as its fallback). */
export async function remove(keys: Key | readonly Key[]): Promise<void> {
  const list = typeof keys === 'string' ? [keys] : keys
  for (const area of ['local', 'session'] as const) {
    const here = list.filter((key) => AREA[key] === area)
    if (here.length > 0) await storage(area).remove(here)
  }
}

export type Changes<K extends Key> = { [P in K]?: { newValue: Stored[P] | undefined } }

/**
 * Calls fn with the keys of `keys` that changed in their own area, each with its new value
 * (undefined when it was removed); nothing when none of them changed.
 */
export function onChange<K extends Key>(keys: readonly K[], fn: (changes: Changes<K>) => void): void {
  chrome.storage.onChanged.addListener((all, area) => {
    const changes: Changes<K> = {}
    let any = false
    for (const key of keys) {
      const change = all[key]
      if (change === undefined || AREA[key] !== area) continue
      // The value as written (see the note at the top: readers check it).
      changes[key] = { newValue: change.newValue as Stored[K] | undefined }
      any = true
    }
    if (any) fn(changes)
  })
}

/** The strips (content scripts) read the session area, which by default only extension pages may. */
export function openSessionToPages(): Promise<void> {
  return chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS' })
}

function isKey(key: string): key is Key {
  return Object.hasOwn(AREA, key)
}
