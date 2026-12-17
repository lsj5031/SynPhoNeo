# The promo video

`site/assets/video/` holds the 35-second promo that plays on the GitHub Pages site:

| File | What it is |
| --- | --- |
| `synphoneo-promo.mp4` | 1920×1080, H.264, 24 fps, 34.9 s, silent, 13.2 MB, faststart |
| `synphoneo-promo.webm` | VP9 fallback, 1920×1080, 24 fps, 34.9 s, silent, 6.3 MB |
| `synphoneo-promo-poster.png` | 1920×1080 poster: the lightbox scene with the coffee photo |

The site embeds the video with `preload="none"`, the poster, and no autoplay.

## How it was made

The live NAS asks for a two-step verification code, so the app signs in to the local
fixture NAS (`client-nsh/test/.visual/mock_dsm.py`) with 60 real, freely licensed
photos from `docs/sample-library.md` (Picsum / Unsplash License). The app is the real
app in a real Windows window; only the network side is a fixture. No mockups, no
placeholder tiles and no AI-generated app footage are used.

1. `fetch_photos.py` downloads the 60 real photos to
   `%TEMP%/synphoneo-promo/thumbs` (not committed). It reads the Picsum IDs from
   `docs/sample-library.md` and writes `sources.json` beside them.
2. `record-promo.ps1` starts the fixture NAS and the real app with a temporary
   profile, signs in, and records five takes with `ffmpeg -f gdigrab` at 24 fps:
   timeline scroll, lightbox open/zoom/close, album with month headers, keyword
   search, and the switch to dark mode. The pointer and keyboard are real Windows
   input; the raw takes go to `%TEMP%/synphoneo-promo/raw`.
3. `compose_promo.py` adds the deep-teal Horizon background, the stacked lockup,
   the short captions, the outro with `lsj5031.github.io/SynPhoNeo` and
   "Free download for Windows", and encodes the MP4, WebM and poster.

## Run it again

Needs Windows at 200 % scaling, `ffmpeg`, `nsh`, Python with Pillow and NumPy, and
Chrome or Edge (to render the brand SVGs). No window should be in front of the app
for the length of the takes.

```sh
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/promo/record-promo.ps1
python tools/promo/compose_promo.py
```

`record-promo.ps1 -Only timeline` records one take; `-DryRun` does the moves without
recording; `-SkipFetch` reuses the cached photos. `compose_promo.py --preview` writes
a contact sheet without encoding.

The recorder puts the pointer, the front window, the legacy `client-nsh/nas.config.json`
and the environment back when it ends. A failed take stops the script and leaves the
raw files already recorded.
