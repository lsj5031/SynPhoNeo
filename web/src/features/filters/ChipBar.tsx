import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AppState } from '../../app/store'
import type { Facets } from '../../api/types'
import { appActions, appStore, useAppStore } from '../../app/store'
import { hasAnyCondition } from './conditions'
import { getCachedFacets, loadFacets, subscribeFacets } from './facetsCache'
import { DatePopover, FolderPopover, RatingPopover, SearchDimensionPopover } from './DimensionPopovers'
import { flushPopoverDraft } from './popover'

/**
 * Filter chip bar (PRD §7.3): one button per available dimension — a
 * dimension whose facet key is missing from /api/facets is NOT rendered
 * (VAL-FLT-002/UI-011); an empty facet still renders its button with an
 * honest empty popover (VAL-FLT-004). Selected values appear as removable
 * chips with a 「+N」 overflow when they exceed one line; 「清空」 appears only
 * when a condition exists. Keyword mode (D3) greys every chip with the hint
 * 「关键词搜索暂不能叠加其他条件」 and makes them no-ops (VAL-FLT-021).
 */

export type DimensionId = 'date' | 'person' | 'album' | 'camera' | 'lens' | 'tag' | 'rating' | 'folder'

interface DimensionDef {
  id: DimensionId
  label: string
  /** Facets key backing this dimension; undefined = always available. */
  facetKey?: 'person' | 'album' | 'camera' | 'lens' | 'tag' | 'folder'
}

const DIMENSIONS: readonly DimensionDef[] = [
  { id: 'date', label: '日期' },
  { id: 'person', label: '人物', facetKey: 'person' },
  { id: 'album', label: '相册', facetKey: 'album' },
  { id: 'camera', label: '相机', facetKey: 'camera' },
  { id: 'lens', label: '镜头', facetKey: 'lens' },
  { id: 'tag', label: '标签', facetKey: 'tag' },
  { id: 'rating', label: '评分' },
  { id: 'folder', label: '文件夹', facetKey: 'folder' },
]

function dimensionAvailable(
  dim: DimensionDef,
  facets: Facets | null,
  space: 'personal' | 'shared',
  facetError: boolean,
): boolean {
  if (dim.facetKey === undefined) {
    // 日期 is a core dimension; 评分 needs hasRating (VAL-FLT-003). Both are
    // optimistic before the first fetch (this DSM exposes every P0 dimension).
    return dim.id === 'date' ? true : facets === null ? !facetError : facets.hasRating
  }
  // Optimistic before the first fetch (all P0 keys exist on this DSM);
  // once known, a missing key hides its button (VAL-FLT-002/UI-011).
  if (facets === null) return !facetError
  if ((facets as unknown as Record<string, unknown>)[dim.facetKey] === undefined) return false
  // Shared space (VAL-EX-012): an EMPTY facet array means the dimension has
  // no data in 共享 — hide its button instead of offering an always-empty
  // popover. Personal keeps the honest-empty popover (VAL-FLT-004): the
  // key-presence rule above still renders empty personal facets.
  if (space === 'shared') {
    const entries = facets[dim.facetKey]
    return Array.isArray(entries) && entries.length > 0
  }
  return true
}

/** Chip bar overflow: how many chips fit one line (pure, unit-testable). */
export function computeChipFit(
  chips: { key: string; width: number }[],
  availableWidth: number,
  gap: number,
): { visible: string[]; overflow: string[] } {
  const visible: string[] = []
  let used = 0
  for (const chip of chips) {
    const next = used === 0 ? chip.width : used + gap + chip.width
    if (next <= availableWidth) {
      visible.push(chip.key)
      used = next
    } else {
      break
    }
  }
  return { visible, overflow: chips.slice(visible.length).map((chip) => chip.key) }
}

interface Chip {
  key: string
  label: string
  onRemove: () => void
}

// A module-level registry lets the grid dismiss an open popover when a cell
// opens the lightbox (VAL-LB-022: lightbox on top, popover never layered above).
let dismissOpenPopover: (() => void) | null = null

export function registerOpenPopover(dismiss: (() => void) | null): void {
  dismissOpenPopover = dismiss
}

/** Close any open filter popover (grid cell open → lightbox stacking). */
export function dismissFilterPopover(): void {
  dismissOpenPopover?.()
}

type Selection = Pick<AppState, 'keyword' | 'albumIds' | 'personIds' | 'cameraIds' | 'lensIds' | 'tagIds' | 'ratings' | 'itemType' | 'dateFrom' | 'dateTo' | 'folderId'>

export function ChipBar() {
  const keyword = useAppStore((state) => state.keyword)
  const keywordMode = keyword.trim() !== ''
  const albumIds = useAppStore((state) => state.albumIds)
  const personIds = useAppStore((state) => state.personIds)
  const cameraIds = useAppStore((state) => state.cameraIds)
  const lensIds = useAppStore((state) => state.lensIds)
  const tagIds = useAppStore((state) => state.tagIds)
  const ratings = useAppStore((state) => state.ratings)
  const itemType = useAppStore((state) => state.itemType)
  const view = useAppStore((state) => state.view)
  const dateFrom = useAppStore((state) => state.dateFrom)
  const dateTo = useAppStore((state) => state.dateTo)
  const folderId = useAppStore((state) => state.folderId)
  const selection = useMemo(() => ({ keyword, albumIds, personIds, cameraIds, lensIds, tagIds, ratings, itemType, dateFrom, dateTo, folderId }),
    [keyword, albumIds, personIds, cameraIds, lensIds, tagIds, ratings, itemType, dateFrom, dateTo, folderId])
  // The chip bar renders the ACTIVE space's facets (VAL-EX-005/012): a
  // space switch swaps the cache entry and fires the new space's fetch when
  // it is still missing — personal entries never render in 共享.
  const space = useAppStore((state) => state.space)

  const [facetState, setFacetState] = useState<{ space: typeof space; facets: Facets | null }>(() => ({ space, facets: getCachedFacets(space) }))
  const facets = facetState.space === space ? facetState.facets : getCachedFacets(space)
  const facetGeneration = useRef(0)
  const [facetError, setFacetError] = useState(false)
  const [open, setOpen] = useState<DimensionId | null>(null)
  // Collapses the dimension buttons only; selected chips and 清空 stay visible.
  const [dimensionsCollapsed, setDimensionsCollapsed] = useState(false)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const triggerRefs = useRef(new Map<DimensionId, HTMLButtonElement>())

  useEffect(
    () =>
      subscribeFacets(() => {
        const next = getCachedFacets(appStore.getState().space)
        setFacetState({ space: appStore.getState().space, facets: next })
        if (next !== null) setFacetError(false)
      }),
    [],
  )
  useEffect(() => {
    setFacetState({ space, facets: getCachedFacets(space) })
    setFacetError(false)
    let active = true
    const generation = ++facetGeneration.current
    const timer = setTimeout(() => { void loadFacets(space)
      .then((next) => {
        if (!active || generation !== facetGeneration.current) return
        setFacetState({ space, facets: next })
        setFacetError(false)
      })
      .catch(() => {
        if (!active || generation !== facetGeneration.current) return
        setFacetState({ space, facets: null })
        setFacetError(true)
      })
    }, 0) // let the active grid start its metadata before optional enumeration
    return () => {
      clearTimeout(timer)
      facetGeneration.current++
      active = false
    }
  }, [space])
  // web-session-restore: the boot-restored condition ids may reference facet
  // entries that no longer exist — drop them once the boot space's facets
  // land (one-shot, personal only; see appActions.reconcileFacetConditions).
  useEffect(() => {
    if (facets !== null && space === 'personal') appActions.reconcileFacetConditions(facets)
  }, [facets, space])

  // Closing FLUSHES a pending debounced check (audit issue 4: a check applies
  // without a confirm button, so dismissing it must not silently drop it) and
  // unregisters the lightbox-stacking dismiss (VAL-LB-022). A context change
  // (space switch/sign-out) cancels the draft instead of flushing it.
  const close = (): void => {
    flushPopoverDraft()
    setOpen(null)
    setAnchor(null)
    registerOpenPopover(null)
  }

  const openDimension = (id: DimensionId): void => {
    if (keywordMode) return // greyed chips are no-ops (VAL-FLT-021)
    if (facets === null) retryFacets()
    const button = triggerRefs.current.get(id)
    setAnchor(button ?? null)
    setOpen(id)
    registerOpenPopover(close)
  }

  const dimensions = useMemo(
    () => DIMENSIONS.filter((dim) => dimensionAvailable(dim, facets, space, facetError)),
    [facets, space, facetError],
  )

  const retryFacets = (): void => {
    const generation = ++facetGeneration.current
    setFacetError(false)
    void loadFacets(space)
      .then((next) => {
        if (generation !== facetGeneration.current || appStore.getState().space !== space) return
        setFacetState({ space, facets: next })
        setFacetError(false)
      })
      .catch(() => {
        if (generation !== facetGeneration.current || appStore.getState().space !== space) return
        setFacetState({ space, facets: null })
        setFacetError(true)
      })
  }

  const selectedCounts = useMemo(() => {
    const counts: Record<DimensionId, number> = {
      date: selection.dateFrom !== null || selection.dateTo !== null ? 1 : 0,
      person: selection.personIds.length,
      album: selection.albumIds.length,
      camera: selection.cameraIds.length,
      lens: selection.lensIds.length,
      tag: selection.tagIds.length,
      rating: selection.ratings.length,
      folder: selection.folderId !== null ? 1 : 0,
    }
    return counts
  }, [selection])

  const activeCount = Object.values(selectedCounts).reduce((sum, count) => sum + count, 0)
  const hasConditions = hasAnyCondition(selection)

  const chips = useMemo(() => buildChips(selection, facets), [selection, facets])

  // Measure chip fit so the bar collapses overflow into a 「+N」 button (the
  // +N + 清空 buttons reserve their own width). A hidden measuring row owns the
  // refs; the visible bar renders the fitted subset.
  const barRef = useRef<HTMLDivElement | null>(null)
  const chipRefs = useRef(new Map<string, HTMLButtonElement>())
  const [expanded, setExpanded] = useState(false)
  const [chipFit, setChipFit] = useState<{ visible: string[]; overflow: string[] }>({
    visible: chips.map((chip) => chip.key),
    overflow: [],
  })
  const hasConditionsForFit = hasConditions
  useLayoutEffect(() => {
    const bar = barRef.current
    if (bar === null) return
    const measured = chips.map((chip) => ({
      key: chip.key,
      width: chipRefs.current.get(chip.key)?.getBoundingClientRect().width ?? 0,
    }))
    // Unmeasurable bar (0 width — jsdom/no layout yet): never collapse.
    if (bar.clientWidth <= 0) {
      setChipFit({ visible: chips.map((chip) => chip.key), overflow: [] })
      return
    }
    const gap = 6
    let available = bar.clientWidth
    // Reserve the 清空 button when it will render.
    if (hasConditionsForFit) available -= 56
    let fit = computeChipFit(measured, available, gap)
    // Reserve the +N button when the first pass overflows.
    if (fit.overflow.length > 0) {
      fit = computeChipFit(measured, available - 44, gap)
    }
    setChipFit(fit)
  }, [chips, hasConditionsForFit, expanded])

  const visibleChips = chips.filter((chip) => chipFit.visible.includes(chip.key))
  const overflowChips = chips.filter((chip) => chipFit.overflow.includes(chip.key))

  // Hidden measuring row: every chip rendered invisibly so widths are real.
  const measureRow = (
    <div className="filter-chip-measure" aria-hidden="true">
      {chips.map((chip) => (
        <ChipView key={chip.key} chip={chip} chipRefs={chipRefs} />
      ))}
    </div>
  )

  const shownChips = expanded ? chips : visibleChips
  const showOverflowButton = !expanded && overflowChips.length > 0

  return (
    <nav ref={barRef} className="chip-bar" aria-label="筛选条件">
      {view === 'timeline' && (
        <div className="filter-type-switch" role="group" aria-label="媒体类型">
          {([null, 'photo', 'video'] as const).map((type) => (
            <button
              key={type ?? 'all'}
              type="button"
              className={`filter-chip-button${itemType === type ? ' has-selection' : ''}${keywordMode ? ' is-greyed' : ''}`}
              aria-pressed={itemType === type}
              disabled={keywordMode}
              onClick={() => appActions.setItemType(type)}
            >
              {type === null ? '全部' : type === 'photo' ? '照片' : '视频'}
            </button>
          ))}
        </div>
      )}
      {dimensions.length > 0 && (
        <button
          type="button"
          className={`filter-chip-button${activeCount > 0 ? ' has-selection' : ''}`}
          aria-expanded={!dimensionsCollapsed}
          onClick={() => {
            close()
            setDimensionsCollapsed((prev) => !prev)
          }}
        >
          {activeCount > 0 ? `筛选 ${activeCount}` : '筛选'} {dimensionsCollapsed ? '▸' : '▾'}
        </button>
      )}
      {!dimensionsCollapsed && dimensions.map((dim) => {
        const count = selectedCounts[dim.id]
        const greyed = keywordMode
        return (
          <button
            key={dim.id}
            ref={(node) => {
              if (node !== null) triggerRefs.current.set(dim.id, node)
            }}
            type="button"
            className={`filter-chip-button${count > 0 ? ' has-selection' : ''}${greyed ? ' is-greyed' : ''}`}
            disabled={greyed}
            onClick={() => openDimension(dim.id)}
          >
            {count > 0 ? `${dim.label} ${count}` : dim.label}
          </button>
        )
      })}
      {facetError && (
        <span className="filter-load-error" role="status">
          筛选项加载失败
          <button type="button" onClick={retryFacets}>
            重试
          </button>
        </span>
      )}
      {keywordMode && <span className="filter-keyword-hint">关键词搜索暂不能叠加其他条件</span>}
      {shownChips.map((chip) => (
        <ChipView key={chip.key} chip={chip} chipRefs={chipRefs} />
      ))}
      {showOverflowButton && (
        <button
          type="button"
          className="filter-chip-overflow"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          +{overflowChips.length}
        </button>
      )}
      {hasConditions && !keywordMode && (
        <button type="button" className="filter-clear" onClick={() => appActions.clearConditions()}>
          清空
        </button>
      )}
      {open !== null && (
        <OpenPopover id={open} anchor={anchor} onClose={close} selection={selection} />
      )}
      {measureRow}
    </nav>
  )
}

function ChipView({
  chip,
  chipRefs,
}: {
  chip: Chip
  chipRefs: React.RefObject<Map<string, HTMLButtonElement>>
}) {
  return (
    <button
      ref={(node) => {
        if (node !== null) chipRefs.current.set(chip.key, node)
      }}
      type="button"
      className="filter-chip"
      onClick={chip.onRemove}
      title={chip.label}
    >
      {chip.label} ×
    </button>
  )
}

function OpenPopover({
  id,
  anchor,
  onClose,
  selection,
}: {
  id: DimensionId
  anchor: HTMLElement | null
  onClose: () => void
  selection: Selection
}) {
  switch (id) {
    case 'date':
      return <DatePopover anchor={anchor} onClose={onClose} from={selection.dateFrom} to={selection.dateTo} />
    case 'rating':
      return <RatingPopover anchor={anchor} onClose={onClose} committed={selection.ratings} />
    case 'person':
      return (
        <SearchDimensionPopover anchor={anchor} onClose={onClose} dimension="person" committed={selection.personIds} />
      )
    case 'album':
      return (
        <SearchDimensionPopover anchor={anchor} onClose={onClose} dimension="album" committed={selection.albumIds} />
      )
    case 'camera':
      return (
        <SearchDimensionPopover anchor={anchor} onClose={onClose} dimension="camera" committed={selection.cameraIds} />
      )
    case 'lens':
      return <SearchDimensionPopover anchor={anchor} onClose={onClose} dimension="lens" committed={selection.lensIds} />
    case 'tag':
      return <SearchDimensionPopover anchor={anchor} onClose={onClose} dimension="tag" committed={selection.tagIds} />
    case 'folder':
      return <FolderPopover anchor={anchor} onClose={onClose} committed={selection.folderId} />
  }
}

/** Selected values → removable chips (name from facets; rating/date are static). */
function buildChips(selection: Selection, facets: Facets | null): Chip[] {
  const chips: Chip[] = []
  const facetName = (dimension: 'person' | 'album' | 'camera' | 'lens' | 'tag' | 'folder', id: number): string | null => {
    const entry = facets?.[dimension]?.find((row) => row.id === id)
    return entry?.name ?? null
  }
  const push = (key: string, label: string, onRemove: () => void): void => {
    if (label !== '') chips.push({ key, label, onRemove })
  }
  if (selection.itemType !== null) {
    push('item-type', selection.itemType === 'photo' ? '照片' : '视频', () => appActions.setItemType(null))
  }
  for (const id of selection.personIds) {
    const name = facetName('person', id)
    if (name !== null)
      push(`person-${id}`, name, () =>
        appActions.setCondition('personIds', selection.personIds.filter((entry) => entry !== id)),
      )
  }
  for (const id of selection.albumIds) {
    const name = facetName('album', id)
    if (name !== null)
      push(`album-${id}`, name, () =>
        appActions.setCondition('albumIds', selection.albumIds.filter((entry) => entry !== id)),
      )
  }
  for (const id of selection.cameraIds) {
    const name = facetName('camera', id)
    if (name !== null)
      push(`camera-${id}`, name, () =>
        appActions.setCondition('cameraIds', selection.cameraIds.filter((entry) => entry !== id)),
      )
  }
  for (const id of selection.lensIds) {
    const name = facetName('lens', id)
    if (name !== null)
      push(`lens-${id}`, name, () =>
        appActions.setCondition('lensIds', selection.lensIds.filter((entry) => entry !== id)),
      )
  }
  for (const id of selection.tagIds) {
    const name = facetName('tag', id)
    if (name !== null)
      push(`tag-${id}`, name, () =>
        appActions.setCondition('tagIds', selection.tagIds.filter((entry) => entry !== id)),
      )
  }
  if (selection.folderId !== null) {
    const name = facetName('folder', selection.folderId)
    if (name !== null) push(`folder-${selection.folderId}`, name, () => appActions.setFolderId(null))
  }
  for (const rating of selection.ratings) {
    push(`rating-${rating}`, String(rating), () =>
      appActions.setCondition('ratings', selection.ratings.filter((entry) => entry !== rating)),
    )
  }
  if (selection.dateFrom !== null || selection.dateTo !== null) {
    const from = selection.dateFrom
    const to = selection.dateTo
    push(
      'date-range',
      dateRangeChipLabel(from, to),
      () => appActions.setDateRange(null, null),
    )
  }
  // Keyword mode's clear path: the active keyword renders as a removable
  // chip 「synphoneo ×」 — clicking × exits keyword mode (VAL-FLT-022).
  const keyword = selection.keyword.trim()
  if (keyword !== '') {
    push(`keyword-${keyword}`, keyword, () => appActions.clearKeyword())
  }
  return chips
}

function dateRangeChipLabel(from: number | null, to: number | null): string {
  const fromText = from === null ? '' : new Date(from * 1000).toISOString().slice(0, 10)
  const toText = to === null ? '' : new Date(to * 1000).toISOString().slice(0, 10)
  if (fromText !== '' && toText !== '') return `${fromText} — ${toText}`
  return fromText !== '' ? `${fromText} —` : `— ${toText}`
}
