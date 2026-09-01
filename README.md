# NO DEAD AIR!

An R1-native rhythm broadcast game with a post-run **Night Dial**: finish a
chart, then use the wheel and PTT to tune a small editorial lineup of independent
live radio stations around the world.

## Game Map

- `app/page.tsx` owns the run timeline, scoring, R1/phone inputs, result flow,
  and Night Dial UI.
- `app/audio-engine.ts` owns the deterministic Web Audio score, control
  feedback, and local tuning/no-carrier sounds.
- `app/live-radio.ts` owns the curated station manifest, mood selection, and a
  separate `HTMLAudioElement` controller for live streams.

The live stream deliberately stays outside the Web Audio graph: many public
Icecast relays play in an HTML media element but are silenced when routed through
Web Audio without end-to-end CORS. The game primes one reusable media element
from the launch gesture, opens Night Dial immediately when the run ends, begins
the curated radio handoff automatically, and falls back to one explicit PTT/tap
when the host blocks autoplay. The score remains available from the radio rail.
The controller never claims `ON AIR` before the stream is actually playing,
keeps the old signal until a replacement is ready, limits acquisition to eight
seconds per relay, rotates through two distinct fallbacks, and releases all
media on replay/page exit.

## Night Dial Curation

Edit `RADIO_STATIONS` in `app/live-radio.ts`. A station is ready for the lineup
only when all of these are true:

- The station has approved the use, or the build is explicitly a private pilot.
- The URL is a direct HTTPS MP3/AAC stream tested on a physical R1—not an HLS
  playlist, web player page, or copied/proxied feed.
- `homepage`, `supportUrl`, city, country, IANA time zone, and editorial mood
  tags are accurate.
- The `gain` has been checked on the R1 speaker and does not jump louder than
  adjacent presets.
- The endpoint survives cold start, pause/resume, rapid wheel scans, and a
  Wi-Fi loss/reconnect test.

Do not record, proxy, cache, restream, or use a station logo without separate
permission. If metadata cannot be verified from a stable cross-origin API, the
UI must say `LIVE SIGNAL`, not claim a named DJ or show.

## Physical R1 Release Check

1. Cold-open the creation, finish one Daily Chart, and confirm Night Dial appears
   directly with no score-screen flash. Open `SCORE / REWARDS`, then return with
   PTT without pausing the hidden station.
2. Confirm radio acquisition begins automatically and `ON AIR` appears only
   after music is audible. If the host blocks autoplay, confirm the single PTT
   fallback starts it immediately.
3. Spin through all presets quickly, stop on one, then press PTT before the scan
   debounce ends. It must acquire once—never restart or jump back.
4. Pause/resume, start another run, background/return, and test Wi-Fi off/on.
   No prior station may leak over gameplay.
5. Leave the result player open for ten minutes and verify the animated Night
   Crew stays subtle, the accelerometer is stopped, the device stays responsive,
   and a stalled station reaches a usable `NO CARRIER · PTT TO RETRY` state.
6. In PATCH, RIFF, and LIVE DROP, confirm the demonstrated rhythm is replayed
   exactly, the neutral frame closes on every strike beat, early taps do not
   consume a step, and expired beats resynchronize the remaining pattern.

## R1 Installation Card

The favicon, Apple icon, social card, and Rabbit installation QR all use the
same canonical companion asset:

`https://no-dead-air.demarche.chatgpt.site/assets/squelch-companion-v1.png`

Rabbit’s QR payload stores `iconUrl` inside the QR JSON; changing the webpage
favicon does not update an existing QR. After changing the companion asset or
its URL, redeploy first, regenerate the 1200×1200 installation QR, decode it,
and verify that the decoded JSON matches the intended payload byte for byte.

## Platform Base

A clean full-stack starter running on
[vinext](https://github.com/cloudflare/vinext), with optional Cloudflare D1 and
Drizzle support.

## Prerequisites

- Node.js `>=22.13.0`
- Linux with `flock`, `curl`, and GNU `timeout`

## Sites Lifecycle

The Sites lifecycle CLI runs the locked dependency install before returning this checkout. Edit the source under `app/`, then checkpoint when a coherent milestone is ready to inspect or share. The remote Sites builder runs `npm run build` against the pushed commit. Do not repeat install or build as a normal pre-checkpoint step.

This starter does not use `wrangler.jsonc`.

`install:ci` is intentionally a single, non-retrying `npm ci`. It refuses a concurrent install for the same project, consumes a matching image-seeded npm cache with `--prefer-offline` while retaining registry fallback for a missing cache object, otherwise downloads and verifies the complete vinext tarball recorded in `package-lock.json`, limits npm to one socket, and terminates a stalled install. `build` applies a short timeout and then validates the Sites artifact. These helpers target Linux and use GNU `timeout`; they are not native macOS scripts.

Scripts that need writable project-scoped home, npm, XDG, and temporary paths use `scripts/sites-env.sh`. The `dev` and `start` scripts honor the caller's runtime environment and keep Wrangler logs inside the checkout. The generated `.sites-runtime/` directory is disposable and ignored by Git.

## Included Shape

- edit site code under `app/`
- `app/chatgpt-auth.ts` provides optional dispatch-owned ChatGPT sign-in helpers
- `.openai/hosting.json` declares optional Sites D1 and R2 bindings
- `vite.config.ts` simulates declared bindings for local development
- `db/index.ts` reads the D1 binding from the Cloudflare Worker environment
- `db/schema.ts` starts intentionally empty
- `examples/d1/` contains an optional D1 example surface
- `drizzle.config.ts` supports local migration generation when needed

## Workspace Auth Headers

OpenAI workspace sites can read the current user's email from
`oai-authenticated-user-email`.

SIWC-authenticated workspace sites may also receive
`oai-authenticated-user-full-name` when the user's SIWC profile has a non-empty
`name` claim. The full-name value is percent-encoded UTF-8 and is accompanied by
`oai-authenticated-user-full-name-encoding: percent-encoded-utf-8`.

Treat the full name as optional and fall back to email when it is absent:

```tsx
import { headers } from "next/headers";

export default async function Home() {
  const requestHeaders = await headers();
  const email = requestHeaders.get("oai-authenticated-user-email");
  const encodedFullName = requestHeaders.get("oai-authenticated-user-full-name");
  const fullName =
    encodedFullName &&
    requestHeaders.get("oai-authenticated-user-full-name-encoding") ===
      "percent-encoded-utf-8"
      ? decodeURIComponent(encodedFullName)
      : null;

  const displayName = fullName ?? email;
  // ...
}
```

## Optional Dispatch-Owned ChatGPT Sign-In

Import the ready-to-use helpers from `app/chatgpt-auth.ts` when the site needs
optional or required ChatGPT sign-in:

- Use `getChatGPTUser()` for optional signed-in UI.
- Use `requireChatGPTUser(returnTo)` for server-rendered pages that should send
  anonymous visitors through Sign in with ChatGPT.
- Use `chatGPTSignInPath(returnTo)` and `chatGPTSignOutPath(returnTo)` for
  browser links or actions.
- Pass a same-origin relative `returnTo` path for the destination after sign-in
  or sign-out. The helper validates and safely encodes it.
- Mark protected pages with `export const dynamic = "force-dynamic"` because
  they depend on per-request identity headers.

Dispatch owns `/signin-with-chatgpt`, `/signout-with-chatgpt`, `/callback`, the
OAuth cookies, and identity header injection. Do not implement app routes for
those reserved paths. Routes that do not import and call the helper remain
anonymous-compatible.

SIWC establishes identity only; it does not prove workspace membership. Use the
Sites hosting platform's access policy controls for workspace-wide restrictions,
or enforce explicit server-side membership or allowlist checks.

Use SIWC for account pages, user-specific dashboards, saved records, and write
actions tied to the current ChatGPT user. Leave public content anonymous.

## Diagnostic Commands

- `npm run install:ci`: perform the one bounded lockfile install
- `npm run dev`: start the Vite/Vinext development server
- `npm run build`: build and validate the deployable Sites artifact
- `npm run start`: start the built Vinext application
- `npm test`: build, validate, and verify the rendered development-preview metadata
- `npm run validate:artifact`: recheck an existing artifact's manifest and ESM `default.fetch` export
- `npm run db:generate`: generate Drizzle migrations after schema changes

Use build and validation commands for targeted diagnosis after a remote failure, not as part of the normal checkpoint path.

The timeout defaults can be overridden for a controlled canary with `SITES_INSTALL_TIMEOUT`, `SITES_INSTALL_KILL_AFTER`, `SITES_BUILD_TIMEOUT`, and `SITES_BUILD_KILL_AFTER`. A timeout fails the command; the helpers never retry an unchanged install or build.

## Learn More

- [vinext Documentation](https://github.com/cloudflare/vinext)
- [Drizzle D1 Guide](https://orm.drizzle.team/docs/get-started/d1-new)
