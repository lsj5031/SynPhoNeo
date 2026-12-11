# README screenshots

The seven pictures in the top-level README, in the order it shows them: a short
tour of the app. They are taken by the app itself in the native Windows client,
at 962 x 670 points (1924 x 1340 pixels).

| file | what it shows |
| --- | --- |
| `01-timeline.png` | the start: the month timeline, the app at rest |
| `02-albums.png` | the album list |
| `03-album-months.png` | one album, grouped by month |
| `04-month-jump.png` | the month jump, landed |
| `05-lightbox.png` | one photo, large |
| `06-details.png` | the details line under a photo |
| `07-login.png` | the sign-in screen, with the account picker |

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

The login picture is the exception: it needs no NAS. It opens a fixture window
with a demo address and two demo accounts, at the same size.

One flow on its own:

```sh
client-nsh/scripts/visual.sh 05-lightbox
```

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
