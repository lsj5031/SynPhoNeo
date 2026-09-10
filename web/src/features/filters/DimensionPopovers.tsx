import { useEffect, useMemo, useRef, useState } from 'react'
import { thumbUrl } from '../../api/client'
import type { Facets } from '../../api/types'
import { appActions, useAppStore } from '../../app/store'
import {
  dateInputToSeconds,
  dateQuickItems,
  dateRangeLabel,
  RATING_VALUES,
  secondsToDateInput,
  type ConditionDimension,
} from './conditions'
import { FilterPopover, SearchableList, type FacetRow } from './popover'
import { loadFacets } from './facetsCache'

/**
 * Dimension popover bodies (PRD §7.3): checked rows apply AFTER a 300ms
 * debounce — no immediate request, no 确定 button (VAL-FLT-008); rapid checks
 * coalesce into one commit. Closing discards a pending (not-yet-committed)
 * draft (VAL-FLT-009: click-outside dismisses without applying anything new).
 */

const APPLY_DEBOUNCE_MS = 300

/** Draft selection + 300ms debounced commit to the store. */
function useDimensionDraft(dimension: ConditionDimension, committed: number[]): {
  draft: ReadonlySet<number>
  toggle: (id: number) => void
} {
  const [draft, setDraft] = useState<number[]>(committed)
  const draftRef = useRef(draft)
  draftRef.current = draft
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    // Close/unmount discards a pending draft (VAL-FLT-009).
    if (timerRef.current !== null) clearTimeout(timerRef.current)
  }, [])

  function toggle(id: number): void {
    setDraft((prev) => {
      const next = prev.includes(id) ? prev.filter((entry) => entry !== id) : [...prev, id]
      draftRef.current = next
      return next
    })
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      appActions.setCondition(dimension, draftRef.current)
    }, APPLY_DEBOUNCE_MS)
  }

  return { draft: useMemo(() => new Set(draft), [draft]), toggle }
}

/** Facet list rows → FacetRow (cover only for person/album — never fabricated). */
function facetRows(
  entries: { id: number; name: string; count?: number; coverId?: number; coverCacheKey?: string }[],
  withCover: boolean,
): FacetRow[] {
  return entries.map((entry) => ({
    id: entry.id,
    name: entry.name,
    ...(entry.count !== undefined ? { count: entry.count } : {}),
    ...(withCover && entry.coverId !== undefined && entry.coverCacheKey !== undefined
      ? { coverUrl: thumbUrl(entry.coverId, entry.coverCacheKey, 'sm') }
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
  const [facets, setFacets] = useState<Facets | null>(null)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const { draft, toggle } = useDimensionDraft(conditionKey(dimension), committed)
  // Popovers list the ACTIVE space's facet values (VAL-EX-008/012).
  const space = useAppStore((state) => state.space)

  useEffect(() => {
    let active = true
    setLoading(true)
    loadFacets(space)
      .then((data) => {
        if (!active) return
        setFacets(data)
        setLoading(false)
      })
      .catch(() => {
        // Facets unreachable: the popover shows the honest empty state; the
        // gateway's own error surface handles the session/network lanes.
        if (!active) return
        setFacets(null)
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [dimension, space])

  const { rows, emptyCopy, placeholder } = useMemo(() => {
    const entries = facets?.[facetKey(dimension)] ?? []
    const raw = facetRows(entries, dimension === 'album' || dimension === 'person')
    const query = search.trim().toLowerCase()
    const filtered = query === '' ? raw : raw.filter((row) => row.name.toLowerCase().includes(query))
    return {
      rows: filtered,
      emptyCopy: dimension === 'person' ? '暂无人物' : `暂无${labelFor(dimension)}`,
      placeholder: `${labelFor(dimension)}搜索`,
    }
  }, [facets, search, dimension])

  return (
    <FilterPopover anchor={anchor} onClose={onClose}>
      <SearchableList
        search={search}
        onSearch={setSearch}
        searchPlaceholder={placeholder}
        loading={loading}
        rows={rows}
        checked={draft}
        onToggle={toggle}
        emptyCopy={emptyCopy}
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
  const [facets, setFacets] = useState<Facets | null>(null)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState<number | null>(committed)
  const space = useAppStore((state) => state.space)

  useEffect(() => {
    let active = true
    setLoading(true)
    loadFacets(space)
      .then((data) => {
        if (!active) return
        setFacets(data)
        setLoading(false)
      })
      .catch(() => {
        if (!active) return
        setFacets(null)
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [space])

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
    <FilterPopover anchor={anchor} onClose={onClose}>
      <SearchableList
        search={search}
        onSearch={setSearch}
        searchPlaceholder="文件夹搜索"
        loading={loading}
        rows={rows}
        checked={draft !== null ? new Set([draft]) : new Set()}
        onToggle={toggle}
        emptyCopy="暂无文件夹"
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
  const { draft, toggle } = useDimensionDraft('ratings', committed)
  const rows: FacetRow[] = RATING_VALUES.map((value) => ({ id: value, name: String(value) }))
  return (
    <FilterPopover anchor={anchor} onClose={onClose}>
      <SearchableList
        search=""
        onSearch={() => {}}
        searchPlaceholder="评分搜索"
        loading={false}
        rows={rows}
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

  useEffect(() => () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
  }, [])

  function commit(nextFrom: string, nextTo: string): void {
    // Empty/invalid input → null clears that side; both empty = no date
    // condition.
    appActions.setDateRange(dateInputToSeconds(nextFrom), dateInputToSeconds(nextTo))
  }

  function schedule(nextFrom: string, nextTo: string): void {
    setDraftFrom(nextFrom)
    setDraftTo(nextTo)
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      commit(nextFrom, nextTo)
    }, APPLY_DEBOUNCE_MS)
  }

  return (
    <FilterPopover anchor={anchor} onClose={onClose}>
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
                setDraftFrom(secondsToDateInput(item.from))
                setDraftTo(secondsToDateInput(item.to))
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