/**
 * Probe: SYNO.Foto.Search.Filter list (PRD #2) — which facets exist on this
 * build, the `rating` facet shape, and the month-bucket (time facet)
 * arithmetic. Rating SEMANTICS (rating=[0] unrated etc.) live in the
 * filterMatrix probe, which has count_with_filter available.
 */

import type { ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'

interface FacetEntry {
  id?: number
  name?: string
  item_count?: number
  cover?: number
}

async function run(ctx: ProbeContext): Promise<string[]> {
  const json = await ctx.call('SYNO.Foto.Search.Filter', 4, 'list', {})
  ctx.fixture('search-filter-list.json', json.data ?? json)
  const lines: string[] = [`Search.Filter list v4 → success=${json.success}`]
  if (!json.success) {
    lines.push(`  FAILED code=${json.error?.code}`)
    return lines
  }
  const data = (json.data ?? {}) as Record<string, unknown>
  const keys = Object.keys(data).sort()
  lines.push(`  facet keys (${keys.length}): ${keys.join(', ')}`)
  lines.push(`  rating facet present: ${'rating' in data}`)
  if ('rating' in data) lines.push(`  rating facet value: ${JSON.stringify(data.rating)}`)
  if ('favorite' in data) lines.push(`  favorite facet value: ${JSON.stringify(data.favorite)}`)

  // ids the filterMatrix probe needs. Facet entries arrive as BARE arrays on
  // this build (camera: [{id,name},…]) — not {list:[…]} envelopes; dataList
  // only unwraps envelopes, which is why every pre-delivery summary printed
  // "entries: 0" and the matrix probe ran with undefined ids.
  const facetEntries = (v: unknown): FacetEntry[] => {
    if (Array.isArray(v)) return v as FacetEntry[]
    return dataList(v) as FacetEntry[]
  }
  const camera = facetEntries(data.camera)
  const lens = facetEntries(data.lens)
  const person = facetEntries(data.person)
  const tag = facetEntries(data.general_tag)
  if (camera[0]?.id !== undefined) ctx.state.cameraId = camera[0]!.id
  if (lens[0]?.id !== undefined) ctx.state.lensId = lens[0]!.id
  if (person[0]?.id !== undefined) ctx.state.personId = person[0]!.id
  if (tag[0]?.id !== undefined) ctx.state.tagId = tag[0]!.id

  lines.push(`  camera facet entries: ${camera.length} (first: ${JSON.stringify(camera[0])})`)
  lines.push(`  lens facet entries: ${lens.length} (first: ${JSON.stringify(lens[0])})`)
  lines.push(`  person facet entries: ${person.length} (synthetic library has no faces — expected)`)
  lines.push(`  general_tag entries: ${tag.length} (first: ${JSON.stringify(tag[0])})`)

  // time facet → buckets; verify UTC-midnight arithmetic (D12)
  const times = facetEntries(data.time) as Array<{ year: number; month: number; start_time: number; end_time: number }>
  ctx.state.timeBuckets = times.map((t) => ({ year: t.year, month: t.month, start_time: t.start_time, end_time: t.end_time }))
  lines.push(`  time buckets: ${times.length}`)
  const first = times[0]
  const last = times[times.length - 1]
  if (first) {
    const s = new Date(first.start_time * 1000)
    const e = new Date(first.end_time * 1000)
    lines.push(
      `  first bucket ${first.year}-${first.month}: start=${s.toISOString()} end=${e.toISOString()} ` +
        `(UTC midnight boundaries: ${s.getUTCHours() === 0 && s.getUTCMinutes() === 0 && e.getUTCHours() === 0 ? 'YES' : 'NO'} — D12 evidence)`,
    )
  }
  if (first && last) lines.push(`  bucket range: ${first.year}-${String(first.month).padStart(2, '0')} … ${last.year}-${String(last.month).padStart(2, '0')} (${times.length} months)`)
  return lines
}

export const facetsProbe: ProbeModule = { name: 'facets', run }
