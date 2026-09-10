import { describe, expect, it } from 'vitest'
import {
  AXIS_PAD,
  LABEL_HEIGHT,
  MAX_DENSITY_WIDTH,
  MIN_DENSITY_WIDTH,
  MIN_LABEL_GAP,
  applyCollision,
  applyTickCollision,
  bucketAtFraction,
  buildAxisModel,
  buildMonthTicks,
  currentYearAtScrollTop,
  densityWidth,
  formatYearMonth,
  fractionToScrollTop,
  labelTop,
  snapToYearFraction,
} from '../../../../src/features/axis/axisModel'
import { bucketIndexAtScrollTop, computeLayout, yAtOffset } from '../../../../src/features/timeline/layout'
import { seededLibraryBuckets } from '../timeline/fixtures'

const COLS = 5
const layout = computeLayout(seededLibraryBuckets(), COLS, 160, 2, 28)
/** Track height matching the AxisBar component spec (full-viewport axis). */
const HEIGHT = 1032

/** First bucket index of a year in the descending seeded layout. */
function firstIndexOfYear(year: number): number {
  return seededLibraryBuckets().findIndex((b) => b.year === year)
}

/** Count-proportional fraction of a year (D10) = prefix/total. */
function fractionOfYear(model: ReturnType<typeof buildAxisModel>, year: number): number {
  const found = model.years.find((y) => y.year === year)
  expect(found, `year ${year} present`).toBeTruthy()
  return found!.fraction
}

describe('buildAxisModel — year groups (D10 count-proportional)', () => {
  it('groups the seeded library into 10 descending year groups with exact counts', () => {
    const model = buildAxisModel(layout)
    expect(model.totalItems).toBe(20000)
    expect(model.years.map((y) => y.year)).toEqual([2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017])
    expect(model.years.map((y) => y.count)).toEqual([1600, 2500, 3000, 4000, 2000, 1500, 1200, 900, 3000, 300])
  })

  it('places each year at its cumulative count fraction, not calendar share', () => {
    const model = buildAxisModel(layout)
    // prefix(2023) = 1600+2500+3000 = 7100 → 35.4% of the axis, not ~50% (calendar).
    expect(fractionOfYear(model, 2023)).toBeCloseTo(7100 / 20000, 10)
    expect(fractionOfYear(model, 2017)).toBeCloseTo(19700 / 20000, 10)
    expect(fractionOfYear(model, 2026)).toBe(0)
    // A calendar-proportional axis would give every year 0.1 steps — clearly not this.
    const gaps = model.years.slice(1).map((y, i) => y.fraction - model.years[i]!.fraction)
    expect(gaps[3]!).toBeCloseTo(4000 / 20000, 10) // 2023's slot ≈ 20% (4000 items)
    expect(1 - model.years[9]!.fraction).toBeCloseTo(300 / 20000, 10) // 2017's slot ≈ 1.5%
  })

  it('keeps a zero-count month inside its year group and handles the keyword pseudo-bucket', () => {
    const pseudo = computeLayout(
      [
        { year: 2024, month: 2, count: 0 },
        { year: 2024, month: 1, count: 10 },
        { year: 0, month: 0, count: 50 },
      ],
      COLS,
      160,
    )
    const model = buildAxisModel(pseudo)
    expect(model.years.map((y) => y.year)).toEqual([2024, 0])
    expect(model.years[0]!.count).toBe(10)
  })
})

describe('labelTop — track geometry', () => {
  const H = 1032

  it('insets the proportional span by half a label at each end', () => {
    expect(labelTop(0, H)).toBe(AXIS_PAD)
    expect(labelTop(0.5, H)).toBeCloseTo(AXIS_PAD + 0.5 * (H - 2 * AXIS_PAD), 6)
  })

  it('clamps the last label fully inside the track (never clipped, VAL-AXIS-004)', () => {
    const top = labelTop(1, H)
    expect(top).toBe(H - LABEL_HEIGHT)
    expect(top + LABEL_HEIGHT).toBeLessThanOrEqual(H)
  })

  it('keeps positions inside the track for degenerate heights', () => {
    // Below the minimum sensible height every position clamps to 0.
    expect(labelTop(0.98, 12)).toBe(0)
    expect(labelTop(0, 0)).toBe(0)
  })
})

describe('applyCollision — <14px omission (PRD §5.3)', () => {
  it('omits the LATER of two labels closer than 14px and keeps the rest', () => {
    const H = 300
    // 2023 and 2022 land ~2.7px apart at this height → 2022 omitted.
    const years = buildAxisModel(
      computeLayout(
        [
          { year: 2024, month: 1, count: 100 },
          { year: 2023, month: 1, count: 1 },
          { year: 2022, month: 1, count: 1 },
        ],
        COLS,
        160,
      ),
    ).years
    const kept = applyCollision(years, H)
    expect(kept.map((y) => y.year)).toEqual([2024, 2023])
  })

  it('never renders two labels closer than 14px (VAL-AXIS-004 pairwise rule)', () => {
    const H = 1032
    const kept = applyCollision(buildAxisModel(layout).years, H)
    const tops = kept.map((y) => labelTop(y.fraction, H))
    for (let i = 1; i < tops.length; i++) {
      expect(tops[i]! - tops[i - 1]!).toBeGreaterThanOrEqual(MIN_LABEL_GAP)
    }
  })

  it('renders all 10 seeded years at the 1920×1080 track height (space allows)', () => {
    const kept = applyCollision(buildAxisModel(layout).years, 1032)
    expect(kept.map((y) => y.year)).toEqual([2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017])
  })
})

describe('fractionToScrollTop — pointer proportion → grid position', () => {
  it('maps f=0 to the very top and f=1 to the last item (browser clamps to max scroll)', () => {
    expect(fractionToScrollTop(layout, 0)).toBe(0)
    expect(fractionToScrollTop(layout, 1)).toBe(yAtOffset(layout, layout.totalItems - 1).y)
    expect(fractionToScrollTop(layout, -0.5)).toBe(0)
    expect(fractionToScrollTop(layout, 1.5)).toBe(yAtOffset(layout, layout.totalItems - 1).y)
  })

  it('routes the proportion through the §6.2 layout: dragging to a year LABEL lands on that year (VAL-AXIS-012 mechanism)', () => {
    for (const year of [2023, 2018, 2017]) {
      const model = buildAxisModel(layout)
      const fraction = fractionOfYear(model, year)
      const scrollTop = fractionToScrollTop(layout, fraction)
      const landed = layout.buckets[bucketIndexAtScrollTop(layout, scrollTop)]!
      expect(landed.year, `drag to ${year} label lands in ${year}`).toBe(year)
      // And exactly on the year's first item row: the offset equals the year prefix.
      expect(scrollTop).toBe(yAtOffset(layout, layout.prefix[firstIndexOfYear(year)]).y)
    }
  })

  it('is monotone in fraction', () => {
    let prev = -1
    for (let f = 0; f <= 1.0001; f += 0.01) {
      const st = fractionToScrollTop(layout, f)
      expect(st).toBeGreaterThanOrEqual(prev)
      prev = st
    }
  })

  it('handles an empty layout without NaN', () => {
    const empty = computeLayout([], COLS, 160)
    expect(fractionToScrollTop(empty, 0.5)).toBe(0)
  })
})

describe('bucketAtFraction — floating 「YYYY 年 M 月」 label', () => {
  it('reports the year+month the pointer position would land on', () => {
    const model = buildAxisModel(layout)
    const fraction = fractionOfYear(model, 2023)
    expect(bucketAtFraction(layout, fraction)).toMatchObject({ year: 2023, month: 12 })
  })

  it('clamps to the first and last buckets at the extremes', () => {
    expect(bucketAtFraction(layout, 0)).toMatchObject({ year: 2026, month: 8 })
    expect(bucketAtFraction(layout, 1)).toMatchObject({ year: 2017, month: 1 })
  })

  it('round-trips: the label at fraction f matches the year at the mapped scrollTop', () => {
    for (let f = 0; f <= 1.0001; f += 0.05) {
      const bucket = bucketAtFraction(layout, f)
      const scrollTop = fractionToScrollTop(layout, f)
      expect(bucket?.year).toBe(currentYearAtScrollTop(layout, scrollTop))
    }
  })
})

describe('currentYearAtScrollTop — highlight source (VAL-AXIS-013)', () => {
  it('is the year of the topmost visible section', () => {
    expect(currentYearAtScrollTop(layout, 0)).toBe(2026)
    expect(currentYearAtScrollTop(layout, fractionToScrollTop(layout, fractionOfYear(buildAxisModel(layout), 2024)))).toBe(2024)
    // The highlight flips at the SECTION top (the header band belongs to the
    // new year's section), not at the first item row.
    const boundary = yAtOffset(layout, layout.prefix[firstIndexOfYear(2018)])
    const sectionTop = boundary.y - 28
    expect(currentYearAtScrollTop(layout, sectionTop)).toBe(2018)
    expect(currentYearAtScrollTop(layout, sectionTop - 1)).toBe(2019)
    expect(currentYearAtScrollTop(layout, boundary.y)).toBe(2018)
  })

  it('returns null for the keyword pseudo-bucket (year 0) and empty layouts', () => {
    const pseudo = computeLayout([{ year: 0, month: 0, count: 50 }], COLS, 160)
    expect(currentYearAtScrollTop(pseudo, 0)).toBeNull()
    expect(currentYearAtScrollTop(computeLayout([], COLS, 160), 0)).toBeNull()
  })
})

describe('snapToYearFraction — label-band snapping (VAL-AXIS-012 determinism)', () => {
  const model = buildAxisModel(layout)
  const years = model.years.filter((y) => y.year > 0)
  const H = 1032
  const SPAN = H - 14

  it('snaps a pointer within a label band to that year\'s EXACT fraction', () => {
    const f2018 = fractionOfYear(model, 2018)
    // 1px above the label top, the label top itself, and the label bottom.
    for (const pxOffset of [-7, -1, 0, 6, 14]) {
      const fPointer = (f2018 * SPAN + pxOffset) / SPAN
      expect(snapToYearFraction(years, fPointer, H)).toBe(f2018)
    }
  })

  it('leaves between-label fractions untouched (continuous mapping)', () => {
    const f2024 = fractionOfYear(model, 2024)
    const f2023 = fractionOfYear(model, 2023)
    const midway = (f2024 + f2023) / 2
    expect(snapToYearFraction(years, midway, H)).toBe(midway)
  })

  it('the snap is what makes a 1px-precision drag land on 2018, not 2019', () => {
    // Without snapping, the label's rounded px position maps one item short
    // of the year boundary at 11 columns.
    const f2018 = fractionOfYear(model, 2018)
    const onePxAbove = (f2018 * SPAN - 1) / SPAN
    expect(snapToYearFraction(years, onePxAbove, H)).toBe(f2018)
  })
})

describe('formatYearMonth — copy (§7.9 half-width digits)', () => {
  it('formats 「2019 年 3 月」', () => {
    expect(formatYearMonth(2019, 3)).toBe('2019 年 3 月')
  })
})


describe('buildMonthTicks — per-month fractions (VAL-AXIS-015 model)', () => {
  it('emits one tick per bucket at its count-proportional fraction', () => {
    const ticks = buildMonthTicks(layout)
    expect(ticks.length).toBe(seededLibraryBuckets().length)
    // First tick of 2023 sits at prefix(2023)/total = 7100/20000.
    const first2023 = ticks.find((t) => t.year === 2023)!
    expect(first2023.month).toBe(12)
    expect(first2023.fraction).toBeCloseTo(7100 / 20000, 10)
  })

  it('skips the keyword pseudo-bucket (year 0 renders no ticks)', () => {
    const pseudo = computeLayout(
      [
        { year: 2024, month: 2, count: 5 },
        { year: 0, month: 0, count: 50 },
      ],
      COLS,
      160,
      2,
      28,
    )
    expect(buildMonthTicks(pseudo).map((t) => t.year)).toEqual([2024])
  })
})

describe('applyTickCollision — dense months stay distinct marks (VAL-AXIS-015)', () => {
  it('keeps rendered ticks ≥4px apart, dropping the later of a colliding pair', () => {
    const kept = applyTickCollision(buildMonthTicks(layout), HEIGHT)
    const tops = kept.map((t) => labelTop(t.fraction, HEIGHT))
    for (let i = 1; i < tops.length; i++) expect(tops[i]! - tops[i - 1]!).toBeGreaterThanOrEqual(4 - 1e-9)
    // Full years keep all 12 month ticks at this track height.
    expect(kept.filter((t) => t.year === 2023).length).toBe(12)
  })
})

describe('densityWidth — width proportional to count (VAL-AXIS-016 model)', () => {
  it('scales linearly with a visible floor so tiny years stay comparable', () => {
    expect(densityWidth(4000, 4000)).toBe(MAX_DENSITY_WIDTH)
    expect(densityWidth(300, 4000)).toBeGreaterThanOrEqual(MIN_DENSITY_WIDTH)
    // 2023 vs 2017 ≈ count ratio 4000:300 ≈ 13:1 (contract tolerance).
    const ratio = densityWidth(4000, 4000) / densityWidth(300, 4000)
    expect(ratio).toBeGreaterThan(8)
    // Monotonic: more photos → wider bar, never narrower.
    expect(densityWidth(3000, 4000)).toBeGreaterThan(densityWidth(900, 4000))
    expect(densityWidth(0, 4000)).toBe(MIN_DENSITY_WIDTH)
  })
})
