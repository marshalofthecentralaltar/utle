# The speech side as machines (round 13)

Each piece of the speech path that keeps state is a pure machine plus a thin shell, the shape of
`src/core/listen.ts`: a typed state, a typed event, one `step` that returns the next state and the
effects, and a shell that runs the effects (timers, sockets, the decoder, files).

| Machine | Step | Shell | Transition table |
|---|---|---|---|
| One connection's utterance stream: the queue, endpointing of finals, holds, backlog and lag, enrolment's hold, the why of a final | `server/asrSession/machine.ts` `sessionStep(state, event, now)` | `createAsrSession` in `server/asrSession.ts` (samples, schedule, decoder calls) | `server/asrSession/machine.test.ts` |
| The extension's local recogniser: reconnects, quick replies and continuation, the onset hold, the strict flush, the owner's authorization and drop streak, requests waiting for the socket | `src/speech/local/machine.ts` `localStep(state, event)` | `createLocalRecognizer` in `src/speech/local.ts` (socket, microphone, assembler, timers) | `src/speech/local/machine.test.ts` |
| The speaker gate's decisions: verify, judge, a phrase's problem, scripted refusal, held-out, readiness, the 0.54 line | `server/speaker/decide.ts` (functions over plain facts) | `createSpeakerGate` in `server/speaker.ts` (the model, the profile file, the clock) | `server/speaker/decide.test.ts` |

`decoderInThread` (`server/asrSession.ts`) and the worker host (`server/asrWorker.ts`) stay shells,
split by seam. The gate's types live in `server/speakerTypes.ts` and `rms` in
`server/audioLevel.ts`, below `asrSession`, `capture` and `speaker`, so their imports point one way.
A machine imports no timer, socket, Buffer, worker_threads, fs or sherpa.
