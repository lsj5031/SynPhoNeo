import type { Layout } from '../features/timeline/layout'
import { visibleWindow } from '../features/timeline/visibleWindow'
import type { AppState, Density, View } from './store'

/**
 * Remember-state persistence (PRD §3 P1, architecture §5.2, VAL-EX-001..004):
 * view, first-visible global offset per view, Filter, density and folder-tree
 * state survive a reload via a single versioned localStorage entry. The
 * store boots from it (store.ts); grids consume the offsets once (below);
 * the tree consumes the expansion path. The space toggle is NEVER persisted
 * — the app always starts in 个人 space (VAL-EX-011).
 */

export const REMEMBER_KEY = 'synphoneo.remember.v1'

export interface RememberedState {
  view: View
  density: Density
  keyword: string
  albumIds: number[]
  personIds: number[]
  cameraIds: number[]
  lensIds: number[]
  tagIds: number[]
  ratings: number[]
  itemType: AppState['itemType']
  dateFrom: number | null
  dateTo: number | null
  folderId: number | null
  folderViewId: number | null
  folderViewName: string | null
  folderIncludeSub: boolean
  /** Expanded tree node ids (restored best-effort, visible-first). */
  folderExpanded: number[]
  /** Ancestor chain root→selected at selection time (EX-002 restore path). */
  folderPath: number[]
  /** First-visible global offset per view (EX-001/002 position restore). */
  offsets: { timeline: number; folder: number }
}

const DEFAULTS: RememberedState = {
  view: 'timeline',
  density: 160,
  keyword: '',
  albumIds: [],
  personIds: [],
  cameraIds: [],
  lensIds: [],
  tagIds: [],
  ratings: [],
  itemType: null,
  dateFrom: null,
  dateTo: null,
  folderId: null,
  folderViewId: null,
  folderViewName: null,
  folderIncludeSub: true,
  folderExpanded: [],
  folderPath: [],
  offsets: { timeline: 0, folder: 0 },
}

function isView(value: unknown): value is View {
  return value === 'timeline' || value === 'folder'
}

function isDensity(value: unknown): value is Density {
  return value === 120 || value === 160 || value === 240
}

function numberArray(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is number => typeof entry === 'number' && Number.isFinite(entry))
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/** Validated read; null when nothing (usable) was persisted. */
export function loadRemembered(): RememberedState | null {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(REMEMBER_KEY)
  } catch {
    return null
  }
  if (raw === null) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const p = parsed as Record<string, unknown>
  const offsets = typeof p.offsets === 'object' && p.offsets !== null ? (p.offsets as Record<string, unknown>) : {}
  return {
    view: isView(p.view) ? p.view : DEFAULTS.view,
    density: isDensity(p.density) ? p.density : DEFAULTS.density,
    keyword: typeof p.keyword === 'string' ? p.keyword : DEFAULTS.keyword,
    // D31: the album dimension is hidden on this DSM build and the gateway
    // hard-400s any non-empty albumIds — a restored value could never render
    // a chip (the facet key is gone) yet would fail every buckets/items call.
    albumIds: [],
    personIds: numberArray(p.personIds),
    cameraIds: numberArray(p.cameraIds),
    lensIds: numberArray(p.lensIds),
    tagIds: numberArray(p.tagIds),
    ratings: numberArray(p.ratings),
    itemType: p.itemType === 'photo' || p.itemType === 'video' ? p.itemType : null,
    dateFrom: nullableNumber(p.dateFrom),
    dateTo: nullableNumber(p.dateTo),
    folderId: nullableNumber(p.folderId),
    folderViewId: nullableNumber(p.folderViewId),
    folderViewName: nullableString(p.folderViewName),
    folderIncludeSub: typeof p.folderIncludeSub === 'boolean' ? p.folderIncludeSub : DEFAULTS.folderIncludeSub,
    folderExpanded: numberArray(p.folderExpanded),
    folderPath: numberArray(p.folderPath),
    offsets: {
      timeline: nullableNumber(offsets.timeline) ?? 0,
      folder: nullableNumber(offsets.folder) ?? 0,
    },
  }
}

/** Merge-write one patch into the stored entry (read-modify-write). */
export function saveRemembered(patch: Partial<RememberedState>): void {
  const current = loadRemembered() ?? { ...DEFAULTS }
  const next: RememberedState = { ...current, ...patch }
  if (patch.offsets !== undefined) next.offsets = { ...current.offsets, ...patch.offsets }
  try {
    localStorage.setItem(REMEMBER_KEY, JSON.stringify(next))
  } catch {
    // Storage unavailable — the session simply is not remembered.
  }
}

/** Drop the whole entry (explicit 退出 — a fresh login starts default). */
export function clearRemembered(): void {
  try {
    localStorage.removeItem(REMEMBER_KEY)
  } catch {
    // Storage unavailable — nothing to clear.
  }
}

/** Restore offsets are single-use: a bucket refresh must never re-scroll. */
const consumed = new Set<View>()

/** Peek without consuming (tests + guards). */
export function peekRestoreOffset(view: View): number | null {
  if (consumed.has(view)) return null
  return loadRemembered()?.offsets[view] ?? null
}

/** Read once; later calls return null until a fresh save lands. */
export function consumeRestoreOffset(view: View): number | null {
  const offset = peekRestoreOffset(view)
  consumed.add(view)
  return offset
}

/**
 * Debounced scroll-offset writer (grids call per scroll frame; the store
 * write + localStorage write land 500 ms after scrolling settles).
 */
const offsetTimers = new Map<View, ReturnType<typeof setTimeout>>()

export function saveOffsetSoon(view: View, offset: number): void {
  const prev = offsetTimers.get(view)
  if (prev !== undefined) clearTimeout(prev)
  offsetTimers.set(
    view,
    setTimeout(() => {
      offsetTimers.delete(view)
      const current = loadRemembered()?.offsets ?? { timeline: 0, folder: 0 }
      saveRemembered({ offsets: { ...current, [view]: offset } })
    }, 500),
  )
}

/**
 * Global offset → cell-top y in a committed layout (§6.2 reverse mapping for
 * position restore). Out-of-range offsets clamp to the first/last item.
 */
export function offsetToY(layout: Layout, offset: number): number {
  if (layout.totalItems <= 0 || layout.buckets.length === 0) return 0
  const clamped = Math.max(0, Math.min(offset, layout.totalItems - 1))
  // Largest section whose first offset precedes the target.
  let section = 0
  for (let k = 0; k < layout.prefix.length; k++) {
    if (layout.prefix[k] <= clamped) section = k
    else break
  }
  const row = Math.floor((clamped - layout.prefix[section]) / layout.cols)
  return layout.top[section] + layout.header + row * (layout.cell + layout.gap)
}

/**
 * scrollTop → first-visible global offset (what gets persisted on scroll).
 * Exact-viewport window (no prefetch): the anchor the restore lands on.
 */
export function firstVisibleOffset(layout: Layout, scrollTop: number, viewportHeight: number): number | null {
  if (viewportHeight <= 0) return null
  const sections = visibleWindow(layout, Math.max(0, scrollTop), viewportHeight, 0)
  for (const section of sections) {
    if (section.cells.length > 0) return section.cells[0].offset
  }
  return null
}
