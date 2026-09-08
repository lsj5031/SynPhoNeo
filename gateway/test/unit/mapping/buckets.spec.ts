import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { mapTimelineSections, pseudoBucket } from '../../../src/mapping/buckets.js'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(`test/fixtures/${name}`, 'utf8')) as unknown

const timeline = fixture('timeline-get.json') as { section: Array<{ list: Array<{ year: number; month: number; day: number; item_count: number }> }> }
const timelineFiltered = fixture('timeline-get-with-filter.json') as { section: Array<{ list: Array<{ year: number; month: number; day: number; item_count: number }> }> }

describe('mapTimelineSections — populated Timeline get fixture (VAL-GW-004/D23)', () => {
  it('flattens section[].list[] day-entries into strictly descending month buckets', () => {
    const buckets = mapTimelineSections(timeline)
    expect(buckets.length).toBeGreaterThan(0)
    for (let i = 1; i < buckets.length; i++) {
      const prev = buckets[i - 1]
      const cur = buckets[i]
      expect(prev.year > cur.year || (prev.year === cur.year && prev.month > cur.month)).toBe(true)
    }
  })

  it('sums to the exact library total after dedupe (20,066, D23 transient gone in final state)', () => {
    const buckets = mapTimelineSections(timeline)
    const total = buckets.reduce((sum, b) => sum + b.count, 0)
    expect(total).toBe(20066)
  })

  it('matches the seeded per-year distribution within live-pair/indexing drift (VAL-GW-004)', () => {
    const byYear = new Map<number, number>()
    for (const b of mapTimelineSections(timeline)) {
      byYear.set(b.year, (byYear.get(b.year) ?? 0) + b.count)
    }
    // Seeded: 300/3000/900/1200/1500/2000/4000/3000/2500/1600(+8 for 2026 Jan-Aug).
    // The live-photo pairs + month spillover add a small honest drift (≤10/yr).
    const expected: Array<[number, number]> = [
      [2017, 300],
      [2018, 3000],
      [2019, 900],
      [2020, 1200],
      [2021, 1500],
      [2022, 2000],
      [2023, 4000],
      [2024, 3000],
      [2025, 2500],
      [2026, 1608],
    ]
    for (const [year, seed] of expected) {
      const actual = byYear.get(year) ?? 0
      expect(Math.abs(actual - seed)).toBeLessThanOrEqual(10)
    }
  })

  it('dedupes (y,m,d) day-entries with FIRST occurrence winning (D23 mid-index transient)', () => {
    // Synthetic transient shape per API_MAP §4.2: DSM re-snapshots between
    // chunk pages while the index populates — the same day appears twice with
    // growing counts; naive summation inflates the total.
    const duplicated = {
      section: [
        { list: [{ year: 2023, month: 5, day: 1, item_count: 10 }] },
        { list: [
          { year: 2023, month: 5, day: 1, item_count: 20 },
          { year: 2023, month: 5, day: 2, item_count: 5 },
        ] },
      ],
    }
    expect(mapTimelineSections(duplicated)).toEqual([{ year: 2023, month: 5, count: 15 }])
  })

  it('maps the get_with_filter fixture identically (recorded with empty params — full library)', () => {
    // The committed with-filter fixture answered a no-params call, so it is a
    // full-library shape; the time-honoring evidence (2023-05 → 346) is the
    // D12-boundary probe run, not this fixture.
    const buckets = mapTimelineSections(timelineFiltered)
    expect(buckets.reduce((sum, b) => sum + b.count, 0)).toBe(20066)
    expect(mapTimelineSections(timeline)).toEqual(buckets)
  })

  it('returns [] for missing/empty sections instead of throwing', () => {
    expect(mapTimelineSections(null)).toEqual([])
    expect(mapTimelineSections({})).toEqual([])
    expect(mapTimelineSections({ section: [] })).toEqual([])
  })
})

describe('pseudoBucket — keyword mode has no bucket shape (API_MAP §4.4, PRD fallback)', () => {
  it('wraps count_item as a single pseudo-bucket with the year/month 0 sentinel', () => {
    expect(pseudoBucket(40)).toEqual([{ year: 0, month: 0, count: 40 }])
  })
})
