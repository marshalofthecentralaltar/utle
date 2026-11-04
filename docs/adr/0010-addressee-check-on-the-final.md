# ADR 0010: The addressee check is asked when the final arrives, never on the pause

Status: accepted. Date: 2026-11-03 (round 10 prompt 6, lane QUICK, merged that day); the check itself dates from
round 10 (LISTEN lane, issue #6).

## Context

Outside wake mode the microphone is on while he talks to people in the room, and their words, or his to them, must
not land in his message. Every final the rules send to the model is first put to one question, "was this said to
Ütle?" (`POST /api/addressee`, the quick slot). That check sits between his last word and the words appearing in the
box, so when it is asked decides how long he waits.

## Decision

The recogniser names the stable words (`onStable`) when a final arrives, before the client's hold, and the engine asks
the check at once, with the finals before it and the page as it is then. When the final reaches the engine, a check
asked for exactly its words, with exactly the same finals before them, since the last "katkesta", is its check,
pending or answered; anything else is asked again and the early answer dropped unread. The server's pause (which can
name words the final will not keep) never starts a check. Nothing is typed before the final and its verdict. A failed
check fails open.

## The measurement

Lane QUICK, `voice.ts` section 1, five runs, the server's `at=` stamps (history 32.3; HANDOFF 1u in
`docs/history/handoff-rounds.md`):

- Where the time went on main: the final left the server 0.9 to 1.8 s after his last word (p50 1.06 s); the check's
  request reached the server 0.19 to 0.25 s later; the check answered in 1.4 to 2.1 s (p50 1.88 s); typing took 0.06 to
  0.18 s. A dictated final is not held by `LOCAL_HOLD_MS` on this path, so the early ask saves the 0.2 s before the
  request, not 0.7 s.
- Asking on the final's arrival took the ask stage from 204 to 23 ms p50; landing p50 went from 2.9 to 2.75 s, one
  check per sentence, cost unchanged (merge 64d718e).
- Asking on the pause as well went out in 5 of 5 runs on words the final did not keep, and took the calls per 100
  dictated sentences from 200 to 300 ($0.56 to $0.67) for no gain: the whole gain comes from the final's arrival.
- No faster call shape exists: on 16 cases a tool reply, effort off, a 60-token cap, a one-word reply and a JSON reply
  all scored 16/16 at p50 1.16 to 1.35 s; a warm-up at server start was built, timed in place (1.68 to 2.91 s warmed
  against 1.56 and 1.61 s on main) and not kept.

## Consequences

- A dictated sentence still lands about 2.75 s after he stops speaking in always-on mode; the check (about 1.2 to
  1.9 s) plus the final's 1.0 s is the floor of this design (HANDOFF section 4).
- A read-back into a one-line field sets `readBack` on the next request, so a spelled correction is not taken for room
  talk (round 11, finding F6).
- Wake mode does not use the check; there the wake word decides.

## Where it lives in code

- `src/speech/local.ts` and `src/speech/local/machine.ts`: `onStable`.
- `extension/src/engine/machine.ts`: `checkFinal`, `checkContinued`, `checkStable`, the `check` and `earlyCheck`
  effects; `extension/src/engine.ts`: running them in order.
- `server/addressee.ts`: the route, `ADDRESSEE_TIMEOUT_MS`, `ADDRESSEE_MAX_TOKENS`; `src/core/addressee.ts`:
  `readsBack`, the request and verdict.
- Tests: `extension/src/engine/test/room-speech.test.ts`, `server/addressee.test.ts`; cases in `scripts/intent-eval.ts`.
