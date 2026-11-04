# Ütle: architecture

Citations of the form "ARCHITECTURE N.M" in code comments and docs use the old numbering: they point at
`docs/history/rounds.md`, which holds the old version of this file verbatim, and the map at its top says where each
part is described now. Section numbers in this file are its own.

As of 2026-11-04, after round 13. This file describes the system as it is. How it got here, and the measurements
behind each choice, are in `docs/history/rounds.md` and `docs/history/handoff-rounds.md`; the choices that still bind
are one page each in `docs/adr/` (section 18). When code and this file disagree, one of them is a bug: fix this file
first, then the code.

## 1. What this is

A Chrome extension for people who cannot use their hands. A bar (the strip) sits at the bottom of every page and
listens. Estonian speech is typed into the site's own message box (WhatsApp Web, Messenger, Gmail, a form, a
document), repaired by voice ("mitte kolm, vaid neli", "võta tagasi") and sent by voice ("saada"). The same voice moves
the browser: sites, tabs, scrolling, numbered labels on everything clickable, video, mail, a document's formatting,
reading aloud. English works too; Estonian comes first everywhere.

Speech is recognised by TalTech's streaming Estonian model, run by the dev server on the user's own machine
(`npm run dev`, `ws://localhost:5173/api/asr`). Short, known phrases are answered by fixed rules in the browser at
once. What the rules do not know goes to a language model on the same server (`POST /api/intent`), which proposes one
intent from a fixed set; the intent is validated twice before anything runs.

Nothing is hosted or deployed. The extension is loaded unpacked (`npm run ext`, then load `extension/`); a store
packet exists but has not been uploaded (`docs/STORE.md`). A hosted server is built and measured but not run anywhere
(section 12.7).

## 2. Principles that constrain every module

| # | Principle | Where it is held |
|---|---|---|
| 1 | `src/core/**` is pure: no DOM, no network, no timers, no imports from `speech`, `api`, `ui` or `server`. It is tested without a browser. | oxlint `no-restricted-imports` for `src/core/**` (`.oxlintrc.json`); `src/core/*.test.ts` |
| 2 | The model proposes one intent from a fixed set and never acts on its own. Every answer is validated on the server (`pageIntentFrom` in `src/core/pageIntent.ts`, called by `server/intent.ts`) and again in the engine before anything runs. | Sections 9.4, 12.2; ADR 0001 |
| 3 | The rules answer first; the model is asked only for what they cannot answer. | `inpageStep` in `src/core/inpage.ts`, `routeOf` in `extension/src/engine/goalMachine.ts`; ADR 0001 |
| 4 | Words go only into a box he chose (the armed box). A field the page focused by itself is never typed into. | `BoxState.armed`; section 7.2 |
| 5 | Nothing is sent until he says so, and the box is the preview: sending needs no second yes. | Section 7.1 |
| 6 | With "Kuula ainult mind" in force, no speech-driven effect happens without a current, positive owner verification of the segment it came from. The gate fails closed. | Section 11; ADR 0003 |
| 7 | The server never logs document text, utterances or audio. Log lines carry kinds, counts, timings and token numbers. | Section 12.8 |
| 8 | Every model call goes through `server/model/`. Nothing else imports a provider's SDK or wire format. | Section 12.4; ADR 0008 |
| 9 | State that changes over time lives in a pure machine (`step(state, event, now) -> { state, effects }`); a thin shell owns timers, sockets, the DOM and `chrome.*` and runs the effects. | Section 5; ADR 0004 |
| 10 | `npm run check` is the one gate, and CI runs it. | Section 16; ADR 0005 |
| 11 | Failure is said plainly, in one line on the strip, in his language. A caught failure that is not his to see goes to the report ring and the help page's "Mis juhtus". | Sections 13.4, 14 |
| 12 | The Anthropic key is read from `process.env.ANTHROPIC_API_KEY` on the server only; on a developer machine it lives in `.env.local` (git-ignored). No `.env` file is created or committed. | `server/keySource.ts`; CLAUDE.md |

Code rules from CLAUDE.md that the gate enforces: relative imports carry `.ts`/`.tsx`; `import type` for types
(`verbatimModuleSyntax`); named exports only; no `any`, no skipped tests, no enums (`erasableSyntaxOnly`);
`noUncheckedIndexedAccess` is on in all three tsconfigs.

## 3. Where things run

| Part | Where | Why |
|---|---|---|
| Microphone, recogniser client, engine, the in-page session | The extension's offscreen document (`offscreen.html`, reason `USER_MEDIA`; `extension/src/offscreen.ts`, `offscreenMain.ts`, `engine.ts`) | One microphone and one session for the whole browser, surviving tab switches and navigation. |
| Target tab, browser commands, strip state, settings writes, the report ring | The service worker (`extension/src/background.ts`) | The only context with every `chrome.*` API it needs. |
| The strip | A content script in every http(s) page, top frame, `document_start`, closed shadow root (`content.ts`, `strip.ts`) | It must be where he is looking. |
| Reading and changing the page (box, items, scrolling, labels, editing, mail, media, reading) | Injected on demand (`extension/src/page.ts` and `page/*.ts`), `globalThis.__utle.run(command)` | The page's own box is the editor. |
| The extension's own pages | `newtab.html`, `options.html`, `welcome.html`, `help.html`, `permission.html` | Chrome's new-tab page cannot be drawn on; settings, first run, help, the microphone prompt. |
| Speech model, speech detector, speaker model | The dev server (`npm run dev`, Vite with `server/vitePlugin.ts`) or `npm run serve` (`server/serve.ts`, port 8787); the decoder on a worker thread | Native ONNX runtimes (sherpa-onnx) need Node. |
| Language model calls | The same server, `server/model/` | The key stays on the server. |

Message flow for one utterance: the strip or the toolbar sends `utle-toggle` to the service worker, which creates the
offscreen document if needed and forwards it. The offscreen engine starts the recogniser against the speech address
(the stored `asrUrl`, default `ws://localhost:5173/api/asr`). Partials and finals arrive on the socket; the engine reads
the box (`readBox` through the service worker's executor, `utle-run`), decides with the rules, maybe asks the model,
runs the commands in order through the service worker, and publishes the strip state (`utle-state`), which the service
worker writes to `chrome.storage.session` under `stripState`. Every strip renders from that key, so whichever tab is in
front shows the same state. Commands act on the active tab of the most recently focused ordinary window.

The extension's own pages load `dist/page.js` themselves; the service worker sends them page commands as a runtime
message (`utle-page-run`) because it cannot inject into extension pages (`OWN_PAGES` in `background.ts`).
`chrome://` pages other than the new tab, the Web Store, `view-source:` and the PDF viewer cannot be drawn on;
commands there answer `not_allowed`.

## 4. Module map

### 4.1 `extension/src`

| File | Job |
|---|---|
| `background.ts` | The service worker: target tab, the command executor (`execute`), zoom, tabs, the offscreen document, strip state, permission page, context menu, place saving, own-page routing. |
| `offscreen.ts`, `offscreenMain.ts` | The offscreen document: microphone, recogniser client, the engine's deps (`askIntent`, `askAddressee`, `speak`, reading), the foreign-speech lines, the spend record hand-off. |
| `engine.ts` | The engine's shell (section 5.2). |
| `engine/machine.ts`, `engine/goalMachine.ts` | The engine's pure machine and the job pipeline's pure decisions. |
| `engine/job.ts`, `engine/goals.ts`, `engine/work.ts`, `engine/helpers.ts`, `engine/constants.ts`, `engine/types.ts` | One utterance's turn; asks, goal loops, chains and verification; jobs at work (dots, busy seconds, watchdog); `careOf`; limits; `EngineDeps` and the other types. |
| `page.ts`, `page/*.ts` | The page script: `common`, `conversation`, `document`, `edit`, `field`, `hints`, `items`, `keys`, `mail`, `mailParts`, `media`, `messageBox`, `pointer`, `read`, `reading`, `scroll`, `siteSearch`, `span`, `typing`. |
| `box.ts` | Finds and describes the message box (`BoxState`), `fieldKindOf`, `isDocument`, `sendButtonBeside`. |
| `sites.ts` | Every site-specific selector, each marked VERIFIED or UNVERIFIED with a date. |
| `buttonLook.ts` | Whether a link looks like a button, and its colour word. |
| `strip.ts`, `content.ts`, `dwell.ts`, `gaze.ts`, `voiceLines.ts` | The strip, its content script, dwell activation, push-to-talk by looking, the voice lines. |
| `settings.ts` | The one owner of `chrome.storage` (section 13.1). |
| `report.ts` | The failure channel (section 13.4). |
| `connection.ts` | The server address and token, derived http addresses, `GET /api/status`. |
| `spendStore.ts`, `reader.ts` | The spend ring on the service worker side; reading aloud sentence by sentence. |
| `options.ts`, `welcome.ts`, `help.ts`, `newtab.ts`, `permission.ts` | The extension's pages. Each keeps its state in one object made by `main()`. |
| `messages.ts` | The typed message unions between the extension's parts, and `StripState`. |

`extension/relay.js` stays plain JavaScript: it relays the browser suite's fixture page's commands
(`extension/test/fixtures/utle.html`) to the service worker.

### 4.2 `src/core` (pure)

| File | Job |
|---|---|
| `inpage.ts` | The in-page rules: `inpageStep`, `inpagePreview`, `inpageInstant`, `applyIntent`, `inpageResult`, `InpageSession`. |
| `browserIntent.ts` | Browser commands by rules: the fixed phrase table (`FIXED`), site names with case endings, the seek and timed-scroll grammars. |
| `pageIntent.ts` | The model's intent set, the request and answer schemas (zod), `pageIntentFrom`, the chain limits. |
| `listen.ts`, `wake.ts` | The wake-mode machine (section 8.2) and the wake word's matching. |
| `addressee.ts` | The addressee check's request, verdict and `readsBack`. |
| `chain.ts`, `commandPrefix.ts` | Connectives and the connective hold; a command that a longer command starts with. |
| `phonetic.ts`, `quickReply.ts`, `message.ts` | Sound-alikes; spoken numbers and one-word replies; conversation and send phrases. |
| `spelling.ts` | Spoken words to field formats (`typedFromSpoken`, `spokenValueOnly`). |
| `documentMode.ts`, `document.ts`, `ops.ts` | Document mode rules; blocks in document order. |
| `mail.ts`, `contacts.ts` | Mail by rules; e-mail and phone values read off the page. |
| `saved.ts`, `savedEntry.ts`, `savedKind.ts` | Minu andmed: saved values, the entry flow (a pure machine), their kinds. |
| `places.ts` | Minu kohad: places by noun. |
| `meant.ts` | What he meant on the page he is on: recent commands, `formInProgress`, `besideCommands`. |
| `reading.ts` | Sentences to read, stop words, the reading machine (`readStep`). |
| `guard.ts` | Whether "only my voice" is in force (`onlyOwnerEffective`). |
| `enrolPhrases.ts`, `hotwords.ts`, `phrases.ts` | Enrolment and verify phrases; the recogniser's hotword list; every phrase the product answers (the help page's source). |
| `spend.ts`, `candidates.ts`, `intent.ts`, `testUtil.ts` | The spend record; candidate places; the interpreter's decision type; a deep freeze for tests. |
| `strings.ts`, `strings/` | Every line a person reads, as data per language (section 13.5). |

### 4.3 `src/speech` and `src/browser`

| File | Job |
|---|---|
| `src/browser/protocol.ts` | The browser wire contract: `BrowserCommand`, `BrowserResult`, `BoxState`, `PageContext` (section 6.1). |
| `src/speech/asrProtocol.ts` | The speech socket's messages, `SpeakerDecision` and `authorizes`, `ENDPOINT_TRAILING_MS` and the hold constants. |
| `src/speech/local.ts`, `src/speech/local/machine.ts` | The recogniser client's shell and its pure machine. |
| `src/speech/assembler.ts` | Joins finals into utterances (holds, continuation window). |
| `src/speech/microphone.ts`, `recognizer.ts`, `synth.ts` | 16 kHz frames from an audio worklet; the `Recognizer` interface; browser speech synthesis. |

### 4.4 `server`

| File | Job |
|---|---|
| `app.ts` | Routes (`attachUtleApi`, `createUtleServer`), the token guard, body limits, CORS, `ApiError` to status. |
| `vitePlugin.ts`, `serve.ts` | The API on the Vite dev server (`npm run dev`); the plain Node server (`npm run serve`). |
| `intent.ts`, `intentPrompt.ts` | `POST /api/intent`; the system prompt, `CAREFUL_PROMPT` and the answer tool. |
| `addressee.ts` | `POST /api/addressee`. |
| `model/` | The one door to any model (section 12.4). |
| `apiError.ts` | `ApiError`. `interpret.ts` only re-exports it as `InterpretError` for two unchanged tests. |
| `asr.ts` | `WS /api/asr`: upgrade, token, worker start, the per-connection session, log lines. |
| `asrSession.ts`, `asrSession/machine.ts` | The session shell (with `decoderInThread`, the endpointing per mode) and its pure machine. |
| `asrWorker.ts`, `asrModel.ts` | The decoder on its own thread; loading the model and its endpoint rules. |
| `vad.ts`, `audioLevel.ts` | The Silero speech detector; RMS and `SILENCE_RMS`. |
| `speaker.ts`, `speaker/decide.ts`, `speakerModel.ts`, `speakerTypes.ts` | The speaker gate's I/O (embedding, profile file), its pure decisions, the extractor loader, the shared types. |
| `auth.ts`, `keySource.ts`, `capture.ts`, `hotwords.ts` | Tokens and per-token users; the `[key]` line; calibration capture (`UTLE_CAPTURE`); hotword files. |

### 4.5 `scripts`

The gate (`shape.ts`, `cycles.ts`, `ext.ts`); the build helpers (`model.ts`, `hotwords.ts`, `icons.ts`, `pack.ts`,
`pack-check.ts`, `store-shots.ts`, `phrases-doc.ts`); the evals (`intent-eval.ts` with `prices.ts`, `flow-eval.ts`);
and measurement tools (`latency.ts`, `asr-client.ts`, `asr-file.ts`, `asr-hotwords-eval.ts`, `speaker-calibrate.ts`,
`speaker-sweep.ts`, `speaker-models.ts`, `label.ts`, `record.ts`, `real-pages.ts`, `wer.ts`, and the `*-set.ts`
fixture builders). `scripts/**` is typechecked (`tsconfig.node.json`) and outside the size rules.

## 5. Machines and shells

### 5.1 The shape

Each concern whose state changes over time is one pure machine plus one shell. The machine has a typed state, a typed
event union and one function `step(state, event, now) -> { state, effects }` that never mutates its input and never
touches a timer, a socket, the DOM or `chrome.*`. The shell holds the state, turns the outside world into events, calls
`step`, and runs each effect in order. `src/core/listen.ts` was the first of this shape and the model for the others.

The machines import only types and pure modules. That is held by review and by each machine's header, not by lint:
the `no-restricted-imports` rule covers `src/core/**` only, so `extension/src/engine/machine.ts`,
`server/asrSession/machine.ts` and `src/speech/local/machine.ts` are outside it. (The round 13 prompt expected the lint
rule to prove machine purity; the code does not do that.)

Each machine has a transition table test, `machine.test.ts` beside it: rows of state, event, expected state and
effects, run with `it.each`, and a check that every event kind has at least one row.

### 5.2 The engine (`extension/src/engine/machine.ts`, `goalMachine.ts`, shell `extension/src/engine.ts`)

`EngineState` holds the config (`lang`, the rules `logic`, the wake word, `onlyOwner`, `addressee`, `hosted`,
`uploads`), whether it is listening, the server's state (`badToken`, `outage`, `modelOff`), the lag shown, enrolment and
the entry flow, the timed scroll in progress, whether the last box read was armed, the wake gate (a `ListenState` plus
what is shown), the addressee checks' bookkeeping, and the next job id.

`EngineEvent` kinds: `partial`, `final`, `continued`, `stable` (each from the recogniser, with whether the owner was
verified), `speakerVerdict`, `foreign`, `enrolled`, `micBlocked`, `unavailable`, `socket`, `lag`, `statusKnown`,
`listeningChanged`, `enrol`, `entryChanged`, `entryGone`, `boxRead`, `timeout` (scroll, enrol, wake), `scrollRan`,
`workChanged`, `dictation`, `modelAnswered`.

Effects: `publish` (a strip patch), `run` (a browser command), `startTimer`, `cancelTimer`, `recognizerStart`,
`recognizerStop`, `recognizerEnrol`, `endpoint` (the endpoint mode, section 10.4), `micBlocked`, `dropLive`, `preview`,
`detach`, `takeBack`, `entry`, `job`, `cancelJobs`, `check` and `earlyCheck` (the addressee check, section 8.3).

The handler order inside `step` is binding: the owner wall first (section 11.2), then the addressee check or the wake
machine (section 8), then the engine's own work.

`goalMachine.ts` has no state of its own. It is the job pipeline's decisions as pure functions: `routeOf` (`rules`,
`typeFirst` or `ask`, section 9.2), `isStale`, `answeredOf`, `bargeOf` (`skip`, `interrupt` or `cancel`),
`goalAfterStep`, `goalSteps`, `chainAfterGoal`, and `verdictOf` (keep the typed words, keep them with a line, or act).
`engine/job.ts` and `engine/goals.ts` call them.

The shell (`EngineShell` in `engine.ts`, built by `createEngine(deps)`, whose signature and exports did not change in
round 13) owns the timers (a `Map` of `setTimeout`), the recogniser, the page bridge, the serial job queue and
`deps.publish`. `dispatch(event)` calls `step(this.state, event, Date.now())`, stores the state and runs the effects.
The engine never calls `chrome.*` itself; the offscreen document passes everything in as `EngineDeps`.

### 5.3 The speech session on the server (`server/asrSession/machine.ts`, shell `server/asrSession.ts`)

`SessionState` keeps frame ids and lengths only (the shell keeps the samples in a `Map`): the queue and the milliseconds
received, decoded and dropped, lag reporting, the only-owner flag, the speaker session announced, the segment counter,
whether an utterance was signalled, enrolment (holding the backlog, the phrase count), the pause, tracing. There are 26
event kinds (`audio`, `flush`, `endpointMode`, `close`, `timer`, `decoded`, `decodeFailed`, `judged`, `verified`,
`tested`, `version`, `readiness`, `onlyOwner`, `trace`, `speakerTest`, `speakerStatus`, `profileDelete`,
`profileDeleted`, `enrol`, `enrolled`, `enrolScript`, `scriptStarted`, `scriptUnavailable`, `phrase`, `scripted`,
`enrolFinish`); the effects include `send`, `schedule`, `decode`, `cut`, `resetDecoder`, `judge`, `verify`, `test`,
the enrolment effects, `capture`, `ended` and `error`. `sessionStep(state, event, now)` is the step.

The shell `createAsrSession(decoder, send, options)` runs the effects: `schedule` is `setImmediate`, `decode` calls the
decoder (a synchronous answer is dispatched at once), and the asks to the speaker gate go through one helper that turns
a throw into the fail-closed fallback. `decoderInThread` in the same file does the endpointing per mode (section 10.4);
it is the decoder thread's code and stays in the shell.

### 5.4 The recogniser client (`src/speech/local/machine.ts`, shell `src/speech/local.ts`)

`LocalState`: strict (only owner), keep trying, running, attempts and connection state, the settling partial and what
was released, the onset hold, the flush and its wait, the authorised speaker session and last segment, the drop
streak, and what the client still has to tell the server (enrolment, endpoint mode, speaker requests). Events: `start`,
`stop`, `flush`, `endpointMode`, the enrolment events, `speaker`, `message` (a server message), `closed`, `frame`,
`micBlocked`, `timer`, `delivered`, `continued`. Effects: the handler calls (`interim`, `utterance`, `continued`,
`stable`, `lag`, `foreign`, `connection`, `error`, `unavailable`), assembler operations, `send`, `sendFrame`, `connect`,
`closeSocket`, audio and timers. `localStep(state, event)` takes no clock. `createLocalRecognizer(handlers, isInstant,
options)` is the shell with the socket, the microphone, the assembler and the timers.

### 5.5 The speaker decisions (`server/speaker/decide.ts`)

Not a machine: pure functions over plain facts (scores, seconds of speech, the profile's facts, the extractor's
state). `verifyRefusal` answers `model_mismatch`, `profile_missing`, `model_unavailable` or `insufficient_audio` before
any score; `verifiedBy(score, seconds, threshold)` answers `verified_owner`, `rejected_other` or `verification_error`;
`judgeBefore` applies the energy gate; `thresholdPolicy`, `heldOutOf`, `phraseProblem`, `readinessOf` and
`speakerTestResult` cover enrolment and readiness. `server/speaker.ts` (`createSpeakerGate(extractor, options)`) keeps
the I/O: embeddings, the profile file, its version. The constants live in `decide.ts` and are re-exported by
`speaker.ts`.

### 5.6 Other machines

`src/core/listen.ts` (wake mode, section 8.2), `src/core/savedEntry.ts` (the Minu andmed entry flow) and `readStep` in
`src/core/reading.ts` (the reader) were pure machines before round 13.

### 5.7 What is not yet in this shape

Eight functions are over the size limits and listed in `scripts/shape.allow.json`, each with its reason and what
removes it: `mountStrip` (`strip.ts`, 328 lines: the strip's state and DOM in one closure), `startOffscreen`
(`offscreenMain.ts`, 223 lines), `execute` (`background.ts`, complexity 65: the command switch), `inpageStep`
(complexity 77), `act` (60) and `inpageResult` (45) in `src/core/inpage.ts`, `pageIntentFrom` (`pageIntent.ts`, 44)
and `parseAsrMessage` (`asrProtocol.ts`, 52). Each carries one `oxlint-disable-next-line`.

## 6. The wire contracts

### 6.1 Browser commands (`src/browser/protocol.ts`)

`BrowserCommand` is a union on `kind`. Tabs and navigation: `ping`, `newTab {url?}`, `closeTab`,
`switchTab {to: next | previous | {index} | {query}}`, `goTo {url}`, `history {back|forward}`, `reload`, `zoom`.
The page: `scroll {direction, mode? page|little|slow|stop, seconds?}`, `showHints`, `hideHints`, `clickHint {number}`,
`readPage`, `clickItem {id}`, `focusItem {id}`, `hover {id}`, `contextMenu {id}`, `scrollTo {id}`, `siteSearch {query}`,
`media {action, seconds?}`, `read {what: page|box|selection|continue|stop}`, `bar {show}`. The box: `readBox`,
`setText {text}`, `insertText {text, submit}`, `pressSend`, `openConversation {name}`, `arm {on}`, `clearField`,
`pressKey {key, times?}`, `caret {to}`, `select {what}`, `typeText {text}`, `format {style}`. Mail: `compose {to?, body?}`,
`composeTo {address, subject?, body?}`, `mailField {field: subject|cc, text?}`. Settings and help: `openSettings
{section?, add?}`, `savedEntry {utterance}`, `openHelp {group?}`, `savePlace {noun}`, `removePlace {noun}`.

`BrowserResult` is `{ ok: true, tab?, hints?, box?, page?, reading? }` or `{ ok: false, code, message }` with `code` one
of `no_extension`, `no_target`, `not_found`, `not_allowed`, `failed`. There is no timeout code: a command that does not
answer within `COMMAND_TIMEOUT_MS` (20 s) resolves to `failed` with the message `timed_out` (`BRIDGE_TIMED_OUT`). A
search field behind a dialog answers `not_found` with the message prefix `behind_dialog:`.

`BoxState`: `present`, `text`, `armed`, and optionally `kind` (`composer`, `search`, `field`, `none`), `fieldKind`
(`email`, `tel`, `code`, `number`, `password`, `text`), `single` (a one-line input), `label`, `document`, `send` (a send
button beside it), `mail` (a field of a Gmail compose window).

`PageContext` (the answer to `readPage`, what the model sees): `url`, `title`, `box`, `items` (`{id, role, text,
color?}`, at most 150, a consent layer first as `[dialog] …`), `media`, `hints`, and optionally `saved` (names only),
`contacts` (values only) and `places` (nouns only).

### 6.2 The speech socket (`src/speech/asrProtocol.ts`)

The client streams 16 kHz float32 mono frames of 100 ms (`ASR_FRAME_SAMPLES` 1600) and sends JSON control messages:
`flush`, `endpoint {mode}`, `onlyOwner {on}`, `enrol`, `enrolScript`, `enrolFinish`, `speakerStatus`, `speakerTest`,
`profileDelete`, `trace`. The server answers `ready`, `unavailable {reason}`, `partial`, `pause {text}`,
`final {text, speaker?, segment?, decision?, why?}`, `rejected {decision}`, `activity {onset?}`,
`speakerSession {sessionId, profileVersion}`, `enrolled`, `enrolPhrase`, `speakerStatus`, `speakerTested`,
`profileDeleted` and `lag {ms}`. `parseAsrMessage` is the client's parser; `authorizes(decision, expected,
lastSegment)` and `verifiedOwner` are the client's checks (section 11.2).

### 6.3 Extension messages (`extension/src/messages.ts`)

The typed unions between strip, service worker, offscreen document and own pages (`utle-toggle`, `utle-state`,
`utle-run`, `utle-page-run`, places, reading the bar, report rows), and `StripState` (listening, the heard words, the
line, the connection, lag, busy seconds, the wake disc, the chain line, the guard waiting).

### 6.4 HTTP (`server/app.ts`)

`GET /api/status` (`mode`, the `model` status, `intent: live | no_key`, `speech`, `auth`, `profile`), `POST /api/intent`,
`POST /api/addressee`, `WS /api/asr`. `npm run serve` adds `GET /healthz` and `GET /`. Every `/api/*` answer carries
`Access-Control-Allow-Origin: *` and answers `OPTIONS` with 204 (the offscreen document calls from a
`chrome-extension://` origin). Bodies are capped at 1,000,000 bytes. Errors are `{ error: { code, message? } }` from
`ApiError` (section 14).

## 7. What an utterance does: the in-page session

`inpageStep(session, utterance, box)` in `src/core/inpage.ts` decides; it returns an `InpageStep` (commands, a line,
flags such as `ask`, `cancel` and `speak`) with the next session. The engine runs the commands in order through the
service worker, stops at the first failure, and gives that failure or the last success to `inpageResult`, which gives
the line. Phrases are matched on the whole utterance, lower-cased with punctuation dropped, in either language whatever
the session's language.

### 7.1 Order of the rules

Before `inpageStep`, the engine (`engine/job.ts`) checks the place rules: saving or removing a place by voice
(`placeVoice`), then, with no box armed, opening one (`placeCommand`). Inside `inpageStep`, in this order: the answer
to a pending tie question (section 9.4); the spelling after "vale"; saved values and contacts; in an armed one-line
field the form keys (`FORM_KEYS`: "valmis", "edasi", "järgmine väli" are Tab; "kinnita", "sisesta", "logi sisse" are
Enter) and "vale"; the mail field rules inside a Gmail compose window; then the classifier, where the first match wins:

1. The global cancel (`isCancelAll`: "katkesta", "tühista kõik", "lõpeta kõik", "stopp kõik", "cancel", also at the
   end after a connective), asleep or not. Every job is given up and the model is never asked.
2. Asleep ("puhka", "maga", "ära kuula"): only the wake phrase ("ärka üles") does anything.
3. While numbered labels show: a bare number clicks it.
4. Send ("saada", "saada ära", "send it"): `pressSend`. An empty box says there is nothing to send. In a document it
   sends nothing (section 9.8).
5. Undo ("võta tagasi") and "tagasi" (undo while he is writing, else history back).
6. Repairs of the box text, then typing at the caret.
7. Mail (`mailCommand`) and conversations (`openConversation`, and the one-breath form "kirjuta Marile, et …").
8. Browser commands (`browserIntent`: the fixed table, site names, seek, timed scroll, zoom, help, settings) and the
   bare words ("edasi", "järgmine").
9. The editing patterns with a word or a count ("mine sõna X ette", "kustuta kolm tähte").
10. Everything else is dictation, with `ask: true`.

Two checks can then turn a command back into dictation. A command whose phrase names a word ("vali X", "mine X juurde",
"kustuta sõna X") is a command only when X stands in the box. Soft words ("välja", "sulge", "edasi", "enter", "paus",
"abi" and the like) are commands only when the armed box is empty, unarmed or absent, or while the labels show;
"stopp", "seis" and "stop" are never soft, and phrases of two or more words are commands whatever the box holds.

### 7.2 The armed box

`BoxState.armed` is true only where words may go: the site's composer, or a field he picked through Ütle (`clickHint`,
`clickItem`, `focusItem`, `openConversation`, `arm` from "kirjuta siia"). A field the page focused by itself (YouTube's
search bar, WhatsApp's chat search) is present and not armed. Dictation, repairs, undo and send need `present && armed`:
present and not armed gives the line "Ütle „kirjuta siia“ …"; not present asks him to pick a field. The live preview is
never shown in an unarmed box.

### 7.3 Dictation

Dictation is appended to the box with one `setText`; the old text goes onto `undo` (at most 30). Joining: nothing
between when the old text is empty or ends with a line break, else one space. An utterance starting with a joining word
(ja, ning, aga, kuid, vaid, sest, et, kui, and, but, because …) continues the sentence before it, dropping its full
stop (a comma instead before aga, kuid, vaid, sest, et, but and because). The first letter is a capital only at a
sentence start or for a word that cannot be plain (ERR, iPhone, "I", a name already used mid-sentence). A closing full
stop is added only to an utterance of more than two words without its own mark. "punkt", "koma", "küsimärk" and
"hüüumärk" said as the whole utterance append the mark.

### 7.4 Repairs and editing

Repairs never use the model and each emits one `setText` with the whole new text: "mitte X, vaid Y", "X asemel Y",
"asenda X sõnaga Y" (the last occurrence of X; "asemel" also finds a word X extends by one or two letters), "kustuta
viimane sõna", "kustuta viimane lause", "kustuta kõik", "uus rida", and "võta tagasi" (puts the newest `undo` entry
back; it leaves `undo` only when that `setText` succeeds). Editing works like a keyboard inside the box: `caret`
(start, end, line, sentence, a word back or forward, before or after a word), `select` (all, word, sentence, line,
paragraph, last word, last sentence, last n words, a named word), `typeText` at the caret, and `pressKey` (Backspace,
Delete, arrows, Redo, Tab, Enter, Escape), with counts up to 50. "kustuta see" after a selection deletes it, otherwise
it undoes the last utterance. Editing commands keep the labels and the undo list; Escape, Enter and Tab leave the box
and clear both, as every page change does.

### 7.5 Preview and instant release

`inpagePreview(session, partial, base)` gives the box text to show for each partial: the earlier text joined with the
partial by the dictation rules, without the closing full stop, or null while the partial may still be a command (one
word; the start of a fixed phrase, each word allowed one letter off; the start of a pattern command). The engine types
the preview with at most one `setText` in flight, types the base back when a preview turns null, and at the final runs
`inpageStep` against the base, never the box as it reads now. `inpageInstant(session, utterance)` is true for what the
rules take as a command (not dictation, not the one-breath form); such a partial is released at the server's pause
(section 10.5) unless a longer command starts with it (`extendsCommand`, built from the help page's `COMMAND_FORMS`).

### 7.6 Sound-alikes and site names

A short utterance (two to four words) one letter from a command is taken as that command, and the line says what it took
it to be ("Sain aru: „mine whatsappi“."). Words of four letters or more are tried against the command vocabulary at edit
distance 1 (2 from eight letters), neighbouring words joined; one word at a time; two different commands possible means
dictation. Phonetic keys (`src/core/phonetic.ts`) give a second pass. Never corrected: send, sleep, wake, undo, back,
arm and the keys, and a vocabulary word plus a verb ending ("saadan", "kustutan kõik"). Site names match with one
Estonian case ending removed ("youtube'i", "whatsappi") and with the usual mishearings; a known site's name said alone
(`looseSite`) is a command only with no armed box.

### 7.7 Fields, spelling and passwords

`fieldKindOf` (`extension/src/box.ts`) reads type, inputmode, autocomplete and clue words. A one-line field (`single`)
is never previewed and is replaced whole with the words converted for its kind (`typedFromSpoken`: digits, "ät" and
"punkt" in an address). "numbritena" and "tavaliselt" switch the spelling mode; "kirjuta kood X" types X converted, at
once; "vale" clears the field and the next utterance is spelled letter by letter. A password is typed by the rules and
never reaches the model; its read-back shows dots.

### 7.8 Minu andmed, places, mail

Saved values (`savedValues`, at most 50; kinds e-mail, phone, code, number, text and contact, never a password) are put
in by name ("pane mu meiliaadress"); the model sees their names only and may answer `insertSaved` only with one of
them. "Lisa uus …" opens the settings' entry flow, a pure machine in `savedEntry.ts`. Places (`places.ts`: `uudised`,
`raadio`, `ilm`, `mail`, `kalender`, `kaart` and `video` by default, with aliases, at most 30) are opened by noun ("vaata
uudiseid") and saved by voice ("lisa koht uudised" saves the tab in front); the model sees the nouns only and the
address is resolved on his machine. Mail on Gmail: `compose` ("kirjuta meil Marile, et …"), `mailField` (subject, Cc)
inside a compose window, and `composeTo`, which only the model proposes and only for an address that is one of the
page's contacts: the model can never invent a recipient. A compose window's fields are one field group (To and Cc are
e-mail fields, Subject a text field, the body a composer). The Gmail selectors are unverified on real Gmail.

### 7.9 Results

`inpageResult` maps the result code, never the extension's message text. `pressSend` says "Saadetud." and empties
`undo`; tab commands name the tab; `not_found` names what was missing; a timed-out send says the message may or may not
have gone. A step whose `setText` equals the newest `undo` entry was an undo, and that entry is removed when it
succeeds; any other step with a `setText` pushed the old text, which is removed again when the step fails.

## 8. Listening

### 8.1 Listening modes

The setting `listenMode` (`extension/src/strip.ts`) is `toggle` (the microphone control turns listening on and off),
`gaze` (push-to-talk by looking at the microphone or the bar: on after 250 ms, off 600 ms after the gaze leaves;
`extension/src/gaze.ts`) or `wake`. In `toggle` and `gaze` (always-on while listening) the engine runs the addressee
check (section 8.3); in `wake` it runs the wake machine instead. The service worker puts `&wake=<word>` into the
offscreen document's address while wake mode is on (the offscreen document cannot read storage) and starts listening at
browser start. Wake mode does not start against a hosted server: the strip says so and no frame is sent (no silent
upload).

### 8.2 The wake machine: HARD_OFF, PASSIVE, ACTIVE (`src/core/listen.ts`, `src/core/wake.ts`)

`ListenState.mode` is `'off' | 'passive' | 'active'`:

- `off` (HARD_OFF): listening is off by his hand. Nothing is heard.
- `passive`: waiting for the word. Nothing he or the room says reaches the bar, the box, the model or the queue; only the
  wake word does, anywhere in a final (`wakeFind`). The words after it run once and the mode becomes ACTIVE. The strip
  counts what it ignored ("3 lauset ei olnud mulle").
- `active`: every final is his, until `ACTIVE_IDLE_MS` (20 s) with no speech and no task running (`listenBusy` holds it
  open), a stop word ("aitab", "see on kõik", "see oli kõik", "lõpeta kuulamine", "that's all", "stop listening"), a sent
  message (`listenSleep`), or the bare word again. A second bare word within `WAKE_REPEAT_MS` (1.5 s) with no final
  between is the same wake. A partial never changes the state. Dictation into an armed box keeps it open
  (`listenWake`). The strip shows an amber disc on the microphone while ACTIVE.

The word is the setting `wakeWord` (default "Ütle"; one or two words of at most 20 letters each). Matching is by sound
(phonetic keys, Cyrillic look-alikes read as Latin, one letter or one swapped pair off for words of four letters or
more); glued forms are split ("ütlemine youtube'i"); the word is literal after "kirjuta", "trüki", "sõna" or "ütles", or
inside quotes. Here the code differs from the old round 8 text (29.4.1 in the history): there is no `WAKE_WINDOW_MS`
and no `wakeGate`, and PASSIVE finds the word anywhere in a final, not only first.

The wake word is matched on the recogniser's text. There is no acoustic keyword spotter on `main` (PR #11 is one).

### 8.3 The addressee check (`server/addressee.ts`, `src/core/addressee.ts`, engine `checkFinal`)

Outside wake mode, a final the rules send to the model (`step.ask`) is first put to one question: was this said to
Ütle? `POST /api/addressee` asks the quick model slot (effort low, 400 tokens, `ADDRESSEE_TIMEOUT_MS` 5 s) with the
three previous finals and the page in short. An `ignore` verdict is a count on the bar: no intent ask, no barge-in, no
typing. A failed check fails open (the engine goes on as without it). Finals wait in order; partials go to the strip,
never into the box; "katkesta" never waits. The check is asked when the final arrives, before the client's hold
(`onStable`), and its answer is reused only for exactly the same words with the same finals before them since the last
cancel; it is never asked on the server's pause (ADR 0010). After a read-back into a one-line field (`readsBack`) the
request carries `readBack: true`, so his spelled correction is not taken for room talk.

### 8.4 The pipeline order

Microphone, speaker gate (section 11), wake machine or addressee check, engine. A wake never authorises a speaker: the
wake machine never sees words the gate rejected.

## 9. The engine

### 9.1 Jobs and the queue

Each utterance becomes a `Job` when it arrives: the words, `arrived`, whether the rules take it for a plain send
(`isPlainSend`, a probe against a pretend armed box), and its flags. One serial queue runs the jobs in order, and one
job's page commands always run in order. A job whose turn comes more than `STALE_MS` (3 s) after it arrived gets the
rules only, with the suffix "Jõuan järele…". A new utterance interrupts earlier jobs at their next safe point and
cancels a question in flight (an `AbortController` through `deps.ask`), except that a plain send waits for a
verification that is still judging and behind a chain that is working, and a continued utterance ("siis ava Karin")
interrupts nothing (`bargeOf`).

### 9.2 Routing

`routeOf` in `goalMachine.ts`, after `inpageStep`:

- The step has no `ask`: the rules' step runs. This is every command the rules know, at once and offline.
- `ask`, an armed box that is not a one-line field and not a document, and fewer than `LONG_UTTERANCE_WORDS` (60)
  words: `typeFirst` (section 9.3).
- Otherwise `ask`, wait first: nothing is typed, the strip says "Mõtlen…" ("Mõtlen pikemalt…" for a careful ask), the
  model is asked and its step runs. With no model, or no answer, the rules' step runs; into an armed one-line field no
  answer types nothing and says so ("Abiline ei vastanud, välja ei kirjutanud.").

Into an armed one-line field, a password, a value-only utterance into a code, phone or number field (`directValue`), and
the spelling after "vale" are typed by the rules with no ask.

### 9.3 Type first, verify after

The rules' step runs at once: the joined text is typed and its line shown. The model is then asked, as a background job
outside the serial queue, with the page as it is and the box text as it was before the utterance. A verdict of
`dictate` or `unclear`, no answer, or a cancellation leaves the words. Any other verdict first reads the box again:
when it still reads as the typing left it, the session goes back to before the typing, one `setText` puts the earlier
text back, and the model's step runs through the same loop as a first-asked utterance. When the box has changed since,
nothing is touched and the strip says "Hiljem: see oli käsk „…“, teksti ei muutnud." For an utterance of
`LONG_COMMAND_WORDS` (14) words or more, a verdict that is one plain command, done, with no plan, keeps the words and runs
nothing. A plain send waits for every verification pending; any other utterance waits only for one that is acting.
ADR 0002 has the reasons.

### 9.4 Asking, validating, and the loop

`askOnce` (`engine/goals.ts`) builds an `IntentRequest` (the utterance, the page from `readPage`, the tabs, the box, the
last three commands with what ran and which tab they came from, the steps so far, the chain, `care`), clipped to the
schema's bounds (utterance 500 characters, address 2000, title 300, box 4000, 150 items, 60 tabs).
`offscreenMain.askIntent` posts it and parses the answer with `IntentAnswerSchema`; the engine then runs
`pageIntentFrom(answer.intent, {page, tabs})` again (the second validation) and treats null as `unclear`. `applyIntent`
(`src/core/inpage.ts`) turns the intent into a step.

While the answer's `done` is false the engine runs the step, waits `SETTLE_MS` (300 ms), reads the page and asks again
with the steps so far. It stops after `MAX_INTENT_STEPS` (4) steps or `MAX_STEP_FAILURES` (2) failed steps (a failed
step is asked about once more even when the model said done), after `INTENT_LOOP_BUDGET_MS` (15 s from arrival), on
`unclear`, when the model cannot be reached, or when a later utterance arrives (`goalAfterStep`).

A tie: the model may answer `choose {ids: [a, b]}` for two items of the same role; the strip asks "Kumb: 1 …, 2 …?" and
the next utterance ("üks", "teine", "2") picks. Two ids of different roles, or a missing one, run the first without a
question; that is a rule in `pageIntentFrom`, not prompt words.

Beside a login in progress (`formInProgress` in `src/core/meant.ts`: a login word in the address or title, a password or
code box, or a non-search box with unsent words) every `goTo` becomes `newTab` (`besideCommands`), from the rules and the
model alike, and the strip adds "Uues vahelehes, see leht jääb alles."

### 9.5 Goals and chains

"mine youtube'i ja siis otsi kassivideod ja mängi esimene" is a chain. A trailing connective ("ja", "siis", "pärast
seda", "and then") makes the assembler hold the utterance `CONNECTIVE_HOLD_MS` (2.5 s) for its continuation. The first
ask returns a `plan` (at most `MAX_PLAN_GOALS`, 12, goals of at most `GOAL_CHARS`, 200, in his words); each goal is
then asked on its own with the chain (`chainAfterGoal`). The per-goal limits restart at each goal; the chain as a whole
is bounded by `MAX_CHAIN_STEPS` (16) and `MAX_CHAIN_MS` (90 s). The strip shows "2/4 · …". The server keeps no state
between asks.

### 9.6 Care

`careOf` (`engine/helpers.ts`) makes an ask careful when the utterance has `CAREFUL_WORDS` (8) words or more, holds a
connective after its first word, or belongs to a chain; everything else is quick. Quick: effort low, 400 output tokens,
server timeout 7 s, engine wait `ASK_TIMEOUT_MS` 9 s. Careful: effort high, 2000 tokens, `CAREFUL_PROMPT` as a second
system block (so the cached first block stays byte-identical), server timeout 12 s, engine wait 14 s. Careful asks go to
the careful model slot (section 12.5). The old 22.3 text says 800 tokens for a careful ask; the code has 2000.

### 9.7 Never stuck

`JOB_WATCHDOG_MS` (25 s per job, restarted per goal) gives a job up as a barge-in would ("Võttis liiga kaua,
katkestasin."). Every page command races `COMMAND_TIMEOUT_MS` (20 s). Busy seconds are shown from `BUSY_FROM_S` (3 s).
The thinking counter is clamped at 0. The worst one goal can take is a careful ask (14 s) plus a command (20 s), cut at
25 s.

### 9.8 Document mode

`BoxState.document` is true for Google Docs, and otherwise for a textarea or contenteditable with more than
`DOCUMENT_CHARS` (500) characters, a heading or list inside, or a multi-line textbox with block children; never for a
composer, a one-line input or a search field. `inDocument` (`src/core/documentMode.ts`) also excludes a box with a send
button beside it. In a document:

1. A silence does not close the sentence; a final within `DOCUMENT_PAUSE_MS` (20 s) of the previous one continues it.
2. One-word soft words are typed as words.
3. There is no type-first verification. The model is asked only about an utterance whose first word is a command verb
   (`DOCUMENT_VERBS`), before anything is typed.
4. "saada" sends nothing ("Dokumendis ei saadeta.").

Formatting is a command of its own, by rules only: `format {style}` with bold, italic, underline, heading, normal, list
and paragraph. The page picks the chord per editor (`extension/src/page/document.ts`: the Google Docs shortcuts; the
same chords then `execCommand` in a rich editor; refused in a textarea except a new paragraph). On Docs, Ütle remembers
what it typed for `DOCS_TYPED_RESET_MS` (4 s) and then keeps the last character, so joining stays right. Real Google
Docs is unverified; a stand-in proves the path.

### 9.9 Reading aloud

`read {what}` ("loe ette", "loe see ette", "loe valitud ette", "loe edasi", "lõpeta lugemine"; "loe viimane lause
ette" in a box) reads the page's article, (`src/core/reading.ts`, `extension/src/page/reading.ts`, `extension/src/reader.ts`) with the browser's speech
synthesis in the offscreen document. It needs an Estonian voice: Edge has two network voices; Chrome and the suite's
Chromium have none, and without one the strip says "Selles brauseris pole eesti häält. Edge'is on." While reading, the
microphone stays live and only the stop words ("stopp", "aitab", "paus", "peata" and the like) are taken. The help page
and the bar's lines ("Loe riba ette", off by default) are read the same way.

### 9.10 Timed scroll and media

"keri alla kaks minutit" is `scroll {mode: slow, seconds}` (1 s to an hour, parsed as a seek amount) and the page stops
it at the deadline; "stopp", "seis", "aitab" and "katkesta" end it, and on a cancel the engine sends the stop outside
the queue. A slow scroll is 90 px/s, a page is 80 % of the view, "natuke" a third. `media` plays, pauses and seeks;
"keri edasi üks minut" is `media forward` with `seconds` 60 (1 to 3600, default 10).

### 9.11 The spend record

Every job sums its asks (count, input, output, cache reads, milliseconds) and emits one record when it ends (`outcome`:
`done`, `rules`, `unclear`, `stopped`, `cancelled` or `tookTooLong`; never the words). The offscreen document logs it
(`[spend] …`, the extension's one console line) and the service worker keeps the last 200 in `chrome.storage.local`
under `utle-spend` (`src/core/spend.ts`, `extension/src/spendStore.ts`). A type-first hand-off emits nothing; its
verification does.

## 10. Speech

### 10.1 The recogniser

TalTech's streaming zipformer for Estonian, run by sherpa-onnx in the dev server (`npm run model` downloads it into
`models/`). The decoder runs on a worker thread (`server/asrWorker.ts`) and falls back to the server thread when the
worker cannot load within 120 s. Hotwords bias the beam search toward the command phrases (`src/core/hotwords.ts`,
`server/hotwords.ts`; `HOTWORDS_SCORE` 1.0, chosen on a five-clip eval where 3.0 invented commands and 1.5 changed
dictation).

### 10.2 Never behind

The server keeps a per-connection queue drained one frame per `setImmediate`. Past `MAX_BACKLOG_MS` (1.5 s) the oldest
audio is dropped down to `KEEP_MS` (300 ms), the cut moved to a quiet frame within `CUT_SEARCH_MS`; the client is told
(`lag`, at most every 500 ms) and the strip shows "Kõne jääb maha N s" from 1 s. During enrolment the backlog is held
whole up to `ENROL_MAX_BACKLOG_MS` (30 s), and the client is told once that the computer is slow. The browser drops a
frame when the socket has more than 2 s buffered.

### 10.3 The speech detector

Silero VAD v5 (`server/vad.ts`; threshold 0.5, minimum speech 0.05 s, minimum silence 0.5 s) passes only speech to the
decoder and the speaker gate. Everything else reaches the decoder as a faint hiss (`QUIET_AMPLITUDE` 1e-4), not digital
zeros, with 400 ms of pre-roll kept for onsets. Room noise gives no finals; a final with no letter or digit is dropped.

### 10.4 Endpointing per mode

A command ends at 0.6 s of trailing silence, dictation at 1.0 s (`ENDPOINT_TRAILING_MS` in
`src/speech/asrProtocol.ts`). The recogniser's rule 2 is configured at the command value (`server/asrModel.ts`; rule 1
2.4 s, rule 3 30 s); in dictation the decoder holds the endpoint 0.4 s more of decoded audio, and new words reset it.
No endpoint is taken on a frame whose words changed. Everything is counted in decoded audio, never wall time. With the
detector, the decoder acts once the detector has heard the mode's silence after Silero's segment end, and hands the
recogniser up to `MAX_PAD_MS` (2 s) of hiss ahead so its own rule fires sooner (`endOnSilence`; the final's cause is
`detector`); that hiss is skipped later as it arrives. The engine tells the mode on the wire (`endpoint {mode}`):
`dictation` when the last box read was armed or the entry flow is on, else `command`; a client that never says gets
dictation. ADR 0007 has the measurement.

### 10.5 Pause, onset and the client's holds

After `PAUSE_MS` (300 ms) of detector silence the server sends `pause {text}` once; a partial the rules know, settled on
exactly those words, is released then instead of after `INSTANT_SETTLE_MS` (650 ms), and its final is swallowed.
`activity {onset: true}` holds a held final for `ONSET_HOLD_MS` (1.2 s), so a command with an inner pause is not split.
The assembler (`src/speech/assembler.ts`) joins finals: the offscreen engine's hold is `INPAGE_HOLD_MS` (150 ms), the
connective hold 2.5 s, and the continuation window is measured from the first speech after a delivery. With only the
owner on there are no partials and no pauses, so nothing is ever run and then undone.

### 10.6 Reconnects and failure

The extension's client never gives up on the speech server (`keepTrying`): it retries after 1, 2 and 4 s, then every
5 s (`RECONNECT_MS` in `src/speech/local/machine.ts`). The strip says once that the speech server does not answer (with
"npm run dev" for a local address, the internet connection for a hosted one) and once that it answers again; the
connection dot is green, amber or red. A 401 is "Serveri võti on vale." A refused microphone opens the permission page.

## 11. The speaker gate

### 11.1 The decision (`src/speech/asrProtocol.ts`, `server/speaker/decide.ts`)

With "Kuula ainult mind" in force, every final is verified on its own frames against the owner's profile with NeMo
TitaNet-small embeddings (192 numbers, `nemo_en_titanet_small.onnx`). The server sends a `SpeakerDecision`
(`segmentId`, `sessionId`, `profileVersion`, `verdict`, `reason`, `score?`, timings). The reasons are
`verified_owner`, `rejected_other`, `insufficient_audio` (less than `MIN_JUDGE_SECONDS`, 0.5 s, of speech),
`profile_missing`, `model_unavailable`, `model_mismatch`, `verification_error` and `mixed_speakers` (defined, never
produced by the server). Only `verified_owner` is the owner. The line is `OWNER_THRESHOLD` 0.54 (`FACTORY_THRESHOLD` is
the same value): one line, no band. An energy gate also calls speech fainter than 40 % of the enrolled RMS `other`
(`ENERGY_OTHER_RATIO`).

### 11.2 Fail closed: three walls

1. The server: with the mode on, a final is sent with its words only for `verified_owner`; otherwise `rejected
   {decision}` and no words. No partial is sent (a wordless `activity` instead). An utterance that was signalled is
   always closed, an empty one as `insufficient_audio`. A verifier that throws is `verification_error`.
2. The client: `authorizes(decision, expected, lastSegment)` is true only for owner plus `verified_owner`, the announced
   session and profile version, and a segment later than the last authorised one. Nothing else reaches the assembler;
   no quick reply is released from a partial; a stop never delivers words in progress.
3. The engine: with `onlyOwner`, `step` drops a `final`, `continued` or `stable` without a verified owner and ignores
   every `partial`, before the addressee check and the wake machine. The old text's `ownerOnly` wrapper in `engine.ts`
   is these checks in `engine/machine.ts` now.

### 11.3 What he sees

"Keegi teine rääkis, jätsin vahele." for `rejected_other`; "Häält ei õnnestunud kinnitada." for the other reasons,
with "Proovi pikemat käsku." for `insufficient_audio`; a missing profile and a model mismatch have their own lines; the
third drop in a row adds the line to retrain the voice (never for a missing profile).

### 11.4 Enrolment and the profile

Onboarding starts with the voice. He reads the twelve phrases of `src/core/enrolPhrases.ts`; each is checked as it is
read (`too_short` under 0.8 s, `too_quiet` under RMS 0.02, `clipped` over 0.5 % of samples at 0.98, `slow` under a
backlog). The profile is the mean of all but the last two phrases (`HELD_OUT_PHRASES` 2, at least `MIN_TRAIN_PHRASES`
4); both held-out phrases must reach the line or nothing is written. The file is format 2 (`owner.json` under
`UTLE_DATA_DIR` or `models/speaker/`, one per token on a hosted server), written to `.part` and renamed: the model's id
and hash, the embedding, RMS, seconds, phrase count, quality, the threshold with its source and provenance, the
held-out scores, the dates. No audio and no text. An older file reads as `needs_retraining`. The threshold is the
factory line unless 30 consenting negatives exist (`MIN_NEGATIVES`), then the highest negative plus 0.05, never under
0.40. A voice test (`VERIFY_PHRASES`) answers recognised, not recognised, too short, noisy or unavailable.

### 11.5 The wish and the mode in force

`onlyOwnerWanted` is his wish; `onlyOwner` is the mode in force, true only when he wants it and the readiness is
`ready` or `model_unavailable` (`src/core/guard.ts`, applied in the service worker). So a wish without a profile cannot
lock him out; the strip says it is waiting for the voice to be taught.

## 12. The server and its models

### 12.1 Hosts

`npm run dev` runs Vite with `server/vitePlugin.ts`, which mounts the API on the dev server at port 5173 (no page since
round 12). `npm run serve` runs the same API on plain `node:http` (`server/serve.ts`, `PORT` default 8787) with
`/healthz`. Both load `.env.local` when it exists. The `[key]` line at start names the key's prefix and its source; the
`[model]` line names the slots.

### 12.2 `POST /api/intent` (`server/intent.ts`)

The body is checked with `IntentRequestSchema` (400 `bad_request` otherwise). One model call: the fixed system prompt
(`server/intentPrompt.ts`, English instructions with Estonian examples, cached), `CAREFUL_PROMPT` as a second block for
a careful ask, the request as compact lines in the user turn, and one tool `answer`. The tool is not strict (a strict
tool with this many shapes was refused as "compiled grammar is too large"), and `tool_choice` is auto with parallel tool
use off, because a forced tool is a 400 on the current models. The answer goes through `liftWrapped` (a place, a saved
value or a choose wrapped in a command is lifted), `repeatsFailedStep` (the same id-addressed command as a failed step
is `unclear`) and `pageIntentFrom`. Null, a text-only reply, a refusal or a cut-off answer are all `200 unclear` with
the "not understood" line: the model never gets a second try. The answer may carry `usage`.

`pageIntentFrom` checks more than shape: `place` must be one of the page's places, `insertSaved` one of its saved
names, `composeTo` (and `compose` with an @) one of its e-mail contacts; an item id must exist, `goTo` and `newTab` must
be http(s), a tab index must exist, and `clickHint` needs the labels showing. The command schema leaves out `readPage`,
`readBox`, `setText`, `insertText`, `pressSend`, `openSettings`, `savedEntry`, `openHelp`, `format`, `savePlace`,
`removePlace` and `ping`: the model cannot type text through a command, and sending is the `send` intent, which
`applyIntent` handles as the spoken "saada" is handled.

### 12.3 `POST /api/addressee`

Section 8.3. The quick slot only, effort low, 400 tokens (Haiku thinks before the tool call even at low effort, and the
earlier 60 cut it off), 5 s.

### 12.4 The door (`server/model/`)

Every model call goes through `Model.ask(ModelAsk) -> ModelReplyNeutral` (`types.ts`): system (the cacheable prefix),
`systemExtra`, user, tools, effort, `maxTokens` and `timeoutMs`; the reply is the tool call or null, a stop (`tool`,
`text`, `cut`, `refusal`), usage (input, output, cache read, cache write, non-overlapping) and timing. Errors are a
`ModelError` of kind `timeout`, `unreachable`, `busy` (429, 5xx), `no_key` (401, 403) or `rejected`. Two providers:
`anthropic.ts` (the SDK, no retries, cache control on the first system block, effort only when given) and
`openaiCompat.ts` (fetch to `/chat/completions`; DeepSeek with thinking off). `fallback.ts` (`withFallback`) asks the
fallback only after a fast failure (`no_key`, `busy`, `unreachable`, a refusal), never after a timeout or a 400.
`index.ts` builds both slots from the environment (`modelFromEnv`) and reports them (`modelStatus`).

Two leftovers: `ModelAsk.corrections` (the removed `/api/interpret`'s retry) is still implemented and no caller uses it,
and `server/intentPrompt.ts` imports the SDK's types (type only) for the tool shape. `scripts/flow-eval.ts` calls the
SDK directly; it is a measurement script, not the server.

### 12.5 Two slots

`UTLE_MODEL=provider:model` serves the quick asks and the addressee check; unset is `anthropic:claude-sonnet-5-5`, and a
bare id is Anthropic. `UTLE_MODEL_CAREFUL` serves the careful asks; unset, it is the quick model when `UTLE_MODEL` is
set, else Sonnet 5.5. `UTLE_FALLBACK` stands behind both, each slot with its own instance. Providers: `anthropic`
(`ANTHROPIC_API_KEY`), `deepseek`, `fireworks` and `openrouter` (each with its own key), and `openai:<model>` with
`<SLOT>_URL` and `<SLOT>_KEY`. An unknown provider or a missing non-Anthropic key stops the server at start with the
variable named; so does an Anthropic careful slot without `ANTHROPIC_API_KEY` while the quick slot can answer. No key
anywhere starts on rules only (`intent: no_key`). `/api/status` reports `primary`, `careful`, `fallback`, `last` and
`lastCareful`. ADR 0006.

### 12.6 Cost

`scripts/intent-eval.ts` runs the intent and addressee cases against fake pages through the real `pageIntent` and
model, and ends with a table per model: pass, asks per task, tokens per completed task, $ per completed task (all spend
divided by the cases passed, so failures pay), $ wasted on failed tasks, p50 and p95. Prices are in `scripts/prices.ts`.
`UTLE_MODEL` picks the model as the server does. ADR 0008.

### 12.7 The hosted server (built, not deployed)

The same API can run from a Docker image (`Dockerfile`, `railway.json`, `docs/DEPLOY.md`) behind `UTLE_TOKEN`: a comma
list of `name:token` entries, each with its own speaker profile (`profiles/<id>.json` under `UTLE_DATA_DIR`). `/api/*`
then needs `Authorization: Bearer` and the socket `?token=`, compared in constant time; `/` and `/healthz` never do. The
extension's settings take the address and the token (`connection.ts`). Audio then leaves the machine
(`docs/PRIVACY.md`), and wake mode refuses to start. ADR 0009.

### 12.8 What is logged

Numbers and kinds only: `[intent] kind= done= plan= care= ms= in= out= cached= provider=` (or `error=`), `[addressee]
verdict= at= ms= …`, `[asr] final cause= audio= wall= speechEnd= …` (the timings of what ended the utterance), `[asr]
final judged <speaker> <score> <reason>`, the connection, model, worker, detector and hotword lines, `[key]` and
`[model]`. Never an utterance, a page's text, a box's text, a contact or audio. Calibration capture (`UTLE_CAPTURE`)
writes speech and words to a folder on purpose, for his own machine only.

## 13. The extension's edges

### 13.1 Settings (`extension/src/settings.ts`)

The only file that names `chrome.storage`. Every key has its area, type and fallback; the module offers `read`,
`readAll`, `write`, `writeKey`, `remove` and `onChange`. Local: the server address and token (`asrUrl`, `serverToken`,
`utleUrl`), site overrides, `messagingHome`, `mailHome`, the bar (`barHeight`, `micSide`, `barHiddenDefault`),
`listenMode`, `gazeTarget`, `onlyOwner`, `onlyOwnerWanted`, `readBar`, `wakeWord`, `places`, `savedValues` and
`utle-spend`. Session (opened to content scripts): `stripState`, `recentWindows`, `offscreenCreated`, `savedEntryOn`,
`wantListening` and `utleReports`. The offscreen document cannot read storage; what it needs comes in its address or by
message.

### 13.2 The strip

A fixed bar at the bottom of every page (128 px; 96 or 192 by setting), in a closed shadow root, opaque dark with white
and yellow text. Left: the microphone control (104 px; dwell 1 s or click; listening, not listening, resting) with its
connection dot. Right: the words heard now, and one line saying what was done or what is wrong. The page gets 128 px of
bottom padding and a full-height app around the box is shortened, so the strip never covers the site's composer. The
strip folds itself (in that tab only) while a page's consent or dialog layer sits under it, and comes back once the
layer is gone. The new-tab page has the same strip and large site tiles.

### 13.3 The extension's pages

`welcome.html` opens on install: seven dwellable cards (microphone, server, voice, check, guard, try, ready), Estonian
first; the old 30.1 text describes five, the code has seven. "ava juhend" opens it again; the toolbar's context menu
has Alustamine, Seaded and Abi. `options.html` holds every setting as large buttons, with the voice, Minu andmed and
Minu kohad sections, usable by voice and dwell. `help.html` is what to say: 14 groups from `src/core/phrases.ts` (each
phrase walked through its named rule by `phrases.test.ts`; `scripts/phrases-doc.ts` writes the same list into
`extension/README.md`), opened by "abi" or "abi kerimine", and readable aloud.

### 13.4 Failures: `report.ts` and "Mis juhtus"

`report(where, error)` keeps the last 50 caught failures (`REPORT_RING`) as `{at, where, message}` in the session area
under `utleReports`, written one at a time; a failed write is dropped. Only where it was caught and the error's message
are kept, never what he said. The service worker's former empty catches report their reason through it. The help page's
"Mis juhtus" section lists them newest first, is hidden while there are none, refreshes on change, and forgets them when
the browser closes.

### 13.5 Strings (`src/core/strings/`)

Every line a person reads is data in `strings/et.ts` (`ET`) and `strings/en.ts` (`EN`). A line that takes values is a
`Template` (`{0}`, `{0.field}`, `{0?yes|no}`, with `one`, `few`, `map` and `list` forms); `strings/build.ts` turns the
tables into functions, and `strings/doing.ts` is the one `browserDoing`, `browserDone` and `browserFailed` over each
language's command table. `src/core/strings.ts` exports `STRINGS: Record<Lang, Strings>`. `strings/tables.test.ts`
proves that `et` and `en` have the same keys at every depth (type and runtime) and that no table line is a function, and
runs 64 branch rows against the text the old per-language functions gave.

### 13.6 Sites

`extension/src/sites.ts` holds one entry per messaging site and the search fields, each selector on its own line marked
VERIFIED or UNVERIFIED with a date. The WhatsApp chat list and search and the YouTube and Google search fields are
verified; the WhatsApp composer and send button, Messenger, and every Gmail selector are not.

## 14. Error handling

- **The server.** `ApiError` (`server/apiError.ts`) with the codes `bad_request` (400), `upstream_unavailable` (502),
  `upstream_rejected` (502; the message `no_key` when the key is missing or refused) and `timeout` (504). `intent.ts`
  and `addressee.ts` map the `ModelError` kinds onto it. A model answer that is not a valid intent is `200 unclear`, not
  an error. `InterpretError` survives only as an alias in `server/interpret.ts` for two tests.
- **The extension's asks.** `askIntent` treats 503, 401 or `no_key` as "no model" (the rules answer, and the strip says
  once that free-form understanding is off) and ends the fetch one second after the engine's own wait.
- **Browser commands.** A result code, never a throw: `no_target`, `not_found`, `not_allowed`, `failed` (with
  `timed_out` after 20 s). The first failure stops the step; `inpageResult` turns the code into his line.
- **Speech.** A lost connection retries (section 10.6); a refused microphone opens the permission page. Under only-owner,
  every doubt is a rejection (section 11.2).
- **The engine.** A thrown step is caught and the queue goes on; the watchdog and the command timeout bound every job;
  "katkesta" ends everything.
- **The rest.** Caught failures that are not his to see go to `report.ts` (section 13.4).

## 15. Testing

- **Unit tests, by behaviour.** `npm run test` (vitest) runs every `*.test.ts`: 102 files, 4,459 tests on 2026-11-04.
  The four largest suites are folders by behaviour, each with a `builders.ts` of shared setup:
  `extension/src/engine/test/` (15 files: basics, care, chains, document, meaning, multi-step, owner-only, queue,
  room-speech, saved-and-places, server-away, speed-and-scroll, spend, wake, what-he-meant), `src/core/inpage/test/`
  (17), `server/asrSession/test/` (10) and `src/speech/local/test/` (6). Behaviour changes start in
  `src/core/*.test.ts`.
- **Transition tables.** `extension/src/engine/machine.test.ts` (the engine machine and `goalMachine`'s decisions),
  `server/asrSession/machine.test.ts`, `src/speech/local/machine.test.ts` and `server/speaker/decide.test.ts`: rows a
  reader can scan, each table checking that every event kind has a row.
- **The browser suite.** `npx tsx extension/test/run.ts` builds the extension, serves the fixtures
  (`extension/test/fixtures/`: stand-ins for WhatsApp, Gmail, Docs, real public pages and the rest), launches headed
  Chromium with the extension and a fake microphone, and runs every browser command: 341 PASS on 2026-11-04. `run.ts` is
  a 75-line runner over `extension/test/run/*.ts`, one file per command family (box, editing, failures, fields, mail,
  messaging, page, places, reading, scroll, settings, strip, tabs, welcome) plus `harness.ts` and `context.ts`. The
  engine there is built with stand-in step functions (`extension/test/standin*.ts`). Headless Chromium cannot run the
  extension's service worker, so CI runs the suite headed under `xvfb-run`. No tsconfig includes `run.ts`, its family
  files or `voice.ts`, so `tsc -b` does not typecheck them.
- **Recorded speech.** `UTLE_REAL=1 npx tsx extension/test/voice.ts` plays recordings through a fake microphone into
  the real recogniser and the real command logic (without `UTLE_REAL=1`, a stand-in); it needs
  `npx vite --port 5193 --strictPort`. `UTLE_ONLY=dictate|onlyowner|listen` picks a section set. The recordings are
  TartuNLP's synthetic voices unless a section says otherwise.
- **The model.** `npx tsx scripts/intent-eval.ts` (needs a key): 112 cases on 2026-11-04, ending with the cost table.
- **Not verifiable without a person:** a real voice, a real eye tracker, logged-in WhatsApp and Messenger, real Gmail
  and Google Docs (section 17).

## 16. The gate and CI

`npm run check` is the one gate:

```
npm run typecheck && npm run lint && npm run test && npm run shape && npm run cycles && npm run ext
```

- `typecheck`: `tsc -b` over `tsconfig.app.json` (src), `tsconfig.ext.json` (extension/src) and `tsconfig.node.json`
  (server and scripts, `nodenext`), all strict with `verbatimModuleSyntax`, `erasableSyntaxOnly`,
  `noUncheckedIndexedAccess`, and no unused locals or parameters.
- `lint`: oxlint (`.oxlintrc.json`) with `max-lines-per-function` 150 (blank lines and comments skipped), `complexity` 40
  and `typescript/no-explicit-any`; the size rules are off for tests, `extension/test/**` and `scripts/**`; `src/core/**`
  may not import `speech`, `api`, `ui` or `server`.
- `test`: vitest.
- `shape`: `scripts/shape.ts` measures every product function with the TypeScript compiler (lines as oxlint counts them,
  branches, nesting) and fails on one over 150 lines or 40 branches that `scripts/shape.allow.json` does not name, and
  on an allowance that is no longer needed. It also counts `as` casts per file (oxlint has no rule for them). Eight
  allowances remain (section 5.7).
- `cycles`: `scripts/cycles.ts` runs madge 8.0.0 (`--circular` over `src`, `extension/src` and `server`) and fails on
  any cycle not in `scripts/cycles.allow.json`, which is empty, and on a listed cycle that is gone. (Its header comment
  still says "today's 17".)
- `ext`: `scripts/ext.ts` bundles `extension/src/` into `extension/dist/` with esbuild.

`.github/workflows/check.yml` runs on push to `main` and `r13-*`, on pull requests and by hand: one job on
ubuntu-latest, Node 24, a 20-minute limit, `npm ci`, `npm run check`, Playwright's Chromium, then the browser suite
under `xvfb-run`. The voice suite and the eval need the speech model and a key and stay manual. As of 2026-11-04 the
workflow is not on GitHub yet: pushing it needs the token's `workflow` scope (HANDOFF section 2). ADR 0005.

## 17. Known limits and what is not verified

- Not verified by a person: a real voice through the whole product, a real eye tracker, logged-in WhatsApp and
  Messenger, real Gmail, real Google Docs, the store install, a real helper's first run, the hosted server on Railway.
- The speaker gate's line was picked on synthetic voices and measured once on the owner's own speech: about 28 % of his
  utterances are rejected at 0.54 and about 24 % at 0.50, short and quiet speech worst (ADR 0003). Changing the line is
  his choice.
- A dictated sentence lands in the box about 2.75 s after he stops speaking in always-on mode; the addressee check is
  most of it (ADR 0010).
- `mixed_speakers` is never produced; the English line for `model_unavailable` still mentions a speech engine choice
  that no longer exists.
- Reading aloud in Estonian needs Edge's network voices.
- Dictation cleaning (removing fillers, fixing the recogniser's punctuation) was measured (old 29.6) and not built.
- HANDOFF section 4 is the full list of known faults.

## 18. Decisions

Each decision that still binds is one page in `docs/adr/`, with its date and the measurement that decided it. The index
is `docs/adr/README.md`.

| ADR | Decision |
|---|---|
| [0001](adr/0001-rules-before-model.md) | The fixed rules answer first; the model only for what they cannot. |
| [0002](adr/0002-type-first-verify-after.md) | A short dictation into an armed box is typed at once and verified after. |
| [0003](adr/0003-speaker-gate-line-0-54.md) | The speaker gate's line is 0.54, one line, and the gate fails closed. |
| [0004](adr/0004-machines-and-shells.md) | Pure state machines plus thin shells. |
| [0005](adr/0005-gate-in-check-and-ci.md) | `npm run check` is the one gate, and CI runs it. |
| [0006](adr/0006-two-model-slots.md) | Two model slots, quick and careful, both Sonnet 5.5 by default. |
| [0007](adr/0007-endpointing-per-mode.md) | A command ends at 0.6 s of silence, dictation at 1.0 s, ended on the detector's silence. |
| [0008](adr/0008-one-door-cost-per-completed-task.md) | One door to any model, compared by cost per completed task. |
| [0009](adr/0009-one-api-two-hosts.md) | One API that runs locally or hosted behind a token. |
| [0010](adr/0010-addressee-check-on-the-final.md) | The addressee check is asked when the final arrives, never on the pause. |
