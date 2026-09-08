import type { Facets } from '../dto.js'

/**
 * Search.Filter list + Browse.Album list → Facets (API_MAP §4.3/§5).
 * Facet VALUES may legitimately be empty (DSM recomputes them asynchronously
 * — the AWAITING-FACET-RECOMPUTE rows): map the honest empty shape, no
 * special-casing. hasRating derives from the facet `rating` KEY being present
 * (its VALUE lists rating levels present in the library, 0 = unrated — D25).
 */

interface FacetEntry {
  id?: unknown
  name?: unknown
  item_count?: unknown
  cover?: unknown
}

interface OfficialFacets {
  person?: FacetEntry[]
  camera?: FacetEntry[]
  lens?: FacetEntry[]
  general_tag?: FacetEntry[]
  rating?: unknown
}

interface AlbumRow {
  id?: unknown
  name?: unknown
  item_count?: unknown
  additional?: { thumbnail?: { cache_key?: unknown; unit_id?: unknown } | null } | null
}

function idNameEntries(entries: FacetEntry[] | undefined): { id: number; name: string }[] {
  if (!Array.isArray(entries)) return []
  const out: { id: number; name: string }[] = []
  for (const entry of entries) {
    if (typeof entry?.id !== 'number' || typeof entry?.name !== 'string') continue
    out.push({ id: entry.id, name: entry.name })
  }
  return out
}

export function mapFacets(filterData: unknown, albumData: unknown): Facets {
  const facets = (filterData ?? {}) as OfficialFacets

  const person: Facets['person'] = []
  if (Array.isArray(facets.person)) {
    for (const entry of facets.person as FacetEntry[]) {
      if (typeof entry?.id !== 'number' || typeof entry?.name !== 'string') continue
      person.push({
        id: entry.id,
        name: entry.name,
        count: typeof entry.item_count === 'number' ? entry.item_count : 0,
        ...(typeof entry.cover === 'number' ? { coverId: entry.cover } : {}),
      })
    }
  }

  const album: Facets['album'] = []
  const albumList = (albumData ?? {}) as { list?: AlbumRow[] | unknown }
  if (Array.isArray(albumList.list)) {
    for (const row of albumList.list as AlbumRow[]) {
      if (typeof row?.id !== 'number' || typeof row?.name !== 'string') continue
      const thumbnail = row.additional?.thumbnail
      album.push({
        id: row.id,
        name: row.name,
        ...(typeof row.item_count === 'number' ? { count: row.item_count } : {}),
        ...(typeof thumbnail?.unit_id === 'number' ? { coverId: thumbnail.unit_id } : {}),
        ...(typeof thumbnail?.cache_key === 'string' ? { coverCacheKey: thumbnail.cache_key } : {}),
      })
    }
  }

  return {
    person,
    camera: idNameEntries(facets.camera),
    lens: idNameEntries(facets.lens),
    tag: idNameEntries(facets.general_tag),
    album,
    hasRating: facets.rating !== undefined,
  }
}

/** The graceful shared-space shape (FotoTeam 801 → 200 + empty DTO, API_MAP §4.10). */
export function emptyFacets(): Facets {
  return { person: [], camera: [], lens: [], tag: [], album: [], hasRating: false }
}
