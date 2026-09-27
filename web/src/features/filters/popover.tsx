import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { pushOverlay } from '../../app/overlays'
import './filters.css'

/**
 * Shared filter popover layer (PRD §7.3): overlay (not page/drawer), 320px
 * wide, list area max 480px tall, search input auto-focused, no 确定 button,
 * click-outside closes (VAL-FLT-005/009), Esc via the overlay stack
 * (VAL-UI-015). Positioning is fixed below the trigger, flipped above when it
 * would overflow the viewport bottom.
 */

export const POPOVER_WIDTH = 320
export const POPOVER_MAX_HEIGHT = 480
export const ROW_HEIGHT = 40

/**
 * Pending-draft registry for the open dimension popover (audit issue 4).
 *
 * A check applies WITHOUT a confirm button (PRD §7.3 检查即生效, 300ms
 * debounce), so an ordinary dismissal — click-outside, Esc, lightbox open —
 * must FLUSH the pending draft instead of discarding it. Only a context
 * change (space switch, sign-out teardown) may CANCEL it: a stale selection
 * must never leak into another space or session. The popover body registers
 * its controls here; the chip bar owns the explicit close path.
 */
export interface PopoverDraftControls {
  /** Commit a pending draft now (ordinary dismissal). No-op when clean. */
  flush: () => void
  /** Drop a pending draft without committing (context change). */
  cancel: () => void
}

let draftControls: PopoverDraftControls | null = null

export function registerPopoverDraft(controls: PopoverDraftControls | null): void {
  draftControls = controls
}

/** Commit the open popover's pending draft (chip-bar close / lightbox open). */
export function flushPopoverDraft(): void {
  draftControls?.flush()
}

/** Drop the open popover's pending draft (space switch / sign-out). */
export function cancelPopoverDraft(): void {
  draftControls?.cancel()
}

/** One row of a dimension list (already DTO-shaped by the dimension popover). */
export interface FacetRow {
  id: number
  name: string
  /** Right-aligned count; only rendered when available (VAL-FLT-007). */
  count?: number
  /** Cover thumb URL (person/album only — never fabricated). */
  coverUrl?: string
}

export interface FilterPopoverProps {
  anchor: HTMLElement | null
  onClose: () => void
  ariaLabel: string
  children: ReactNode
}

export function FilterPopover({ anchor, onClose, ariaLabel, children }: FilterPopoverProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [style, setStyle] = useState<CSSProperties>({ position: 'fixed' })

  useLayoutEffect(() => {
    if (anchor === null) return
    const rect = anchor.getBoundingClientRect()
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - POPOVER_WIDTH - 8))
    const below = rect.bottom + 4
    const above = rect.top - POPOVER_MAX_HEIGHT - 4
    setStyle({
      position: 'fixed',
      left,
      top: below + POPOVER_MAX_HEIGHT <= window.innerHeight ? below : Math.max(8, above),
    })
  }, [anchor])

  useEffect(() => {
    const unregister = pushOverlay(() => {
      onClose()
      anchor?.focus()
    })
    function onPointerDown(event: PointerEvent): void {
      const root = rootRef.current
      if (root !== null && event.target instanceof Node && !root.contains(event.target)) {
        onClose()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      unregister()
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [anchor, onClose])

  return (
    <div ref={rootRef} className="filter-popover" style={style} role="dialog" aria-label={ariaLabel}>
      {children}
    </div>
  )
}

export interface SearchableListProps {
  /** Live search query ('' = all rows). */
  search: string
  onSearch: (value: string) => void
  searchPlaceholder: string
  loading: boolean
  /** Rows AFTER the search filter — already narrowed. */
  rows: FacetRow[]
  /** Rows currently checked in the draft selection. */
  checked: ReadonlySet<number>
  onToggle: (id: number) => void
  /** Honest empty-list copy when rows is empty and not loading. */
  emptyCopy: string
  /** Fetch failure copy; emptyCopy is reserved for successful empty results. */
  loadError?: string
  onRetry?: () => void
  /** Single-select dimension (folder, VAL-FLT-016): listbox is not multi-selectable. */
  singleSelect?: boolean
}

/**
 * Search input + virtualized checkbox list (PRD §7.3): bounded DOM rows
 * regardless of list length (VAL-FLT-006/027). Loading = exactly 3 gray
 * placeholder rows, no spinner (VAL-FLT-010).
 */
export function SearchableList({
  search,
  onSearch,
  searchPlaceholder,
  loading,
  rows,
  checked,
  onToggle,
  emptyCopy,
  loadError,
  onRetry,
  singleSelect = false,
}: SearchableListProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const listId = useId()
  const [scrollTop, setScrollTop] = useState(0)
  const [listHeight, setListHeight] = useState(0)
  const [activeId, setActiveId] = useState<number | null>(null)

  // Auto-focus the search input on open (VAL-FLT-005).
  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // Track the list viewport for virtualization (one listener, rAF-coalesced).
  useLayoutEffect(() => {
    const el = listRef.current
    if (el === null) return
    setListHeight(el.clientHeight)
    let frame: number | null = null
    const onScroll = () => {
      if (frame !== null) return
      frame = requestAnimationFrame(() => {
        frame = null
        setScrollTop(el.scrollTop)
      })
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => setListHeight(el.clientHeight))
    observer?.observe(el)
    return () => {
      el.removeEventListener('scroll', onScroll)
      if (frame !== null) cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [])

  const firstVisible = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 4)
  const lastVisible = Math.min(rows.length, Math.ceil((scrollTop + listHeight) / ROW_HEIGHT) + 4)
  const visibleRows = loading ? [] : rows.slice(firstVisible, lastVisible)
  const activeIndex = Math.max(0, rows.findIndex((row) => row.id === activeId))
  const activeRow = rows[activeIndex] ?? null
  const listEnabled = !loading && loadError === undefined && rows.length > 0

  useEffect(() => {
    setActiveId(rows[0]?.id ?? null)
    if (listRef.current !== null) {
      listRef.current.scrollTop = 0
      setScrollTop(0)
    }
  }, [rows])

  function moveActive(index: number): void {
    const nextIndex = Math.max(0, Math.min(rows.length - 1, index))
    const next = rows[nextIndex]
    if (next === undefined) return
    setActiveId(next.id)

    const list = listRef.current
    if (list === null) return
    const top = nextIndex * ROW_HEIGHT
    const bottom = top + ROW_HEIGHT
    const nextScrollTop =
      top < list.scrollTop
        ? top
        : bottom > list.scrollTop + list.clientHeight
          ? bottom - list.clientHeight
          : list.scrollTop
    if (nextScrollTop !== list.scrollTop) {
      list.scrollTop = nextScrollTop
      setScrollTop(nextScrollTop)
    }
  }

  function onListKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (!listEnabled) return
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        moveActive(activeIndex + 1)
        break
      case 'ArrowUp':
        event.preventDefault()
        moveActive(activeIndex - 1)
        break
      case 'PageDown':
        event.preventDefault()
        moveActive(activeIndex + Math.max(1, Math.floor(listHeight / ROW_HEIGHT) - 1))
        break
      case 'PageUp':
        event.preventDefault()
        moveActive(activeIndex - Math.max(1, Math.floor(listHeight / ROW_HEIGHT) - 1))
        break
      case 'Home':
        event.preventDefault()
        moveActive(0)
        break
      case 'End':
        event.preventDefault()
        moveActive(rows.length - 1)
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        if (activeRow !== null) onToggle(activeRow.id)
        break
    }
  }

  return (
    <div className="filter-popover-body">
      <input
        ref={inputRef}
        className="filter-popover-search"
        type="text"
        aria-label={searchPlaceholder}
        aria-controls={listId}
        placeholder={searchPlaceholder}
        value={search}
        onChange={(event) => onSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && listEnabled) {
            event.preventDefault()
            listRef.current?.focus()
          }
        }}
      />
      <div
        id={listId}
        ref={listRef}
        className="filter-popover-list"
        role={listEnabled ? 'listbox' : undefined}
        aria-label={listEnabled ? searchPlaceholder.replace(/搜索$/, '') : undefined}
        aria-multiselectable={listEnabled ? !singleSelect : undefined}
        aria-activedescendant={listEnabled && activeRow !== null ? `${listId}-option-${activeRow.id}` : undefined}
        tabIndex={listEnabled ? 0 : -1}
        onKeyDown={onListKeyDown}
      >
        {loading ? (
          <>
            <div className="filter-row-placeholder" />
            <div className="filter-row-placeholder" />
            <div className="filter-row-placeholder" />
          </>
        ) : loadError !== undefined ? (
          <div className="filter-popover-error" role="alert">
            <span>{loadError}</span>
            {onRetry !== undefined && (
              <button type="button" onClick={onRetry}>
                重试
              </button>
            )}
          </div>
        ) : rows.length === 0 ? (
          <div className="filter-popover-empty">{emptyCopy}</div>
        ) : (
          <div className="filter-popover-window" style={{ height: rows.length * ROW_HEIGHT }}>
            {visibleRows.map((row, index) => (
              <button
                key={row.id}
                type="button"
                role="option"
                id={`${listId}-option-${row.id}`}
                aria-selected={checked.has(row.id)}
                tabIndex={-1}
                className={`filter-row${firstVisible + index === activeIndex ? ' is-active' : ''}`}
                style={{ top: (firstVisible + index) * ROW_HEIGHT }}
                onClick={() => onToggle(row.id)}
              >
                {row.coverUrl !== undefined && (
                  <span className="filter-row-cover">
                    <img src={row.coverUrl} alt="" loading="lazy" />
                  </span>
                )}
                <span className="filter-row-name">{row.name}</span>
                {row.count !== undefined && <span className="filter-row-count">{row.count}</span>}
                <span className={`filter-row-check${checked.has(row.id) ? ' is-checked' : ''}`} aria-hidden="true">
                  {checked.has(row.id) ? '✓' : ''}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
