[NO DEAD AIR!](../README.md) / [Play the browser game](https://no-dead-air.demarche.chatgpt.site)

# Why we gave a rhythm game a radio

The original design brief ended with **Rebroadcast**. We wanted to know whether someone would play again without being asked. By August, we had a second question. What if the player liked the station enough to leave it on?

That changed what happened at the end of the game. The score was still there, but now the wheel had another job. It could tune a live station.

| July · First playable version | August · Daily Chart |
| --- | --- |
| [![Early title screen with Play Transmission](images/first-transmission.jpg)](images/first-transmission.jpg) | [![Revised title screen with Daily Chart](images/daily-chart.jpg)](images/daily-chart.jpg) |
| One short transmission, seeded from the local date. | A shared UTC challenge, with a separate remix mode after a run. |

## Starting with the hardware

The r1 gave us a wheel, a touchscreen, an accelerometer and a push-to-talk button. A radio studio gave each of them an obvious job. Fitting the studio into **240 × 282 pixels** forced us to decide what the player needed to see at each moment.

We put one control on screen at a time in [Soundcheck](../app/page.tsx#L3305). Turning the wheel advances the lesson. Tapping a pad begins tilt calibration. Holding and releasing the side button completes the sequence. A saved profile lets returning players go straight to the chart.

Two details made those gestures fairer.

- **Neutral depends on the player’s grip.** Calibration waits for at least eight samples spanning 220 ms. If they vary too much, it starts again. The median becomes the player’s neutral position. A small dead zone filters hand tremor. [Tilt handling](../app/page.tsx#L1364)
- **The side button reports a long press.** By the time the native event arrives, the player has already held the button. We accept that hold and grade the release. A keyboard or touchscreen reports the initial press directly, so we can also measure the hold duration. [Hold scoring](../app/page.tsx#L500) · [Release scoring](../app/page.tsx#L2504)

The same controls work with a mouse and keyboard. That made it possible to review the design in a browser during development. It also left a playable route when r1 support changed.

## Making a faster game feel less rushed

Our first playbook called for eight rounds of eight beats at 100 BPM. That is **38.4 seconds** of play, excluding the count-in. A difficult round could end just as the player started to understand the feedback.

We moved to 112 BPM, gave harder tasks more time, and reserved three beats at the end of every round for the verdict. The chart grew to **60 seconds**, plus a four-beat count-in of about 2.14 seconds.

![A proportional timeline of the eight rounds, with a three-beat verdict after each](images/daily-chart.svg)

| Daily sequence | Action beats | What the player learns |
| --- | ---: | --- |
| Tune, Patch, Level | 3 × 8 | Land on a frequency, repeat a pattern and steady a moving level. |
| Transmit, Dead Zone, Storm, Riff | 4 × 12 | Time a release, reverse the dial, track a harder target and repeat a longer pattern. |
| Live Drop | 16 | Switch between the wheel, pads, tilt and push-to-talk in one continuous round. |
| Feedback after each round | 8 × 3 | Read the result before the next task begins. |

The most revealing bug was in **Riff**. The first version demonstrated a pattern with different gaps from the ones it asked the player to reproduce. A player could copy the demonstration faithfully and still lose points. We changed the generator to move the entire pattern forward by a fixed interval. Every gap now survives the move.

We also changed what happens when someone gets ahead of the game. A tap 350 ms early leaves the target open. A correct tap 90 ms early earns **Perfect**. If the player misses the window completely, only the expired target is lost. The rest of the sequence stays in place. [Pattern generation](../app/page.tsx#L368) · [Miss recovery](../app/page.tsx#L2313)

The [audio clock](../app/page.tsx#L1301) drives both the scheduled sound and the scoring calculation. We account for reported output latency and the age of an input event before deciding how close it was. A slow screen redraw should have as little influence as possible on a good hit.

## Giving people a reason to try again

A good round adds to the mix and extends the chain. A poor round breaks the chain, but the music carries on. Eight rounds can earn 9,000 points. The longest chain adds up to 1,000 more. An S rank starts at 9,400.

On the result screen, **Next Fix** comes from the lowest-scoring round. A player can see that they hit two of three pads, or released push-to-talk late, then try the same challenge again. Personal bests, carrots, streaks and a seven-day passport give longer-term progress a place on the small screen. [Scoring](../app/page.tsx#L1652) · [Rewards and next fix](../app/page.tsx#L1771)

We separated two reasons to replay. Daily Chart holds the challenge steady for a UTC day. After Hours rotates through four variations and shuffles rounds within difficulty groups. The finale stays put. Each mode keeps its own best score, and only a qualifying daily run advances the streak.

## Keeping the station alive after the score

<p align="center">
  <img src="../public/assets/host-signal-portrait-v1.webp" width="146" alt="Nix, the rabbit DJ">
  <img src="../public/assets/squelch-studio-v1.png" height="146" alt="Squelch, the radio companion">
  <img src="../public/assets/patch-studio-v1.png" height="146" alt="Patch, Squelch’s studio partner">
</p>

Nix hosts the broadcast. Squelch teaches Soundcheck. Patch joins Squelch in the Night Dial studio. The studio lights and the crew’s movements tell the listener when a station goes live.

**Night Dial** scores six presets. A score of 8,500 on a common signal puts the run in the high-energy group. A pirate signal at the same score selects the more eclectic group. A station gets a further boost if it is evening or early morning in its city. The listener can still turn the wheel and choose any preset.

Getting that transition right required two audio paths. Web Audio runs the game. A separate HTML media element plays the broadcaster’s feed directly. Some streams that work in a media element can fall silent when routed through the game’s audio graph because of cross-origin restrictions.

The important design rule was simple. **Show ON AIR only when the browser confirms playback.** When switching stations, keep the current feed until the next one plays. Allow eight seconds per attempt, try up to two alternatives, and offer a manual retry if none connect. A browser that blocks autoplay gets a prompt for one tap. [Ranking](../app/live-radio.ts#L187) · [Controller](../app/live-radio.ts#L416)

The August launch copy asked people to share both their score and the station they landed on. The installation card used a QR code containing the creation’s title, URL, icon and theme. Switching the icon to a transparent Squelch meant generating a new code because the earlier one already contained its own icon URL.

## What we could measure

In September we added private reporting to the hosted build. We wanted to know how often people started a run, completed it or tried After Hours. The client queues events in memory and defers ordinary uploads during play. A Worker checks incoming events and uses Cloudflare D1 to count each event ID once. Weekly reports use daily totals. The retention policy keeps detailed events for 90 days and daily totals for 12 months, with cleanup on ingestion or maintenance.

The design sets limits on what we can conclude. A reload starts a new session. An emulator can expose the same r1 interface as a physical device. Time in the foreground includes menus and radio listening. The daily totals alone cannot tell us how many people pressed replay immediately after their first run.

That last question is the one I would measure directly in a future version. I would count a second start within the same session and time it from the previous result, while keeping listening time separate. It would help distinguish a player who wanted another attempt from someone who stayed for the radio.

## Signing off

On December 25, 2026, we published a notice explaining that rabbit had decided to end support for this creation in the new r1 update. We thanked players and kept **Continue** in reach. The browser remembers dismissal when local storage is available. The title screen can reopen the note.

[![December 25 notice with Squelch, the creator’s handle and Continue](images/signing-off.jpg)](images/signing-off.jpg)

The date above records our announcement. The game archive does not establish a firmware rollout date. The last browser check covered the notice, dismissal, reload and reopening. Physical r1 behavior on the new firmware remains unverified.

## All 14 versions

The version numbers below follow the saved hosted builds. [GitHub’s September 1 source import](https://github.com/gnosisgamaken/no-dead-air/commit/906fa0588fe6faba2d13e6a37b2898af5264e406) matches version 12. Versions 13 and 14 describe later work on the hosted game.

| Version | Date in 2026 | Change |
| ---: | --- | --- |
| 1 | Jul 27 | Built the first playable daily broadcast with eight rounds and four controls. |
| 2 | Aug 7 | Reworked Soundcheck and the small-screen layout. |
| 3 | Aug 7 | Moved the adaptive soundtrack into its own engine and raised the tempo to 112 BPM. |
| 4 | Aug 7 | Switched to UTC challenges, adjusted input timing and hardened profile recovery. |
| 5 | Aug 7 | Rebuilt tilt calibration and added fallbacks for missing or delayed readings. |
| 6 | Aug 7 | Added verdict time, revised push-to-talk and separated Daily Chart from After Hours. |
| 7 | Aug 8 | Introduced Night Dial and six station presets. |
| 8 | Aug 8 | Refined the r1 layout and made Squelch the installation icon. |
| 9 | Aug 8 | Corrected the icon’s transparent background. |
| 10 | Aug 8 | Added automatic radio handoff and introduced Patch to the Night Crew. |
| 11 | Aug 8 | Matched pad responses to the demonstrated rhythm and rebuilt the radio studio. |
| 12 | Aug 12 | Refined the results layout and revealed the host portrait. |
| 13 | Sep 20 | Added private event collection, retention rules and weekly reporting. |
| 14 | Dec 25 | Published the farewell, creator link and a way back to the game. |

The three screenshots are from saved versions 1, 12 and 14. The character art comes from the [game assets](../public/assets). [Run the offline checks](development.md#reproduce-the-case-study) to inspect the timing claims.

[Back to the project](../README.md) · [Pedro Costa on X](https://x.com/gnosisgamaken)
