import type { Asset, Bucket } from '../../../../src/api/types'

/**
 * Hand-written boundary fixture (PRD §6.2): a year boundary (2023-12 → 2024-01),
 * partial last rows (7 and 13 items at 5 columns), and an empty bucket (2024-02).
 */
export const boundaryBuckets: Bucket[] = [
  { year: 2023, month: 12, count: 7 },
  { year: 2024, month: 1, count: 5 },
  { year: 2024, month: 2, count: 0 },
  { year: 2024, month: 3, count: 13 },
]

/** Evenly spreads a yearly total across `months` months (deterministic). */
export function spreadYear(total: number, months: number): number[] {
  const base = Math.floor(total / months)
  const remainder = total % months
  return Array.from({ length: months }, (_, m) => base + (m < remainder ? 1 : 0))
}

/**
 * Monthly buckets shaped like the seeded 20k library (mission fixture
 * distribution), descending: 2026 Jan–Aug, then full years down to 2017.
 */
export function seededLibraryBuckets(): Bucket[] {
  const years: [year: number, months: number, total: number][] = [
    [2026, 8, 1600],
    [2025, 12, 2500],
    [2024, 12, 3000],
    [2023, 12, 4000],
    [2022, 12, 2000],
    [2021, 12, 1500],
    [2020, 12, 1200],
    [2019, 12, 900],
    [2018, 12, 3000],
    [2017, 12, 300],
  ]
  const buckets: Bucket[] = []
  for (const [year, months, total] of years) {
    const counts = spreadYear(total, months)
    for (let month = months; month >= 1; month--) {
      buckets.push({ year, month, count: counts[month - 1] })
    }
  }
  return buckets
}

/** Deterministic Asset DTO factory for page doubles. */
export function makeAssets(offset: number, count: number): Asset[] {
  return Array.from({ length: count }, (_, i) => {
    const id = offset + i
    return {
      id,
      filename: `IMG_${id}.jpg`,
      type: 'photo' as const,
      takenAt: 1_760_000_000 - id,
      folderId: Math.floor(id / 100),
      cacheKey: `${id}_0`,
      thumb: { sm: true, m: false, xl: false },
    }
  })
}
