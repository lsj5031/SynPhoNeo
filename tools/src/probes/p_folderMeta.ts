/**
 * Probes: Folder get/count/list shapes, Album list (+ additional=thumbnail),
 * Person list, and how person/album COVER thumbnails are addressed (PRD #11).
 */

import type { ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'

interface FolderRow {
  id?: number
  name?: string
  parent?: number
}

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const versions = ctx.state.apiVersions
  const folderV = versions['SYNO.Foto.Browse.Folder'] ?? 2
  const albumV = versions['SYNO.Foto.Browse.Album'] ?? 5
  const personV = versions['SYNO.Foto.Browse.Person'] ?? 3
  const thumbV = versions['SYNO.Foto.Thumbnail'] ?? 2

  // 1. Folder list (id=0 = root).
  const folders = await ctx.call('SYNO.Foto.Browse.Folder', folderV, 'list', { id: 0, offset: 0, limit: 1000 })
  const rows = dataList(folders.data) as FolderRow[]
  lines.push(`Browse.Folder list id=0: success=${folders.success} folders=${rows.length}`)
  lines.push(`  first rows: ${rows.slice(0, 3).map((r) => `${r.id}:"${r.name}"(parent=${r.parent})`).join(' ')}`)
  ctx.fixture('folder-list.json', folders.data)

  const parent = rows.find((r) => typeof r.id === 'number' && r.name === '/2023') ?? rows[0]
  if (parent?.id !== undefined) {
    ctx.state.parentFolderId = parent.id

    // 2. Children (for the folder_filter recursion probe).
    const kids = await ctx.call('SYNO.Foto.Browse.Folder', folderV, 'list', { id: parent.id, offset: 0, limit: 1000 })
    const kidRows = dataList(kids.data) as FolderRow[]
    ctx.state.childFolderIds = kidRows.map((k) => k.id!).filter((n) => Number.isFinite(n))
    lines.push(`Browse.Folder list id=${parent.id}: ${kidRows.length} children (${kidRows.slice(0, 3).map((k) => `"${k.name}"`).join(' ')}…)`)
    ctx.fixture('folder-list-children.json', kids.data)

    // 3. Folder get + count shapes (research #20).
    const got = await ctx.call('SYNO.Foto.Browse.Folder', folderV, 'get', { id: parent.id })
    lines.push(`Browse.Folder get id=${parent.id}: success=${got.success} data=${JSON.stringify(got.data)?.slice(0, 200)}`)
    ctx.fixture('folder-get.json', got.data)
    const count = await ctx.call('SYNO.Foto.Browse.Folder', folderV, 'count', { id: parent.id })
    lines.push(`Browse.Folder count id=${parent.id}: success=${count.success} data=${JSON.stringify(count.data)} (files directly in /2023 — months are folders)`)
    ctx.fixture('folder-count.json', count.data)
  }

  // 4. Album list (+ additional=thumbnail — cover shape, PRD #11).
  const albums = await ctx.call('SYNO.Foto.Browse.Album', albumV, 'list', {
    offset: 0,
    limit: 100,
    additional: ['thumbnail'],
  })
  const albumRows = dataList(albums.data) as Array<Record<string, unknown>>
  ctx.state.albums = albumRows
    .filter((a) => typeof a.id === 'number')
    .map((a) => ({ id: a.id as number, name: String(a.name ?? '?') }))
  lines.push(
    `Browse.Album list (+additional=thumbnail): success=${albums.success} albums=${albumRows.length} ` +
      `names=[${ctx.state.albums.map((a) => `"${a.name}"`).join(', ')}] (manual fixture 「Mission Fixture」 present? ${ctx.state.albums.some((a) => a.name.includes('Mission')) ? 'YES' : 'NOT YET'})`,
  )
  if (albumRows[0]) lines.push(`  first album row: ${JSON.stringify(albumRows[0]).slice(0, 400)}`)
  ctx.fixture('album-list.json', albums.data)

  // 5. Person list.
  const persons = await ctx.call('SYNO.Foto.Browse.Person', personV, 'list', {
    offset: 0,
    limit: 100,
    additional: ['thumbnail'],
  })
  const personRows = dataList(persons.data)
  lines.push(`Browse.Person list: success=${persons.success} persons=${personRows.length} (0 expected — no faces in synthetic library)`)
  ctx.fixture('person-list.json', persons.data)

  // 6. Cover thumbnail addressing (PRD #11): person facet carries `cover`
  // (a unit id) — Thumbnail get with type=unit on it; album cover shape seen
  // above via additional.thumbnail.
  const filterJson = await ctx.call('SYNO.Foto.Search.Filter', 4, 'list', {})
  const personFacet = dataList((filterJson.data as Record<string, unknown>)?.person) as Array<{ cover?: number; id?: number; name?: string }>
  const cover = personFacet[0]?.cover
  if (cover !== undefined) {
    const coverThumb = await ctx.binary('SYNO.Foto.Thumbnail', thumbV, 'get', { id: cover, cache_key: `${cover}_0`, type: 'unit', size: 'sm' })
    lines.push(
      `person cover thumbnail (Thumbnail get id=<facet.cover> size=sm): HTTP ${coverThumb.status} ` +
        `content-type=${coverThumb.headers['content-type'] ?? '?'} bytes=${coverThumb.bytes.length} — valid even with dummy cache_key? ${coverThumb.status === 200}`,
    )
  } else {
    lines.push('person cover thumbnail: no person facet entries (no faces on this account) — cover addressing probed via album covers only')
  }
  return lines
}

export const folderMetaProbe: ProbeModule = { name: 'folderMeta', run }
