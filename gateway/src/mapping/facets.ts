import type { Facets } from '../dto.js'

/**
 * Search.Filter list → Facets (API_MAP §4.3/§5).
 * Facet VALUES may legitimately be empty (DSM recomputes them asynchronously
 * — the AWAITING-FACET-RECOMPUTE rows): map the honest empty shape, no
 * special-casing. hasRating derives from the facet `rating` KEY being present
 * (its VALUE lists rating levels present in the library, 0 = unrated — D25).
 *
 * D31: the album dimension is deliberately NOT mapped — this DSM build
 * silently ignores album_id on every with_filter API and exposes no
 * album-items method, so the facet key is omitted and the UI hides the
 * dimension (VAL-FLT-002). Re-enable per PRD §13 D31.
 *
 * The folder dimension (VAL-FLT-016) maps from `Folder list id=0` — the root
 * year folders (/2017…/2026); `folder_filter=[id]` is recursive (M0 #8), so
 * selecting a year folder filters to that year's whole subtree.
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

interface FolderRow {
  id?: unknown
  name?: unknown
}

function folderRows(folderData: unknown): { id: number; name: string }[] {
  const out: { id: number; name: string }[] = []
  const list = (folderData ?? {}) as { list?: FolderRow[] | unknown }
  if (!Array.isArray(list.list)) return out
  for (const row of list.list as FolderRow[]) {
    if (typeof row?.id !== 'number' || typeof row?.name !== 'string') continue
    // Official names carry a leading slash ("/2023"); display as "2023".
    out.push({ id: row.id, name: row.name.replace(/^\//, '') })
  }
  return out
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

export function mapFacets(filterData: unknown, folderData?: unknown): Facets {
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

  return {
    person,
    camera: idNameEntries(facets.camera),
    lens: idNameEntries(facets.lens),
    tag: idNameEntries(facets.general_tag),
    folder: folderRows(folderData),
    hasRating: facets.rating !== undefined,
  }
}

/** The graceful shared-space shape (FotoTeam 801 → 200 + empty DTO, API_MAP §4.10). */
export function emptyFacets(): Facets {
  return { person: [], camera: [], lens: [], tag: [], folder: [], hasRating: false }
}
