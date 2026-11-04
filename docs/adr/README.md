# Architecture decisions

One page per decision that still binds, each with its context, the decision, the date and the measurement that decided
it, its consequences, and where it lives in code. The current system is `docs/ARCHITECTURE.md`; the rounds that led
here are in `docs/history/`. A decision is changed by a new measurement, written into its page (or a new page that
supersedes it), never silently in code.

| # | Title | Date | Status | In one line |
|---|---|---|---|---|
| [0001](0001-rules-before-model.md) | The fixed rules answer first; the model only for what they cannot | 2026-10-05 | Accepted | Known phrases act at once and offline; the model (p50 2.7 s on Opus, about 1.6 s on Sonnet) is asked only about what the rules take for dictation. |
| [0002](0002-type-first-verify-after.md) | A short dictation into an armed box is typed at once and verified after | 2026-10-05 | Accepted | Words under 60 appear at once and the model checks them in the background; one-line fields wait for the model instead. |
| [0003](0003-speaker-gate-line-0-54.md) | The speaker gate's line is 0.54, one line, and the gate fails closed | 2026-10-21 | Accepted; the line is open for the owner's ruling | 0.538 on synthetic voices set as 0.54; on his own voice about 28 % rejected at 0.54, 24 % at 0.50, no video clip accepted. |
| [0004](0004-machines-and-shells.md) | Pure state machines plus thin shells | 2026-11-04 | Accepted | Engine, speech session, recogniser client and speaker decisions as pure steps; 17 import cycles to 0, 19 oversized functions to 8 listed. |
| [0005](0005-gate-in-check-and-ci.md) | `npm run check` is the one gate, and CI runs it | 2026-11-04 | Accepted; the workflow is not yet pushed | Typecheck, lint with size rules, test, shape, cycles, extension build; GitHub Actions adds the browser suite. |
| [0006](0006-two-model-slots.md) | Two model slots, quick and careful, both Sonnet 5.5 by default | 2026-11-02 | Accepted | Haiku quick plus Opus careful scored 88/94 and 89/94 against Sonnet's 94/94 twice. |
| [0007](0007-endpointing-per-mode.md) | A command ends at 0.6 s of silence, dictation at 1.0 s, on the detector's silence | 2026-11-02 | Accepted | Command finals 640 to 880 ms after the speech end instead of up to 1940 ms. |
| [0008](0008-one-door-cost-per-completed-task.md) | One door to any model, compared by cost per completed task | 2026-10-27 | Accepted | Every call through `server/model/`; Sonnet 77/78 at $0.0057 per completed task against Opus at $0.0084. |
| [0009](0009-one-api-two-hosts.md) | One API that runs locally or hosted behind a token | 2026-10-06 | Accepted; built, never deployed | The container added nothing to latency (1691 against 1727 ms) and needs about 0.6 GB. |
| [0010](0010-addressee-check-on-the-final.md) | The addressee check is asked when the final arrives, never on the pause | 2026-11-03 | Accepted | Ask stage 204 to 23 ms p50; asking on the pause cost 50 % more calls for no gain. |
