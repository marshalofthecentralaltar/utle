// The options page (M7, ui lane): large choices a voice or eye-tracker user can change (bar
// height, microphone side, bar folded at start), and under "Täpsemalt" the two addresses from
// section 20. The same strip as every page is mounted here, so the microphone and the lines are
// in view while he changes them. Like newtab.html, dist/page.js is loaded first so page commands
// (utle-page-run) can number the buttons; see the note in extension/README.md.

import { SAVED_KEY, SAVED_KINDS, savedFrom, savedPhrases } from '../../src/core/saved.ts'
import type { SavedItem, SavedKind } from '../../src/core/saved.ts'
import { entryChips, entryStep, startEntry } from '../../src/core/savedEntry.ts'
import type { EntryResult, EntryState } from '../../src/core/savedEntry.ts'
import { ENROL_PHRASES } from '../../src/core/enrolPhrases.ts'
import { phraseLine } from './voiceLines.ts'
import { STRINGS } from '../../src/core/strings.ts'
import { guardStore, onlyOwnerWantedFrom, readinessFrom } from '../../src/core/guard.ts'
import type { GuardReadiness } from '../../src/core/guard.ts'
import { createDwell } from './dwell.ts'
import { CONNECTION_KEYS, connectionFrom, connectionOf, isSocketAddress, serverCheck, serverUrl } from './connection.ts'
import { STATE_KEY } from './messages.ts'
import type { StripState, ToBackground, ToPage } from './messages.ts'
import { BAR_HEIGHTS, SETTING_KEYS, mountStrip, settingsFrom } from './strip.ts'
import type { StripSettings } from './strip.ts'
// ---------- wake word and places (29.4) ----------
import { PLACES_KEY, placeNoun, placeRowsFrom, placeUrl, placesFrom } from '../../src/core/places.ts'
import type { PlaceRow } from '../../src/core/places.ts'
import { WAKE_WORD_KEY, wakeWordFrom } from '../../src/core/wake.ts'
// ---------- end of wake word and places ----------
import { onChange, read, readAll, remove, write, writeKey } from './settings.ts'

const text = STRINGS.et.strip
const en = STRINGS.en.strip

const status = document.getElementById('status')
const say = (line: string): void => {
  if (status) status.textContent = line
}

const setText = (id: string, value: string): void => {
  const el = document.getElementById(id)
  if (el) el.textContent = value
}

/**
 * Round 13 (EDGES): everything on this page that changes, in one object made by main() and passed
 * to whatever reads or writes it. The page's fixed elements stay module constants.
 */
interface OptionsPage {
  /** Scripted enrolment (round 7): running, the count seen since the start, and its panel's parts. */
  script: { on: boolean; seen: boolean; panel: HTMLElement | null; step: HTMLElement | null; phrase: HTMLElement | null; help: HTMLElement | null }
  /** The settings as shown. */
  current: StripSettings
  /** Round 11 (F1, 31.7): his wish for only-my-voice, the mode in force, and the gate's last readiness. */
  ownerWanted: boolean
  ownerInForce: boolean
  ownerReadiness: GuardReadiness | undefined
  /** Minu andmed (round 6). */
  savedItems: SavedItem[]
  entry: EntryState | null
  /** The id of the item the keyboard form is changing, or null for a new one. */
  editing: string | null
  /** What the engine was last told about the flow, so it is told on change only. */
  entryTold: boolean
  /** Minu kohad (round 8): his own rows. */
  placeRows: PlaceRow[]
  /** This tab's id once known (page commands are for this tab only). */
  myId: number | null
}

function labels(): void {
  document.title = text.optionsTitle
  setText('title', text.optionsTitle)
  setText('help', text.optionsHelp)
  setText('helpEn', text.optionsHelpEn)
  setText('advancedTitle', text.advanced)
  setText('advancedEn', en.advanced)
  setText('utleLabel', `${text.utleUrl} · ${en.utleUrl}`)
  setText('saveLabel', text.save)
  setText('andmedTitle', A.title)
  setText('andmedEn', A.titleEn)
  setText('andmedHelp', A.help)
  setText('entryTitle', A.stepTitle)
  setText('formTitle', A.formTitle)
  setText('savedNameLabel', A.formName)
  setText('savedKindLabel', A.formKind)
  setText('savedValueLabel', A.formValue)
  setText('savedSaveLabel', A.formSave)
}

/** Click or a 1 s dwell. */
function dwellable(el: HTMLElement, onFire: () => void): void {
  const dwell = createDwell({ onFire, onChange: (dwelling) => el.classList.toggle('dwelling', dwelling) })
  el.addEventListener('pointerenter', () => dwell.enter())
  el.addEventListener('pointerleave', () => dwell.leave())
  el.addEventListener('click', () => {
    if (dwell.click()) onFire()
  })
}

// ---------- the large choices ----------

type SettingKey = (typeof SETTING_KEYS)[number]
interface Choice {
  value: StripSettings[SettingKey]
  label: string
  sub: string
}
interface Group {
  key: SettingKey
  title: string
  titleEn: string
  choices: Choice[]
  /** One line under the choices (the speech model's key). */
  note?: string
  /** The group is shown only while this holds (the gaze target needs gaze mode). */
  when?(settings: StripSettings): boolean
  /** Buttons before the choices that do something instead of choosing (round 4: "Õpeta mu hääl"; round 7: the scripted one first). */
  actions?: Array<{ id: string; label: string; sub: string; run(page: OptionsPage): void }>
}

/** Round 4: how long the owner speaks for the server to learn his voice. */
export const ENROL_SECONDS = 8

const GROUPS: Group[] = [
  {
    key: 'barHeight',
    title: text.barHeight,
    titleEn: en.barHeight,
    choices: [
      { value: BAR_HEIGHTS[0], label: text.barSmall, sub: `${en.barSmall} · ${BAR_HEIGHTS[0]} px` },
      { value: BAR_HEIGHTS[1], label: text.barNormal, sub: `${en.barNormal} · ${BAR_HEIGHTS[1]} px` },
      { value: BAR_HEIGHTS[2], label: text.barLarge, sub: `${en.barLarge} · ${BAR_HEIGHTS[2]} px` },
    ],
  },
  {
    key: 'micSide',
    title: text.micSide,
    titleEn: en.micSideEn || en.micSide,
    choices: [
      { value: 'left', label: text.micLeft, sub: en.micLeft },
      { value: 'right', label: text.micRight, sub: en.micRight },
    ],
  },
  {
    key: 'barHiddenDefault',
    title: text.startHidden,
    titleEn: en.startHidden,
    choices: [
      { value: false, label: text.startShown, sub: en.startShown },
      { value: true, label: text.startFolded, sub: en.startFolded },
    ],
  },
  // Push-to-talk by looking (round 3).
  {
    key: 'listenMode',
    title: text.listenMode,
    titleEn: text.listenModeEn,
    choices: [
      { value: 'toggle', label: text.listenToggle, sub: text.listenToggleEn },
      { value: 'gaze', label: text.listenGaze, sub: text.listenGazeEn },
      // Round 8 (29.4.1): always listening, acting on what starts with the wake word.
      { value: 'wake', label: STRINGS.et.wake.listenWake, sub: STRINGS.et.wake.listenWakeEn },
    ],
  },
  {
    key: 'gazeTarget',
    title: text.gazeTarget,
    titleEn: text.gazeTargetEn,
    when: (s) => s.listenMode === 'gaze',
    choices: [
      { value: 'mic', label: text.gazeMic, sub: text.gazeMicEn },
      { value: 'bar', label: text.gazeBar, sub: text.gazeBarEn },
    ],
  },
  // The owner's voice (round 4, VOICE lane): teach the server his voice, then obey only it.
  {
    key: 'onlyOwner',
    title: text.myVoice,
    titleEn: text.myVoiceEn,
    note: `${text.voiceNote} ${text.voiceNoteEn}`,
    actions: [
      { id: 'teachScript', label: text.teachScript, sub: text.teachScriptEn, run: (page) => startScript(page) },
      {
        id: 'teachFree',
        label: text.teachFree,
        sub: text.teachFreeEn,
        run: () => {
          const message: ToBackground = { type: 'utle-enrol', seconds: ENROL_SECONDS }
          chrome.runtime.sendMessage(message).catch(() => undefined)
          say(text.enrolStart(ENROL_SECONDS))
        },
      },
      // Round 10 (31.7): the voice test and deleting the voice; turning it off is the "Kuula kõiki" choice below.
      {
        id: 'testVoice',
        label: text.testVoice,
        sub: text.testVoiceEn,
        run: () => {
          const message: ToBackground = { type: 'utle-voice-test' }
          chrome.runtime.sendMessage(message).catch(() => undefined)
          say(text.voiceTestSay)
        },
      },
      {
        id: 'deleteVoice',
        label: text.deleteVoice,
        sub: text.deleteVoiceEn,
        run: () => {
          const message: ToBackground = { type: 'utle-voice-delete' }
          chrome.runtime.sendMessage(message).catch(() => undefined)
        },
      },
    ],
    choices: [
      { value: true, label: text.onlyOwner, sub: text.onlyOwnerEn },
      { value: false, label: text.everyone, sub: text.everyoneEn },
    ],
  },
  // ---------- reading aloud (29.5): the last group ----------
  {
    key: 'readBar',
    title: STRINGS.et.read.barTitle,
    titleEn: STRINGS.en.read.barTitle,
    note: `${STRINGS.et.read.barNote} ${STRINGS.en.read.barNote}`,
    choices: [
      { value: false, label: STRINGS.et.read.barOff, sub: STRINGS.en.read.barOff },
      { value: true, label: STRINGS.et.read.barOn, sub: STRINGS.en.read.barOn },
    ],
  },
]

// ---------- scripted enrolment (round 7, ARCHITECTURE 24.2) ----------
// The phrases one at a time, the step ("1 / 12") and "Valmis" to keep what was read so far. The
// server counts a phrase each time an utterance ends; the offscreen document publishes the count in
// the strip's state (enrolPhrases), which this page follows.

/** Round 7: how many phrases scripted enrolment asks for: all of them. */
export const SCRIPT_PHRASES = ENROL_PHRASES.length

function scriptPanel(page: OptionsPage): HTMLElement {
  const panel = document.createElement('div')
  panel.id = 'script'
  panel.hidden = true
  const step = document.createElement('div')
  step.id = 'scriptStep'
  const phrase = document.createElement('p')
  phrase.id = 'scriptPhrase'
  const help = document.createElement('p')
  help.id = 'scriptHelp'
  help.textContent = text.scriptStart
  const grid = document.createElement('div')
  grid.className = 'choices'
  const finish = document.createElement('button')
  finish.type = 'button'
  finish.id = 'scriptFinish'
  finish.className = 'choice'
  const fill = document.createElement('span')
  fill.className = 'fill'
  const name = document.createElement('span')
  name.textContent = text.scriptFinish
  const small = document.createElement('span')
  small.className = 'sub'
  small.textContent = text.scriptFinishEn
  finish.append(fill, name, small)
  dwellable(finish, () => {
    const message: ToBackground = { type: 'utle-enrol-finish' }
    chrome.runtime.sendMessage(message).catch(() => undefined)
  })
  grid.append(finish)
  panel.append(step, phrase, help, grid)
  page.script.panel = panel
  page.script.step = step
  page.script.phrase = phrase
  page.script.help = help
  return panel
}

/** Shows phrase `at` (0-based) and its step. */
function showPhrase(page: OptionsPage, at: number): void {
  const index = Math.min(at, SCRIPT_PHRASES - 1)
  if (page.script.step) page.script.step.textContent = text.scriptStep(index + 1, SCRIPT_PHRASES)
  if (page.script.phrase) page.script.phrase.textContent = ENROL_PHRASES[index] ?? ''
}

function startScript(page: OptionsPage): void {
  page.script.on = true
  // The count was seen at 0 or more since the start: a later -1 means the enrolment is over.
  page.script.seen = false
  if (page.script.panel) page.script.panel.hidden = false
  showPhrase(page, 0)
  say(text.scriptStart)
  const message: ToBackground = { type: 'utle-enrol-script', phrases: SCRIPT_PHRASES }
  chrome.runtime.sendMessage(message).catch(() => undefined)
}

function followScript(page: OptionsPage, state: StripState | undefined): void {
  if (!page.script.on || !state) return
  const count = state.enrolPhrases
  if (count >= 0) {
    page.script.seen = true
    showPhrase(page, count)
    // Round 10 (31.7): a phrase that was not counted says why, under the same phrase.
    if (page.script.help) page.script.help.textContent = state.enrolProblem !== '' ? phraseLine(state.enrolProblem, text) : text.scriptStart
    return
  }
  if (!page.script.seen) return
  page.script.on = false
  if (page.script.panel) page.script.panel.hidden = true
  if (state.line !== '') say(state.line)
}

// Round 11 (F1, 31.7): "Kuula ainult mind" shows his wish (onlyOwnerWanted); the mode in force
// (onlyOwner) waits for a voice, and the line under the choices says so.
const ownerWaiting = document.createElement('p')
ownerWaiting.id = 'ownerWaiting'
ownerWaiting.className = 'note'
ownerWaiting.setAttribute('role', 'status')
ownerWaiting.textContent = STRINGS.et.strip.guardWaiting
ownerWaiting.hidden = true
/** The settings as shown: onlyOwner is the wish, not the mode in force. */
const shown = (page: OptionsPage, settings: StripSettings): StripSettings => ({ ...settings, onlyOwner: page.ownerWanted })
const buttons = new Map<SettingKey, { value: Choice['value']; button: HTMLButtonElement }[]>()
const sections = new Map<SettingKey, HTMLElement>()

function reflect(page: OptionsPage): void {
  const current = page.current
  for (const [key, list] of buttons) for (const { value, button } of list) button.setAttribute('aria-pressed', String(current[key] === value))
  for (const group of GROUPS) {
    const section = sections.get(group.key)
    if (section) section.hidden = group.when ? !group.when(current) : false
  }
  // Round 8 (29.4.1): the wake word's field is shown in wake mode only.
  const wakePanel = document.getElementById('wakePanel')
  if (wakePanel) wakePanel.hidden = current.listenMode !== 'wake'
  ownerWaiting.hidden = !(page.ownerWanted && !page.ownerInForce)
}

function choose(page: OptionsPage, key: SettingKey, value: Choice['value']): void {
  // Round 11 (F1): only-my-voice is stored as the wish and the mode in force (src/core/guard.ts).
  const guard = key === 'onlyOwner' ? guardStore(value === true, page.ownerReadiness) : null
  if (guard !== null) {
    page.ownerWanted = value === true
    page.ownerInForce = guard.onlyOwner
  }
  page.current = shown(page, settingsFrom({ ...page.current, [key]: value }))
  reflect(page)
  ;(guard !== null ? write({ ...guard }) : writeKey(key, value)).then(
    () => say(text.saved),
    () => say(text.saved),
  )
}

const groups = document.getElementById('groups')

function choiceGroups(page: OptionsPage): void {
  for (const group of GROUPS) {
    const section = document.createElement('section')
    section.id = group.key
    const h2 = document.createElement('h2')
    h2.textContent = group.title
    const sub = document.createElement('p')
    sub.className = 'en'
    sub.textContent = group.titleEn
    const grid = document.createElement('div')
    grid.className = 'choices'
    const list: { value: Choice['value']; button: HTMLButtonElement }[] = []
    for (const action of group.actions ?? []) {
      const b = document.createElement('button')
      b.type = 'button'
      b.id = action.id
      b.className = 'choice action'
      const fill = document.createElement('span')
      fill.className = 'fill'
      const name = document.createElement('span')
      name.textContent = action.label
      const small = document.createElement('span')
      small.className = 'sub'
      small.textContent = action.sub
      b.append(fill, name, small)
      dwellable(b, () => action.run(page))
      grid.append(b)
    }
    for (const choice of group.choices) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'choice'
      b.setAttribute('aria-pressed', 'false')
      const fill = document.createElement('span')
      fill.className = 'fill'
      const name = document.createElement('span')
      name.textContent = choice.label
      const small = document.createElement('span')
      small.className = 'sub'
      small.textContent = choice.sub
      b.append(fill, name, small)
      dwellable(b, () => choose(page, group.key, choice.value))
      grid.append(b)
      list.push({ value: choice.value, button: b })
    }
    buttons.set(group.key, list)
    section.append(h2, sub, grid)
    if (group.key === 'onlyOwner') section.append(ownerWaiting, scriptPanel(page))
    if (group.key === 'listenMode') section.append(wakeWordPanel())
    if (group.note !== undefined) {
      const note = document.createElement('p')
      note.className = 'note'
      note.textContent = group.note
      section.append(note)
    }
    sections.set(group.key, section)
    groups?.append(section)
  }
  reflect(page)
}

function followSettings(page: OptionsPage): void {
  readAll([...SETTING_KEYS, 'onlyOwnerWanted']).then(
    (stored) => {
      page.ownerWanted = onlyOwnerWantedFrom(stored)
      page.ownerInForce = stored.onlyOwner === true
      page.current = shown(page, settingsFrom(stored))
      reflect(page)
    },
    () => reflect(page),
  )
  onChange([...SETTING_KEYS, 'onlyOwnerWanted'], (changes) => {
    const next: Record<string, unknown> = { ...page.current }
    for (const key of SETTING_KEYS) if (changes[key]) next[key] = changes[key].newValue
    if (changes.onlyOwner) page.ownerInForce = changes.onlyOwner.newValue === true
    if (changes.onlyOwnerWanted) page.ownerWanted = changes.onlyOwnerWanted.newValue === true
    page.current = shown(page, settingsFrom(next))
    reflect(page)
  })
}

/** The strip's state: scripted enrolment's count, and (round 11, F1) the gate's readiness for the choice above. */
function followStrip(page: OptionsPage): void {
  onChange([STATE_KEY], (changes) => followScript(page, changes[STATE_KEY]?.newValue))
  void read(STATE_KEY).then((state) => followOwnerReadiness(page, state), () => undefined)
  onChange([STATE_KEY], (changes) => followOwnerReadiness(page, changes[STATE_KEY]?.newValue))
}

function followOwnerReadiness(page: OptionsPage, state: StripState | undefined): void {
  page.ownerReadiness = readinessFrom(state?.voiceReady)
}

// ---------- the page address (section 20); the speech address moved to the Server section (27.3) ----------

const URL_KEYS = ['utleUrl'] as const

function pageAddress(): void {
  for (const key of URL_KEYS) {
    const input = document.getElementById(key)
    if (!(input instanceof HTMLInputElement)) continue
    void read(key).then((value) => {
      input.value = typeof value === 'string' ? value : ''
    })
  }

  const save = document.getElementById('save')
  if (save) {
    dwellable(save, () => {
      void (async () => {
        for (const key of URL_KEYS) {
          const input = document.getElementById(key)
          if (!(input instanceof HTMLInputElement)) continue
          const value = input.value.trim()
          if (value === '') {
            await remove(key)
            continue
          }
          try {
            new URL(value)
          } catch {
            say(text.notAnAddress(value))
            return
          }
          await write({ [key]: value })
        }
        say(text.savedReload)
      })()
    })
  }
}

// ---------- Minu andmed (round 6, docs/ARCHITECTURE.md 26.5, 26.6) ----------
// His saved e-mail, phone number and ID code: the list with what to say, the voice entry flow
// (the engine sends each utterance here as savedEntry while it runs), and a keyboard form for the helper.

const A = STRINGS.et.andmed
// Round 11 (F5, 26.8): "Lisa kontakt": a person's name and e-mail address.
const KINDS: readonly SavedKind[] = ['email', 'tel', 'code', 'text', 'contact']

const el = <T extends HTMLElement>(id: string): T | null => document.getElementById(id) as T | null

/** Tells the strip one line, as the engine would. */
function strip(line: string): void {
  say(line)
  if (line === '') return
  const message: ToBackground = { type: 'utle-state', patch: { line } }
  chrome.runtime.sendMessage(message).catch(() => undefined)
}

/** Tells the engine whether utterances are for the flow: on while it runs and this page is visible. */
function tellEntry(page: OptionsPage): void {
  const on = page.entry !== null && document.visibilityState === 'visible'
  if (on === page.entryTold) return
  page.entryTold = on
  const message: ToBackground = { type: 'utle-entry', on }
  chrome.runtime.sendMessage(message).catch(() => undefined)
}

async function store(page: OptionsPage, next: SavedItem[]): Promise<void> {
  page.savedItems = next
  renderSaved(page)
  await write({ [SAVED_KEY]: next }).catch(() => undefined)
}

function smallButton(label: string, onFire: () => void): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'choice small'
  const fill = document.createElement('span')
  fill.className = 'fill'
  const name = document.createElement('span')
  name.textContent = label
  b.append(fill, name)
  dwellable(b, onFire)
  return b
}

function renderSaved(page: OptionsPage): void {
  const savedItems = page.savedItems
  const list = el<HTMLDivElement>('savedList')
  if (!list) return
  list.replaceChildren()
  if (savedItems.length === 0) {
    const p = document.createElement('p')
    p.className = 'note'
    p.textContent = A.empty
    list.append(p)
  }
  for (const item of savedItems) {
    const card = document.createElement('div')
    card.className = 'saved-item'
    card.dataset.id = item.id
    const name = document.createElement('div')
    name.className = 'saved-name'
    name.textContent = `${item.name} · ${A.kindName(item.kind)}`
    const value = document.createElement('div')
    value.className = 'saved-value'
    value.textContent = item.value
    const sayLine = document.createElement('div')
    sayLine.className = 'saved-say'
    sayLine.textContent = A.sayLine(savedPhrases(item, savedItems))
    const row = document.createElement('div')
    row.className = 'saved-actions'
    row.append(
      smallButton(A.edit, () => {
        page.editing = item.id
        const n = el<HTMLInputElement>('savedName')
        const k = el<HTMLSelectElement>('savedKind')
        const v = el<HTMLInputElement>('savedValue')
        if (n) n.value = item.name
        if (k) k.value = item.kind
        if (v) v.value = item.value
        n?.focus()
      }),
      smallButton(A.forget, () => {
        void store(page, savedItems.filter((other) => other.id !== item.id)).then(() => strip(A.forgotten(item.name)))
      }),
    )
    card.append(name, value, sayLine, row)
    list.append(card)
  }
  renderEntry(page)
}

function renderEntry(page: OptionsPage): void {
  const entry = page.entry
  const panel = el<HTMLDivElement>('entry')
  if (!panel) return
  panel.hidden = entry === null
  if (entry === null) return
  setText('entryKind', entry.kind === null ? '' : `${A.kindName(entry.kind)}${entry.name === '' ? '' : ` · ${entry.name}`}`)
  // The step line stays in view whatever the last line said: what to say now.
  setText('entryStep', entry.step === 'kind' ? A.askKind : entry.step === 'name' ? A.askName : entry.kind === 'email' ? `${A.stepValue} ${A.suffixHint}` : A.stepValue)
  const chips = el<HTMLDivElement>('entryChips')
  if (!chips) return
  chips.replaceChildren()
  const { letters, suffix } = entryChips(entry)
  for (const letter of letters) {
    const chip = document.createElement('span')
    chip.className = 'chip'
    chip.textContent = letter
    chips.append(chip)
  }
  if (suffix !== '') {
    const chip = document.createElement('span')
    chip.className = 'chip suffix'
    chip.title = A.suffixLabel
    chip.textContent = suffix
    chips.append(chip)
  }
}

/** One result of the flow: shown, stored when it saves, and the engine told whether it still runs. */
function applyEntry(page: OptionsPage, result: EntryResult): void {
  page.entry = result.state
  setText('entryLine', result.line)
  if (result.save) {
    const item: SavedItem = { id: crypto.randomUUID(), ...result.save }
    void store(page, [...page.savedItems, item])
  } else renderSaved(page)
  strip(result.line)
  tellEntry(page)
}

function startFlow(page: OptionsPage, kind: SavedKind | null): void {
  el<HTMLElement>('andmed')?.scrollIntoView({ block: 'start' })
  applyEntry(page, startEntry(kind, page.savedItems, 'et'))
}

/** The add buttons, the flow's Valmis and Katkesta, and the keyboard form. */
function andmedForm(page: OptionsPage): void {
  const addRow = el<HTMLDivElement>('savedAdd')
  for (const kind of KINDS) addRow?.append(smallButton(A.add(kind), () => startFlow(page, kind)))
  const entryButtons = el<HTMLDivElement>('entryButtons')
  entryButtons?.append(
    smallButton(A.done, () => {
      if (page.entry) applyEntry(page, entryStep(page.entry, 'valmis', page.savedItems, 'et'))
    }),
    smallButton(A.cancel, () => {
      if (page.entry) applyEntry(page, entryStep(page.entry, 'katkesta', page.savedItems, 'et'))
    }),
  )

  const kindSelect = el<HTMLSelectElement>('savedKind')
  for (const kind of SAVED_KINDS) {
    const option = document.createElement('option')
    option.value = kind
    option.textContent = A.kindName(kind)
    kindSelect?.append(option)
  }

  const saveButton = el<HTMLButtonElement>('savedSave')
  if (saveButton) {
    dwellable(saveButton, () => {
      const name = el<HTMLInputElement>('savedName')?.value.trim() ?? ''
      const value = el<HTMLInputElement>('savedValue')?.value.trim() ?? ''
      const kind = SAVED_KINDS.find((k) => k === kindSelect?.value) ?? 'text'
      if (name === '' || value === '') {
        strip(A.formMissing)
        return
      }
      // Round 11 (26.8): a contact's value is its e-mail address.
      if (kind === 'contact' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(value)) {
        strip(A.needAt)
        return
      }
      const id = page.editing ?? crypto.randomUUID()
      const item: SavedItem = { id, name, value, kind }
      const next = page.editing === null ? [...page.savedItems, item] : page.savedItems.map((other) => (other.id === id ? { ...other, name, value, kind } : other))
      page.editing = null
      for (const field of ['savedName', 'savedValue']) {
        const input = el<HTMLInputElement>(field)
        if (input) input.value = ''
      }
      void store(page, next).then(() => strip(A.formSaved(name)))
    })
  }
}

/** #andmed opens the section; #andmed:email starts the voice flow for that kind (the openSettings command). */
function fromHash(page: OptionsPage): void {
  const m = /^#andmed(?::(\w+))?$/u.exec(window.location.hash)
  if (!m) return
  const kind = SAVED_KINDS.find((k) => k === m[1])
  el<HTMLElement>('andmed')?.scrollIntoView({ block: 'start' })
  if (kind !== undefined) {
    // The address goes back to #andmed, so the next "lisa uus e-post" changes it again.
    history.replaceState(null, '', '#andmed')
    startFlow(page, kind)
  }
}

/** His saved values as stored, the address that starts a flow, and whether this page is in view. */
function followSaved(page: OptionsPage): void {
  void read(SAVED_KEY).then(
    (items) => {
      page.savedItems = savedFrom(items)
      renderSaved(page)
      fromHash(page)
    },
    () => {
      renderSaved(page)
      fromHash(page)
    },
  )
  onChange([SAVED_KEY], (changes) => {
    const change = changes[SAVED_KEY]
    if (change === undefined) return
    page.savedItems = savedFrom(change.newValue)
    renderSaved(page)
  })
  window.addEventListener('hashchange', () => fromHash(page))
  document.addEventListener('visibilitychange', () => tellEntry(page))
  window.addEventListener('pagehide', () => {
    page.entryTold = false
    const message: ToBackground = { type: 'utle-entry', on: false }
    chrome.runtime.sendMessage(message).catch(() => undefined)
  })
}

/** One utterance of the flow, from the engine through the service worker. */
function savedEntryAnswer(page: OptionsPage, utterance: string): { ok: true } | { ok: false; code: 'not_found'; message: string } {
  if (page.entry === null) {
    tellEntry(page)
    return { ok: false, code: 'not_found', message: 'No entry flow is running.' }
  }
  applyEntry(page, entryStep(page.entry, utterance, page.savedItems, 'et'))
  return { ok: true }
}
// ---------- the server (round 6, HOST lane, ARCHITECTURE 27.3) ----------
// A self-contained block: the address and the token of the server, and "Proovi ühendust", which
// saves both and calls /api/status through the same code as the offscreen page (connection.ts).
// The carer fills the fields with the keyboard; a dwell on a field focuses it.

function serverSection(): void {
  const section = document.createElement('section')
  section.id = 'server'
  const h2 = document.createElement('h2')
  h2.textContent = text.serverTitle
  const sub = document.createElement('p')
  sub.className = 'en'
  sub.textContent = en.serverTitle
  const field = (id: string, label: string, type: string, placeholder: string): HTMLInputElement => {
    const el = document.createElement('label')
    el.htmlFor = id
    el.textContent = label
    const input = document.createElement('input')
    input.id = id
    input.type = type
    input.placeholder = placeholder
    input.autocomplete = 'off'
    input.spellcheck = false
    dwellable(input, () => input.focus())
    section.append(el, input)
    return input
  }
  section.append(h2, sub)
  const address = field('asrUrl', `${text.serverAddress} · ${en.serverAddress}`, 'url', 'ws://localhost:5173/api/asr')
  const help = document.createElement('p')
  help.className = 'note'
  help.textContent = `${text.serverAddressHelp} ${en.serverAddressHelp}`
  section.append(help)
  const token = field('serverToken', `${text.serverToken} · ${en.serverToken}`, 'password', '')
  const grid = document.createElement('div')
  grid.className = 'choices'
  const test = document.createElement('button')
  test.type = 'button'
  test.id = 'serverTest'
  test.className = 'choice action'
  const fill = document.createElement('span')
  fill.className = 'fill'
  const name = document.createElement('span')
  name.textContent = text.serverTest
  const small = document.createElement('span')
  small.className = 'sub'
  small.textContent = en.serverTest
  test.append(fill, name, small)
  grid.append(test)
  const result = document.createElement('p')
  result.id = 'serverResult'
  result.setAttribute('role', 'status')
  section.append(grid, result)
  groups?.append(section)

  const show = (line: string, ok = false): void => {
    result.textContent = line
    result.classList.toggle('ok', ok)
  }

  /** Stores both fields; false when the address is not a ws:// or wss:// address. */
  const store = async (): Promise<boolean> => {
    const value = address.value.trim()
    if (value !== '' && !isSocketAddress(value)) {
      show(text.notAnAddress(value))
      return false
    }
    if (value === '') await remove('asrUrl')
    else await write({ asrUrl: value })
    const secret = token.value.trim()
    if (secret === '') await remove('serverToken')
    else await write({ serverToken: secret })
    return true
  }

  address.addEventListener('change', () => void store())
  token.addEventListener('change', () => void store())

  dwellable(test, () => {
    void (async () => {
      if (!(await store())) return
      show(text.serverChecking)
      const connection = connectionFrom(await readAll(CONNECTION_KEYS))
      const check = await serverCheck(serverUrl(connection.asrUrl, '/api/status'), connection.token)
      // Round 9 (30.1): the result is the strip's connection dot too.
      const dot: ToBackground = { type: 'utle-state', patch: { connection: connectionOf(check.state) } }
      chrome.runtime.sendMessage(dot).catch(() => undefined)
      if (check.state === 'bad_token') show(text.serverWrongToken)
      else if (check.state === 'unreachable') show(text.serverUnreachable)
      else {
        const ok = text.serverOk(check.speech ?? { local: false }, check.state === 'live')
        show(check.profile ? `${ok} ${text.serverProfile(check.profile)}` : ok, true)
      }
    })()
  })

  void readAll(CONNECTION_KEYS).then((stored) => {
    address.value = typeof stored.asrUrl === 'string' ? stored.asrUrl : ''
    token.value = typeof stored.serverToken === 'string' ? stored.serverToken : ''
  })
}

// ---------- wake word and places (29.4) ----------
// Round 8: the wake word's field under the listening mode, and Minu kohad after Minu andmed. Both
// are set once by a helper, so they are text forms (29.4.1, 29.4.3); every button also takes a dwell.

function wakeWordPanel(): HTMLElement {
  const W = STRINGS.et.wake
  const panel = document.createElement('div')
  panel.id = 'wakePanel'
  panel.hidden = true
  const label = document.createElement('label')
  label.htmlFor = 'wakeWord'
  label.textContent = W.wordLabel
  const input = document.createElement('input')
  input.id = 'wakeWord'
  input.type = 'text'
  input.autocomplete = 'off'
  const help = document.createElement('p')
  help.className = 'note'
  help.textContent = W.wordHelp
  const row = document.createElement('div')
  row.className = 'choices'
  const save = smallButton(W.wordSave, () => {
    const word = wakeWordFrom(input.value)
    input.value = word
    write({ [WAKE_WORD_KEY]: word }).then(
      () => say(W.wordSaved(word)),
      () => say(W.wordSaved(word)),
    )
  })
  save.id = 'wakeWordSave'
  row.append(save)
  panel.append(label, input, help, row)
  void read(WAKE_WORD_KEY).then((word) => {
    input.value = wakeWordFrom(word)
  })
  return panel
}

const P = STRINGS.et.wake

async function storePlaces(page: OptionsPage, next: PlaceRow[]): Promise<void> {
  page.placeRows = next
  renderPlaces(page)
  await write({ [PLACES_KEY]: next }).catch(() => undefined)
}

/** His row for the noun replaces any row he had for it; an empty url removes a default. */
function withRow(page: OptionsPage, row: PlaceRow): PlaceRow[] {
  return [...page.placeRows.filter((r) => r.noun !== row.noun), row]
}

function renderPlaces(page: OptionsPage): void {
  const list = el<HTMLDivElement>('placeList')
  if (!list) return
  list.replaceChildren()
  for (const place of placesFrom(page.placeRows)) {
    const card = document.createElement('div')
    card.className = 'saved-item place-item'
    card.dataset.noun = place.noun
    const name = document.createElement('div')
    name.className = 'saved-name'
    name.textContent = `${place.noun} → ${place.label}`
    const url = document.createElement('div')
    url.className = 'place-url'
    url.textContent = place.url
    const sayLine = document.createElement('div')
    sayLine.className = 'saved-say'
    sayLine.textContent = P.sayLine(place.noun)
    const row = document.createElement('div')
    row.className = 'place-actions'
    row.append(
      smallButton(P.placeRemove, () => {
        void storePlaces(page, withRow(page, { noun: place.noun, url: '' })).then(() => strip(P.placeRemoved(place.noun)))
      }),
    )
    card.append(name, url, sayLine, row)
    list.append(card)
  }
}

function placesSection(page: OptionsPage): void {
  const section = el<HTMLElement>('kohad')
  if (!section) return
  const h2 = document.createElement('h2')
  h2.id = 'kohadTitle'
  h2.textContent = P.placesTitle
  const en = document.createElement('p')
  en.className = 'en'
  en.textContent = P.placesTitleEn
  const help = document.createElement('p')
  help.className = 'help'
  help.textContent = P.placesHelp
  const list = document.createElement('div')
  list.className = 'saved-list'
  list.id = 'placeList'
  const form = document.createElement('div')
  form.id = 'placeForm'
  const field = (id: string, text: string): HTMLInputElement => {
    const label = document.createElement('label')
    label.htmlFor = id
    label.textContent = text
    const input = document.createElement('input')
    input.id = id
    input.type = 'text'
    input.autocomplete = 'off'
    form.append(label, input)
    return input
  }
  const noun = field('placeNoun', P.placeNoun)
  const address = field('placeUrl', P.placeUrl)
  const row = document.createElement('div')
  row.className = 'choices'
  const add = smallButton(P.placeAdd, () => {
    const n = placeNoun(noun.value)
    const u = placeUrl(address.value)
    if (n === '' || u === '') {
      strip(P.placeBad)
      return
    }
    noun.value = ''
    address.value = ''
    void storePlaces(page, withRow(page, { noun: n, url: u })).then(() => strip(P.placeAdded(n)))
  })
  add.id = 'placeAdd'
  row.append(add)
  form.append(row)
  section.append(h2, en, help, list, form)
  renderPlaces(page)
  void read(PLACES_KEY).then((rows) => {
    page.placeRows = placeRowsFrom(rows)
    renderPlaces(page)
  })
  onChange([PLACES_KEY], (changes) => {
    const change = changes[PLACES_KEY]
    if (change === undefined) return
    page.placeRows = placeRowsFrom(change.newValue)
    renderPlaces(page)
  })
}
// ---------- end of wake word and places ----------

// ---------- the strip and page commands ----------

// Page commands from the service worker, for this tab only (as on the new-tab page).
function pageCommands(page: OptionsPage): void {
  const myTab: Promise<number | null> = chrome.tabs.getCurrent().then(
    (tab) => (page.myId = tab?.id ?? -1),
    () => (page.myId = -1),
  )
  const answer = async (message: ToPage, reply: (result: unknown) => void): Promise<void> => {
    // Round 6: the entry flow lives on this page; page.js does not know the command.
    if (message.command.kind === 'savedEntry') {
      reply(savedEntryAnswer(page, message.command.utterance))
      return
    }
    const utle = globalThis.__utle
    reply(utle ? await utle.run(message.command) : { ok: false, code: 'failed', message: 'The page script is missing.' })
  }
  chrome.runtime.onMessage.addListener((message: ToPage, _sender, reply) => {
    if (!message || message.type !== 'utle-page-run') return false
    if (page.myId !== null && page.myId !== message.tabId) return false
    void myTab.then((id) => {
      if (id === message.tabId) void answer(message, reply)
    })
    return true
  })
}

/** Builds the page in the order it always had, with its one state object. */
function main(): void {
  const page: OptionsPage = {
    script: { on: false, seen: false, panel: null, step: null, phrase: null, help: null },
    current: settingsFrom({}),
    ownerWanted: false,
    ownerInForce: false,
    ownerReadiness: undefined,
    savedItems: [],
    entry: null,
    editing: null,
    entryTold: false,
    placeRows: [],
    myId: null,
  }
  labels()
  followStrip(page)
  choiceGroups(page)
  followSettings(page)
  pageAddress()
  andmedForm(page)
  followSaved(page)
  serverSection()
  placesSection(page)
  // Round 9 (30.1): the welcome page's "Õpeta mu hääl lausetega" opens options.html#onlyOwner.
  if (window.location.hash === '#onlyOwner') document.getElementById('onlyOwner')?.scrollIntoView({ block: 'start' })
  mountStrip()
  pageCommands(page)
}

main()
