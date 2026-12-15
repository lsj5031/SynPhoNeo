# Screenshots

Every screen and state the visual harness can reach, in product-demo order, at both
window sizes:

- **Normal** `NN-name.png` — 1280 × 860 pt (2560 × 1720 px), the window's default size,
  full toolbar.
- **Narrow** `NN-name-narrow.png` — 960 × 640 pt (1920 × 1280 px), the window's minimum
  size, compact toolbar (it starts under 1200 pt).

They are taken by the app itself in the native Windows client through
`client-nsh/scripts/visual.sh`, driving real windows with `nsh test --attach`. The
inventory of screens × states and the review of each picture are in
`docs/ui-checklist.md` and `docs/ui-review.md`.

The seven `01`–`07` pictures are the ones the top-level README shows.

| file | state |
| --- | --- |
| `01-timeline` | timeline, one month, at rest |
| `02-albums` | album list |
| `03-album-months` | one album, grouped by month |
| `04-month-jump` | month jump, landed on a month in an album |
| `05-lightbox` | one photo in the lightbox |
| `06-details` | lightbox with the details line open |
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
| `23-folder-tree` | folder tree panel |
| `24-sort-menu` | sort menu |
| `25-more-menu` | “···” more menu |
| `26-command-palette` | command palette |
| `27-command-empty` | command palette with no match |
| `28-help` | shortcuts sheet |
| `29-settings` | settings sheet |
| `30-toast-undo` | undo toast after clearing the filter |
| `31-switch-account` | switch-account form, with the sign-out undo toast |

`22-filter-tags` has no picture: the library on the NAS has no tags, so the tag panel
cannot be reached there. See `docs/ui-checklist.md` for all manual-only states.

## Regenerate them

```sh
client-nsh/scripts/visual.sh
```

For the library pictures the script starts a development window on the real data
directory (`nsh run --target windows`), waits until it is up, and drives it with
`nsh test --attach`, one file per flow in `client-nsh/test/.visual/`. The window must
be signed in on the NAS: if it is not, the run says so and stops, and the pictures
already here stay as they were. A failed flow puts the previous pictures back, so
this folder never holds half a set.

The login, setup and switch-account pictures need no NAS: the script starts a separate
development window with an empty data directory (`APPDATA` and `LOCALAPPDATA` under
the temp folder) and drives the real app through its first run: the setup form asks
for a demo address and an account, the app saves them, and the login page that follows
is the one a new machine shows (no saved account, so no account picker).

One flow on its own:

```sh
client-nsh/scripts/visual.sh 05-lightbox
```
