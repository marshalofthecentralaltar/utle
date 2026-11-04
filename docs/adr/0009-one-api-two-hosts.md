# ADR 0009: One API that runs locally or hosted behind a token

Status: accepted, built and measured, never deployed (nothing is hosted; HANDOFF "State now"). Dates: built 2026-10-06
(round 6, HOST lane), measured 2026-10-21 (round 7, HOST lane).

## Context

The real user's work laptop allows no installs: no Node, no developer mode. For him the speech model and the language
model have to run somewhere else, while a developer keeps running everything on his own machine with `npm run dev`.
Two servers would drift apart.

## Decision

One API (`attachUtleApi` in `server/app.ts`) with two hosts: the Vite dev server (`server/vitePlugin.ts`) and a plain
Node server (`server/serve.ts`, `npm run serve`, port 8787, `/healthz`), packaged as a Docker image (`Dockerfile`,
`railway.json`). With `UTLE_TOKEN` set, `/api/*` needs a bearer token and the speech socket `?token=`, compared in
constant time; a comma list of `name:token` entries gives each person his own speaker profile. The extension takes the
address and the token in its settings. Audio leaves the machine on a hosted server, so the privacy text says so and
wake mode (always-on listening) refuses to start against one.

## The measurement

Round 7, 2026-10-21, Docker Desktop on Windows, linux/amd64 (history 27.7):

- The image builds in about two minutes cold: 1.19 GB on disk, 393 MB compressed; the model loads on a worker thread
  in 4281 ms.
- The same recording through three hosts gave the same finals; last speech frame to last final: the container
  1691 ms, the dev server 1727 ms, `npm run serve` on the host 1745 ms. The container costs nothing; internet latency
  was not measured.
- Memory: `memory.peak` 398 MB after load and one decode, 407 MB with two sockets and an enrolment, so about 0.5 GB,
  not the 1 GB first guessed; about $4 to $5 a month always on at Railway's $10 per GB per month.
- Rebuilt with round 7's speech models (TitaNet-small, Silero VAD): 1.22 GB image, model load 3972 ms, last frame to
  final 2225 to 2268 ms, `memory.peak` 579 MB after three decodes, so about 0.6 GB.
- Profiles per token: two tokens against the real models, one enrolled and one not; the enrolled one's finals carried a
  verdict and the other's did not; a new container on the same volume kept both states (history 27.6, 27.7).

## Consequences

- Every route must work the same on both hosts; the dev server is the one the tests and the owner use.
- Per-token profiles mean `/api/status profile.enrolled` reports the default profile on a hosted server (a known limit,
  history 31.7).
- Not verified: a Railway deploy, real speech over the internet.

## Where it lives in code

- `server/app.ts`: `attachUtleApi`, `createUtleServer`; `server/vitePlugin.ts`; `server/serve.ts`.
- `server/auth.ts`: the token, `tokenUsers`, `profileId`.
- `server/speaker.ts`: `profilePath`, `speakerGates`, `profileSummary`.
- `extension/src/connection.ts`: the address, the token, `GET /api/status`.
- `Dockerfile`, `railway.json`, `.dockerignore`, `docs/DEPLOY.md`, `docs/PRIVACY.md`.
