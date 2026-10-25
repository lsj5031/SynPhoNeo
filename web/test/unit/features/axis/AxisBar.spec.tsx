import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { AxisBar } from '../../../../src/features/axis/AxisBar'
import {
  AXIS_PAD,
  applyCollision,
  bucketAtFraction,
  buildAxisModel,
  formatYearMonth,
  fractionToScrollTop,
  labelTop,
  snapToYearFraction,
} from '../../../../src/features/axis/axisModel'
import { computeLayout, yAtOffset, type Layout } from '../../../../src/features/timeline/layout'
import { seededLibraryBuckets } from '../timeline/fixtures'
import type { Bucket } from '../../../../src/api/types'

/**
 * Axis bar component (PRD §5.3/§7.4) against the seeded-library layout.
 * jsdom cannot measure layout — the pointer mapping falls back to the
 * `height` prop when getBoundingClientRect() reports zeros, which keeps the
 * drag/click math deterministic here; visual geometry (40/72px widths, label
 * typography, accent bar) is asserted on the stylesheet plus agent-browser
 * computed styles in the feature handoff.
 */

const AXIS_CSS = readFileSync('src/features/axis/axis.css', 'utf8')

const HEIGHT = 1032
const COLS = 5
const layout = computeLayout(seededLibraryBuckets(), COLS, 160, 2, 28)

function makeScrollEl(): HTMLDivElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  return el
}

interface Harness {
  scrollEl: HTMLDivElement
  onDragChange: ReturnType<typeof vi.fn>
  rerender: (props: { layout: Layout; scrollTop?: number }) => void
}

function mountAxis(props: { layout?: Layout; scrollTop?: number } = {}): Harness {
  const scrollEl = makeScrollEl()
  const onDragChange = vi.fn()
  const view = render(
    <AxisBar
      layout={props.layout ?? layout}
      height={HEIGHT}
      scrollTop={props.scrollTop ?? 0}
      scrollEl={() => scrollEl}
      onDragChange={onDragChange}
    />,
  )
  return {
    scrollEl,
    onDragChange,
    rerender: (next) => {
      view.rerender(
        <AxisBar
          layout={next.layout}
          height={HEIGHT}
          scrollTop={next.scrollTop ?? 0}
          scrollEl={() => scrollEl}
          onDragChange={onDragChange}
        />,
      )
    },
  }
}

function axisEl(): HTMLElement {
  const el = document.querySelector('.axis')
  expect(el, '.axis rendered').toBeTruthy()
  return el as HTMLElement
}

function yearLabels(): HTMLElement[] {
  return Array.from(document.querySelectorAll('.axis-year')) as HTMLElement[]
}

function labelForYear(year: number): HTMLElement | null {
  return (document.querySelector(`.axis-year[data-year="${year}"]`) as HTMLElement) ?? null
}

/** clientY that maps to the given fraction (jsdom rect.top = 0). */
const clientYForFraction = (fraction: number): number => AXIS_PAD + fraction * (HEIGHT - 2 * AXIS_PAD)

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('presence and expansion (VAL-AXIS-001/002)', () => {
  it('renders one label per seeded year in descending order', () => {
    mountAxis()
    const labels = yearLabels()
    expect(labels.map((l) => l.textContent)).toEqual([
      '2026', '2025', '2024', '2023', '2022', '2021', '2020', '2019', '2018', '2017',
    ])
  })

  it('is collapsed when idle and expands on hover, collapsing again on leave', () => {
    const h = mountAxis()
    expect(axisEl().className).not.toContain('is-expanded')
    fireEvent.pointerEnter(axisEl(), { clientY: 400 })
    expect(axisEl().className).toContain('is-expanded')
    fireEvent.pointerMove(axisEl(), { clientY: 420 })
    expect(axisEl().className).toContain('is-expanded')
    fireEvent.pointerLeave(axisEl())
    expect(axisEl().className).not.toContain('is-expanded')
    expect(h.scrollEl.scrollTop).toBe(0) // hover alone never scrolls
  })

  it('stays expanded for the whole drag and collapses after release', () => {
    mountAxis()
    fireEvent.pointerEnter(axisEl(), { clientY: 300 })
    fireEvent.pointerDown(axisEl(), { clientY: 300, pointerId: 1 })
    fireEvent.pointerMove(axisEl(), { clientY: 500 })
    fireEvent.pointerLeave(axisEl()) // pointer strays off-axis mid-drag (captured)
    expect(axisEl().className).toContain('is-expanded')
    fireEvent.pointerUp(axisEl(), { pointerId: 1 })
    expect(axisEl().className).not.toContain('is-expanded')
  })

  it('positions labels at their count-proportional tops (D10, VAL-AXIS-003)', () => {
    mountAxis()
    for (const label of yearLabels()) {
      const year = Number(label.dataset.year)
      const buckets = seededLibraryBuckets()
      const first = buckets.findIndex((b) => b.year === year)
      const prefix = buckets.slice(0, first).reduce((sum, b) => sum + b.count, 0)
      const total = buckets.reduce((sum, b) => sum + b.count, 0)
      const expected = labelTop(prefix / total, HEIGHT)
      expect(Number.parseFloat(label.style.top)).toBeCloseTo(expected, 3)
    }
  })
})

describe('current-year highlight (VAL-AXIS-013)', () => {
  it('marks the viewport-top year and follows scroll updates without axis interaction', () => {
    const h = mountAxis({ scrollTop: 0 })
    // At the top the newest year (2026) is current.
    expect(labelForYear(2026)?.className).toContain('is-current')
    expect(labelForYear(2023)?.className).not.toContain('is-current')

    // Wheel-scroll the grid into 2023's landing position — highlight moves.
    const first2023 = seededLibraryBuckets().findIndex((b) => b.year === 2023)
    const prefix2023 = seededLibraryBuckets().slice(0, first2023).reduce((sum, b) => sum + b.count, 0)
    const scrolled = yAtOffset(layout, prefix2023).y
    h.rerender({ layout, scrollTop: scrolled })
    expect(labelForYear(2023)?.className).toContain('is-current')
    expect(labelForYear(2026)?.className).not.toContain('is-current')
  })
})

describe('keyboard axis control', () => {
  it('exposes a labeled slider and supports arrow, page, Home, and End keys', () => {
    const h = mountAxis()
    const axis = axisEl()
    expect(axis.getAttribute('role')).toBe('slider')
    expect(axis.getAttribute('aria-label')).toBe('时间轴')
    expect(axis.getAttribute('aria-orientation')).toBe('vertical')
    expect(axis.getAttribute('aria-valuenow')).toBe('0')
    axis.focus()

    fireEvent.keyDown(axis, { key: 'End' })
    expect(h.scrollEl.scrollTop).toBe(fractionToScrollTop(layout, 1))
    h.rerender({ layout, scrollTop: h.scrollEl.scrollTop })
    expect(axisEl().getAttribute('aria-valuenow')).toBe('100')

    fireEvent.keyDown(axisEl(), { key: 'ArrowUp' })
    expect(h.scrollEl.scrollTop).toBe(fractionToScrollTop(layout, 0.99))
    fireEvent.keyDown(axisEl(), { key: 'Home' })
    expect(h.scrollEl.scrollTop).toBe(0)
    fireEvent.keyDown(axisEl(), { key: 'PageDown' })
    expect(h.scrollEl.scrollTop).toBeGreaterThan(0)
  })
})

describe('floating label and hover band (VAL-AXIS-009)', () => {
  it('shows 「YYYY 年 M 月」 following the pointer on hover', () => {
    mountAxis()
    const y = 500
    fireEvent.pointerEnter(axisEl(), { clientY: y })
    const float = document.querySelector('.axis-float') as HTMLElement | null
    expect(float).toBeTruthy()
    const expected = bucketAtFraction(layout, (y - AXIS_PAD) / (HEIGHT - 2 * AXIS_PAD))
    expect(float!.textContent).toBe(formatYearMonth(expected!.year, expected!.month))
    expect(float!.style.top).toBe(`${y}px`)
    const band = document.querySelector('.axis-band') as HTMLElement | null
    expect(band).toBeTruthy()
    expect(band!.style.top).toBe(`${y - 12}px`)
  })

  it('tracks the pointer: a second position moves the label and changes the month', () => {
    mountAxis()
    fireEvent.pointerEnter(axisEl(), { clientY: 200 })
    fireEvent.pointerMove(axisEl(), { clientY: 700 })
    const float = document.querySelector('.axis-float') as HTMLElement
    expect(float.style.top).toBe('700px')
    const expected = bucketAtFraction(layout, (700 - AXIS_PAD) / (HEIGHT - 2 * AXIS_PAD))
    expect(float.textContent).toBe(formatYearMonth(expected!.year, expected!.month))
  })

  it('disappears on leave', () => {
    mountAxis()
    fireEvent.pointerEnter(axisEl(), { clientY: 300 })
    expect(document.querySelector('.axis-float')).toBeTruthy()
    fireEvent.pointerLeave(axisEl())
    expect(document.querySelector('.axis-float')).toBeNull()
    expect(document.querySelector('.axis-band')).toBeNull()
  })
})

describe('click = jump (VAL-AXIS-010/020)', () => {
  it('clicking a year label position lands the viewport top on that year', () => {
    const h = mountAxis()
    const buckets = seededLibraryBuckets()
    const first2021 = buckets.findIndex((b) => b.year === 2021)
    const prefix2021 = buckets.slice(0, first2021).reduce((sum, b) => sum + b.count, 0)
    const total = buckets.reduce((sum, b) => sum + b.count, 0)
    const fraction = prefix2021 / total
    fireEvent.pointerDown(axisEl(), { clientY: clientYForFraction(fraction), pointerId: 1 })
    fireEvent.pointerUp(axisEl(), { pointerId: 1 })
    expect(h.scrollEl.scrollTop).toBe(fractionToScrollTop(layout, fraction))
    // The landed position binary-searches back to 2021 (VAL-AXIS-012 mechanics).
    const landed = yAtOffset(layout, Math.round(fraction * layout.totalItems))
    expect(landed.bucketIndex).toBe(first2021)
  })

  it('clicking the empty space ABOVE the top label jumps to scrollTop 0', () => {
    const h = mountAxis()
    fireEvent.pointerDown(axisEl(), { clientY: 3, pointerId: 1 })
    fireEvent.pointerUp(axisEl(), { pointerId: 1 })
    expect(h.scrollEl.scrollTop).toBe(0)
  })

  it('clicking BELOW the bottom label jumps to the end of the library', () => {
    const h = mountAxis()
    fireEvent.pointerDown(axisEl(), { clientY: HEIGHT - 2, pointerId: 1 })
    fireEvent.pointerUp(axisEl(), { pointerId: 1 })
    expect(h.scrollEl.scrollTop).toBe(yAtOffset(layout, layout.totalItems - 1).y)
    expect(h.scrollEl.scrollTop).toBeGreaterThanOrEqual(fractionToScrollTop(layout, 0.999))
  })

  it('signals the drag lifecycle around every click (settle suspension)', () => {
    const h = mountAxis()
    fireEvent.pointerDown(axisEl(), { clientY: 400, pointerId: 1 })
    expect(h.onDragChange).toHaveBeenNthCalledWith(1, true)
    fireEvent.pointerUp(axisEl(), { pointerId: 1 })
    expect(h.onDragChange).toHaveBeenNthCalledWith(2, false)
  })
})

describe('drag = continuous scrollTop writes (VAL-AXIS-005/006 mechanism)', () => {
  it('writes scrollTop at press and every move, then releases', () => {
    const h = mountAxis()
    const renderedYears = applyCollision(buildAxisModel(layout).years, HEIGHT).filter((y) => y.year > 0)
    const expectedFor = (clientY: number) => {
      const fraction = Math.min(Math.max((clientY - AXIS_PAD) / (HEIGHT - 2 * AXIS_PAD), 0), 1)
      return fractionToScrollTop(layout, snapToYearFraction(renderedYears, fraction, HEIGHT))
    }
    fireEvent.pointerEnter(axisEl(), { clientY: 300 })
    fireEvent.pointerDown(axisEl(), { clientY: 300, pointerId: 1 })
    const first = h.scrollEl.scrollTop
    expect(first).toBeGreaterThan(0)

    const samples: number[] = [first]
    for (const y of [400, 550, 720]) {
      fireEvent.pointerMove(axisEl(), { clientY: y })
      samples.push(h.scrollEl.scrollTop)
    }
    // Strictly increasing — the grid follows the pointer in real time.
    for (let i = 1; i < samples.length; i++) expect(samples[i]!).toBeGreaterThan(samples[i - 1]!)
    // Each sample matches the (year-snapped) proportional mapping exactly.
    const fractions = [300, 400, 550, 720]
    samples.forEach((sample, i) => expect(sample).toBe(expectedFor(fractions[i]!)))

    fireEvent.pointerUp(axisEl(), { pointerId: 1 })
    expect(h.onDragChange).toHaveBeenCalledWith(true)
    expect(h.onDragChange).toHaveBeenLastCalledWith(false)
  })

  it('clamps drags beyond the track ends to the extremes', () => {
    const h = mountAxis()
    fireEvent.pointerDown(axisEl(), { clientY: -50, pointerId: 1 })
    expect(h.scrollEl.scrollTop).toBe(0)
    fireEvent.pointerMove(axisEl(), { clientY: HEIGHT + 500 })
    expect(h.scrollEl.scrollTop).toBe(yAtOffset(layout, layout.totalItems - 1).y)
    fireEvent.pointerCancel(axisEl(), { pointerId: 1 })
    expect(h.onDragChange).toHaveBeenLastCalledWith(false)
  })

  it('keeps the grid fetch-suspension signal honest if unmounted mid-drag', () => {
    const scrollEl = makeScrollEl()
    const onDragChange = vi.fn()
    const view = render(
      <AxisBar layout={layout} height={HEIGHT} scrollTop={0} scrollEl={() => scrollEl} onDragChange={onDragChange} />,
    )
    fireEvent.pointerDown(axisEl(), { clientY: 300, pointerId: 1 })
    expect(onDragChange).toHaveBeenCalledWith(true)
    view.unmount()
    expect(onDragChange).toHaveBeenLastCalledWith(false)
  })
})

describe('filtered redraw mechanism (VAL-AXIS-014 component level)', () => {
  const filtered: Bucket[] = [
    { year: 2023, month: 12, count: 2000 },
    { year: 2023, month: 11, count: 2000 },
  ]

  it('redraws from whatever buckets the timeline provides', () => {
    const h = mountAxis()
    expect(yearLabels().map((l) => l.textContent)).toHaveLength(10)
    h.rerender({ layout: computeLayout(filtered, COLS, 160, 2, 28) })
    expect(yearLabels().map((l) => l.textContent)).toEqual(['2023'])
    h.rerender({ layout }) // filter cleared → full set restored
    expect(yearLabels().map((l) => l.textContent)).toHaveLength(10)
  })

  it('maps drags within the filtered layout only', () => {
    const h = mountAxis({ layout: computeLayout(filtered, COLS, 160, 2, 28) })
    fireEvent.pointerDown(axisEl(), { clientY: HEIGHT - 2, pointerId: 1 })
    const filteredLayout = computeLayout(filtered, COLS, 160, 2, 28)
    expect(h.scrollEl.scrollTop).toBe(yAtOffset(filteredLayout, filteredLayout.totalItems - 1).y)
  })
})

describe('degenerate inputs', () => {
  it('renders nothing for an empty result set (no fake UI)', () => {
    mountAxis({ layout: computeLayout([{ year: 2024, month: 1, count: 0 }], COLS, 160, 2, 28) })
    expect(document.querySelector('.axis')).toBeNull()
  })

  it('suppresses year labels for the keyword pseudo-bucket but keeps the scrubber', () => {
    mountAxis({ layout: computeLayout([{ year: 0, month: 0, count: 50 }], COLS, 160, 2, 28) })
    expect(document.querySelector('.axis')).toBeTruthy()
    expect(yearLabels()).toEqual([])
    fireEvent.pointerDown(axisEl(), { clientY: 500, pointerId: 1 })
    expect(axisEl()).toBeTruthy()
  })
})

describe('axis stylesheet rules (geometry verified live via agent-browser)', () => {
  const css = AXIS_CSS.replace(/\/\*[\s\S]*?\*\//g, '')

  it('collapsed rail widens to the expanded token with a short width transition', () => {
    expect(css).toMatch(/\.axis\s*{[^}]*width: var\(--axis-width\)/)
    expect(css).toMatch(/\.axis\.is-expanded\s*{[^}]*width: var\(--axis-width-expanded\)/)
    expect(css).toMatch(/\.axis\s*{[^}]*transition: width var\(--dur-2\)/)
    expect(css).toMatch(/\.axis\.is-dragging\s*{[^}]*cursor: grabbing/)
    expect(css).toMatch(/\.axis\s*{[^}]*cursor: grab/)
  })

  it('small faint labels; current year in text color with a 2px accent bar', () => {
    expect(css).toMatch(/\.axis-year\s*{[^}]*font-size: var\(--text-xs\)/)
    expect(css).toMatch(/\.axis-year\s*{[^}]*color: var\(--faint\)/)
    expect(css).toMatch(/\.axis-year\.is-current\s*{[^}]*color: var\(--text\)/)
    expect(css).toMatch(/\.axis-year\.is-current::before\s*{[^}]*width: 2px/)
    expect(css).toMatch(/\.axis-year\.is-current::before\s*{[^}]*background: var\(--accent\)/)
  })

  it('26px hover band with a soft fade and a popover-layer floating label', () => {
    expect(css).toMatch(/\.axis-band\s*{[^}]*height: 26px/)
    expect(css).toMatch(/\.axis-band\s*{[^}]*animation: axis-band-in/)
    expect(css).toMatch(/\.axis-float\s*{[^}]*box-shadow: var\(--shadow-popover\)/)
  })

  it('ticks + density bars are marks, not movers', () => {
    expect(css).toMatch(/\.axis-tick\s*{[^}]*width: 5px/)
    expect(css).toMatch(/\.axis-tick\s*{[^}]*height: 1\.5px/)
    expect(css).toMatch(/\.axis-density\s*{[^}]*height: 3px/)
    expect(css).toMatch(/\.axis-tick\s*{[^}]*pointer-events: none/)
    expect(css).toMatch(/\.axis-density\s*{[^}]*pointer-events: none/)
  })
})

describe('M3 month ticks on the expanded axis (VAL-AXIS-015)', () => {
  function ticks(): HTMLElement[] {
    return Array.from(document.querySelectorAll('.axis-tick')) as HTMLElement[]
  }

  it('renders no ticks while collapsed; ticks appear on hover', () => {
    mountAxis()
    expect(ticks()).toEqual([])
    fireEvent.pointerEnter(axisEl(), { clientY: 400 })
    expect(ticks().length).toBeGreaterThan(0)
    fireEvent.pointerLeave(axisEl())
    expect(ticks()).toEqual([])
  })

  it('shows ~12 ticks within a full year span (2023), each tagged by year+month', () => {
    mountAxis()
    fireEvent.pointerEnter(axisEl(), { clientY: 400 })
    const in2023 = ticks().filter((t) => t.dataset.year === '2023')
    expect(in2023.length).toBe(12)
    expect(in2023.map((t) => t.dataset.month)).toEqual(
      ['12', '11', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1'].slice(0, in2023.length),
    )
    // Ticks sit at their buckets' count-proportional tops, descending.
    const tops = in2023.map((t) => Number.parseFloat(t.style.top))
    for (let i = 1; i < tops.length; i++) expect(tops[i]!).toBeGreaterThan(tops[i - 1]!)
  })

  it('stays expanded-visible through a drag (VAL-AXIS-015 drag leg)', () => {
    mountAxis()
    fireEvent.pointerEnter(axisEl(), { clientY: 300 })
    fireEvent.pointerDown(axisEl(), { clientY: 300, pointerId: 1 })
    fireEvent.pointerLeave(axisEl())
    expect(ticks().length).toBeGreaterThan(0)
    fireEvent.pointerUp(axisEl(), { pointerId: 1 })
  })
})

describe('M3 per-year density bars (VAL-AXIS-016)', () => {
  function bars(): HTMLElement[] {
    return Array.from(document.querySelectorAll('.axis-density')) as HTMLElement[]
  }

  const widthOf = (year: number): number => {
    const el = document.querySelector(`.axis-density[data-year="${year}"]`) as HTMLElement
    expect(el, `density bar for ${year}`).toBeTruthy()
    return Number.parseFloat(el.style.width)
  }

  it('renders no bars while collapsed; bars appear on hover, one per rendered year', () => {
    mountAxis()
    expect(bars()).toEqual([])
    fireEvent.pointerEnter(axisEl(), { clientY: 400 })
    expect(bars().length).toBe(yearLabels().length)
    fireEvent.pointerLeave(axisEl())
    expect(bars()).toEqual([])
  })

  it('widths follow counts: 2023 (4000) vs 2017 (300) ≈ 13:1 within tolerance', () => {
    mountAxis()
    fireEvent.pointerEnter(axisEl(), { clientY: 400 })
    const ratio = widthOf(2023) / widthOf(2017)
    expect(ratio).toBeGreaterThan(8)
    expect(widthOf(2018)).toBeGreaterThan(widthOf(2019))
  })
})
