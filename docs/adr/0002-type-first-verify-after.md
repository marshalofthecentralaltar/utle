# ADR 0002: A short dictation into an armed box is typed at once and verified after

Status: accepted. Date: 2026-10-05 (M7.2), moved off the critical path in round 3 (2026-10-05 night); the
one-line-field exception added in round 5 (2026-10-06).

## Context

The rules cannot tell every sentence from a command: "mine sisukorra juurde" may be words for the message or a request
to the page. Asking the model before typing makes every dictated sentence wait for a model call, which the owner felt
as delay on his first use ("there were delays on the voice and it wasn't very natural how the text appeared", history
21.3). Never asking lets a misheard command land in his message.

## Decision

When the rules take an utterance for dictation and the box in front is armed, is not a one-line field and is not a
document, and the utterance has fewer than `LONG_UTTERANCE_WORDS` (60) words, the words are typed at once. The model
is then asked in the background, with the box text as it was before the utterance. `dictate`, `unclear`, no answer or
a cancellation keep the words. Any other verdict puts the earlier text back with one `setText` and runs the model's
step, but only if the box still reads as the typing left it; otherwise nothing is touched and the strip says the late
command was not acted on. For 14 words or more (`LONG_COMMAND_WORDS`), a verdict that is one plain finished command
keeps the words and runs nothing.

The reverse holds where a wrong word is worse than a wait: a one-line field (name, e-mail, code, login) is wait-first,
and no answer types nothing. A password, a value-only utterance into a code, phone or number field, and the spelling
after "vale" are typed by the rules and never asked. In a document there is no verification at all.

## The measurement

- The model ask that typing no longer waits for: p50 2.7 s on Opus 5.5 (HANDOFF 1a, 2026-10-05), about 1 s on Sonnet
  5.5 at low effort (history 25.2), 1.6 s p50 on the 78-case eval of 2026-10-27 (history 30.5.6).
- The threshold for "short" moved with what the measurement showed: the M7 plan said 9 words, M7.2 made it 14, round 4
  made it 60 (history 22.2), because a chain said in one breath is long, and with the verification off the critical
  path "the cost of asking is one model call, not a wait". So almost every dictation is verified.
- Round 3 (history 23.2) moved the verification into its own background job after the owner's speed target (a command
  within about 1 s by the rules, about 3 s with the model): the next utterance is never held behind a verification.
- Round 5 (history 25.2, `docs/REVIEW-R5.md`): asking about a value-only utterance "would have cost a careful ask
  (eleven digits are eleven words) and risked a `switchTab` verdict", so values are typed by the rules.

## Consequences

- The words appear while he speaks (the live preview) and stay when the model is slow or away.
- A command that was typed by mistake is taken back only when the box is unchanged; a late verdict never edits text he
  has since changed.
- Every verification is one model call per dictated sentence, which is most of the model's spend.
- A plain "saada" waits for every verification still judging, so nothing is sent while the box is being judged.

## Where it lives in code

- `extension/src/engine/goalMachine.ts`: `routeOf` (`typeFirst`), `answeredOf`, `verdictOf`.
- `extension/src/engine/goals.ts`: the verification job, the box re-read, `keptWords`.
- `extension/src/engine/constants.ts`: `LONG_UTTERANCE_WORDS`, `LONG_COMMAND_WORDS`.
- `src/core/inpage.ts`: `directValue`, `ask`; `src/core/spelling.ts`: `spokenValueOnly`.
- Tests: `extension/src/engine/test/` and the `verdictOf` and `routeOf` rows of `extension/src/engine/machine.test.ts`.
