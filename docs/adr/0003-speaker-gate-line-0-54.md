# ADR 0003: The speaker gate's line is 0.54, one line, and the gate fails closed

Status: accepted; the line is open for the owner's ruling (0.54 or 0.50, HANDOFF section 2). Dates: line picked
2026-10-21 (round 7, SPEECH lane), fail closed 2026-10-27 (round 10, GATE lane), measured on the owner's own voice
2026-11-03 (round 11, lane VOICE2).

## Context

In a room with a carer, a radio or a video, the microphone hears voices that are not his. On 2026-10-20 a friend's
voice was picked up fully (history 24.2): an unmeasured "unknown" band from 0.35 to 0.55 was obeyed, the judge embedded
silences (his own recording scored 0.34 against itself on CAM++), and CAM++ did not separate short Estonian
utterances. Before round 10 the mode "Kuula ainult mind" also failed open in five places (history 31: a short word
promoted by continuity, a final without a verdict obeyed, a quick reply released from a partial, partials typed, a
second engine's finals without a verdict).

## Decision

One model (NeMo TitaNet-small), one line, no band: a final is the owner's only at `OWNER_THRESHOLD` 0.54 or above,
with at least 0.5 s of speech (`MIN_JUDGE_SECONDS`). Everything else is denied with a reason. The gate fails closed in
three independent walls: the server sends words only for `verified_owner`, the client delivers only a decision that
`authorizes` (current session, current profile version, a newer segment), and the engine drops any final without a
verified owner before the wake or addressee layers. A wish without a profile does not lock him out: the mode is in
force only when the profile is ready (`src/core/guard.ts`).

## The measurement

- The line (round 7, 2026-10-21; HANDOFF 1g in `docs/history/handoff-rounds.md`, history 24.2):
  `npx tsx scripts/speaker-calibrate.ts scripts/fixtures/speaker-set` (TartuNLP synthetic voices; the stand-in owner is
  "mari"). Stand-in owner utterances with 0.6 s of speech or more: 0.622 to 0.760. Other voices: at most 0.499 (vesta).
  "Threshold picked: 0.538, set as 0.54: 0 other clips pass." One-word utterances (0.4 to 0.5 s of speech) scored 0.14
  to 0.27: no line keeps them and drops a friend. TitaNet separated best of four models and took about 20 ms per
  utterance (history 24.2).
- The owner's own voice (2026-11-03, history 31.8): his demo capture, 67 owner trials and 9 other trials (a video in
  the room). At 0.54, FRR 28.4 % (19 of 67) against the sweep profile and 29.9 % (20 of 67) against his live profile;
  0 of 9 video clips accepted (Wilson upper bound about 30 %); the highest video score 0.463 (0.475 on the sweep
  profile). Under 1 s of speech 62.5 % are rejected. At 0.50: FRR 23.9 % (live 22.4 %), still 0 of 9. TitaNet-small has
  the lowest EER of the four models (13.8 %). A FAR of 1 % or less is not verifiable with 9 other trials; it needs 381.

## Consequences

- About one in four of his utterances is rejected today, short and quiet ones most; the strip says why ("Proovi pikemat
  käsku."). Short speech is a prompting problem, not a threshold one (history 31.8).
- Moving the line is the owner's choice with these numbers in hand; the proposal on the table is 0.50. A per-profile
  line needs 30 consenting negatives (`MIN_NEGATIVES`) first.
- With the mode on there are no partials and no early releases, so commands land a little later.

## Where it lives in code

- `server/speaker/decide.ts`: `OWNER_THRESHOLD`, `FACTORY_THRESHOLD`, `MIN_JUDGE_SECONDS`, `verifyRefusal`, `verifiedBy`,
  `thresholdPolicy`; `server/speaker.ts`: `createSpeakerGate`.
- `src/speech/asrProtocol.ts`: `SpeakerDecision`, `SPEAKER_REASONS`, `authorizes`, `verifiedOwner`.
- `server/asrSession/machine.ts`, `src/speech/local/machine.ts`, `extension/src/engine/machine.ts`: the three walls.
- `src/core/guard.ts`: the wish and the mode in force.
- `scripts/speaker-calibrate.ts`, `scripts/speaker-sweep.ts`, `scripts/fixtures/speaker-set/scores.json`.
- Tests: `server/speaker/decide.test.ts` (rows at and just under the line), `server/asrSession/test/fail-closed.test.ts`,
  `src/speech/local/test/only-owner.test.ts`, `extension/src/engine/test/owner-only.test.ts`.
