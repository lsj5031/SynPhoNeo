# README screenshots

The pictures in the top-level README, taken by the app itself on the real
library: the native Windows client, signed in as `SynPhoNeo`, at 962 x 670 points
(1924 x 1340 pixels).

| file | what it shows | taken by |
| --- | --- | --- |
| `timeline-months.png` | the timeline, one month under its header, the year rail on the right | `scripts/visual.sh` |
| `album-months.png` | an album grouped by month, the header under the toolbar | `scripts/visual.sh` |
| `album-jump-landed.png` | the month jump, landed in an album | `scripts/visual.sh` |
| `album-lightbox.png` | one photo in the lightbox | `scripts/visual.sh` |
| `photo-details.png` | the details line under a photo | `scripts/visual.sh` |
| `loading-albums.png` | the album list while it is read | by hand |
| `loading-timeline.png` | the timeline while its first page is read | by hand |

## Regenerate them

```sh
client-nsh/scripts/visual.sh
```

It starts a development window on the real data directory (`nsh run --target
windows`), waits until it is up, and drives it with `nsh test --attach`, one file
per flow in `client-nsh/test/.visual/`. The window must be signed in as
`SynPhoNeo` on the NAS: if it is not, the run says so and stops, and the pictures
already here stay as they were. A failed flow puts the previous pictures back, so
this folder never holds half a set.

One flow on its own:

```sh
client-nsh/scripts/visual.sh lightbox
```

The two loading pictures are still taken by hand, with a screen grab at 60 fps.
Their lines last a few dozen milliseconds on this NAS, and every `nsh test` step
waits for the app to be quiet — the request included — so a test screenshot
arrives after the line is gone.

## Motion

A transition, frame by frame, on the held clock:

```sh
client-nsh/scripts/visual-motion.sh lightbox-open   # or album-open, month-jump
```

It writes `docs/motion/<move>/frame-000.png` ... (30 frames, 16 ms apart) and
makes `docs/motion/<move>.mp4` when `ffmpeg` is on `PATH`; without it, the frames
are there and no video is made.

The frames come from the fixture window, because only a test-opened window has a
clock the test can hold. They show the move's end: the step that starts a move
(`press`, `type`, `submit`) waits for the app to be quiet, and the screenshot
settles what is left, so the transition itself is over before the first frame.
The old screen grab (`scripts/motion-capture.sh`, removed) was the only way to
see the frames of a move; the stills above do not need it.
