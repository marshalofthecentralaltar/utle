# ADR 0006: Two model slots, quick and careful, both Sonnet 5.5 by default

Status: accepted. Date: 2026-11-02 (round 10, FAST lane); the careful ask itself dates from round 5 (2026-10-06).

## Context

Most asks are short ("ava esimene video") and must be fast. Some are long or chained ("mine youtube'i ja siis otsi
kassivideod ja mängi esimene") and must be right more than fast: after the demo with the real user the owner said that
with a very long message "it hurried to act too fast, but it can't come at the cost of executing short commands
efficiently" (history 25.2). Round 5 answered with a careful ask on the same model (more effort, more tokens, a longer
timeout, an extra system block). Round 10 asked whether a cheaper quick model and a stronger careful model would do
better.

## Decision

Two slots behind the one door (ADR 0008). `UTLE_MODEL` serves the quick asks and the addressee check;
`UTLE_MODEL_CAREFUL` serves the careful asks (`careOf`: 8 words or more, a connective after the first word, or a
chain). Unset, the careful slot is the quick model when `UTLE_MODEL` is set, else Sonnet 5.5; `UTLE_FALLBACK` stands
behind both, each slot with its own instance. Both defaults stay `claude-sonnet-5-5`. A careful slot that cannot answer
while the quick one can stops the server at start, naming the variable.

## The measurement

- 2026-11-02 (history 33.1, HANDOFF 1o in `docs/history/handoff-rounds.md`), the intent eval on both configurations:
  Haiku 5.5 quick plus Opus 5.5 careful scored 88/94 and 89/94, Sonnet 5.5 in both slots 94/94 and 94/94. Three misses
  repeated in both runs ("kolmas video" on YouTube clicks the fourth item, the scroll-then-search recovery scrolls again,
  "saada ära" in WhatsApp is unclear). Haiku is about 20 times cheaper per completed task and about 500 ms faster at
  p50, "so it stays one variable away".
- The addressee check's budget went from 60 to 400 tokens because Haiku thinks before the tool call even at effort low,
  and 60 cut its answer off (stop `max_tokens`, verdict `bad`) on the dictation cases (history 33.1).

## Consequences

- Trying a cheaper or stronger model is one environment variable per slot, measured with `scripts/intent-eval.ts`,
  which runs each case on the slot its care selects and prints one row per model.
- `/api/status` reports `primary`, `careful`, `fallback`, `last` and `lastCareful`, so the settings page can show which
  model answered.
- The careful ask keeps its own settings regardless of the model: effort high, 2000 tokens, 12 s on the server, 14 s in
  the engine, and `CAREFUL_PROMPT` as a second system block so the cached first block is unchanged.

## Where it lives in code

- `server/model/config.ts`: `DEFAULT_MODEL`, `DEFAULT_CAREFUL_MODEL`, the slots and their start-up errors.
- `server/model/index.ts`: `modelFromEnv`, `modelStatus`.
- `server/intent.ts`: `careSettings`; `server/intentPrompt.ts`: `CAREFUL_PROMPT`.
- `extension/src/engine/helpers.ts`: `careOf`; `extension/src/engine/constants.ts`: `CAREFUL_WORDS`.
- `server/addressee.ts`: `ADDRESSEE_MAX_TOKENS`.
