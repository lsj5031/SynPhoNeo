# Screenshots

Every screen and state the visual harness can reach, in product-demo order, at both
window sizes:

- **Normal** `NN-name.png` — 1280 × 860 pt (2560 × 1720 px), the window's default size,
  full toolbar.
- **Narrow** `NN-name-narrow.png` — 960 × 640 pt (1920 × 1280 px), the window's minimum
  size, compact toolbar (it starts under 1200 pt).

They are taken by the app itself in the native Windows client through
`client-nsh/scripts/visual.sh`, driving real windows with `nsh test --attach`. The
inventory of screens × states (84 states = 168 size cells, 150 shot, 18 manual) and the
review of each picture are in `docs/ui-checklist.md` and `docs/ui-review.md`.

## Corner scale

All corners use one 4 pt token scale from the shared theme: **small 4**, **control 8**,
**container 12**, **modal 16** (`radius-sm` / `radius-md` / `radius-lg` / `radius-xl`).
The capsule/circle shape uses the shared `full` marker instead of a fixed value. Screens
take corners from the shared `shape` tokens only; there are no inline radius literals.
The full set was re-shot on this scale. The inventory counts stay at 82 states = 164
size cells, 146 shot, 18 manual. All 146 files have unique hashes; 145 changed from the
previous set. `70-albums-loading-narrow.png` stayed byte-identical because that state has
no visible filled rounded control at narrow width (only flat text and transparent icon
buttons), so it is not a duplicate capture.

The full set was shot again after the third-round review (2026-12): all 73 flows passed in
one batch run (1071 s), all 146 files were rewritten with unique hashes, and 97 pictures
differ from the set above; the other 49 screens do not use the changed parts. The loading
pictures (56, 61, 70, 71, 72) now hold the fixture response until the picture is taken,
so the loading state stays on screen instead of racing a four-second delay.

The full set was shot again after the fourth-round fresh-eyes review (2026-12): all 73
flows passed in one batch run (1375 s), all 146 files were rewritten with unique hashes,
and 115 pictures differ from the set above; the other 31 files do not use the changed
parts. The harness now restarts the real-library window after every live flow and waits
for its port to close; `jumpTo`, `pathGo` and the command-palette opening retry if a press
arrives during a transition.

The full set was shot again after the fifth-round fresh-eyes review (2026-12): all 73
flows passed (01–22 in the first pass, then 51 flows in 977 s after fixing the 23-folder
harness to close the pushed panel with a pointer), all 146 files were rewritten with
unique hashes, and all 146 differ from the set above. Fixtures now use 60 distinct
thumbnails (`t0`–`t59`) so a screen does not repeat the same six images.

The full set was shot again after the sixth-round fresh-eyes review (2026-12): all 73
flows passed across three runs (01–31, then 02 and 32–39 in 210 s, then 41–75 in 402 s;
`01`, `42`, `71` were re-shot after the final focus/header adjustments). All 146 files
were rewritten with unique hashes, and 142 differ from the set above (`08-setup`,
`09-setup-error` and their narrow views stayed byte-identical because those two setup
screens use no changed control). The switch-account flow now runs last among the
real-library flows because signing out ends the session immediately.

The full set was shot again after the seventh-round review (2026-12): all 73 flows
passed and all 146 files were rewritten with unique SHA-256 hashes; 138 differ from the
set above and 8 stayed byte-identical (`08-setup`, `09-setup-error`, `46-startup-error`,
`73-lightbox-error`, both sizes) because those screens use none of the changed parts.
The switch-account flow signs out the real NAS; after that a confirming `01` rerun stops
at the two-step verification page, so the next real session needs the OTP by hand.

The full set was shot again after the eighth-round review (2026-12): all 73 flows passed across batches (01–06, 13–21, 23–30, 32–39, 31-switch-account last among real-library flows, then 07–12, 22, 41–46, 47–65, 66–75; `22-filter-tags` passed on a solo retake). All 146 files were rewritten with unique SHA-256 hashes; 106 differ from the set above and 40 stayed byte-identical where the changed controls do not appear.

The full set was shot again after the tenth-round theme change (2026-12): all 75 flows passed in one batch run (1387 s), all 150 files were rewritten with unique SHA-256 hashes; 24 differ from the set above (`11-login-error`, `16-search`, `17-search-empty`, `21-filter-active`, `23-folder-tree`, `30-toast-undo`, `47-login-busy`, `50-login-otp`, `53-relogin-banner`, `56-timeline-loading`, `59-folder-error`, `61-folder-loading`, `70-albums-loading`, `72-lightbox-loading` and their narrow views) because the changed `faint`/`success`/`warning` tokens appear there, and 126 stayed byte-identical.

The seven `01`–`07` pictures are the ones the top-level README shows.

Most states are shot on the real library. States that library cannot show (empty
library, zero-result filter, tags, camera/lens metadata, shared-album passphrase,
errors and loading states) are shot in the same real app window against a local fixture
NAS: `client-nsh/test/.visual/mock_dsm.py` serves the test fixtures' data and
thumbnails (`client-nsh/test/.visual/mock/thumbs/`) over HTTP, with one scenario per
state. The network side is a fixture; the window, the UI and the flows are real.

| file | state |
| --- | --- |
| `01-timeline` | timeline, one month, at rest (real library) |
| `02-albums` | album list (real library) |
| `03-album-months` | one album, grouped by month (real library) |
| `04-month-jump` | month jump, landed on a month in an album (real library) |
| `05-lightbox` | one photo in the lightbox (real library) |
| `06-details` | lightbox with the details line open (real library) |
| `07-login` | sign-in screen, first run, password filled in |
| `08-setup` | first-run setup form |
| `09-setup-error` | setup form, address rejected |
| `10-login-default` | sign-in form at rest (https) |
| `11-login-error` | sign-in form, address unreachable |
| `12-login-plaintext` | sign-in form, http:// plaintext confirmation |
| `13-year-range` | timeline narrowed to one year |
| `14-month-list` | month jump box while typing, candidate list open |
| `15-places` | place list under the path |
| `16-search` | search with results |
| `17-search-empty` | search with no results |
| `18-filter-menu` | filter menu (camera / lens / type) |
| `19-filter-camera` | camera panel, no camera metadata |
| `20-filter-type` | type panel |
| `21-filter-active` | chosen type filter with its chip |
| `22-filter-tags` | tag panel (fixture NAS with a tag) |
| `23-folder-tree` | folder tree panel |
| `24-sort-menu` | sort menu |
| `25-more-menu` | “···” more menu |
| `26-command-palette` | command palette |
| `27-command-empty` | command palette with no match |
| `28-help` | shortcuts sheet |
| `29-settings` | settings sheet |
| `30-toast-undo` | undo toast after clearing the filter |
| `31-switch-account` | switch-account form |
| `32-density-small` | thumbnail density: small (real library) |
| `33-density-medium` | thumbnail density: medium (real library) |
| `34-density-large` | thumbnail density: large (real library) |
| `35-month-error` | month box with an unwritable entry and its hint (real library) |
| `36-toolbar-focus` | keyboard focus ring in the toolbar (real library) |
| `37-path-search` | place list search with a query (real library) |
| `38-album-sort-menu` | sort menu inside an album (real library) |
| `39-lightbox-zoom` | zoomed photo with its scale reading (real library) |
| `41-switch-plaintext` | switch-account form, http:// plaintext warning (fixture) |
| `42-switch-error` | switch-account form, address rejected (fixture) |
| `43-setup-focus` | setup form with the address field focused |
| `44-login-remember-off` | sign-in form with remember-password off |
| `45-login-picker` | sign-in form with the saved-account picker open |
| `46-startup-error` | start-up failure page for a corrupt config |
| `47-login-busy` | sign-in button while the NAS is slow (fixture) |
| `48-login-bad-password` | wrong DSM password (fixture) |
| `49-login-ip-blocked` | IP blocked by DSM (fixture) |
| `50-login-otp` | two-step verification code step (fixture) |
| `51-auth-disabled` | disabled DSM account (fixture) |
| `52-auth-no-photos` | account without Synology Photos permission (fixture) |
| `53-relogin-banner` | session expired banner over the loaded library (fixture) |
| `54-relogin-form` | re-login page after the session expired (fixture) |
| `55-library-empty` | library with no photos (fixture) |
| `56-timeline-loading` | timeline first page loading (fixture) |
| `57-filter-zero` | filter with no results (fixture) |
| `58-offline-banner` | offline banner with reconnect (fixture) |
| `59-folder-error` | folder tree refused (fixture) |
| `60-folder-empty` | empty folder selected (fixture) |
| `61-folder-loading` | folder tree first level loading (fixture) |
| `62-albums-empty` | NAS with no albums (fixture) |
| `63-albums-error` | album list refused (fixture) |
| `64-album-empty` | album with no photos (fixture) |
| `65-album-error` | album photos refused (fixture) |
| `66-album-passphrase` | shared album asking for its passphrase (fixture) |
| `67-album-passphrase-wrong` | wrong album passphrase (fixture) |
| `68-facets-error` | filter panel when the facet list fails (fixture) |
| `69-facets-more` | long facet list with the “more” action (fixture) |
| `70-albums-loading` | album list loading (fixture) |
| `71-album-loading` | album opening, its card says “正在读…” (fixture) |
| `72-lightbox-loading` | lightbox while the sharp picture loads, quick one shown (fixture) |
| `73-lightbox-error` | full picture failed, one open-original action (fixture) |
| `75-toast-cache` | cache-clear toast with 撤销 (fixture) |
| `76-offline-start` | cold start offline from disk cache: thumbnails, month bar, cached count, offline strip with 重连 / 切换账号 (fixture, two-phase) |
| `77-filter-fail` | a failed camera filter keeps the previous grid and shows 重试 (fixture) |
| `78-dark-timeline` | the timeline in the dark appearance, following the system colour scheme (fixture) |

## Regenerate them

```sh
client-nsh/scripts/visual.sh
```

For the real-library pictures the script starts a development window on the real data
directory (`nsh run --target windows`), waits until it is up, and drives it with
`nsh test --attach`, one file per flow in `client-nsh/test/.visual/`. The window must
be signed in on the NAS: if it is not, the run says so and stops, and the pictures
already here stay as they were. A failed flow puts that flow’s previous pictures back,
so this folder never holds half a set.

The login, setup and switch-account pictures need no NAS: the script starts a separate
development window with an empty or seeded data directory (`APPDATA` and
`LOCALAPPDATA` under the temp folder) and drives the real app through its first run
or through its saved-account form.

For the fixture states the script starts `test/.visual/mock_dsm.py` on a loopback port
with the flow's scenario, points that same fresh window at it, and runs the real app's
flows against it. Flow `76-offline-start` runs in two phases on one temporary profile:
a normal fixture window first writes the view, offline snapshot and thumbnails, then the
window restarts against the same mock with every connection dropped. A flow on its own
picks its scenario automatically:

```sh
client-nsh/scripts/visual.sh 05-lightbox
```
