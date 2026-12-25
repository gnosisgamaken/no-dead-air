# NO DEAD AIR!

<img align="right" src="public/assets/key-art.webp" width="190" alt="Nix and Squelch at the pirate radio desk">

**A one-minute rhythm game that turns into a live radio.**

I built NO DEAD AIR! around four controls on the rabbit r1. Turn the wheel to find a frequency. Tap the pads to patch the signal. Tilt the device to ride the level. Hold the side button and release on cue.

Get a round right and another layer joins the mix. Miss and you hear static. Either way, the broadcast keeps going.

After the final round, the wheel you used to tune a fictional station scans six real ones.

[**Play in your browser**](https://no-dead-air.demarche.chatgpt.site) · [Read the build story](docs/retrospective.md) · [Run the project](docs/development.md)

**Pedro Costa** · Product and game design, creative direction and development with Codex · [@gnosisgamaken](https://x.com/gnosisgamaken)

<br clear="right">

> **r1 support** · On December 25, 2026, we announced rabbit’s decision to end support for this creation in the new r1 update. Choose **Continue** to reach the browser game. The **r1 update** button brings the message back.

## Try a broadcast

Select **Daily Chart**. The first run starts with a four-step Soundcheck. The game uses a 240 × 282 pixel stage, so each lesson asks for one gesture and shows the result immediately.

| On the desk | On the r1 | In a browser |
| --- | --- | --- |
| Tune the frequency | Turn the wheel | Scroll or press ↑ / ↓ |
| Repeat a pattern | Tap the pads as the frame closes | Click or tap the pads |
| Hold the level | Tilt left or right | Press A / D or ← / → |
| Transmit | Hold and release push-to-talk | Hold and release Space |

The **Daily Chart** stays the same for everyone on a given UTC day. **After Hours** changes the order and patterns while keeping a separate personal best. **Live Drop** always comes last and asks you to use all four controls in sequence.

![Daily Chart timeline with eight rounds, 88 beats of action and 24 beats of feedback](docs/images/daily-chart.svg)

## Three decisions that shaped the game

- **Give a mistake a short life.** Tap 350 ms early and you can still hit the intended pad. Miss it entirely and the next target stays on time. [Pad logic](app/page.tsx#L2313)
- **Leave time to read the result.** We increased the tempo from 100 to 112 BPM and made the run longer. Three beats after each round give the player about 1.6 seconds to see what happened. [Chart generator](app/page.tsx#L345)
- **Let the player stay on air.** Night Dial uses the score, longest chain, signal rarity and each station’s local time to order the presets. It keeps the old feed playing until the next one starts. [Station selection](app/live-radio.ts#L178) · [Playback handoff](app/live-radio.ts#L416)

## What you can inspect

This repository preserves the August game source [imported on September 1](https://github.com/gnosisgamaken/no-dead-air/commit/906fa0588fe6faba2d13e6a37b2898af5264e406). The [14-version retrospective](docs/retrospective.md#all-14-versions) also covers the later private analytics work and the farewell in the hosted game.

The [offline checks](docs/verify.mjs) exercise **1,825 simulated charts** across all 365 dates in 2026. They check the one-minute format, feedback timing and 16,425 pad targets. You can [reproduce the checks](docs/development.md#reproduce-the-case-study) without a device or a radio connection.

**Built with** React, TypeScript, Web Audio, HTML media elements, Vinext and Cloudflare Workers.
