# SynPhoNeo brand assets — Horizon

The official SynPhoNeo mark and lockups. The mark is a 35 mm film frame on a deep-teal
rounded tile: six perforations top and bottom, a sunrise over two hills in the window.

## Files

| File | Use |
| --- | --- |
| `mark.svg` | The final clean mark (also the app icon source; `client-nsh/icon.svg` is a copy). |
| `mark-mono.svg` | One-colour mark; every shape uses `fill="currentColor"` (default `#072B35`). |
| `lockup-horizontal.svg` | Mark + wordmark, deep-teal wordmark: light backgrounds. |
| `lockup-horizontal-dark.svg` | Mark + wordmark, cream wordmark: dark backgrounds. |
| `lockup-stacked.svg` | Mark above the wordmark, deep-teal wordmark: light backgrounds. |
| `lockup-stacked-dark.svg` | Mark above the wordmark, cream wordmark: dark backgrounds. |
| `wordmark.svg` / `wordmark-dark.svg` | The wordmark alone, deep teal / cream. |
| `preview.png` | Preview sheet with every variant, the app icon sizes and the palette. |
| `INTER-OFL.txt` | The SIL Open Font License 1.1 for Inter, the wordmark's source typeface. |

The app uses `lockup-horizontal.svg` on a light colour scheme and
`lockup-horizontal-dark.svg` on a dark colour scheme (`src/auth.tsx`, `BrandLockup`).

## Palette

| Role | Value |
| --- | --- |
| Tile gradient | `#12576A` → `#072B35` |
| Film frame (cream) | `#F5F0E4` |
| Perforations | `#0B3A46` |
| Window | `#0E4654` |
| Sunrise | `#FFD27A` → `#FF7D52` |
| Hills (mint) | `#9BF0DF` → `#2FA6A6` |
| Far hill | `#072B35` |

## Type

The wordmark is outlined paths, not live text: Inter SemiBold, optical size 28, weight
620, tracking −2%. Inter is © The Inter Project Authors, licensed under the SIL Open
Font License 1.1 (see `INTER-OFL.txt`).

## App icons

`client-nsh/icon.svg` is the source for every raster size. `python scripts/make-icon.py`
(from `client-nsh/`) writes `icons/icon-{1024,512,256,128,64,48,32,24,16}.png`,
`icon.png` (1024), `icon.ico` (16/24/32/48/64/128/256) and the docs previews. The 16 and
24 pixel renders use a three-hole small-size master so the film frame stays sharp.
