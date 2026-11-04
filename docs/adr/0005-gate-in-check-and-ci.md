# ADR 0005: `npm run check` is the one gate, and CI runs it

Status: accepted; the workflow file is in the repository but not yet on GitHub (pushing it needs the token's
`workflow` scope, HANDOFF section 2). Date: 2026-11-04 (round 13, lane GATES).

## Context

Until round 13 the architecture's rules were prose. The round 13 prompt measured it at b17e956
(`docs/plans/2026-11-03-round-13-prompt.md`): `.oxlintrc.json` listed plugins only, so the `src/core` purity rule
existed only in CLAUDE.md; 65 `as` casts in product code; nothing ran the gate but a person (no `.github/`, no hooks);
`main` was 17 commits ahead of GitHub for a day; a 0-width Chromium window failed the browser suite once with no
record; 17 import cycles; 45 functions with 25 or more branches.

## Decision

One command is the gate, the same on every machine and in CI:

```
npm run typecheck && npm run lint && npm run test && npm run shape && npm run cycles && npm run ext
```

- `tsc -b` with `noUncheckedIndexedAccess` on in all three tsconfigs (errors fixed by narrowing, not casts), beside
  `strict`, `verbatimModuleSyntax` and `erasableSyntaxOnly`.
- oxlint rules that encode the architecture: `max-lines-per-function` 150, `complexity` 40, `no-explicit-any`, and
  `no-restricted-imports` for `src/core/**` (no `speech`, `api`, `ui`, `server`).
- `scripts/shape.ts`: every product function measured with the TypeScript compiler; over 150 lines or 40 branches fails
  unless `scripts/shape.allow.json` names it with a reason, and an allowance no longer needed fails too. It also counts
  casts per file, since oxlint has no rule for `as`.
- `scripts/cycles.ts`: madge 8.0.0 (pinned, dev only), failing on any cycle not in `scripts/cycles.allow.json` and on a
  listed one that is gone. The list is empty.
- `.github/workflows/check.yml`: on push to `main` and `r13-*`, on pull requests and by hand, `npm ci`, `npm run check`,
  then the browser suite headed under `xvfb-run` (headless Chromium cannot run the extension's service worker), Node 24,
  20 minutes.

## The measurement

- 2026-11-04: `noUncheckedIndexedAccess` on (f850c1b); the shape gate with an allowance of that day's 19 offenders
  (649cb7f); madge with the 17 cycles allowed (2a96269); the workflow (8d72a5a). By the end of round 13: 0 cycles and 8
  allowances (ADR 0004).
- `npm run check` on the round 13 tree: 102 test files, 4,459 tests, exit 0; the browser suite 341 PASS (HANDOFF
  "State now").

## Consequences

- An allowance is a visible debt with an owner; the list can only shrink without someone editing it on purpose.
- The voice suite (`extension/test/voice.ts` with the real model) and the intent eval need the speech model and a key,
  so they stay manual; their last run is recorded in HANDOFF.
- Machine purity outside `src/core` is not covered by the lint rule (ADR 0004).
- CLAUDE.md's "no CI" predates the workflow.

## Where it lives in code

- `package.json` (`check`, `shape`, `cycles`), `scripts/shape.ts`, `scripts/shape.allow.json`, `scripts/cycles.ts`,
  `scripts/cycles.allow.json`, `scripts/ext.ts`.
- `.oxlintrc.json`; `tsconfig.app.json`, `tsconfig.ext.json`, `tsconfig.node.json`.
- `.github/workflows/check.yml`.
