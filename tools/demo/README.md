# The demo clips

`docs/demo/` holds two clips: the tour at the top of the README (the timeline, the year
rail, a typed month jump, the lightbox and a folder search) and a short one of a real
album. This folder is what records them again, on a Windows machine, in one take each.

## What it needs

- Windows with the desktop at 200 % scaling, no window in front of the app for the
  length of each take (about 20 seconds and about 10 seconds, plus the encode).
- `ffmpeg` on `PATH` (gdigrab, libx264 and libwebp).
- `nsh` on `PATH`, and a project that already signs in to a NAS (`client-nsh/.env` in
  the layout `nsh` expects). The take uses the existing account.
- Node, for the prep tests under `client-nsh/test/.demo/`.

## Run it

```sh
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/demo/record-demo.ps1
```

Add `-DryRun` to do everything except start `ffmpeg`: it prints the window box and the
screen points of every target, which is what to look at after a window-width change.
`-SkipAlbum` records the tour only; `-AlbumOnly` records the album clip only, and leaves
the tour's files as they are.

The script, in order:

1. Starts the built app (`nsh run --target windows --port 8794`).
2. Runs `test/.demo/prep.test.tsx` with `--attach`. It puts the timeline back to the
   whole library, clears any filter, sets the window to 1280 × 760, opens the path
   popover once to learn where its search box sits, looks at the album list to learn
   where the album clip's cover sits, and prints every target in window points.
3. Puts the window at the desktop's corner, topmost, and works out the screen pixels
   from the window points and the DPI (`GetDpiForWindow`, times the client origin).
4. Gives the app the keyboard with one real click on empty toolbar space — Windows only
   hands the keyboard to the window that took a real click — and stops if that failed.
5. Records the client area at its own size with `ffmpeg -f gdigrab`, 24 fps, the pointer
   drawn, and plays the tour with real input: a wheel fling that eases out, curved
   pointer paths, a pause where a person would read.
6. Encodes `synphoneo-demo.mp4` (the capture itself, 2560 × 1520, 24 fps, the linked
   download), `synphoneo-demo.webp` (1200 px, 24 fps, the best quality that fits 20 MB)
   and `synphoneo-demo-poster.png`.
7. Runs `test/.demo/album.test.tsx` to put the window on the album list, then records
   and encodes `synphoneo-album.mp4` and `synphoneo-album.webp` the same way.
8. Puts the pointer and the front window back where they were, and closes the app it
   started.

## Safety

The take drives the machine a person is using, so every action is checked first:

- **Before each click, wheel and key** the front window must be the app, by title and
  handle. If it is not, the take stops with `abort:` and sends nothing more.
- **Before each click and each pointer move** the point must be inside the app's client
  area. A point outside stops the take instead of landing on another window.
- **The wheel** goes to whatever is under the pointer, so the pointer is checked against
  the client area before it too.
- **A failed take writes nothing.** The raw capture is deleted and the files already in
  `docs/demo/` stay as they were. An album clip that fails is removed rather than kept
  from an older take. Nothing is stitched together from two passes.
- **The pointer and the front window** go back to where they were found.

## Targets

The points are window points at 1280 × 760 and 200 % scaling; the recorder multiplies by
the DPI itself. `[demo] rect …` from the prep prints the live ones.

| Target | Point | How it is reached |
| --- | --- | --- |
| Timeline | 560, 380 | a wheel fling, 16 notches, easing out |
| Year rail | 980, 300 | the pointer over the grid opens it; 5 more notches |
| Month box | — | `M` focuses it, so no click can miss it |
| First photo | 112, 207 | click |
| Path list | — | `Ctrl+L` focuses its search box |
| Folder | — | `Enter` on the first row, then `Esc` puts the list away |
| Album row | — | click, from the prep's `path-albums` |
| Album cover | — | click, from the album prep's `album-cover` |

Keys do the work where a click could land on the wrong thing: `M` for the month box,
`Enter` to land the month and to pick the folder, `Right` twice in the lightbox, `Esc`
to leave it and to close the path list. The pointer still travels over each target, so
the viewer sees where the change happens.

## If it goes wrong

- `abort: before … the front window is …`: another window came to the front. The take
  stopped and wrote nothing. Close it and run again.
- The window box in the log is not the app's: a stale `SynPhoNeo` window from an earlier
  run is still open. Close it (`taskkill //F //IM nsh-app-nsh-secure-storage-windows-host.exe`)
  and run again.
- `the app did not take the keyboard focus`: another window kept the foreground. Click
  the desktop once, run again.
- A month or a folder that does not land: the NAS is slow to answer. Give the pause in
  the storyboard more time; do not add a second pass.
- `no WebP fits 20 MB`: lower the width in the WebP step, or raise `-WebpBudgetMB`, and
  say in the README which file it shows.
