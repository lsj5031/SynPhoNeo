import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { thumbUrl } from '../../api/client'
import type { Facets, Space } from '../../api/types'
import { appActions, useAppStore } from '../../app/store'
import {
  dateInputToSeconds,
  dateQuickItems,
  dateRangeLabel,
  RATING_VALUES,
  secondsToDateInput,
  type ConditionDimension,
} from './conditions'
import { FilterPopover, registerPopoverDraft, SearchableList, type FacetRow } from './popover'
import { loadFacets } from './facetsCache'

/**
 * Dimension popover bodies (PRD §7.3): checked rows apply AFTER a 300ms
 * debounce — no immediate request, no 确定 button (VAL-FLT-008); rapid checks
 * coalesce into one commit. A check is never confirmed by a button, so an
 * ordinary dismissal (click-outside/Esc/lightbox) FLUSHES the pending draft
 * (2026-09-10 audit issue 4); only a context change — space switch or
 * sign-out teardown — cancels it, so a stale selection never leaks into
 * another space/session.
 */

const APPLY_DEBOUNCE_MS = 300
const RATING_ROWS: FacetRow[] = RATING_VALUES.map((value) => ({ id: value, name: String(value) }))

/**
 * Draft selection + 300ms debounced commit to the store. `contextKey` names
 * the surrounding context (space) whose change invalidates a pending draft.
 */
function useDimensionDraft(
  dimension: ConditionDimension,
  committed: number[],
  contextKey: unknown,
): {
  draft: ReadonlySet<number>
  toggle: (id: number) => void
  flush: () => void
  cancel: () => void
} {
  const [draft, setDraft] = useState<number[]>(committed)
  const draftRef = useRef(draft)
  draftRef.current = draft
  const committedRef = useRef(committed)
  committedRef.current = committed
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cancel = useCallback((): void => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const commit = useCallback((): void => {
    timerRef.current = null
    const next = draftRef.current
    const base = committedRef.current
    // Toggled on then off within the window: nothing to apply.
    if (next.length === base.length && next.every((id, index) => id === base[index])) return
    appActions.setCondition(dimension, next)
  }, [dimension])

  const flush = useCallback((): void => {
    if (timerRef.current === null) return
    clearTimeout(timerRef.current)
    commit()
  }, [commit])

  // A context change (space switch) or teardown (sign-out unmount) drops a
  // pending draft without applying it.
  useEffect(() => () => cancel(), [contextKey, cancel])

  function toggle(id: number): void {
    const base = draftRef.current
    const next = base.includes(id) ? base.filter((entry) => entry !== id) : [...base, id]
    draftRef.current = next
    setDraft(next)
    cancel()
    timerRef.current = setTimeout(commit, APPLY_DEBOUNCE_MS)
  }

  return { draft: useMemo(() => new Set(draft), [draft]), toggle, flush, cancel }
}

/** Register the open popover's draft controls for the chip bar's close path. */
function usePopoverDraftControls(flush: () => void, cancel: () => void): void {
  useEffect(() => {
    registerPopoverDraft({ flush, cancel })
    return () => registerPopoverDraft(null)
  }, [flush, cancel])
}

function useFacetData(space: Space, refreshKey?: unknown): {
  facets: Facets | null
  loading: boolean
  error: boolean
  retry: () => void
} {
  const [facets, setFacets] = useState<Facets | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const requestId = useRef(0)

  const load = useCallback((): void => {
    const id = ++requestId.current
    setFacets(null)
    setLoading(true)
    setError(false)
    void loadFacets(space)
      .then((data) => {
        if (id !== requestId.current) return
        setFacets(data)
        setLoading(false)
      })
      .catch(() => {
        if (id !== requestId.current) return
        setError(true)
        setLoading(false)
      })
  }, [space])

  useEffect(() => {
    load()
    return () => {
      requestId.current += 1
    }
  }, [load, refreshKey])

  return { facets, loading, error, retry: load }
}

/** Facet list rows → FacetRow (cover only for person/album — never fabricated). */
function facetRows(
  entries: { id: number; name: string; count?: number; coverId?: number; coverCacheKey?: string }[],
  withCover: boolean,
  space: Space,
): FacetRow[] {
  return entries.map((entry) => ({
    id: entry.id,
    name: entry.name,
    ...(entry.count !== undefined ? { count: entry.count } : {}),
    ...(withCover && entry.coverId !== undefined && entry.coverCacheKey !== undefined
      ? { coverUrl: thumbUrl(entry.coverId, entry.coverCacheKey, 'sm', space) }
      : {}),
  }))
}

export interface DimensionPopoverProps {
  anchor: HTMLElement | null
  onClose: () => void
  dimension: 'person' | 'album' | 'camera' | 'lens' | 'tag'
  committed: number[]
}

/**
 * Searchable dimension popover (person/album/camera/lens/tag): rows from the
 * session-cached facets; 3 gray placeholder rows while the FIRST facets fetch
 * is in flight (VAL-FLT-010); honest empty copy for empty facets (person/tag,
 * VAL-FLT-004); covers only where the probe confirmed them (album/person).
 */
export function SearchDimensionPopover({ anchor, onClose, dimension, committed }: DimensionPopoverProps) {
  const [search, setSearch] = useState('')
  // Popovers list the ACTIVE space's facet values (VAL-EX-008/012); a space
  // switch invalidates a pending draft instead of applying it.
  const space = useAppStore((state) => state.space)
  const { facets, loading, error, retry } = useFacetData(space, dimension)
  const { draft, toggle, flush, cancel } = useDimensionDraft(conditionKey(dimension), committed, space)
  usePopoverDraftControls(flush, cancel)

  const { rows, emptyCopy, placeholder } = useMemo(() => {
    const entries = facets?.[facetKey(dimension)] ?? []
    const raw = facetRows(entries, dimension === 'album' || dimension === 'person', space)
    const query = search.trim().toLowerCase()
    const filtered = query === '' ? raw : raw.filter((row) => row.name.toLowerCase().includes(query))
    return {
      rows: filtered,
      emptyCopy: dimension === 'person' ? '暂无人物' : `暂无${labelFor(dimension)}`,
      placeholder: `${labelFor(dimension)}搜索`,
    }
  }, [facets, search, dimension, space])

  return (
    <FilterPopover anchor={anchor} onClose={onClose} ariaLabel={`筛选${labelFor(dimension)}`}>
      <SearchableList
        search={search}
        onSearch={setSearch}
        searchPlaceholder={placeholder}
        loading={loading}
        rows={rows}
        checked={draft}
        onToggle={toggle}
        emptyCopy={emptyCopy}
        loadError={error ? '筛选列表加载失败' : undefined}
        onRetry={retry}
      />
    </FilterPopover>
  )
}

export interface FolderPopoverProps {
  anchor: HTMLElement | null
  onClose: () => void
  /** Single-select committed folder id; null = no folder condition. */
  committed: number | null
}

/**
 * Folder dimension (VAL-FLT-016): SINGLE-select — clicking a row replaces the
 * previous selection (never accumulates); clicking the selected row clears it.
 * Applies immediately (no 300ms debounce: single-select has no draft set to
 * coalesce — VAL-FLT-008's debounce is for multi-select checking).
 */
export function FolderPopover({ anchor, onClose, committed }: FolderPopoverProps) {
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState<number | null>(committed)
  const space = useAppStore((state) => state.space)
  const { facets, loading, error, retry } = useFacetData(space)

  const rows = useMemo(() => {
    const raw = (facets?.folder ?? []).map((entry) => ({ id: entry.id, name: entry.name }))
    const query = search.trim().toLowerCase()
    return query === '' ? raw : raw.filter((row) => row.name.toLowerCase().includes(query))
  }, [facets, search])

  const toggle = (id: number): void => {
    const next = draft === id ? null : id // single-select: replace, never accumulate
    setDraft(next)
    appActions.setFolderId(next)
  }

  return (
    <FilterPopover anchor={anchor} onClose={onClose} ariaLabel="筛选文件夹">
      <SearchableList
        search={search}
        onSearch={setSearch}
        searchPlaceholder="文件夹搜索"
        loading={loading}
        rows={rows}
        checked={draft !== null ? new Set([draft]) : new Set()}
        onToggle={toggle}
        emptyCopy="暂无文件夹"
        loadError={error ? '筛选列表加载失败' : undefined}
        onRetry={retry}
        singleSelect
      />
    </FilterPopover>
  )
}

function conditionKey(dimension: DimensionPopoverProps['dimension']): ConditionDimension {
  switch (dimension) {
    case 'person':
      return 'personIds'
    case 'album':
      return 'albumIds'
    case 'camera':
      return 'cameraIds'
    case 'lens':
      return 'lensIds'
    case 'tag':
      return 'tagIds'
  }
}

type FacetListKey = 'person' | 'album' | 'camera' | 'lens' | 'tag'

function facetKey(dimension: DimensionPopoverProps['dimension']): FacetListKey {
  return dimension as FacetListKey
}

function labelFor(dimension: DimensionPopoverProps['dimension']): string {
  switch (dimension) {
    case 'person':
      return '人物'
    case 'album':
      return '相册'
    case 'camera':
      return '相机'
    case 'lens':
      return '镜头'
    case 'tag':
      return '标签'
  }
}

/** Rating popover: static 1–5 multi-select, no facet dependency (VAL-FLT-003). */
export function RatingPopover({
  anchor,
  onClose,
  committed,
}: {
  anchor: HTMLElement | null
  onClose: () => void
  committed: number[]
}) {
  const { draft, toggle, flush, cancel } = useDimensionDraft('ratings', committed, 'ratings')
  usePopoverDraftControls(flush, cancel)
  return (
    <FilterPopover anchor={anchor} onClose={onClose} ariaLabel="筛选评分">
      <SearchableList
        search=""
        onSearch={() => {}}
        searchPlaceholder="评分搜索"
        loading={false}
        rows={RATING_ROWS}
        checked={draft}
        onToggle={toggle}
        emptyCopy=""
      />
    </FilterPopover>
  )
}

/** Date popover: two date inputs + quick items 今年/去年/近 30 天 (PRD §7.3). */
export function DatePopover({
  anchor,
  onClose,
  from,
  to,
}: {
  anchor: HTMLElement | null
  onClose: () => void
  from: number | null
  to: number | null
}) {
  const [draftFrom, setDraftFrom] = useState<string>(secondsToDateInput(from))
  const [draftTo, setDraftTo] = useState<string>(secondsToDateInput(to))
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const draftRef = useRef({ from: secondsToDateInput(from), to: secondsToDateInput(to) })

  const cancel = useCallback((): void => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const commit = useCallback((nextFrom: string, nextTo: string): void => {
    // Empty/invalid input → null clears that side; both empty = no date
    // condition.
    timerRef.current = null
    appActions.setDateRange(dateInputToSeconds(nextFrom), dateInputToSeconds(nextTo))
  }, [])

  const flush = useCallback((): void => {
    if (timerRef.current === null) return
    clearTimeout(timerRef.current)
    const latest = draftRef.current
    commit(latest.from, latest.to)
  }, [commit])

  // A pending date edit is applied on an ordinary dismissal (audit issue 4)
  // and dropped on teardown (sign-out unmount).
  useEffect(() => () => cancel(), [cancel])
  usePopoverDraftControls(flush, cancel)

  function schedule(nextFrom: string, nextTo: string): void {
    draftRef.current = { from: nextFrom, to: nextTo }
    setDraftFrom(nextFrom)
    setDraftTo(nextTo)
    cancel()
    timerRef.current = setTimeout(() => commit(nextFrom, nextTo), APPLY_DEBOUNCE_MS)
  }

  return (
    <FilterPopover anchor={anchor} onClose={onClose} ariaLabel="日期范围">
      <div className="filter-date-popover">
        <label className="filter-date-field">
          <span>从</span>
          <input
            type="date"
            aria-label="开始日期"
            value={draftFrom}
            onChange={(event) => schedule(event.target.value, draftTo)}
          />
        </label>
        <label className="filter-date-field">
          <span>到</span>
          <input
            type="date"
            aria-label="结束日期"
            value={draftTo}
            onChange={(event) => schedule(draftFrom, event.target.value)}
          />
        </label>
        <div className="filter-date-quick">
          {dateQuickItems().map((item) => (
            <button
              key={item.label}
              type="button"
              className="filter-date-quick-item"
              onClick={() => {
                cancel()
                const next = { from: secondsToDateInput(item.from), to: secondsToDateInput(item.to) }
                draftRef.current = next
                setDraftFrom(next.from)
                setDraftTo(next.to)
                appActions.setDateRange(item.from, item.to)
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </FilterPopover>
  )
}

/** Chip label for the selected date range (shared by chip bar + popover). */
export function dateConditionLabel(from: number | null, to: number | null): string {
  return dateRangeLabel(from, to)
}

/** Re-export so the chip bar shares one source for the count selector. */
export function useCommittedIds(dimension: ConditionDimension): number[] {
  return useAppStore((state) => state[dimension])
}
