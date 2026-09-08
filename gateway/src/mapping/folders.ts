import type { FolderNode } from '../dto.js'

/**
 * Browse.Folder list id=<parent> → FolderNode[] (API_MAP §4.6).
 * Official rows carry the FULL path as name ("/2017"); the DTO's `name` is
 * the leaf display segment. `parentId` is the requested parent (null for the
 * virtual root listing, whose rows' official parent is an internal id).
 */

interface FolderRow {
  id?: unknown
  name?: unknown
}

export function mapFolderList(data: unknown, requestedParent: number): FolderNode[] {
  const list = (data ?? {}) as { list?: FolderRow[] | unknown }
  if (!Array.isArray(list.list)) return []
  const out: FolderNode[] = []
  for (const row of list.list as FolderRow[]) {
    if (typeof row?.id !== 'number' || typeof row?.name !== 'string') continue
    // Official name is the full path "/2023/01" — the leaf is the display name.
    const segments = row.name.split('/').filter((segment) => segment !== '')
    const leaf = segments[segments.length - 1] ?? row.name
    out.push({ id: row.id, name: leaf, parentId: requestedParent === 0 ? null : requestedParent })
  }
  return out
}
