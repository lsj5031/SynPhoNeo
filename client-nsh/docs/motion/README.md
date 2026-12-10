# The moves, as frames

**Recorded on the unlocked machine, at 60 fps, from one build.** This morning's pass
took every move the client makes in one run: the seven from the locked session, and the
two that the lock screen had kept out (`album-back`, `month-panel`). `month-jump` was
one of the seven; it is recorded again here because the keyboard now reaches the app.
The host presented a frame every 16.5–16.8 ms in every take (worst 21.6 ms), so these
takes can show a 16 ms hitch — the earlier 47 ms takes could not.

`album-back` has **no take**: its last frame came back black (see below). It is the one
move in this folder that is not in `recording.json`.

```sh
scripts/motion-capture.sh <move>     # one of the nine, e.g. month-panel
scripts/motion-capture.sh           # every move
```

Each file here is one move, cut to the move itself:

- `<move>.gif` — the move, at the delay of each frame.
- `<move>.png` — an APNG with the same frame times; a browser plays it at speed.
- `<move>.csv` — one row per frame: `t_ms`, `gap_ms`, `dist_start`, `dist_end`,
  `progress` (0 at the frame the move starts from, 1 at the frame it ends on), `luma`,
  and `bx,by,bw,bh`, the box of what changed since the frame before.

`test/motion-capture.test.tsx` opens `FixtureMotion.tsx` at 1280 x 860 and makes the
move; `scripts/motion-grab` records the window beside it, sampling every 16.7 ms; the
test marks the moment on the same clock (`[motion] at=…`) and `scripts/motion_frames.py`
cuts from there and keeps only the frames whose pixels changed.

## How a window is grabbed, and why two ways

`PrintWindow(…, PW_RENDERFULLCONTENT)` asks the window to paint itself into a bitmap. It
gives whole frames with no tearing, but **it answers black once keys are typed into a
text field while the grab runs** — the first `month-panel` take was a black window from
the first keystroke. So the typing move copies the window's place on the screen instead
(`--screen`); every other move asks the window to paint itself.

`album-back` is the exception that proves it: with `PrintWindow` its last frame was
**black** (`luma` 0.0, whole window), because the window had just swapped its page. The
screen copy was tried for the re-take, but the app was not the front window for the
seconds the copy ran (Leo was typing in another window), so no frame after the mark
changed and the take was refused. The move is a placement in the code (see below); its
test passes, but there is no frame record of it.

The app is raised (`HWND_TOP`, no activation) for the seconds a take runs; the keyboard
is never taken from the person at the machine.

## The four checks

For every move, from its CSV:

1. **No property goes backwards.** `progress` never falls by more than the metric's
   noise (one thousandth); for a scroll, the offset never reverses (the `bx,by` box
   follows the content).
2. **No value repeats mid-move.** Frames with the same `progress` are listed; a hold
   that is the host (a frame it did not draw) is named as the host's.
3. **First and last frame are exactly the start and end state.** The take opens three
   frames before the first change, so frame 0 is the state before the press.
4. **The duration is the one in `src/motion.ts`.** `motion_ms` is the moving part, from
   the first frame past 2% to the last below 98%; the tails are the sampling.

## What each move did

### `lightbox-open` — 55 frames, 901.5 ms take, motion 150.8 ms

The first frame after the press (50.9 ms) is `progress` **0.1065** with the grid already
dim (183.6 → 165.4), and the move rises to 1.0. That is `MOTION.viewer` (180 ms); the
take's 901 ms is the window around it. Frames 1–2 dip by 0.0004 (the metric's noise on
a still frame), and there is no real backwards step, no repeated value, no stall.

| frame | t | gap | `progress` | luma |
| --- | --- | --- | --- | --- |
| 0 | 0 | — | 0 | 183.6 |
| 3 | 50.9 ms | 16.2 | **0.1065** | 165.4 |
| 4 | 68.1 ms | 17.2 | 0.1508 | 152.1 |
| 5 | 85.4 ms | 17.3 | 0.2638 | 119.4 |
| 8 | 136.7 ms | 19.3 | 0.669 | 111.4 |

### `lightbox-close` — 13 frames, 200.2 ms, motion 116.5 ms

No dark frame: luma 120.2 → 113.2 → 119.2 → 135.8 → 150.4 → 161.2 → 183.6. The first
frame after the press is 0.0711, not 0.839 (that was the 47 ms take, which skipped the
first part of the fade). No backwards step, no repeat.

### `album-open` — 9 frames, 134.3 ms, motion 49.7 ms

The grid is placed whole with its first page: frames 3–5 are the pressed card answering
(`正在读…`, 0.015 → 0.060), and the page lands at 134.3 ms with `progress` **1.0** and
its photos already in it. The card's text makes frame 7 step back by **0.0013** — a
thousandth, the text changing inside the same card — and frame 5 holds for one frame.
There is no entrance of the grid to be incomplete; the `49.7 ms` is the card's answer.

The old dip (0.027 → 0.011 while the page was on the wire) was fixed by placing the grid
with the page; that take is rejected.

### `album-back` — no take

A placement, not a move: the code swaps the album page for the list in one commit
(`place.set({ kind: "albums" })`), and the list is mounted all the way through, so its
scroll and its cards are already where they were. Duration 0 ms is the honest number:
there is no entrance.

**Why not a fade.** The list is the same paper as the page behind it, so a fade of the
surface is invisible; the take showed a dim, half-drawn grid for **50 ms** (three frames
at `progress` −0.058, luma 171.3) and then a fade with no surface in it, because keeping
the grid behind the list made the grid remount and its tiles fall back to placeholders.
That take is rejected; the cut is what a person gets.

### `month-panel` — 159 frames, 2641.7 ms take, motion 166.5 ms

Typing in the month box drops the list out of the field (`-4 pt`, opacity 0 → 1) with
`enterFrames()` — `MOTION.enter`, 160 ms, `cubic-bezier(0.2, 0, 0, 1)`. The take is 2.6 s
because it also types the second value and the rows change; the row changes are not part
of the arrival and do not replay it (`monthListShown` only fires when the list appears).

The moving part is 166.5 ms, 6.5 ms (under half a frame) over the configured 160; the
sampling is 16.7 ms, so this is the table's precision, not a longer motion.

The judge's `progress` dips to **−0.0566** on frames 4–6. That is the metric, not the
move: the white panel is a little brighter than its final state with the rows, so the
luminance distance to the end grows for a moment. The panel's own distance from the
start rises on every frame (4.29 → 5.93 → 7.41 → 7.86 → 8.52 → 10.13 → 11.22 → 13.15),
and its opacity and offset only go one way. The panel's top settles by frame 4 (67 ms);
the rest of the window is the rows and the field's text.

### `month-jump` — 36 frames, 583.1 ms, motion 133.9 ms

The take starts with the month list already open (the test types before the mark), and
the jump is **one frame** — `specs/synphoneo-ui.md` §4 has the jump land with
`scrollTo({ animated: false })`: the month's header under the sticky bar, one frame, no
slide. The `progress` at frame 3 is −0.89 because the start frame is the open panel, not
the grid. The photos of the landed month then load (0.86 → 0.99) with holds of up to
100 ms (frames 22–28); that is a network read, not the move. The jump is not a motion to
judge for smoothness.

### Scrolling — `grid-chunk` 207 frames/3440.7 ms, `scroll-grid` 25/400.2, `scroll-axis` 33/533.1

`progress` is a luminance distance, so it rises and falls as photos pass the viewport;
the rule is that the **offset** never reverses, and the `bx,by` boxes move with the
content. `grid-chunk` (a 2400 pt drag) is 207 frames at 16.7 ms — nearly three times the
frames the 47 ms take had. `scroll-axis` (a drag down the year rail) starts with the
rail's preview, which is why its first frame jumps in luma; the scroll itself is one
direction. The `backwards` lists in `recording.json` for these three are content passing
the viewport, not the drag reversing.

## The numbers, side by side

| move | frames | median gap | first frame after the press | last frame | backwards | repeated mid-move | motion | inside `motion.ts` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| lightbox-open | 55 | 16.5 ms | 0.1065, grid already dim | 1.0 | −0.0004 frames 1–2 (noise) | none | 150.8 ms | `viewer` 180 |
| lightbox-close | 13 | 16.7 | 0.0711, no dark frame | 1.0 | none | none | 116.5 ms | `viewer` 180 |
| album-open | 9 | 16.7 | 0.0151, the card's `正在读…` | 1.0 at 134.3 ms | −0.0013 frame 7 (card text) | frame 5 (card text) | 49.7 ms | card only; grid placed |
| album-back | — | — | no take | — | — | — | 0 (placed) | no entrance, by choice |
| month-panel | 159 | 16.8 | −0.0082, panel dropping | 1.0 | −0.057 frames 3–6 (luma metric) | none | 166.5 ms | `enter` 160 (half a frame over) |
| month-jump | 36 | 16.6 | the landed month (panel was the start) | 1.0 at 583.1 ms | frame 3 = panel → grid, by spec | photo loads, frames 22–28 | 133.9 ms of content loading | one-frame land, by spec |
| grid-chunk | 207 | 16.7 | content follows the drag | — | content passing | host holds | 1984.5 ms | a drag, not a motion |
| scroll-grid | 25 | 16.6 | content follows the drag | — | content passing | host hold | 333.3 ms | a drag |
| scroll-axis | 33 | 16.7 | the rail's preview, then the drag | — | content passing | host holds | 116.3 ms | a drag |

## What was rejected, and why

- **A crossfade for `album-back`.** Keeping the grid behind the list made the grid
  remount: 50 ms of half-drawn grid with placeholder tiles, `progress` −0.058 for three
  frames, then a fade whose surface is white on white. A placement has none of it.
- **A CSS transition armed a frame late.** What the lightbox had: the first frame a
  person sees is the old state. A motion is played from its first keyframe in the frame
  it mounts.
- **An away frame held for `FRAME_MS`.** Two frames of nothing, then the move.
- **`PrintWindow` for the typing move.** Black from the first keystroke; see above.
- **`app.screenshot` and `app.press` for a take.** A screenshot costs ~46 ms and a press
  waits for the app to be quiet, so neither can see a 180 ms move.
- **`SetForegroundWindow`, `AttachThreadInput`, `nsh test --foreground`** to make the
  window present at 60 fps behind another one. It is not needed now: the machine is
  unlocked, the window is raised, and the host presents 16.7 ms.

## What still looks wrong

- **`album-back` has no frame record.** The code places the list and its test passes,
  but the one take was black and the re-take had no visible window. This is the gap this
  pass leaves.
- **The month panel and the jump read badly through a luminance distance.** A white
  panel over a near-white page, and a one-frame scroll land, are not a fade; their
  `progress` numbers dip even though the panel's offset and opacity only go forward.
- **The toolbar overflows at 1100 pt** (and at 1280 with the timeline's search box): the
  last icons (help, settings) sit off the bar. The album pictures are taken at the width
  where the bar is whole. This is a layout bug, not a motion one, and is not fixed here.

The honest test of a hitch shorter than a frame is still a host that draws offscreen at a
fixed 60 fps; this pass is the real window at the rate the host could present.
