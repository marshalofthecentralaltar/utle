# ADR 0004: Pure state machines plus thin shells

Status: accepted. Date: 2026-11-04 (round 13, lanes MACHINES and SPEECH).

## Context

By round 12 the product's state machines lived inside closure factories that mixed decisions with timers, sockets,
the DOM and `chrome.*`. A second engineer could not own one part without reading all of it, a transition could only be
tested by driving the whole factory with fakes, and imports ran in circles. The round 13 prompt measured it at
b17e956 (`docs/plans/2026-11-03-round-13-prompt.md`): `createEngine` 804 lines and 204 branches, `createAsrSession`
510/130, `createLocalRecognizer` 500/115, `mountStrip` 372/78, `createGoals` 323/92, `createSpeakerGate` 187/66,
`startOffscreen` 260/44; 45 functions with 25 or more branches; madge found 17 import cycles. `src/core/listen.ts`
already had the better shape (a pure `listenFinal(state, word, utterance, now)` returning the next state and an event).

## Decision

Each concern whose state changes over time is a pure machine with a typed `State`, a typed `Event` and one
`step(state, event, now) -> { state, effects }` that never mutates its input and never touches a timer, a socket, the
DOM or `chrome.*`; a thin shell holds the state, turns the world into events and runs the effects. Public signatures
stay (`createEngine(deps)`, `createAsrSession`, `createLocalRecognizer`, `createSpeakerGate`), so the existing suites
prove "no behaviour change". Each machine gets a transition table test beside it. Where there is no state over time
(the speaker gate), the decisions become pure functions instead.

## The measurement

All on 2026-11-04, from the round 13 commits:

- The engine: `extension/src/engine/machine.ts` and `engine/goalMachine.ts` plus the shell `extension/src/engine.ts`
  (56baccf, 7d21767). `engine.test.ts` stayed byte-identical and green through the change (it was split into
  `extension/src/engine/test/` afterwards, a move with titles and assertions unchanged, 64ec386). Its transition table,
  `engine/machine.test.ts`, has 137 rows (2dd8d9c; 135 lines match the row pattern at 3fbda92).
- Speech: `server/asrSession/machine.ts` plus its shell, `src/speech/local/machine.ts` plus `src/speech/local.ts`, and
  `server/speaker/decide.ts` beside `server/speaker.ts` (05582f6, e82eaa6, 46ed87e), with 161 table rows: 57 for the
  session, 69 for the client, 35 for the speaker decisions (5f5a878).
- Import cycles: 17 to 0 (`scripts/cycles.allow.json` is empty; the engine's 4 left with the shell, the page's 11 and
  `saved > message > strings` in 4d58d02, `asrSession > capture > speaker` in 46ed87e).
- Functions over the size limits (150 lines or 40 branches): 19 when the gate was added (649cb7f) to 8, all 8 named in
  `scripts/shape.allow.json` with the reason and what removes them.
- Proof on the merged tree: `npm run check` 4,459 tests green, the browser suite 341 PASS (HANDOFF "State now").

## Consequences

- A transition is read and tested as a row: state, event, expected state and effects. Each table checks that every
  event kind has a row.
- Effects are data, so a shell's job is small and the same machine can be driven by a test without fakes of time.
- The machines are pure by convention and review: the lint rule `no-restricted-imports` covers `src/core/**` only, and
  the machines outside it are not checked by lint.
- Still to do: `mountStrip`, `startOffscreen`, `background.ts#execute` and the in-page rule switches are on the
  allowance list.

## Where it lives in code

- `extension/src/engine/machine.ts`, `extension/src/engine/goalMachine.ts`, shell `extension/src/engine.ts`; table
  `extension/src/engine/machine.test.ts`.
- `server/asrSession/machine.ts`, shell `server/asrSession.ts`; table `server/asrSession/machine.test.ts`.
- `src/speech/local/machine.ts`, shell `src/speech/local.ts`; table `src/speech/local/machine.test.ts`.
- `server/speaker/decide.ts` beside `server/speaker.ts`; table `server/speaker/decide.test.ts`.
- `src/core/listen.ts`: the model the others copied.
- `server/README.md` names the three speech machines, their shells and their tables.
