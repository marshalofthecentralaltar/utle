# ADR 0008: One door to any model, compared by cost per completed task

Status: accepted. Date: 2026-10-27 (round 9, MODEL lane). The live DeepSeek drill (the plan's lane C) is the owner's
and has not been run.

## Context

The server called the Anthropic SDK directly from each route. Trying another model (a cheaper one, or one behind a
different API) meant editing route code, and there was no fair number to compare models by: price per token ignores
how many asks a task takes and what a failed task wastes.

## Decision

Every model call goes through one interface in `server/model/`: `Model.ask(ModelAsk) -> ModelReplyNeutral`, with a
neutral reply (the tool call or null, a stop, usage in four non-overlapping parts, timing) and one error type
(`ModelError`: timeout, unreachable, busy, no_key, rejected). Two adapters: the Anthropic SDK and an OpenAI-compatible
fetch (DeepSeek, Fireworks, OpenRouter, any `openai:` endpoint). A model is chosen by one string per slot,
`provider:model`. A fallback is asked only after a fast failure (no key, busy, unreachable, a refusal), never after a
timeout ("a spoken command that waited 7 s does not wait 7 more") or a 400 ("a 400 is our bug"). Nothing outside
`server/model/` imports a provider's SDK or wire format.

Models are compared by **$ per completed task**: the eval's whole spend divided by the cases passed, so failures pay in
the denominator, with "$ wasted on failed tasks" beside it. The engine keeps the same record per real task (the spend
ring, `utle-spend`).

## The measurement

`scripts/intent-eval.ts` on 2026-10-27 (history 30.5.6; the round 9 plan's checklist,
`docs/plans/2026-10-25-round-9-model-provider.md`):

- Sonnet 5.5 before the fixes: 63 of 78 at 08:06 UTC. Of the 15 failures, 7 were right in substance but wrong in shape
  (fixed by `liftWrapped`), 3 were prompt unclarity, 1 a repeated failed action (fixed by `repeatsFailedStep`), the rest
  cases that should accept either of two answers.
- After the fixes, the same hour: Sonnet 5.5 77/78, $0.0057 per completed task, p50 1.6 s; Opus 5.5 77/78, $0.0084 per
  completed task, p50 2.5 s. Sonnet stays the default. (The comment on `DEFAULT_MODEL` cites the earlier Opus figure,
  p50 2.7 s, from HANDOFF 1a.)
- The orchestrator's re-run on main: 77/78, p50 1679 ms, $0.0057 per completed task, $0.44 for the run (HANDOFF 1k, the round 9 summary, in `docs/history/handoff-rounds.md`).

## Consequences

- A model change is one environment variable and one eval run; the cost table makes the comparison.
- The prompt stays one static text so the cache prefix holds across asks.
- Leftovers to clean: `ModelAsk.corrections` (for the removed `/api/interpret`) has no caller, and
  `server/intentPrompt.ts` imports the SDK's types for the tool shape. `scripts/flow-eval.ts` calls the SDK directly
  (a measurement script, outside the server).
- The DeepSeek `thinking` field name and its peak hours (`scripts/prices.ts`) are unverified until a live call.

## Where it lives in code

- `server/model/types.ts`, `server/model/anthropic.ts`, `server/model/openaiCompat.ts`, `server/model/fallback.ts`,
  `server/model/config.ts`, `server/model/index.ts`, each with its test.
- `server/intent.ts`, `server/addressee.ts`: the two callers.
- `scripts/intent-eval.ts`, `scripts/prices.ts`: the eval and its prices.
- `src/core/spend.ts`, `extension/src/spendStore.ts`, `extension/src/engine/work.ts`: the per-task record.
