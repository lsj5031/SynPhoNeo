# The moves, as frames

**Recorded on the unlocked machine, at 60 fps, from one build.** The pass took every
move the client makes: the seven from the locked session, and the two the lock screen
had kept out (`album-back`, `month-panel`). `month-jump` was one of the seven and is
recorded again here. The host presented a frame every 16.5–16.8 ms in every take
(worst 22.9 ms).

Eight of the nine have a take. **`month-panel` has none**: the window asks its own
surface for a frame and answers **black** while the month box has the caret (the app's
own screenshot at the same moment is white), and a copy of its place on the screen
recorded the person's browser, not the app. The move's code is `enterFrames()`:
`MOTION.enter`, 160 ms; the app's screenshot after typing shows the panel over the
grid, white, with its rows.

```sh
scripts/motion-capture.sh <move>     # one of the nine, e.g. album-back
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

## How a window is grabbed

`PrintWindow(…, PW_RENDERFULLCONTENT)` asks the window to paint itself into a bitmap. It
gives whole frames with no tearing and needs no foreground. Its one blind spot is a
caret: with the month box focused it answers black for the whole window. A copy of the
window's place on the screen would see it, but on this machine it sees **whatever is in
front**, which was the person's browser twice, even with the window put topmost. So the
takes ask the window to paint itself, and the moves are made where they can be: a press
rather than a key. That is why `album-back` presses the back button, not Escape.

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

### `album-back` — 11 frames, 167.7 ms, no motion

Frame 0 is the album grid, whole. Frames 1–2 are the back button's own press
(`progress` 0.0003). At **50.9 ms** the list is on screen whole: `progress` 0.9879 and
luma 176.2 → 241.7. The remaining 1.2% is its text and its cards sharpening; it is
`1.0` at 134.5 ms and stays there to 167.7 ms. No backwards step, no repeated value, no
stall. The test's album was at its top, so the list is at the top it left.

This take is why the move was worth chasing: the earlier take's last frame was **black**
— the window's own answer after it swapped pages, not the app (the app was drawing the
list on screen). Pressing the back button instead of Escape needs no keyboard, so the
window can paint itself, and the black frame is gone.

**Why not a fade.** The list is the same paper as the page behind it, so a fade of the
surface is invisible; the take showed a dim, half-drawn grid for **50 ms** (three frames
at `progress` −0.058, luma 171.3) and then a fade with no surface in it, because keeping
the grid behind the list made the grid remount and its tiles fall back to placeholders.
That take is rejected; the cut is what a person gets.

### `month-panel` — no take

Typing in the month box drops the list out of the field (`-4 pt`, opacity 0 → 1) with
`enterFrames()` — `MOTION.enter`, 160 ms, `cubic-bezier(0.2, 0, 0, 1)`. There is no
frame record: see the top of this file.

**The first frames.** The take that showed the panel's `progress` dipping twice was a
copy of the person's browser, not the app; that reading is withdrawn. The panel's motion
starts at opacity 0 and ends at 1, so it is not visible on its first frame at all, and
it cannot be brighter than its settled white. The app's own screenshot after typing
shows it over the grid, fully white, no flash. Nothing was changed for this: there is
nothing on screen to dim.

### `month-jump` — 36 frames, 583.1 ms

The take starts with the month list already open (the test types before the mark), and
the jump is **one frame** — `specs/synphoneo-ui.md` §4 has the jump land with
`scrollTo({ animated: false })`: the month's header under the sticky bar, one frame, no
slide. The `progress` at frame 3 is −0.89 because the start frame is the open panel, not
the grid. The photos of the landed month then load (0.86 → 0.99) with holds of up to
100 ms; that is a network read, not the move.

### Scrolling — `grid-chunk` 207 frames/3440.7 ms, `scroll-grid` 25/400.2, `scroll-axis` 33/533.1

`progress` is a luminance distance, so it rises and falls as photos pass the viewport;
the rule is that the **offset** never reverses, and the `bx,by` boxes move with the
content. `grid-chunk` (a 2400 pt drag) is 207 frames at 16.7 ms. `scroll-axis` (a drag
down the year rail) starts with the rail's preview, which is why its first frame jumps
in luma; the scroll itself is one direction.

## The numbers, side by side

| move | frames | median gap | first frame after the press | last frame | backwards | repeated mid-move | motion | inside `motion.ts` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| lightbox-open | 55 | 16.5 ms | 0.1065, grid already dim | 1.0 | −0.0004 frames 1–2 (noise) | none | 150.8 ms | `viewer` 180 |
| lightbox-close | 13 | 16.7 | 0.0711, no dark frame | 1.0 | none | none | 116.5 ms | `viewer` 180 |
| album-open | 9 | 16.7 | 0.0151, the card's `正在读…` | 1.0 at 134.3 ms | −0.0013 frame 7 (card text) | frame 5 (card text) | 49.7 ms | card only; grid placed |
| album-back | 11 | 16.6 | 0.9879, the list whole | 1.0 at 134.5 ms | none | none | 0 (placed) | no entrance, by choice |
| month-panel | — | — | no take, see above | — | — | — | 160 ms by code | `enter` 160 |
| month-jump | 36 | 16.6 | the landed month (panel was the start) | 1.0 at 583.1 ms | frame 3 = panel → grid, by spec | photo loads, frames 22–28 | 133.9 ms of content loading | one-frame land, by spec |
| grid-chunk | 207 | 16.7 | content follows the drag | — | content passing | host holds | 1984.5 ms | a drag, not a motion |
| scroll-grid | 25 | 16.6 | content follows the drag | — | content passing | host hold | 333.3 ms | a drag |
| scroll-axis | 33 | 16.7 | the rail's preview, then the drag | — | content passing | host holds | 116.3 ms | a drag |

## What was rejected, and why

- **A crossfade for `album-back`.** The grid remounted behind the list: 50 ms of
  half-drawn grid with placeholder tiles, `progress` −0.058 for three frames, then a
  fade whose surface is white on white. A placement has none of it.
- **Escape for the `album-back` take.** It needs the keyboard, and the window that has
  it is the one the person is typing in; the take then either does nothing or catches
  their window. A press needs neither.
- **A screen copy for a take.** It records what is in front of the window. On this
  machine that was the person's browser twice.
- **A CSS transition armed a frame late.** What the lightbox had: the first frame a
  person sees is the old state. A motion is played from its first keyframe in the frame
  it mounts.
- **`app.screenshot` and `app.press` for a take.** A screenshot costs ~46 ms; the
  presses are fine (they need no keyboard), the screenshot is not.
- **`SetForegroundWindow`, `AttachThreadInput`, `nsh test --foreground`** to make the
  window present at 60 fps behind another one. Not needed with the window painting
  itself.

## The toolbar at a narrow width

The row no longer clips. `main-toolbar` measures itself; under **1200 pt** the secondary
controls (the three densities, the folder, the command palette, help, settings) fold into
a **更多** menu, and `切换账号` drops its label to **账号**. Under **1040 pt** the count
goes and the account moves into 更多, the path gives way to 180 pt, and the search box
keeps 100. **The month jump, the sort and 刷新 never leave the row.** Nothing is hidden
without a route to it: every row of 更多 is also a command (`mod+k`), and the menu closes
on Esc. The window's minimum is 960 x 640 (`App.tsx`).

`test/toolbar.test.tsx` opens the album at 1100 and at 960 and the library at 960, and
checks every primary control is inside the toolbar's box, the folded ones are in 更多,
the account is in it at 960, and `mod+k` → 文件夹 opens the folder panel.

## What still looks wrong

- **`month-panel` has no frame record.** The app draws it (its own screenshot shows the
  panel), but neither grab can see it: one answers black with the caret, the other sees
  the person's window.
- **The month jump reads badly through a luminance distance.** A one-frame land is not
  a fade; its `progress` dips because the start frame is the open panel.

The honest test of a hitch shorter than a frame is still a host that draws offscreen at a
fixed 60 fps; this pass is the real window at the rate the host could present.
