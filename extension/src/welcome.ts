// The welcome page (docs/ARCHITECTURE.md 30.1, 31.7): the first run, in seven cards (round 10: the voice, its test and the choice after the server), for a helper who is
// not a developer. Opened on install instead of the bare microphone page, and again by "ava juhend"
// or the toolbar menu's "Alustamine". Like newtab.html, dist/page.js is loaded first, so page
// commands (utle-page-run) number its buttons and type into its demo box; the strip is mounted here.

import { STRINGS } from '../../src/core/strings.ts'
import { createDwell } from './dwell.ts'
import { armElement } from './box.ts'
import { CONNECTION_KEYS, connectionFrom, connectionOf, isHostedAddress, isSocketAddress, serverCheck, serverUrl } from './connection.ts'
import { ENROL_PHRASES, VERIFY_PHRASES } from '../../src/core/enrolPhrases.ts'
import type { StripState, ToBackground, ToPage } from './messages.ts'
import { STATE_KEY } from './messages.ts'
import { phraseLine, voiceTestLine } from './voiceLines.ts'
import { mountStrip } from './strip.ts'
import { guardStore, readinessFrom } from '../../src/core/guard.ts'
import type { GuardReadiness } from '../../src/core/guard.ts'
import { onChange, read, readAll, remove, write } from './settings.ts'

const W = STRINGS.et.welcome
const WE = STRINGS.en.welcome
const text = STRINGS.et.strip
const en = STRINGS.en.strip

/** Step 3: the words in the demo box must stand still this long to count as a final that landed. */
export const DEMO_SETTLE_MS = 1000

const send = (message: ToBackground): void => {
  chrome.runtime.sendMessage(message).catch(() => undefined)
}

const setText = (id: string, value: string): void => {
  const el = document.getElementById(id)
  if (el) el.textContent = value
}

/** Click or a 1 s dwell, as on the settings page. */
function dwellable(el: HTMLElement, onFire: () => void): void {
  const dwell = createDwell({ onFire, onChange: (dwelling) => el.classList.toggle('dwelling', dwelling) })
  el.addEventListener('pointerenter', () => dwell.enter())
  el.addEventListener('pointerleave', () => dwell.leave())
  el.addEventListener('click', () => {
    if (dwell.click()) onFire()
  })
}

/** A large button: the Estonian label, the English one dim under it. */
function choice(id: string, label: string, sub: string, onFire: () => void): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.id = id
  b.className = 'choice'
  const fill = document.createElement('span')
  fill.className = 'fill'
  const name = document.createElement('span')
  name.className = 'name'
  name.textContent = label
  const small = document.createElement('span')
  small.className = 'sub'
  small.textContent = sub
  b.append(fill, name, small)
  dwellable(b, onFire)
  return b
}

interface Card {
  section: HTMLElement
  result: HTMLParagraphElement
}

/** One card: a dwellable head (number, title, English, "Tehtud") that runs the card's main action, then its body. */
function card(n: number, id: string, title: string, titleEn: string, body: string, bodyEn: string, onHead: () => void): Card {
  const section = document.createElement('section')
  section.className = 'step'
  section.id = id
  section.dataset.done = 'false'
  const head = document.createElement('button')
  head.type = 'button'
  head.className = 'head'
  head.id = `${id}Head`
  const fill = document.createElement('span')
  fill.className = 'fill'
  const num = document.createElement('span')
  num.className = 'num'
  num.textContent = String(n)
  const titles = document.createElement('span')
  titles.className = 'titles'
  const t = document.createElement('span')
  t.textContent = title
  const sub = document.createElement('span')
  sub.className = 'sub'
  sub.textContent = titleEn
  titles.append(t, sub)
  const tick = document.createElement('span')
  tick.className = 'tick'
  tick.textContent = `✓ ${W.done}`
  head.append(fill, num, titles, tick)
  dwellable(head, onHead)
  const p = document.createElement('p')
  p.className = 'body'
  p.textContent = body
  const pe = document.createElement('p')
  pe.className = 'en'
  pe.textContent = bodyEn
  const result = document.createElement('p')
  result.className = 'result'
  result.id = `${id}Result`
  result.setAttribute('role', 'status')
  section.append(head, p, pe)
  document.getElementById('steps')?.append(section)
  return { section, result }
}

/**
 * Round 13 (EDGES): the page in one object, made by main() and passed to whatever reads or writes
 * it: each card's elements, what is done, and what the cards follow.
 */
interface WelcomePage {
  done: { mic: boolean; server: boolean; demo: boolean; voice: boolean; check: boolean; guard: boolean }
  mic: { card: Card; button: HTMLButtonElement }
  server: ServerCard
  voice: VoiceCard
  check: Card
  guard: { card: Card; on: HTMLButtonElement; all: HTMLButtonElement }
  demo: { card: Card; box: HTMLTextAreaElement }
  /** Card 7: the cards above it tick it. */
  ready: Card
  /** Card 2: "Teises arvutis" was chosen, so the fields are stored. */
  hostedChosen: boolean
  /** Card 3: the phrases are being read, and the count was seen at 0 or more since the start. */
  reading: boolean
  readingSeen: boolean
  /** Card 4: the voice tests counted so far (-1 until the first state). */
  testsSeen: number
  /** Round 10 (31.7): what he chose on card 5. */
  guardChoice: 'owner' | 'all' | ''
  /** Round 11 (F1): the readiness the offscreen document last reported (the strip state's voiceReady). */
  voiceReady: GuardReadiness | undefined
  /** Whether only-owner is in force now (guardOn): the voice test knew him, or the server says ready. */
  guardInForce: boolean
  /** Card 6: the demo box's words as last seen, and when they last changed. */
  lastText: string
  changedAt: number
  /** This tab's id once known (page commands are for this tab only). */
  myId: number | null
}

interface ServerCard {
  card: Card
  local: HTMLButtonElement
  hosted: HTMLButtonElement
  fields: HTMLDivElement
  note: HTMLParagraphElement
  noteEn: HTMLParagraphElement
  address: HTMLInputElement
  token: HTMLInputElement
}

interface VoiceCard {
  card: Card
  step: HTMLParagraphElement
  phrase: HTMLParagraphElement
  feedback: HTMLParagraphElement
}

function show(c: Card, line: string, ok = false): void {
  c.result.textContent = line
  c.result.classList.toggle('ok', ok)
}

function mark(page: WelcomePage, c: Card, on: boolean): void {
  c.section.dataset.done = String(on)
  readyCheck(page)
}

// ---------- the page ----------

function labels(): void {
  document.title = `Ütle: ${W.title.toLocaleLowerCase('et')}`
  setText('title', W.title)
  setText('titleEn', WE.title)
  setText('intro', W.intro)
  setText('introEn', WE.intro)
  setText('how', W.how)
}

// ---------- 1. Mikrofon ----------

function micCard(onAsk: () => void): WelcomePage['mic'] {
  const mic = card(1, 'stepMic', W.micTitle, WE.micTitle, W.micBody, WE.micBody, onAsk)
  const micButton = choice('micAsk', W.micAsk, WE.micAsk, onAsk)
  const micRow = document.createElement('div')
  micRow.className = 'choices'
  micRow.append(micButton)
  mic.section.append(micRow, mic.result)
  return { card: mic, button: micButton }
}

function micGranted(page: WelcomePage): void {
  if (!page.done.mic) send({ type: 'utle-mic-granted' })
  page.done.mic = true
  show(page.mic.card, W.micGranted, true)
  mark(page, page.mic.card, true)
}

function micBlocked(page: WelcomePage): void {
  page.done.mic = false
  show(page.mic.card, W.micDenied)
  const name = page.mic.button.querySelector('.name')
  const sub = page.mic.button.querySelector('.sub')
  if (name) name.textContent = text.permissionRetry
  if (sub) sub.textContent = en.permissionRetry
  mark(page, page.mic.card, false)
}

async function askMic(page: WelcomePage): Promise<void> {
  show(page.mic.card, '')
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    stream.getTracks().forEach((track) => track.stop())
  } catch {
    micBlocked(page)
    return
  }
  micGranted(page)
}

/** On load: granted ticks at once, prompt asks (Chrome's own question), denied says how to allow it. */
async function micOnLoad(page: WelcomePage): Promise<void> {
  let status: PermissionStatus | null = null
  try {
    status = await navigator.permissions.query({ name: 'microphone' as PermissionName })
  } catch {
    status = null
  }
  if (status) {
    status.addEventListener('change', () => {
      if (status?.state === 'granted') micGranted(page)
      else if (status?.state === 'denied') micBlocked(page)
    })
  }
  if (status?.state === 'granted') micGranted(page)
  else if (status?.state === 'denied') micBlocked(page)
  else await askMic(page)
}

// ---------- 2. Server ----------

function serverCard(on: { test(): void; local(): void; hosted(): void }): ServerCard {
  const server = card(2, 'stepServer', W.serverTitle, WE.serverTitle, W.serverBody, WE.serverBody, on.test)
  const where = document.createElement('div')
  where.className = 'choices'
  const local = choice('serverLocal', W.choiceLocal, WE.choiceLocal, on.local)
  const hosted = choice('serverHosted', W.choiceHosted, WE.choiceHosted, on.hosted)
  where.append(local, hosted)
  const whereNote = document.createElement('p')
  whereNote.className = 'note'
  whereNote.id = 'serverNote'
  // The English on its own dim line under the Estonian, as everywhere on the page.
  const whereNoteEn = document.createElement('p')
  whereNoteEn.className = 'en'
  whereNoteEn.id = 'serverNoteEn'
  const fields = document.createElement('div')
  fields.className = 'fields'
  fields.id = 'serverFields'
  const field = (id: string, label: string, type: string, placeholder: string): HTMLInputElement => {
    const l = document.createElement('label')
    l.htmlFor = id
    l.textContent = label
    const input = document.createElement('input')
    input.id = id
    input.type = type
    input.placeholder = placeholder
    input.autocomplete = 'off'
    input.spellcheck = false
    dwellable(input, () => input.focus())
    fields.append(l, input)
    return input
  }
  const address = field('asrUrl', `${text.serverAddress} · ${en.serverAddress}`, 'url', 'wss://…/api/asr')
  const token = field('serverToken', `${text.serverToken} · ${en.serverToken}`, 'password', '')
  const testRow = document.createElement('div')
  testRow.className = 'choices'
  testRow.append(choice('serverTest', text.serverTest, en.serverTest, on.test))
  server.section.append(where, whereNote, whereNoteEn, fields, testRow, server.result)
  return { card: server, local, hosted, fields, note: whereNote, noteEn: whereNoteEn, address, token }
}

function pressWhere(page: WelcomePage, isHosted: boolean): void {
  const s = page.server
  page.hostedChosen = isHosted
  s.local.setAttribute('aria-pressed', String(!isHosted))
  s.hosted.setAttribute('aria-pressed', String(isHosted))
  s.fields.hidden = !isHosted
  s.note.textContent = isHosted ? W.choiceHostedNote : W.choiceLocalNote
  s.noteEn.textContent = isHosted ? WE.choiceHostedNote : WE.choiceLocalNote
}

/** Samas arvutis: the stored address and token go, so the local default holds; then it is tried. */
async function chooseLocal(page: WelcomePage): Promise<void> {
  pressWhere(page, false)
  page.server.address.value = ''
  page.server.token.value = ''
  await remove(['asrUrl', 'serverToken']).catch(() => undefined)
  await testServer(page)
}

function chooseHosted(page: WelcomePage): void {
  pressWhere(page, true)
  show(page.server.card, '')
  page.server.address.focus()
}

/** Stores the fields (hosted only); false when the address is not a ws:// or wss:// address. */
async function storeServer(page: WelcomePage): Promise<boolean> {
  if (!page.hostedChosen) return true
  const value = page.server.address.value.trim()
  if (value !== '' && !isSocketAddress(value)) {
    show(page.server.card, text.notAnAddress(value))
    return false
  }
  if (value === '') await remove('asrUrl')
  else await write({ asrUrl: value })
  const secret = page.server.token.value.trim()
  if (secret === '') await remove('serverToken')
  else await write({ serverToken: secret })
  return true
}

/** "Proovi ühendust": GET /api/status through the settings page's path; the result goes to the strip's dot too. */
async function testServer(page: WelcomePage): Promise<void> {
  if (!(await storeServer(page))) return
  const server = page.server.card
  const voice = page.voice.card
  show(server, text.serverChecking)
  const connection = connectionFrom(await readAll(CONNECTION_KEYS))
  const check = await serverCheck(serverUrl(connection.asrUrl, '/api/status'), connection.token)
  send({ type: 'utle-state', patch: { connection: connectionOf(check.state) } })
  page.done.server = check.state === 'live' || check.state === 'no_key'
  if (check.state === 'bad_token') show(server, text.serverWrongToken)
  else if (check.state === 'unreachable') show(server, `${text.serverUnreachable} ${isHostedAddress(connection.asrUrl) ? W.hintHosted : W.hintLocal}`)
  else {
    const ok = text.serverOk(check.speech ?? { local: false }, check.state === 'live')
    show(server, check.profile ? `${ok} ${text.serverProfile(check.profile)}` : ok, true)
  }
  mark(page, server, page.done.server)
  page.done.voice = check.profile?.enrolled === true
  mark(page, voice, page.done.voice)
  if (page.done.voice) show(voice, W.voiceDone, true)
}

/** The fields as stored; a stored address means the server is elsewhere. */
function serverAsStored(page: WelcomePage): void {
  void readAll(CONNECTION_KEYS).then((stored) => {
    const a = typeof stored.asrUrl === 'string' ? stored.asrUrl : ''
    page.server.address.value = a
    page.server.token.value = typeof stored.serverToken === 'string' ? stored.serverToken : ''
    pressWhere(page, a.trim() !== '')
  })
}

// ---------- 3. Õpeta mu hääl (round 10, 31.7: the voice first) ----------
// The phrases one at a time, read aloud; after each the server says whether it counted it (enough
// clean speech) or why to read it again. The last two are held out: the server checks the candidate
// on them and keeps the old voice when it fails. The page follows the strip's state (enrolPhrases,
// enrolProblem, enrolOutcome), which the offscreen document publishes.

function voiceCard(onStart: () => void): VoiceCard {
  const voice = card(3, 'stepVoice', W.voiceTitle, WE.voiceTitle, W.voiceBody, WE.voiceBody, onStart)
  const voiceStep = document.createElement('p')
  voiceStep.id = 'voiceStep'
  voiceStep.className = 'note'
  const voicePhrase = document.createElement('p')
  voicePhrase.id = 'voicePhrase'
  voicePhrase.className = 'phrase'
  const voiceFeedback = document.createElement('p')
  voiceFeedback.id = 'voiceFeedback'
  voiceFeedback.className = 'note'
  voiceFeedback.setAttribute('role', 'status')
  const voiceRow = document.createElement('div')
  voiceRow.className = 'choices'
  voiceRow.append(
    choice('voiceStart', W.voiceStart, WE.voiceStart, onStart),
    choice('voiceFinish', W.voiceFinish, WE.voiceFinish, () => send({ type: 'utle-enrol-finish' })),
  )
  voice.section.append(voiceStep, voicePhrase, voiceFeedback, voiceRow, voice.result)
  return { card: voice, step: voiceStep, phrase: voicePhrase, feedback: voiceFeedback }
}

function showVoicePhrase(page: WelcomePage, at: number): void {
  const index = Math.min(at, ENROL_PHRASES.length - 1)
  page.voice.step.textContent = W.voiceStep(index + 1, ENROL_PHRASES.length)
  page.voice.phrase.textContent = ENROL_PHRASES[index] ?? ''
}
function startVoice(page: WelcomePage): void {
  page.reading = true
  page.readingSeen = false
  show(page.voice.card, '')
  page.voice.feedback.textContent = text.scriptStart
  showVoicePhrase(page, 0)
  send({ type: 'utle-enrol-script', phrases: ENROL_PHRASES.length })
}

// ---------- 4. Proovi minu häält ----------

function checkCard(onStart: () => void): Card {
  const check = card(4, 'stepCheck', W.testTitle, WE.testTitle, W.testBody, WE.testBody, onStart)
  const checkSay = document.createElement('p')
  checkSay.id = 'checkSay'
  checkSay.className = 'phrase'
  checkSay.textContent = `${text.voiceTestSay} „${VERIFY_PHRASES[1] ?? ''}“`
  const checkRow = document.createElement('div')
  checkRow.className = 'choices'
  checkRow.append(choice('checkStart', W.testStart, WE.testStart, onStart))
  check.section.append(checkSay, checkRow, check.result)
  return check
}

function startCheck(page: WelcomePage): void {
  show(page.check, text.voiceTestSay)
  send({ type: 'utle-voice-test' })
}

// ---------- 5. Kuula ainult mind ----------

function guardCard(on: { on(): void; all(): void }): WelcomePage['guard'] {
  const guard = card(5, 'stepGuard', W.guardTitle, WE.guardTitle, W.guardBody, WE.guardBody, on.on)
  const guardOnButton = choice('guardOn', W.guardOn, W.guardOnSub, on.on)
  const guardAllButton = choice('guardAll', W.guardAll, W.guardAllSub, on.all)
  const guardRow = document.createElement('div')
  guardRow.className = 'choices'
  guardRow.append(guardOnButton, guardAllButton)
  guard.section.append(guardRow, guard.result)
  return { card: guard, on: guardOnButton, all: guardAllButton }
}

/**
 * Round 11 (F1, 31.7): "Lülita sisse" is kept as his wish (onlyOwnerWanted) at any time, but the
 * mode is in force only once the voice test knew him (or the server says the voice is ready): with
 * no voice the gate would drop everything he says, and nothing by voice could undo it. Until then
 * the card says it waits, and every voice is heard.
 */
async function guardOn(page: WelcomePage): Promise<void> {
  const store = guardStore(true, page.done.check ? 'ready' : page.voiceReady)
  await write({ ...store }).catch(() => undefined)
  page.guardChoice = 'owner'
  page.guardInForce = store.onlyOwner
  page.guard.on.setAttribute('aria-pressed', 'true')
  page.guard.all.setAttribute('aria-pressed', 'false')
  show(page.guard.card, store.onlyOwner ? W.guardOnDone : text.guardWaiting, store.onlyOwner)
  mark(page, page.guard.card, true)
}

/** All voices: allowed at any time, and said plainly to be without protection. */
async function guardAll(page: WelcomePage): Promise<void> {
  await write({ ...guardStore(false, page.voiceReady) }).catch(() => undefined)
  page.guardInForce = false
  page.guardChoice = 'all'
  page.guard.on.setAttribute('aria-pressed', 'false')
  page.guard.all.setAttribute('aria-pressed', 'true')
  show(page.guard.card, W.guardAllDone)
  mark(page, page.guard.card, true)
}

/** The strip's state, published by the offscreen document: the phrases, their problems, the outcome, the voice test. */
function followVoice(page: WelcomePage, state: StripState | undefined): void {
  if (!state) return
  // Round 11 (F1): a wish that waited is put in force once the voice is ready, and the card says so.
  page.voiceReady = readinessFrom(state.voiceReady)
  if (page.guardChoice === 'owner' && !page.guardInForce && page.voiceReady === 'ready') void guardOn(page)
  if (page.reading) {
    if (state.enrolPhrases >= 0) {
      page.readingSeen = true
      showVoicePhrase(page, state.enrolPhrases)
      page.voice.feedback.textContent = state.enrolProblem !== '' ? phraseLine(state.enrolProblem, text) : text.scriptStart
    } else if (page.readingSeen) {
      page.reading = false
      page.voice.feedback.textContent = ''
      page.done.voice = state.enrolOutcome === 'ok'
      show(page.voice.card, state.line, page.done.voice)
      mark(page, page.voice.card, page.done.voice)
    }
  }
  if (page.testsSeen < 0) page.testsSeen = state.voiceTests
  else if (state.voiceTests > page.testsSeen) {
    page.testsSeen = state.voiceTests
    const result = state.voiceTest
    if (result === 'recognised' || result === 'not_recognised' || result === 'too_short' || result === 'noisy' || result === 'unavailable') {
      page.done.check = result === 'recognised'
      show(page.check, voiceTestLine(result, text), page.done.check)
      mark(page, page.check, page.done.check)
      if (page.done.check && page.guardChoice === 'owner' && !page.guardInForce) void guardOn(page)
    }
  }
}

function followStrip(page: WelcomePage): void {
  onChange([STATE_KEY], (changes) => {
    if (!changes[STATE_KEY]) return
    followVoice(page, changes[STATE_KEY].newValue)
  })
  void read(STATE_KEY).then((state) => followVoice(page, state))
}

// ---------- 6. Proovi ----------

function demoCard(onArm: () => void): WelcomePage['demo'] {
  const demoCard = card(6, 'stepTry', W.tryTitle, WE.tryTitle, W.tryBody, WE.tryBody, onArm)
  const demo = document.createElement('textarea')
  demo.id = 'demo'
  demo.rows = 2
  demo.setAttribute('aria-label', W.tryTitle)
  const demoRow = document.createElement('div')
  demoRow.className = 'choices'
  demoRow.append(choice('demoArm', W.tryArm, WE.tryArm, onArm))
  demoCard.section.append(demo, demoRow, demoCard.result)
  show(demoCard, W.tryWaiting)
  return { card: demoCard, box: demo }
}

/** The demo box is the armed box: dictation goes there (page.ts reads the same armed field). */
function armDemo(page: WelcomePage): void {
  armElement(page.demo.box)
  page.demo.box.focus()
}

// A final has landed when the words have stood still for DEMO_SETTLE_MS (previews change as he speaks).
function watchDemo(page: WelcomePage): void {
  setInterval(() => {
    const now = page.demo.box.value
    if (now !== page.lastText) {
      page.lastText = now
      page.changedAt = Date.now()
      return
    }
    if (page.done.demo || now.trim() === '' || Date.now() - page.changedAt < DEMO_SETTLE_MS) return
    page.done.demo = true
    show(page.demo.card, W.tryWorks, true)
    mark(page, page.demo.card, true)
  }, 200)
}

// ---------- 5. Valmis ----------

function readyCard(): Card {
  const ready = card(7, 'stepReady', W.readyTitle, WE.readyTitle, W.readyBody, WE.readyBody, () => void openHelp())
  const list = document.createElement('ul')
  list.className = 'examples'
  for (const example of text.examples.slice(0, 3)) {
    const li = document.createElement('li')
    li.textContent = example
    list.append(li)
  }
  const readyRow = document.createElement('div')
  readyRow.className = 'choices'
  readyRow.append(
    choice('readyHelp', W.help, WE.help, () => void openHelp()),
    choice('readySettings', text.settings, en.settings, () => void chrome.runtime.openOptionsPage()),
  )
  ready.section.append(list, readyRow, ready.result)
  return ready
}

/** Abi: the help page (30.2). */
async function openHelp(): Promise<void> {
  await chrome.tabs.create({ url: chrome.runtime.getURL('help.html'), active: true })
}

function readyCheck(page: WelcomePage): void {
  const all = page.done.mic && page.done.server && page.done.demo
  page.ready.section.dataset.done = String(all)
  // Round 10 (31.7): the last card says how the voice is set: protected only when he turned it on after the test knew him.
  const voiceLine = page.guardChoice === 'owner' ? ` ${page.guardInForce ? W.guardOnDone : text.guardWaiting}` : page.guardChoice === 'all' ? ` ${W.guardAllDone}` : ''
  show(page.ready, all ? `${W.readyDone}${voiceLine}` : '', all)
}

// ---------- the strip and page commands ----------

// Page commands from the service worker, for this tab only (as on the new-tab page).
function pageCommands(page: WelcomePage): void {
  const myTab: Promise<number | null> = chrome.tabs.getCurrent().then(
    (tab) => (page.myId = tab?.id ?? -1),
    () => (page.myId = -1),
  )
  const answer = async (message: ToPage, reply: (result: unknown) => void): Promise<void> => {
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

// ---------- start ----------

/** Builds the seven cards in order with the page's one state object, then starts what runs at once. */
function main(): void {
  labels()
  // The cards' actions reach the page through `page`, which exists by the time any of them runs.
  const page: WelcomePage = {
    done: { mic: false, server: false, demo: false, voice: false, check: false, guard: false },
    mic: micCard(() => void askMic(page)),
    server: serverCard({ test: () => void testServer(page), local: () => void chooseLocal(page), hosted: () => chooseHosted(page) }),
    voice: voiceCard(() => startVoice(page)),
    check: checkCard(() => startCheck(page)),
    guard: guardCard({ on: () => void guardOn(page), all: () => void guardAll(page) }),
    demo: demoCard(() => armDemo(page)),
    ready: readyCard(),
    hostedChosen: false,
    reading: false,
    readingSeen: false,
    testsSeen: -1,
    guardChoice: '',
    voiceReady: undefined,
    guardInForce: false,
    lastText: '',
    changedAt: Date.now(),
    myId: null,
  }
  serverAsStored(page)
  followStrip(page)
  watchDemo(page)
  readyCheck(page)
  armDemo(page)
  void micOnLoad(page)
  // Round 10 (31.7): "õpi mu hääl uuesti" opens welcome.html#voice: the phrases start at once.
  if (window.location.hash === '#voice') {
    page.voice.card.section.scrollIntoView({ block: 'start' })
    startVoice(page)
  }
  // The server as stored is tried at once, so the card says where things stand.
  void testServer(page)
  mountStrip()
  pageCommands(page)
}

main()
