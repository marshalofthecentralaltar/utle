# ADR 0001: The fixed rules answer first; the model only for what they cannot

Status: accepted. Date: 2026-10-05 (M7), confirmed 2026-11-03 (round 11, lane WORDS).

## Context

Ütle is driven by voice by a person who cannot use his hands, so every second between speaking and seeing the result
is felt, and a wrong action is costly to undo by voice. A language model understands free speech ("ava Karini viimane
sõnum ja kustuta see kõigi jaoks") but is slow, costs money per ask, needs a key and a network, and can be wrong in
ways a fixed table cannot. The owner's own target, stated after the first night of use: a command must act within
about a second by the rules and about three with the model, and never drift (history 23.2).

## Decision

Every utterance goes through the fixed rules first (`inpageStep` in `src/core/inpage.ts`, `browserIntent` in
`src/core/browserIntent.ts`): sleep and wake, send, undo, repairs, editing, tabs, scrolling, sites, labels, forms,
places, saved values, mail. A step the rules know runs at once, offline, with no model call. Only what the rules take
for dictation is marked `ask` and may go to the model (`routeOf` in `extension/src/engine/goalMachine.ts`). The model's
answer is one intent from a fixed set, validated on the server and again in the engine (`pageIntentFrom` in
`src/core/pageIntent.ts`). Send, sleep, wake and undo are never guessed by a correction. When the owner's real speech
shows a frequent phrase going to the model, the fix is a new rule, not a better prompt.

## The measurement

- 2026-10-05, the first eval with a key (HANDOFF 1a, `docs/history/handoff-rounds.md`): 61 of 62 cases passed on
  `claude-opus-5-5` at low effort, at p50 2.7 s and p95 5.4 s per command. "2.7 s per free-form command is noticeable
  in a voice UI." The default moved to Sonnet 5.5 (history 22.3; `DEFAULT_MODEL` in `server/model/config.ts` keeps the
  reason in its comment), which round 3 measured at about 1 s p50 per ask (history 25.2) and round 9 at 1.6 s p50,
  77/78 (history 30.5.6). A rule answers in the time of one page command.
- 2026-11-03, the owner's nine-minute demo (history 23.4, "His own words", finding F4): "mine tagasi eelmisele lehele"
  and "mine uuele vahelehele" were not rules, so each paid the addressee check and an intent ask, 4 to 6 s; "back"
  took four utterances and about 30 s. Replaying his 45 gate-verified utterances through `inpageStep`: 42 of 45 went
  to the model on `main`, 37 after the new rules.

## Consequences

- Commands the rules know work with no key and no network, at once; the strip can say plainly when free-form
  understanding is off (`intent: no_key`).
- The rule tables grow (`FIXED`, the editing patterns, the help page's 14 groups in `src/core/phrases.ts`), and every
  phrase must be on the help page so `extendsCommand` and the help stay true.
- Short utterances near a command are corrected by sound (one letter, phonetic keys) before they reach the model;
  the list of words never corrected is part of this decision.
- The model is asked about dictation only, so most model calls are verifications of typed words (ADR 0002) or the
  addressee check (ADR 0010).

## Where it lives in code

- `src/core/inpage.ts`: `inpageStep`, `classify`, `isCancelAll`, the soft words, `misheard`.
- `src/core/browserIntent.ts`: `FIXED`, site names with endings, `looseSite`, seek and timed scroll.
- `extension/src/engine/goalMachine.ts`: `routeOf`.
- `src/core/pageIntent.ts`: `pageIntentFrom`; `server/intent.ts`: the server's call of it.
- `src/core/replay.test.ts` with `src/core/fixtures/demo-2026-11-03.ts`: the demo replay.
- `scripts/intent-eval.ts`: the model's side, with its cost table.
