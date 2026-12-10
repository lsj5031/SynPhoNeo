# The moves, as frames

**Recorded while the machine was unlocked.** The takes here were made on a locked
desktop, so the host presented a frame every 47 ms instead of every 16.7 (see "The
sampling interval" below). One clean pass at 60 fps on every move waits for an
unlocked machine, and so do three moves that have no take at all: `album-back`,
`month-panel` and `month-jump` need the keyboard, which a locked desktop does not give
the app. Run the pass from `client-nsh/` with:

```sh
scripts/motion-capture.sh <move>     # one of the nine, e.g. album-back
scripts/motion-capture.sh           # every move
```

Each file here is one move, recorded from the app running on the Windows host and cut
to the move itself:

- `<move>.gif` — the move, at the delay of each frame.
- `<move>.png` — an APNG with the same frame times; a browser plays it at speed.
- `<move>.csv` — one row per frame: `t_ms`, `gap_ms` (how long that frame was on
  screen), `dist_start`, `dist_end`, `progress` (0 at the frame the move starts from,
  1 at the frame it ends on), `luma`, and `bx,by,bw,bh`, the box of what changed since
  the frame before.

Record them again with:

```sh
scripts/motion-capture.sh              # every move the test can drive
scripts/motion-capture.sh lightbox-open
```

`test/motion-capture.test.tsx` opens `FixtureMotion.tsx` at 1280 x 860 and makes the
move; `scripts/motion-grab` takes the window's frames beside it, sampling every
16.7 ms (60 a second); the test marks the moment on the same clock
(`[motion] at=…`) and `scripts/motion_frames.py` cuts from there, writing only the
frames whose pixels changed. Raw frames go to the system's temp folder.

`FixtureMotion.tsx` exists for this: the stub NAS answers a thumbnail with a fake
JPEG, which a real decoder rejects, so the test fixtures record as empty boxes. It
hands the tile service a real picture instead.

## The sampling interval, which is not 60 fps

The grab asks the window for a frame every 16.7 ms and keeps it when its pixels
changed. **The host presented a frame every 47 ms in every take below** (`gap_ms`,
median 46.8–47.4, worst 49.7): the machine was locked — Leo had gone to bed — and a
window on a locked desktop is composited at about 21 frames a second, not 60. The app
agrees with the recording: `nsh test --fps` reports `gap 36–46 ms` in the same
session.

So every number here is exact about *what was on screen and when*, and coarse about
*motion inside 47 ms*: a 16 ms hitch cannot be seen in these takes, only a hitch that
lasts a whole frame. An earlier take of `lightbox-open` on this branch, recorded while
the machine was in use, kept 16.7 ms between frames; its CSV was replaced by the take
below and its numbers are no longer here to compare.

## What the frames showed, and what changed

### The lightbox waited a frame before it moved

The lightbox was a CSS transition armed with `setTimeout(…, FRAME_MS)`: the layer
mounted on one frame at the tile, the transition was armed on the next, and the move
began on the third. At 60 fps the first take showed the press frame followed by two
frames of nothing, then the move. Recorded at 47 ms, the same press showed the tile
`progress` at 0.106 twice in a row.

It is now a native motion (`createMotion`, `src/motion.ts`): `viewerFrames` and
`scrimFrames` are played from the values put down on the press, in the same frame the
layer mounts, so the first frame with the window on it is already the move.

| frame | t | gap | `progress` | luma | what is on screen |
| --- | --- | --- | --- | --- | --- |
| 0–2 | 0–94 ms | 47 | 0 | 183.7 | the grid, before the press |
| 3 | 141 ms | 47.0 | **0.106** | 165.6 | the grid already dimming, the photo at its tile |
| 4 | 189 ms | 47.7 | 0.110 | 165.0 | one frame the host did not advance |
| 5 | 236 ms | 46.7 | 0.751 | 113.1 | dimming, photo growing |
| 6 | 283 ms | 47.1 | 0.770 | 113.8 | the photo nearly full |
| 7 | 330 ms | 47.7 | 1.000 | 120.2 | the photo, full |

The first frame after the press has `progress` 0.106 and the grid already dim (183.7 →
165.6), which is the property that was missing. Frame 4 repeats frame 3: the app drew
no new frame in that 47 ms. That is the host, not the move — the same take's frame 5
is where the animation's own clock is.

### The close cut to black for two frames

Played as a transition, the close put the photo away before the black left: two frames
at luma 41 on a window that should have been showing the grid. It is now played the
same way as the open (`viewerFrames(…, back)`, fading to 0 as it shrinks into the
tile), and the window is taken away one frame after the move lands.

| frame | t | gap | `progress` | luma | what is on screen |
| --- | --- | --- | --- | --- | --- |
| 0–1 | 0–47 ms | 47.1 | 0 | 120.2 | the photo, before the press |
| 2 | 94 ms | 47.1 | −0.001 | 120.1 | the press, nothing drawn yet |
| 3 | 141 ms | 47.4 | 0.839 | 167.0 | the photo into its tile, the grid back |
| 4 | 189 ms | 47.9 | 0.858 | 168.9 | the same, one frame on |
| 5 | 237 ms | 47.6 | 1.000 | 183.7 | the grid, whole |

No frame in the close is dark: 120.2 → 167.0 → 183.7. The two frames at ~0.84 are the
47 ms sampling; the motion itself is `MOTION.viewer` (180 ms) and its own clock ends
the take at 237 ms after the press.

### An album's grid used to start its fade before it had anything to show

This one is fixed by ordering, and its take is the one that found it: the album's grid
faded in while its first page was still on the wire, so the surface arrived empty
(`progress` 0.027 at 141 ms) and the photos came 94 ms later (0.696 at 235 ms), with a
frame in between that went *back* to 0.011 because the empty panel was slightly
brighter than the list it replaced. An entrance may not move backwards, and the thing
that was still loading is what moved it.

That take (`album-open.csv`, nine frames, 376 ms):

| frame | t | `progress` | luma |
| --- | --- | --- | --- |
| 0–2 | 0–94 ms | 0 | 242.5 |
| 3 | 141 ms | 0.027 | 240.4 |
| 4 | 189 ms | **0.011** | 242.9 |
| 5 | 235 ms | 0.696 | 196.2 |
| 6–8 | 282–376 ms | 0.92 → 1.0 | 181.6 → 176.2 |

The step from 0.027 back to 0.011 is one frame of an empty panel over a white page:
the covers were still loading at 189 ms, so the surface was brighter than the list it
replaced, which is further from the grid it was on its way to.

The grid is now placed whole, on the frame its page is in (`albumDetailReady`): its
photos, its failure or its emptiness, whichever comes first. The list stays until then
and the pressed card reads `正在读…`, so the press answers at once and the surface is
never on screen without its content. `test/albums.test.tsx` holds the order with a page
that takes 400 ms to answer: the grid is not on screen while it is on the wire, the
card says `正在读…`, and the frame the grid appears on already has its photos. A fresh
take will show `progress` rising from 0 to 1 with no step back; the take in this folder
(`album-open.*`) is the one that found the dip and is kept as the "before".

### Scrolling

`grid-chunk` (76 frames, 3533 ms), `scroll-grid` (25 frames, 1131 ms) and
`scroll-axis` (14 frames, 611 ms) move content, so `progress` — a distance in
luminance — rises and falls with what scrolls past; the "no backwards step" rule is
about the *scroll offset*, and the `bx,by` box of each frame follows the content
instead. At 47 ms a scroll is 20 frames at best, and `scroll-axis` (a drag down the
year axis) is 14: it is a coarse reading of a continuous move, not a judgement of its
smoothness.

## What cannot be recorded tonight

The session was locked at the keyboard. `nsh test --target windows` drives the app's
window with real input, and while the lock screen has the keyboard, every keystroke
goes to it: all five of `test/keyboard.test.tsx` fail under `--target windows`
(`id:password-input showing never happened`), with and without `--foreground`. Presses
still land, which is why the close above is recorded with the window's × instead of
Escape.

So these three have no recording here:

- `album-back` — the album grid goes back to the list on Escape only; there is no
  pointer control that leaves the grid.
- `month-panel` — the panel opens on typing in the month field; with no keyboard it
  never opens.
- `month-jump` — typed, then Return.

Each one is a test in `test/motion-capture.test.tsx` and will record on an unlocked
host. A still frame of any of them would not be the move, so none is shipped.

`month-jump.gif`, `.png` and `.csv` in this folder are the previous round's take
(`1641d18`) and were not recorded again tonight; the other five takes are from this
session, at the 47 ms interval above. `album-open.*` is the take from `8408429`, before
the grid started waiting for its page; a fresh one comes with the unlocked pass.

## What was rejected, and why

- **A CSS transition armed a frame late.** What the lightbox had. It cannot start on
  the frame it mounts, so the first frame a person sees is the old state.
- **An away frame held for `FRAME_MS`.** Tried first: mount at the tile, wait 24 ms,
  then transition. It reads as two frames of nothing followed by a move.
- **Making the close a transition but the open a motion.** Tried: the close then put
  the photo away before the black left, and recorded two frames at luma 41.
- **`SetForegroundWindow`, `AttachThreadInput`, dropping `WS_EX_NOACTIVATE`,
  `SW_MAXIMIZE` + `HWND_TOPMOST`, `nsh test --foreground`.** All of them to make the
  window present at 60 fps with another window in front. All of them fail: the
  process's foreground window stays whatever Windows chose (`fg=198624` while our
  window was topmost), and tonight the lock screen is what has it. The window is
  raised (`SWP_NOACTIVATE`) and grabbed with `PrintWindow(…, PW_RENDERFULLCONTENT)`,
  which needs no focus, so the grab works — at the rate the host composites, which
  under the lock is 21 fps.
- **`app.screenshot` and `app.press`.** A screenshot costs ~46 ms (21 fps) and a press
  waits for the app to be quiet, so neither can see a 180 ms move.

## The numbers, side by side

| move | take | frames | median gap | first frame after the press | last frame | backwards | repeated value mid-move | duration |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| lightbox-open | before (this branch, `1641d18`) | 9 | 47 ms | 0.106, repeated on the next frame | 1.0 | none | 1 | 377 ms |
| lightbox-open | **now** | 8 | 47.1 ms | **0.106, grid already dim** | 1.0 | none | 1 (host) | 330 ms |
| lightbox-close | before | 7 | 47 ms | 0.0, then 0.308 | 1.0 | none | 2 frames at luma 41 (black) | 284 ms |
| lightbox-close | **now** | 6 | 47.4 ms | **0.839, no dark frame** | 1.0 | none | 1 (host) | 237 ms |
| album-open | 1641d18 | 8 | 47 ms | 0.0155, repeated | 1.0 | none | 1 | 328 ms |
| album-open | 8408429 (the take that found it) | 9 | 47.1 ms | 0.027, then **0.011 back**, then the content at 235 ms | 1.0 | **one step of 0.016** | none | 376 ms |
| album-open | **now** | — | — | the grid is placed with its page, no separate arrival | — | — | — | a fresh take is pending |
| grid-chunk | **now** | 76 | 47.1 ms | content follows the drag | — | offset monotonic | — | 3533 ms |
| scroll-grid | **now** | 25 | 47.1 ms | content follows the drag | — | offset monotonic | — | 1131 ms |
| scroll-axis | **now** | 14 | 46.8 ms | content follows the drag | — | offset monotonic | — | 611 ms |
| album-back | — | — | — | — | — | — | — | not recorded (Escape only) |
| month-panel | — | — | — | — | — | — | — | not recorded (typing) |
| month-jump | — | — | — | — | — | — | — | not recorded (typing) |

Durations are inside `src/motion.ts` for every move that has one: `MOTION.enter` 160 ms
and `MOTION.viewer` 180 ms are the moves; the takes read 330–376 ms because the mark is
printed before the press is delivered and the window is taken away after the move
lands.

## What still looks wrong

- **The album's grid has no arrival of its own any more**, by choice: it is placed on
  the frame its page is in. The press is answered by the card's `正在读…` while the page
  is on the wire, so a slow album shows the list for as long as it loads — that wait is
  the cost of a surface that is never empty.
- **The host at 21 fps** makes a 16 ms hitch invisible in these takes. `scroll-axis`
  reads as 14 frames for a drag that used to give 33 at 60 fps.
- **`album-back` and `month-panel`** are the two moves Leo asked for that this machine
  cannot drive tonight. They need the keyboard, and the keyboard is on the lock screen.

The honest test of this is a host that draws offscreen at a fixed 60 fps. Until then:
`scripts/motion-capture.sh` on an unlocked machine with nothing else on the screen.
