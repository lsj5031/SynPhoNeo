import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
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
  children: ReactNode
}

export function FilterPopover({ anchor, onClose, children }: FilterPopoverProps) {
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
    const unregister = pushOverlay(onClose)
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
  }, [onClose])

  return (
    <div ref={rootRef} className="filter-popover" style={style} role="dialog">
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
  singleSelect = false,
}: SearchableListProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [listHeight, setListHeight] = useState(0)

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

  return (
    <div className="filter-popover-body">
      <input
        ref={inputRef}
        className="filter-popover-search"
        type="text"
        aria-label={searchPlaceholder}
        placeholder={searchPlaceholder}
        value={search}
        onChange={(event) => onSearch(event.target.value)}
      />
      <div ref={listRef} className="filter-popover-list" role="listbox" aria-multiselectable={!singleSelect}>
        {loading ? (
          <>
            <div className="filter-row-placeholder" />
            <div className="filter-row-placeholder" />
            <div className="filter-row-placeholder" />
          </>
        ) : rows.length === 0 ? (
          <div className="filter-popover-empty">{emptyCopy}</div>
        ) : (
          <div className="filter-popover-window" style={{ height: rows.length * ROW_HEIGHT }}>
            {visibleRows.map((row, index) => (
              <button
                key={row.id}
                type="button"
                role="option"
                aria-selected={checked.has(row.id)}
                className="filter-row"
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