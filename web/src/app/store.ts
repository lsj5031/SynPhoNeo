import { useSyncExternalStore } from 'react'
import type { Facets, Filter, Space } from '../api/types'
import { createStore } from './createStore'
import { clearRemembered, loadRemembered } from './remember'
import { clearSessionHint, readSessionHint, writeSessionHint } from '../features/auth/sessionHint'
import { clearFacetsCache } from '../features/filters/facetsCache'
import { invalidateCacheNamespace } from '../api/client'
import { dismissToast } from '../ui/Toast'

/**
 * App-wide state store skeleton (architecture §5.2). Slices grow per feature;
 * session-scoped state resets on sign-out. The account name is the one piece
 * persisted to localStorage: the gateway has no whoami endpoint, so the login
 * flow reports it once (via setAccountName) and reloads restore it from here.
 * Not a credential — the gateway session cookie stays the only credential.
 */

export type View = 'timeline' | 'folder'
export type Density = 120 | 160 | 240

/** Grid cell size in px (PRD §7.1: 密度切换 120/160/240, default 160). */
export const DENSITY_VALUES: readonly Density[] = [120, 160, 240]

const ACCOUNT_STORAGE_KEY = 'synphoneo.account'

export interface AppState {
  view: View
  density: Density
  /**
   * Active NAS space (PRD §3 P1, architecture §5.2 Shell): every data
   * request carries it — 个人 queries SYNO.Foto.*, 共享 routes to
   * SYNO.FotoTeam.* at the gateway. Memory-only: the toggle is NEVER
   * persisted — the app always starts in 个人 (VAL-EX-011).
   */
  space: Space
  /** Live input value of the keyword box. */
  keywordDraft: string
  /** Committed keyword (Enter, PRD §7.3) — non-empty means keyword mode (D3). */
  keyword: string
  /** Total for 「约 N 项」; null = unavailable (slot hidden, §5.5). */
  totalCount: number | null
  accountName: string | null
  /**
   * Committed filter conditions (PRD §5.5/§7.3, D3). Conditions AND across
   * dimensions, OR within a dimension. Debounced-committed by the filter
   * popovers; keyword mode (non-empty `keyword`) ignores every condition.
   */
  albumIds: number[]
  personIds: number[]
  cameraIds: number[]
  lensIds: number[]
  tagIds: number[]
  /** 1..5; a photo has one rating so multi-select is a union within the dim. */
  ratings: number[]
  /** Timeline media type; null includes every type. Keyword mode ignores it. */
  itemType: NonNullable<Filter['itemType']> | null
  /** Date range (seconds, UTC-encoded §8.4); null = unbounded. */
  dateFrom: number | null
  dateTo: number | null
  /** Folder dimension (VAL-FLT-016): single-select folder id; null = none. */
  folderId: number | null
  /**
   * Folder VIEW (VAL-FOLDER-*): the tree-selected folder, kept SEPARATE from
   * the filter-chip folderId by design (VAL-FOLDER-014 — no cross-
   * contamination: tree selection never applies a timeline filter and vice
   * versa). null = nothing selected yet.
   */
  folderViewId: number | null
  /** Display leaf name of the tree-selected folder (folder-view toolbar, §5.4). */
  folderViewName: string | null
  /** 「含下级」 (VAL-FOLDER-011): include descendant-folder items. Default ON —
   *  the fixture's year folders hold no direct photos, and the probe proved
   *  folder_filter recursion, so recursive-by-default is the honest browse. */
  folderIncludeSub: boolean
  /**
   * Session gate (web-login): false renders the login page ONLY (no top bar,
   * no data requests — VAL-AUTH-001). Booted from the non-credential session
   * hint; a live HttpOnly cookie + any API call confirm or 401-flip it.
   */
  authenticated: boolean
  /**
   * Inline re-login dialog (PRD §5.1 会话过期): a mid-session 401 opens it
   * OVER the intact main view — no redirect, no teardown (VAL-AUTH-012,
   * VAL-UI-010). Not a session gate: `authenticated` stays true while it's
   * open and the grid/scroll/filters/lightbox survive behind it.
   */
  reloginOpen: boolean
  /**
   * Bumped after every successful dialog re-login: the grid clears
   * session-failure broken-thumbnail marks so cells retry exactly once
   * (VAL-AUTH-013 — no broken-image loops).
   */
  sessionEpoch: number
}

function readAccountName(): string | null {
  try {
    return localStorage.getItem(ACCOUNT_STORAGE_KEY)
  } catch {
    return null
  }
}

/**
 * Remember-state boot (VAL-EX-001..003): the persistable slice restores from
 * localStorage BEFORE the first render — view, density, Filter, folder view.
 * Space always starts 个人 (VAL-EX-011); scroll offsets restore through the
 * grids' two-phase scroll once buckets land (consumeRestoreOffset).
 */
const remembered = loadRemembered()

/** One-shot guard for appActions.reconcileFacetConditions (web-session-restore). */
let reconciled = false

const store = createStore<AppState>({
  view: remembered?.view ?? 'timeline',
  density: remembered?.density ?? 160,
  space: 'personal',
  keywordDraft: remembered?.keyword ?? '',
  keyword: remembered?.keyword ?? '',
  totalCount: null,
  accountName: readAccountName(),
  albumIds: remembered?.albumIds ?? [],
  personIds: remembered?.personIds ?? [],
  cameraIds: remembered?.cameraIds ?? [],
  lensIds: remembered?.lensIds ?? [],
  tagIds: remembered?.tagIds ?? [],
  ratings: remembered?.ratings ?? [],
  itemType: remembered?.itemType ?? null,
  dateFrom: remembered?.dateFrom ?? null,
  dateTo: remembered?.dateTo ?? null,
  folderId: remembered?.folderId ?? null,
  folderViewId: remembered?.folderViewId ?? null,
  folderViewName: remembered?.folderViewName ?? null,
  folderIncludeSub: remembered?.folderIncludeSub ?? true,
  authenticated: readSessionHint(),
  reloginOpen: false,
  sessionEpoch: 0,
})

/** Selector hook for components. Selectors must return primitives/stable refs. */
export function useAppStore<S>(selector: (state: AppState) => S): S {
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()))
}

export const appStore = store

export const appActions = {
  setView(view: View): void {
    store.setState(() => ({ view }))
  },
  /**
   * Space switch (VAL-EX-005): the grids + chip bar subscribe to `space`,
   * so every result set refetches under the new space on switch — personal
   * cached responses never render in 共享 and vice versa.
   */
  setSpace(space: Space): void {
    store.setState(() => ({ space }))
  },
  cycleDensity(): void {
    store.setState((prev) => {
      const index = DENSITY_VALUES.indexOf(prev.density)
      const next = DENSITY_VALUES[(index + 1) % DENSITY_VALUES.length]
      return { density: next }
    })
  },
  setKeywordDraft(keywordDraft: string): void {
    store.setState(() => ({ keywordDraft }))
  },
  commitKeyword(): void {
    store.setState((prev) => ({ keyword: prev.keywordDraft.trim() }))
  },
  clearKeyword(): void {
    store.setState(() => ({ keywordDraft: '', keyword: '' }))
  },
  /**
   * Commit a condition dimension (PRD §5.5): replace the id set for one
   * dimension (album/person/camera/lens/tag/rating). Date range is separate.
   */
  setCondition(
    dimension: 'albumIds' | 'personIds' | 'cameraIds' | 'lensIds' | 'tagIds' | 'ratings',
    ids: number[],
  ): void {
    store.setState((prev) => {
      const next = [...new Set(ids)]
      const same = prev[dimension].length === next.length && prev[dimension].every((id) => next.includes(id))
      return same ? {} : { [dimension]: next }
    })
  },
  setDateRange(dateFrom: number | null, dateTo: number | null): void {
    store.setState(() => ({ dateFrom, dateTo }))
  },
  setItemType(itemType: AppState['itemType']): void {
    store.setState(() => ({ itemType }))
  },
  /** Folder dimension (VAL-FLT-016): single-select — replace or clear. */
  setFolderId(folderId: number | null): void {
    store.setState(() => ({ folderId }))
  },
  /** Folder VIEW selection (VAL-FOLDER-*): tree pick — separate from the chip. */
  setFolderView(folderViewId: number | null, folderViewName: string | null = null): void {
    store.setState(() => ({ folderViewId, folderViewName }))
  },
  /** 「含下级」 toggle (VAL-FOLDER-011). */
  setFolderIncludeSub(folderIncludeSub: boolean): void {
    store.setState(() => ({ folderIncludeSub }))
  },
  /** 「清空」/「清空筛选」: drop every condition AND the keyword (PRD §7.3). */
  clearConditions(): void {
    store.setState((prev) => ({
      albumIds: prev.albumIds.length ? [] : prev.albumIds,
      personIds: prev.personIds.length ? [] : prev.personIds,
      cameraIds: prev.cameraIds.length ? [] : prev.cameraIds,
      lensIds: prev.lensIds.length ? [] : prev.lensIds,
      tagIds: prev.tagIds.length ? [] : prev.tagIds,
      ratings: prev.ratings.length ? [] : prev.ratings,
      itemType: null,
      dateFrom: null,
      dateTo: null,
      folderId: null,
      keywordDraft: '',
      keyword: '',
    }))
  },
  setTotalCount(totalCount: number | null): void {
    store.setState(() => ({ totalCount }))
  },
  /**
   * Facet reconciliation (web-session-restore, runs ONCE per session): the
   * boot-restored condition ids may reference facet entries that no longer
   * exist (older session, library change, hidden dimension). Such an id can
   * never render a chip (ChipBar looks names up in facets) and cannot be
   * removed through the UI — while still poisoning every buckets/items call
   * (observed: restored tagIds → NAS 120; restored albumIds → D31 400).
   * When the personal facets land, drop every facet-backed committed id that
   * is missing from its facet list; a fully-absent facet key (D31 album)
   * drops the whole dimension. Runs on the boot space only (个人, VAL-EX-011)
   * — 共享's honest-empty facets must never clear personal conditions.
   */
  reconcileFacetConditions(facets: Facets): void {
    if (reconciled) return
    reconciled = true
    const keepKnown = (key: 'person' | 'album' | 'camera' | 'lens' | 'tag', ids: number[]): number[] => {
      const entries = (facets as unknown as Record<string, unknown>)[key]
      if (!Array.isArray(entries)) return ids.length === 0 ? ids : [] // key hidden (e.g. D31 album) — drop all
      const known = new Set(entries.map((entry) => (entry as { id: number }).id))
      const next = ids.filter((id) => known.has(id))
      return next.length === ids.length ? ids : next
    }
    store.setState((prev) => ({
      personIds: keepKnown('person', prev.personIds),
      albumIds: keepKnown('album', prev.albumIds),
      cameraIds: keepKnown('camera', prev.cameraIds),
      lensIds: keepKnown('lens', prev.lensIds),
      tagIds: keepKnown('tag', prev.tagIds),
    }))
  },
  setAccountName(accountName: string | null): void {
    try {
      if (accountName === null) localStorage.removeItem(ACCOUNT_STORAGE_KEY)
      else localStorage.setItem(ACCOUNT_STORAGE_KEY, accountName)
    } catch {
      // Storage unavailable — keep the name in memory only.
    }
    store.setState(() => ({ accountName }))
  },
  /**
   * Session gate (web-login). true = a login succeeded (hint written so a
   * reload boots the main view); false = no session — the login page renders.
   * Every false transition clears the hint so a stale flag never lingers.
   */
  setAuthenticated(authenticated: boolean): void {
    invalidateCacheNamespace()
    if (authenticated) writeSessionHint()
    else clearSessionHint()
    store.setState(() => ({ authenticated }))
  },
  /**
   * Tear down session-scoped state after POST /api/logout (the explicit
   * 退出 path — a mid-session 401 must NOT reach here: it opens the inline
   * re-login dialog instead and the main view stays mounted). Also dismisses
   * an active failure toast: a stale 「加载失败」 must not follow the user to
   * the login page (VAL-AUTH-025 — clean teardown, no stuck UI).
   */
  signOut(): void {
    reconciled = false
    clearFacetsCache()
    appActions.setAccountName(null)
    appActions.setAuthenticated(false)
    dismissToast()
    // Explicit 退出 starts clean next login — the remembered slice goes too.
    clearRemembered()
    store.setState(() => ({
      keywordDraft: '',
      keyword: '',
      totalCount: null,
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
      view: 'timeline',
      space: 'personal',
      reloginOpen: false,
    }))
  },
  /** Mid-session 401 (PRD §5.1): show the inline dialog over the intact view. */
  openRelogin(): void {
    store.setState(() => ({ reloginOpen: true }))
  },
  /** Successful dialog re-login: close the dialog. */
  closeRelogin(): void {
    store.setState(() => ({ reloginOpen: false }))
  },
  /** Re-login succeeded: the grid retries session-failure broken thumbs once. */
  bumpSessionEpoch(): void {
    invalidateCacheNamespace()
    store.setState((prev) => ({ sessionEpoch: prev.sessionEpoch + 1 }))
  },
}
