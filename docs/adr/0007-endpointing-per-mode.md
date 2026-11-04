# ADR 0007: A command ends at 0.6 s of silence, dictation at 1.0 s, on the detector's silence

Status: accepted. Date: 2026-11-02 (round 10, FAST lane and lane LATE; the 1.0 s default for a client that never says
was ruled that day).

## Context

The recogniser ends an utterance after a stretch of trailing silence. One value for everything is wrong both ways: a
spoken command ("keri alla", "saada") should act as soon as he stops, while dictation must survive a thinking pause
inside a sentence without being cut into two messages. Before round 10 every utterance waited 1.0 s.

## Decision

The client tells the server which it is: `{ type: 'endpoint', mode: 'command' | 'dictation' }`, dictation when the last
box read was armed or the entry flow is on, command otherwise. A command ends at 0.6 s of trailing silence, dictation
at 1.0 s (`ENDPOINT_TRAILING_MS`). The recogniser's rule 2 is set at the command value and dictation holds 0.4 s more
of decoded audio. Everything is counted in decoded audio, never wall time, and no endpoint is taken on a frame whose
words changed. With the speech detector, the decoder acts once the detector has heard the mode's silence after the
segment's end and hands the recogniser up to `MAX_PAD_MS` (2 s) of the hiss it would get anyway, so its own rule fires
sooner (`endOnSilence`); the words are the recogniser's own. A client that never says gets dictation.

## The measurement

Lane LATE, 2026-11-02, on the session's audio clock (which machine load cannot move), 18 synthetic clips,
`scripts/latency.ts --why` and the server's `[asr] final cause=` line (history 33.2):

- On main 6ccff92 every command final was made by rule 2. Three stages sit between the speech end and the final: the
  zipformer puts the last token of a multi-token command 320 to 540 ms after the speech end; rule 2 adds its 600 ms;
  the encoder sees it only at its next 640 ms chunk, about 200 ms later still. So a multi-word command's final came
  1620 to 1940 ms after the speech end, a one-token word's 780 to 1140 ms. That is why the 0.6 s rule alone hardly
  showed.
- Ending on the detector's silence: command finals 640 to 880 ms after the speech end (main 780 to 1940), dictation
  1040 to 1280 ms (main 1180 to 2340), with the same words on all 18 clips. The hiss handed ahead cost 57 ms p50 in one
  probe and about 300 ms under CPU load (idle not measured).
- Review 2: before the handed-ahead hiss was skipped on arrival, `voice.ts` at 100 % CPU dropped 5 s of audio, "üks"
  among it; the skip in `accept` fixed it.

## Consequences

- Commands act about a second sooner; dictation keeps its 1.0 s.
- The engine must keep the server told: `tellEndpoint` beside every `readBox`, resent after every `ready`.
- A command with an inner pause is held by the detector's onset (`ONSET_HOLD_MS` 1.2 s) so it is not split in two.
- Measurement scripts that stream clips themselves say `command` before each clip, as the extension does with no box
  armed.

## Where it lives in code

- `src/speech/asrProtocol.ts`: `ENDPOINT_TRAILING_MS`, `ONSET_HOLD_MS`, the `endpoint` message.
- `server/asrModel.ts`: the recogniser's rules 1, 2 and 3.
- `server/asrSession.ts`: `decoderInThread`, `endOnSilence`, `MAX_PAD_MS`; `server/vad.ts`: the detector.
- `src/speech/local/machine.ts`: `tellEndpoint`; `extension/src/engine/machine.ts`: `endpointMode`.
- Tests: `server/asrSession/test/endpointing.test.ts`, `server/asrSession/test/detector-silence.test.ts`,
  `src/speech/local/test/endpoint-mode.test.ts`.
