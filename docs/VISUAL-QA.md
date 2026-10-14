# Visual QA — how to evaluate SynPhoNeo's UX/UI

How to visually evaluate the app — as a human reviewer or a vision-capable
agent driving a browser. Written after the 2026-09-12 UX pass (five findings,
all fixed — see the bottom of this file for the method's limits).

## Setup

```sh
pnpm install
set -a; . ./.env.nas; set +a
PORT=3100 pnpm --filter synphoneo-gateway dev   # terminal 1
PORT=3101 pnpm --filter synphoneo-web dev       # terminal 2
```

Drive the real surface with `agent-browser` (headless Chromium; see the
droid-control skill for the full command reference):

```sh
agent-browser open http://localhost:3101
agent-browser snapshot -i          # a11y tree → element refs
agent-browser screenshot out.png   # visual record (annotate with --annotate)
```

Login needs a real DSM account; the NAS challenges with a two-step code —
generate a fresh TOTP from `NAS_TOTP_SECRET` and submit it. One login per
evaluation campaign (account-protection discipline, `docs/PERF.md`).

## The metric sweep (works without vision)

Most UX defects are measurable from computed styles. One pass over the shell
catches contrast, target-size, font-size and overflow problems — run it in the
browser console (or via `agent-browser eval`) on EVERY surface:

```js
(() => {
  const lum  = (r,g,b) => { const f = v => { v/=255; return v<=0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); }; return 0.2126*f(r)+0.7152*f(g)+0.0722*f(b); };
  const parse  = c => { const m = c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/); return m ? { r:+m[1], g:+m[2], b:+m[3], a:m[4]===undefined?1:+m[4] } : null; };
  const ratio  = (a,b) => { const x=lum(a.r,a.g,a.b), y=lum(b.r,b.g,b.b); return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05); };
  const effBg  = el => { let n = el; while (n && n !== document.documentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0.9) return c; n = n.parentElement; } return parse('rgb(17,17,17)'); };
  const out = { lowContrast: [], smallTargets: [], smallFonts: [] };
  for (const el of document.querySelectorAll('button, a, input, .count-slot, h1, h2, label, [class*="exif"], [class*="label"], [class*="badge"], [class*="title"]')) {
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const fg = parse(cs.color), bg = effBg(el);
    if (fg && bg && el.textContent.trim() !== '' && ratio(fg, bg) < 4.5)
      out.lowContrast.push(el.className + ': ' + el.textContent.trim().slice(0, 12));
    if (el.matches('button, a, input, [role="button"]') && (r.width < 24 || r.height < 24))
      out.smallTargets.push(el.className + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    if (parseFloat(cs.fontSize) < 12 && el.textContent.trim() !== '') out.smallFonts.push(el.className);
  }
  return JSON.stringify(out);
})()
```

Reading the results:

| Metric | Threshold | Rationale |
|---|---|---|
| Text contrast | ≥ 4.5:1 (large text 3:1) | WCAG 2.2 AA |
| Click target | ≥ 24×24 px, comfortable ≥ 28 | WCAG 2.2 minimum; the shell's standard is 28px |
| Font size | ≥ 12px | the type scale's floor is `--font-size-aux: 12px` |
| Focus | Tab once → visible `outline` (2px accent) | keyboard nav must never be blind |

Ignore contrast "failures" on elements with no text (e.g. grid cells contain
only an image) — the sweep flags them; eyeball the list.

## Per-surface checklist

Evaluate in this order; each surface lists what to verify BEYOND the sweep.

1. **Login page** — card centered on `--bg`; inputs 32px; submit ≥ 4.5:1 with
   its 13px white text (it uses `--accent-strong`, NOT `--accent` — see
   tokens.css for why the accent is a pair); the NAS address is display-only;
   the 403 challenge expands the TOTP field inline (no page reload).
2. **Top bar** — 48px fixed; view/space groups show `aria-pressed` state; the
   active chip uses `--accent` text (≥ 4.5:1 on `--surface`); count slot
   (`约 N 项`) updates after every filter/space change.
3. **Filter chips + popovers** — chips 28px; a dimension with no facet data
   hides once facets resolve (D31 hides 相册 on this DSM build); popovers are
   320px with 40px rows, honest empty copy (暂无…), and Escape dismisses
   without losing a just-checked row (the 300ms debounce case).
4. **Timeline grid** — month headers track scroll; virtualized cells render
   within ±1 screen; broken thumbs show BrokenIcon (a designed 404, not a
   crash); no horizontal overflow at any viewport ≥ 1024.
5. **Folder view** — tree rows 28px tall; ONLY selectable rows (buttons) show
   the pointer cursor; selecting a folder populates the grid; 含下级 works.
6. **Lightbox** — arrows 44×64, close 36×36; a position counter 「n / m」 sits
   left of 原图; the EXIF line is centered bottom, `i` toggles it; Escape
   closes; arrows and the slideshow bar fade after 2s idle (the bar stays up during a
   playback error or while keyboard focus is inside it; counter, 原图 and close stay visible).
7. **Empty/error states** — a filtered-to-zero timeline shows 没有符合条件的照片
   + 清空筛选; an EMPTY space (e.g. 共享 for an account without permission)
   shows 这个空间没有照片 and NO 清空筛选 button; session expiry opens the
   INLINE re-login dialog over the intact shell.

## Screen-capture review (needs vision)

The metric sweep misses purely visual defects. A vision-capable reviewer (or
human) should additionally check per surface, from full-page screenshots:

- alignment and spacing consistency against the 4px radius / 2px grid-gap tokens;
- that thumbnail crops are centered (object-fit cover) and never stretch;
- dark-theme banding or haloing around accent-colored elements;
- the sm→xl lightbox swap does not visibly "pop" layout;
- popover shadows stay subtle (`--shadow-popover`) and never clip at the viewport edge.

A text-only agent session cannot see screenshots (the harness strips image
inputs for non-multimodal models) — the metric sweep + this checklist is the
substitute, and the two genuinely overlap for everything except aesthetics.

## Findings from the 2026-09-12 pass (all fixed)

| # | Finding | Fix |
|---|---|---|
| 1 | Lightbox had no position indicator | `.lightbox-count` 「n / m」 next to 原图 |
| 2 | Empty state offered 清空筛选 even with no active filter | conditional copy: 这个空间没有照片 vs 没有符合条件的照片 + button |
| 3 | Folder tree labels were 20px targets | rows are 28px, labels stretch full-row |
| 4 | Root 照片 row faked a pointer cursor | pointer only on selectable `button` labels |
| 5 | Two blue contrast misses (submit 3.2:1, active chip 4.49:1) | accent split: `--accent` #6ea4ff on dark, `--accent-strong` #2f6bdb under white text |

Regression pins live in `web/e2e/space-isolation.e2e.spec.ts` (counter, empty
state, tree targets, cursor) — keep them green when touching tokens or chrome.
