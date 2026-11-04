# Ütle: handoff

## State now (2026-11-04, after round 13)

Read this page, then `docs/PRODUCT.md`, then `docs/ARCHITECTURE.md` (the system as it is now). The decisions
that still bind are one page each in `docs/adr/`. The history is in `docs/history/`: `rounds.md` is the old
ARCHITECTURE.md (sections 1 to 34, which "ARCHITECTURE N.M" citations in code and docs point at) and
`handoff-rounds.md` is this file's old body, round by round (1, 1a, 1b … 1w), the record of what was measured
and why. Sections 2 to 5 below are the current to-do, the unverified list, the known faults and the map.

**What it is.** A Chrome extension for people who cannot use their hands. A bar at the bottom of every
page listens; Estonian speech is typed into the site's own message box, repaired and sent by voice, and
the same voice moves the browser (sites, tabs, scrolling, video, mail, a document, reading aloud). It won
the NewWorkTech hackathon (TalTech Mektory, 6 October 2026) and has since been used by seven testers
at Rapla Hooldekogu and by its owner in a nine-minute demo (round 11). Nothing is hosted or deployed:
the dev server runs on the user's machine, the extension is loaded unpacked, the store packet is ready
for an upload that has not happened (`docs/STORE.md`).

**What works.** Speech by TalTech's model in the dev server, with a speech detector and a speaker gate
that drops other voices when **Kuula ainult mind** is on (threshold 0.54, ADR 0003). Onboarding by voice
(phrases checked one by one), a welcome page, a help page of what to say (with "Mis juhtus", the failures
the extension kept), settings usable by voice and by dwell. Commands by rules first (instant, offline) and
by the model when the rules do not know the words (`/api/intent`, the page's accessibility-tree summary,
one intent from a fixed set, validated before anything runs); compound requests as a bounded loop; a
careful ask for long or chained requests. Dictation only into an armed box, typed first and checked after;
an addressee check in always-on mode so a voice in the room never lands in his message. Wake word, places,
document mode, mail (compose, fields, contacts in Minu andmed), reading aloud, a cost record per completed
task. Two models through one door (`server/model/`): a quick one for most asks, a careful one for the rest,
a fallback behind both.

**Proof on this `main` (round 13 final, 2026-11-04; the orchestrator ran these on an idle machine).** `npm run check`:
102 test files, 4,459 tests, exit 0 in one uninterrupted run (typecheck, lint, test, shape 8 allowed, cycles 0,
extension build). `npx tsx extension/test/run.ts`: 341 PASS, ALL PASS. `intent-eval.ts`: 115/115 cases,
112/112 model tasks, p50 1916 ms, $0.57. `UTLE_REAL=1 voice.ts` all sections (1, 2, 4, 5, 6, 7, 7a, 7b, 7c, 8)
PASS on af488c4, whose product code is byte-identical to this main (the commits after it touch only tests
and docs), except "7b. extension: another voice is heard and dropped", which fails on the baseline too
(section 4). The GitHub Actions run for this SHA is owed: the push waits for the `workflow` token scope (section 2).

**What Ralf must do next** (section 2 has the full list): grant the GitHub token the `workflow` scope
(`gh auth refresh -h github.com -s workflow`), because GitHub refuses the push of `.github/workflows/check.yml`
without it and nothing of round 13 is pushed yet; keep the Anthropic key in `.env.local` and nowhere else (#8);
review and merge PR #11 (the keyword spotter); the consent text (#9) and the 20-minute recording with two
partners (#4); choose the speaker-gate line knowing what 0.54 and 0.50 each cost him (section 2.6).

**The three faults he feels most** (section 4 has them all): a dictated sentence lands in the box about
2.75 s after he stops speaking (the addressee check is the cost); short or quiet speech is rejected by the
speaker gate with the wrong line; the first "Ütle, …" of a session can be heard as "Ütlemine …" (PR #11 may
remove it).

**Size after round 13** (cloc 2.10, `cloc --git <ref> --include-lang=TypeScript`, code lines, 2026-11-04):
288 TypeScript files, 43.8k lines: product (extension, server, src) 20.2k, tests 19.2k, scripts 4.4k. The
same count on round 12's 47b1cdd gives 199 files and 40.4k (product 18.6k, tests 17.7k, scripts 4.1k); round
12's own figure, 37.6k, was taken another way. Round 13 added the machines and their tables, the gate scripts
and settings.ts; the test split added files, not lines.

**Round 13 (2026-11-04, machines, gates and docs).** GATES added `scripts/shape.ts` (function size and
complexity), `scripts/cycles.ts` (madge), the oxlint rules, `noUncheckedIndexedAccess` and
`.github/workflows/check.yml`: import cycles 17 -> 0; functions over the limits 19 -> 8, the 8 listed in
`scripts/shape.allow.json` for a later round. EDGES gave `chrome.storage` one owner (79 sites in 10 files ->
`extension/src/settings.ts`), added `extension/src/report.ts` and the help page's "Mis juhtus", replaced
`InterpretError` with `ApiError` (the alias kept for two tests), made the strings et and en data (a
differential of 11,350 comparisons, 0 differ), broke the page cycles (`span.ts`, `keys.ts`, `typing.ts`,
`pointer.ts`, `mailParts.ts`) and gave `options.ts` and `welcome.ts` state objects. MACHINES made the engine a
pure machine plus a shell (`engine/machine.ts`, `goalMachine.ts`; the old `engine.test.ts` passed unchanged;
137 table rows). SPEECH did the same for the server session, the browser-side recogniser and the speaker gate
(machines, shells and `server/speaker/decide.ts`; 161 table rows). TESTS AND DOCS moved the four big test
files into folders by behaviour with a `builders.ts` each (`extension/src/engine/test/`, `src/core/inpage/test/`,
`server/asrSession/test/`, `src/speech/local/test/`; 4,459 test names identical before and after, git's move
detection shows only imports, exports and file headers), made `extension/test/run.ts` a 75-line runner over
`extension/test/run/*.ts` (one file per command family, 341 PASS), cut `docs/ARCHITECTURE.md` to the current
system with the old text verbatim in `docs/history/rounds.md`, wrote the ADRs, and moved this file's history
to `docs/history/handoff-rounds.md`. Not rewritten: the strip (`mountStrip`, still on the shape allow list).
The asrSession real-timer test "holds the final until an asynchronous judge answers" flakes under the full
suite; see section 4.

---

## 2. What Ralf must do

1. Grant the `workflow` scope: `gh auth refresh -h github.com -s workflow`, then push `main`. GitHub refuses a
   push that adds `.github/workflows/check.yml` from a token without it, so round 13 is not on GitHub yet.
   After the push, the Actions run of `check.yml` must be green for the pushed commit.
2. After a pull: `git pull` on `main`, `npm ci`, `npm run ext`, reload the extension on
   `chrome://extensions`, reload open tabs. Restart `npm run dev` and look for
   `[asr] model loaded on a worker thread`.
3. The Anthropic key's one place is `.env.local` in the repository folder (git-ignored; `npm run dev`
   and `npm run serve` load it), not the terminal's environment. A Windows user variable
   `ANTHROPIC_API_KEY` outranks the file: delete it, open a new terminal, `npm run dev`; the `[key]`
   line at start must say `sk-ant-usr... from .env.local` (#8 then closes). Without a key everything
   except the free-form understanding works, and the bar shows one amber line saying so.
   `curl localhost:5173/api/status` must say `"intent":"live"`.
4. The eval with the key: `npx tsx scripts/intent-eval.ts` (Estonian and English utterances against
   stand-in pages through the real model: pass or fail, latency, p50/p95, $ per completed task). Last run
   in round 13: 112/112, $0.57. Run it again after a change to the prompt or the model.
5. Real sites: YouTube's and Google's search selectors were verified on the real pages on 2026-10-27
   (read only). The player shortcuts and a voice search there have not been tried; try the path on the
   real sites and note what misses.
6. Your voice: onboarding starts with it: phrases are checked one by one and the profile is kept only if
   the last two pass. Settings keep test, delete, re-enrol and **Kuula ainult mind**. The threshold is one
   measured value, `OWNER_THRESHOLD` 0.54 in `server/speaker/decide.ts` (ADR 0003): on your own demo capture
   (2026-11-03) about 28 % of your utterances are rejected at 0.54, about 24 % at 0.50, and the loudest clip
   of a YouTube video scored 0.463. The line is yours to choose; it was not moved. Short words and quiet
   speech are not fixed by any line: say it longer, come closer.
7. Review and merge #2's PR (#11, the keyword spotter and its real-voice measurement).
8. The consent text (#9), then the 20-minute recording with two partners (#4).
9. Round 14 (your wish of 2026-11-04): a line budget per area in the gate, by cloc: product under 15k lines,
   tests under 10k (today 20.2k and 19.2k, State now).

## 3. Not verified by anyone

- On this branch itself: `UTLE_REAL=1 voice.ts` and `intent-eval.ts` were run by the round 13 lanes on the
  merged machines tree, not after the test and docs move (which changes no product code).
- The model's answers on real pages: the eval runs the real model against stand-in pages, and real pages
  were only opened read only. The server, the validation, the engine and the page side are each tested
  with fakes; the join is tested end to end only without a model.
- His voice, a real eye tracker, real WhatsApp with the current build, Messenger. Real YouTube and Google
  were seen read only on 2026-10-27; a voice search there was not tried.
- Whether `requestFullscreen` works from an injected script (it may need a user gesture; then the
  command answers "See ei õnnestunud").
- Latency of a model answer in his network. The engine waits at most 9 s for a quick ask and 14 s for
  a careful one and shows "Mõtlen…" / "Mõtlen pikemalt…" with the seconds from 3 s on.

## 4. Known faults

A name like 1u or 1v is a section of `docs/history/handoff-rounds.md`; a number like 31.2 is a section of `docs/history/rounds.md`.

- Round 13: `voice.ts` "7b. extension: another voice is heard and dropped" fails on the merged tree and on
  the baseline alike: the offscreen document runs without `onlyOwner=1`, and the round 11 followReadiness
  guard switches the mode off. Open.
- Round 13: the asrSession test "holds the final until an asynchronous judge answers" (real 10 and 60 ms
  timers) flakes under the full suite. Ruled pre-existing by the SPEECH lane on 2026-11-04: the old and the new shell take
  the same hops (the final in the judge's own turn, the next partial one setImmediate later); 3 + 3 full-suite runs
  on an idle machine all green on both; the test uses a 10 ms real judge in a 60 ms window and fails when CPU load
  delays one turn past it, recorded in the lane trap list since 2026-10-27. Fix in a later round: fake timers in
  that test (test files were byte-identical this round).
- Round 13 leftovers (found writing the new ARCHITECTURE.md):
  - `extension/test/run.ts` and `extension/test/run/*.ts` are in no tsconfig include: their 7 type errors (all older
    than round 13) are never gated.
  - `ModelAsk.corrections` has no callers.
  - `server/intentPrompt.ts` imports the SDK's types and `scripts/flow-eval.ts` calls the SDK directly, both against
    the rule that every model call goes through `server/model/`.
  - The speaker reason `mixed_speakers` is never produced.
  - The English `voiceUnsupported` line is stale: it still names a choice of speech engine that no longer exists.
- Round 5 (BRAIN lane, 2026-10-06 afternoon, spec 25.2), after the owner's report that a long prompt
  was acted on too fast and that it once got stuck for minutes: the model is asked with `care`
  (careful for eight words or more, a connective, or a chain: effort high, 2000 tokens, 12 s on the
  server, 14 s in the engine, an extra system block; quick for everything else, unchanged), a 25 s
  watchdog per job and per goal, the elapsed seconds on the strip from 3 s, every page command cut
  at 20 s, and `katkesta` as a global escape. Single-line fields (`box.single`) are verified before
  anything is typed, except digits into a code, phone or number field and anything into a password
  field, which the rules type at once (review of round 5, `docs/REVIEW-R5.md`). None of it has met a real voice; the latency of a careful ask on the real model
  is unmeasured (the eval prints care per ask).
- Round 5 (FIELDS lane, spec 25.1): the field kinds come from the markup of the test page and of
  what the lane knew of Smart-ID and bank forms, never from the real pages; a field the rules take
  for text gets words, not digits ("numbritena" is the way round it). "kirjuta kood X" is typed by
  the rules without the model's check even in a one-line field, by design. A one-line field is
  always replaced whole, so a value said in two breaths is joined by the core, not by the page.
- Round 5 review (`docs/REVIEW-R5.md`), two items it left open: "katkesta" after held words is the
  cancel but arrives at the end of the 2.5 s hold, not at once; the 25 s watchdog restarts per goal,
  not after each step, so a slow three-step goal can be given up between steps (its proposal: watch
  after every perform in `runGoal`).
- Dictation into a chat box in the toggle and always-on modes: nothing is previewed into the box
  while he speaks (32.3: the addressee check answers first, so a voice in the room never appears in
  his message); his live words are on the strip, and the sentence lands in the box about 2.75 s after
  he stops (p50; 2.4 to 3.8 s over five runs, 1u). The check is asked when the final arrives; the check
  itself (1.6 s p50 on Sonnet) is what stops 2.0 s, and no reply shape or warm-up made it faster (1u).
  Round 9 typed the words as he spoke. Wake mode ACTIVE still previews.
- The earlier faults stand: the command word can flash in the box when he keeps talking after a
  quick command (where the box is previewed); the "Sain aru" line is replaced by the result line a
  moment later; live words come in bursts of about 0.6 s; Chrome's own pages (settings, Web Store)
  cannot show the bar, and no extension can change Chrome's settings. Ütle's own settings page is
  the answer to that.
- On youtube.com and ilmateenistus.ee the strip covered the page's own consent button at the bottom
  (1k-REALPAGES). On the YouTube consent stand-in trimmed from the real page (1v) the bar folds to the
  pill and the buttons stay clickable; not re-checked on the real pages. A postimees headline is read
  with its comment count, "(11)" (not fixed).
- A click whose only effect is a network request with no DOM change for 400 ms gets a second
  activation (Enter) by the click fallback; on an element that handles both it could toggle twice.
- The cookie-banner rule covers overlays; YouTube's own consent is a separate page (a form), which
  the model handles as any page with buttons. Nobody accepts cookies for him: a search behind the
  consent now says to answer the window first and names its buttons, then to say the search again
  (1v, finding 5, fixed); before, it said the page had no search.
- From the exit-test rehearsal (1v; `UTLE_REAL=1 npx tsx extension/test/exit.ts`, synthetic voices):
  - His last enrolment phrase runs as speech once enrolment ends: the server sends `enrolled` about
    45 ms before that phrase's final, so the engine judges "Värskenda lehte: mine edasi ja vaigista
    heli ..." as said to Ütle (4 of 4 runs). Product, server enrolment ordering (31.7).
  - A room voice that starts within about 0.5 s of his last word is joined into his final and passes
    only-my-voice as his (10 of 11 overlap runs; the recogniser splits from about 0.6 s of silence).
    Her words reach the bar and the model. The speaker gate decides per segment (31.2); issue #3.
  - Speech over his last word garbles it ("lastelaulud" heard as "lastelauda"), so the search runs on
    the wrong word (speech model).
  - His first "Ütle, mine youtube'i ..." of a session is heard as "Ütlemine ..." (4 of 4, synthetic
    voice; the second saying is right): one repeat (issue #2; the spotter of PR #11 may remove it).
  - A misheard send word goes to the model: "Et saada" (for "saada") is judged "ignore" by the
    addressee check, 5 of 5 on main, and the message is not sent (1u).
  - For the helper's sheet: on YouTube's consent say "Ütle, nõustu kõigiga", then the search again;
    say "saada sõnum": a one-word "saada" is often too short to verify under only-my-voice (31).
- From the sweep on his own capture (1w VOICE2, 2026-11-03): an owner utterance of 0.5 to 1 s of speech that
  scores under the line is answered "not your voice" (6 of his 11 such clips at both 0.54 and 0.50); it should
  get the "say it longer" line as `insufficient_audio` does. A rejection at a speech RMS under 0.04 (far from
  the microphone) should say to come closer: 4 of his 5 clips that quiet were rejected under every signal
  change tried. Owner: the strip's lines (`extension/src/offscreenMain.ts`) and the gate's reason (31.2).

## 5. Where things are

| What | Where |
|---|---|
| The current system, the decisions, the history | `docs/ARCHITECTURE.md`, `docs/adr/`, `docs/history/` |
| The intent set and its validation | `src/core/pageIntent.ts` |
| Rules, the armed box, `applyIntent` | `src/core/inpage.ts`, `src/core/browserIntent.ts` |
| The prompt and the endpoint | `server/intentPrompt.ts`, `server/intent.ts`, `server/vitePlugin.ts`; models in `server/model/` |
| The engine: machine, goals, shell | `extension/src/engine/machine.ts`, `goalMachine.ts`, `extension/src/engine.ts` |
| When the engine asks the model, and how carefully | `extension/src/engine/constants.ts` (`LONG_UTTERANCE_WORDS`, `ASK_TIMEOUT_MS`, `CAREFUL_WORDS`, `JOB_WATCHDOG_MS`) |
| Speech on the server: session machine, speaker gate | `server/asrSession/machine.ts`, `server/asrSession.ts`, `server/speaker/decide.ts` |
| Speech in the browser | `src/speech/local/machine.ts`, `src/speech/local.ts` |
| Settings and what went wrong | `extension/src/settings.ts` (the one owner of `chrome.storage`), `extension/src/report.ts` |
| Every line the user sees, et and en | `src/core/strings/et.ts`, `src/core/strings/en.ts` |
| Numbers and symbols as a field needs them | `src/core/spelling.ts`; the field's kind in `extension/src/box.ts` (`fieldKindOf`) |
| Page commands, the armed element | `extension/src/page.ts`, `extension/src/page/*.ts`, `extension/src/box.ts` |
| Strip, pill, settings page | `extension/src/strip.ts`, `extension/src/options.ts` |
| The gate | `npm run check`; `scripts/shape.ts`, `scripts/shape.allow.json`, `scripts/cycles.ts`, `.github/workflows/check.yml` |
| Tests by behaviour | `extension/src/engine/test/`, `src/core/inpage/test/`, `server/asrSession/test/`, `src/speech/local/test/` |
| The browser suite | `extension/test/run.ts` (runner), `extension/test/run/*.ts` (one file per command family) |
| Screenshots | `docs/proof/` |
