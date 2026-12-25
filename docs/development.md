[NO DEAD AIR!](../README.md) / [Retrospective](retrospective.md)

# Running the archived game

The source here is the August 12 version of the game. It opens on the title screen with a Daily Chart button. The hosted version adds private reporting and opens with the December support notice. You can try the [hosted game](https://no-dead-air.demarche.chatgpt.site) without installing anything.

## Local setup

Use Linux with Node.js 22.13 or newer, npm, Bash, `curl`, `flock`, `sha256sum` and GNU `timeout`. The project’s install and build scripts rely on Linux utilities. On macOS, use a Linux development container for the same workflow.

```sh
git clone https://github.com/gnosisgamaken/no-dead-air.git
cd no-dead-air
npm run install:ci
npm run dev
```

Open the address printed by Vite. Choose **Daily Chart**, then follow the four Soundcheck prompts. Audio permission may require a click. Local profiles use browser storage. Live stations require a network connection and may be unavailable.

## Reproduce the case study

Run the following from the repository root after installing dependencies.

```sh
node --test docs/verify.mjs
npm test
```

The [case study checks](verify.mjs) use the TypeScript compiler already in the project to read selected game functions and constants. They run in memory without mounting React, playing sound, contacting stations or using player data.

| Check | What passes |
| --- | --- |
| Calendar sweep | Generate the Daily Chart and four After Hours attempts for each UTC date in 2026. Repeating the same inputs produces the same eight rounds, ending in Live Drop. All 1,825 cases have 112 beats and three feedback beats per round. |
| Pad sequences | For all 16,425 response targets, the cue and response differ by the same offset within each pattern. Each response falls inside the action period. |
| Grading boundaries | A correct pad earns Perfect through 100 ms of error, Great through 190 ms and Good through 300 ms. The check covers both sides of each cutoff. |
| Night Dial | Four synthetic results exercise the four moods. At a fixed time, the same result gives the same order of six distinct stations. The selected station matches the test mood and its city is in the evening or early morning. |

These numbers describe generated test cases. They say nothing about audience size or actual device latency. The separate `npm test` command builds the Worker, validates its entry point and manifest, and runs the archive’s original rendered HTML metadata test.

## Where to look

| File | Responsibility |
| --- | --- |
| [app/page.tsx](../app/page.tsx) | Chart generation, input handling, scoring, profile recovery, Soundcheck and results. |
| [app/audio-engine.ts](../app/audio-engine.ts) | Game clock, sound scheduling, adaptive mix and control feedback. |
| [app/live-radio.ts](../app/live-radio.ts) | Station list, local time, ranking, media startup, timeouts and recovery. |
| [app/globals.css](../app/globals.css) | The portrait stage, control surfaces, radio studio and reduced motion styles. |
| [worker/index.ts](../worker/index.ts) | Request handling for the archived Vinext build. |

## Manual checks for a compatible device

1. **Cold start.** Finish Soundcheck once. Reload and verify the profile skips it. Check neutral tilt with the device held naturally.
2. **Recovery.** In Patch, tap before the window, miss one target, then rejoin the pattern. Check that the next target keeps its scheduled time.
3. **Results.** Complete a chart. Open Score / Rewards from Night Dial and return without losing the current station. Replay Daily Chart, then try After Hours and compare the two personal bests.
4. **Radio.** Scan quickly and pause on a preset. Confirm the previous feed remains until playback begins. Test blocked autoplay, loss of connectivity, manual retry and replay without audio leaking into the next run.
5. **Interruption.** Background the game, return, and check that motion sensors and timers stop when no longer needed. Check responsiveness during a longer listening session.

These are procedures for future verification. Browser checks cannot certify the physical wheel, sensor, speaker or push-to-talk button.

## Station and release notes

Verify permission, attribution, direct HTTPS playback, local time, gain and fallback behavior before adding or redistributing a station. Keep the stream in the listener’s browser. Recording, proxying, caching or rebroadcasting requires separate permission. The preset list implies no station endorsement.

The original [September import notes](https://github.com/gnosisgamaken/no-dead-air/blob/906fa0588fe6faba2d13e6a37b2898af5264e406/README.md) preserve the installation card procedure, platform setup and release checklist. The r1 installation steps are historical. The browser link is the current entry point.
