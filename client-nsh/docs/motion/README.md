# The moves, as frames

Each file here is one move, recorded from the app running on the Windows host and cut
to the move itself:

- `<move>.gif` — the move at one frame per 20 ms. A GIF counts time in hundredths of
  a second, so a 16.7 ms frame cannot be said and runs about a fifth slow.
- `<move>.png` — an APNG with the real frame times; a browser plays it at speed.
- `<move>.csv` — one row per frame: `t_ms`, `dist_start`, `dist_end`, `progress`
  (0 at the frame the move starts from, 1 at the frame it ends on), `luma`, and
  `bx,by,bw,bh`, the box of what changed since the frame before.

Record them again with:

```sh
scripts/motion-capture.sh              # every move
scripts/motion-capture.sh lightbox-open
```

`test/motion-capture.test.tsx` opens `FixtureMotion.tsx` at 1280 x 860 and makes the
move; `scripts/motion-grab` grabs the window's frames beside it (see below); the test
marks the moment on the same clock (`[motion] at=…`) and `scripts/motion_frames.py`
cuts from there. Raw frames go to the system's temp folder and are deleted.

`FixtureMotion.tsx` exists for this: the stub NAS answers a thumbnail with a fake
JPEG, which a real decoder rejects, so the test fixtures record as empty boxes. It
hands the tile service a real picture instead.

## What the frames showed

**The lightbox cut to black, then waited.** In the first recording, a press on a tile
changed the whole window in one frame — mean luminance 184 → 35.6, the grid gone —
and then the picture did not change for three frames (`progress` stayed at 0.1898 for
200, 217 and 233 ms) before the photo started to grow. The layer's black was opaque
on the frame it mounted, and the photo's own move began a frame or two later.

So the black now arrives as a dimming, not a cut: `SCRIM_FROM_OPACITY` (12 %) on the
frame the layer mounts, deepening over `MOTION.viewer` while the photo grows out of
its tile (`src/motion.ts`, `src/library.tsx`). The second recording of the same press:

| frame | t | luminance | what is on screen |
| --- | --- | --- | --- |
| 0–2 | 0–94 ms | 183.7 | the grid, unchanged |
| 3–4 | 141–188 ms | 165.6 | the grid, dimmed; the photo at its tile |
| 5 | 234 ms | 121.5 | dimming, photo growing |
| 6–8 | 281–377 ms | 113–120 | the photo at full size |

The cut is gone: the first frame with the lightbox shows the grid under it, and the
darkness and the growth now arrive together.

**The close had no backwards step.** Seven frames over 284 ms, `progress` 0 → 0.31 →
0.85 → 1.0; the photo goes back into its tile and the black goes with it. Nothing
repeated, nothing moved backwards.

**An album's grid arrived in two steps, not one.** Eight frames over 328 ms: three
frames still (`progress` 0, 0, 0 at 0–94 ms — the press and the row highlight), then
0.0155 at 141 ms, then 0.90 at 233 ms. The fade is `MOTION.enter` (160 ms,
`cubic-bezier(0.2, 0, 0, 1)`), whose first fifth covers half the distance; a 47 ms
sample cannot show it between two frames, so this one is a coarse reading, not a
proof of a stutter.

**A month jump is one frame.** Sixteen frames over 705 ms around the jump; the
picture is the month under the sticky bar on the frame after Return, with no
catch-up scrolling after it. That is the design (the bar and the year axis are read
from the scroll offset every frame, so an animated jump would have them announce a
dozen months), and this is what it looks like.

## What the frames cannot say

The Windows host presents a window only while it is drawing it. A window that
another window covers stops presenting: the grab then copies the last frame it had.
That is why `album-back` and `month-panel` have no recording here — the grab caught
the window before and after the move but not during it, and a still picture of the
move is worse than none. The same limit makes the sample rate uneven: the lightbox
close got 47 ms between frames, the scroll of the grid 25 frames over 400 ms, and the
first lightbox recording 16.7 ms between frames. Durations and the first and last
frame are exact; a 16 ms hitch cannot be judged from the coarse ones.

The honest test of this would be a host that draws offscreen at a fixed 60 frames a
second. Until then: `scripts/motion-capture.sh` on a machine with nothing else on
the screen gives the 60 fps readings.
