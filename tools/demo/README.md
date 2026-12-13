# The demo clip

`docs/demo/` holds the 19-second tour at the top of the README: the timeline, a typed
month jump, the year rail, the lightbox, and a folder search. This folder is what
records it again, on a Windows machine, in one take.

## What it needs

- Windows with the desktop at 200 % scaling, no window in front of the app for the
  length of the take (about 25 seconds).
- `ffmpeg` on `PATH` (gdigrab, libx264 and libwebp).
- `nsh` on `PATH`, and a project that already signs in to a NAS (`client-nsh/.env` in
  the layout `nsh` expects). The take uses the existing account: the clip shows the
  host in the status line and nothing else.
- Node, for the prep test under `client-nsh/test/.demo/`.

## Run it

```sh
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/demo/record-demo.ps1
```

Add `-DryRun` to do everything except start `ffmpeg`: it prints the window box and the
screen points of every target, which is what to look at after a window-width change.

The script, in order:

1. Starts the built app (`nsh run --target windows --port 8794`).
2. Runs the prep test with `--attach`. It puts the timeline back to the whole library,
   clears any filter, sets the window to 1280 × 760, opens the path popover once to
   learn where its search box sits, and prints every target in window points.
3. Puts the window at the desktop's corner, topmost, and works out the screen pixels
   from the window points and the DPI (`GetDpiForWindow`, times the client origin).
4. Gives the app the keyboard with one real click on empty toolbar space — Windows only
   hands the keyboard to the window that took a real click — and stops if that failed.
5. Plays the storyboard with real input (`SetCursorPos` in steps, `mouse_event`,
   `keybd_event`), recording the window region with `ffmpeg -f gdigrab`.
6. Encodes `docs/demo/synphoneo-demo.webp` (1200 px, 12 fps, under 10 MB, what GitHub
   renders inline), `synphoneo-demo.mp4` (1200 px, 30 fps, the linked download) and
   `synphoneo-demo-poster.png`.

## Targets

The points are window points at 1280 × 760 and 200 % scaling; the recorder multiplies by
the DPI itself. `[demo] rect …` from the prep prints the live ones.

| Target | Point | How it is reached |
| --- | --- | --- |
| Timeline | 620, 420 | wheel, 18 lines |
| Year rail | 1000, 420 | wheel, 6 lines: the rail opens on a moving grid |
| Month box | — | `M` focuses it, so no click can miss it |
| First photo | 112, 207 | click |
| Path list | 640, 700 | `Ctrl+L` focuses its search box |

Keys do the work where a click could land on the wrong thing: `M` for the month box,
`Enter` to land the month, `Right` twice in the lightbox, `Esc` to leave it, `Ctrl+L`
then `Enter` for the folder. The pointer still travels over each target, so the viewer
sees where the change happens.

## If it goes wrong

- The window box in the log is not the app's: a stale `SynPhoNeo` window from an earlier
  run is still open. Close it (`taskkill //F //IM nsh-app-nsh-secure-storage-windows-host.exe`)
  and run again.
- `the app did not take the keyboard focus`: another window kept the foreground. Click
  the desktop once, run again.
- A month that does not land: the NAS is slow to answer; the take waits 1.6 s after
  `Enter`. Give it more in the storyboard.
