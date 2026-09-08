/**
 * Month section header copy — PRD §7.1/§7.9: 「2023 年 5 月 · 312 项」
 * (half-width digits, single spaces, ` · ` separator). VAL-TL-003 asserts the
 * exact string. Keyword mode's pseudo-bucket uses the {year: 0, month: 0}
 * sentinel (API_MAP §5) and renders NO month header.
 */
export function formatMonthHeader(year: number, month: number, count: number): string | null {
  if (year === 0 && month === 0) return null
  return `${year} 年 ${month} 月 · ${count} 项`
}
