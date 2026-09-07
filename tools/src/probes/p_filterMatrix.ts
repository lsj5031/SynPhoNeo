/**
 * Probes: the list_with_filter / count_with_filter semantics (PRD #3/#4/#5/
 * #8, research #11) —
 *  - single-dimension counts (time, camera, lens, person, tag, rating)
 *  - AND/OR matrix: time+camera, time+lens, time+person, camera+lens, 3-way
 *  - rating facet semantics incl. rating=[0] (unrated?)
 *  - album_id vs id spelling (album filter acceptance), album+time combination
 *  - folder_filter recursion (parent id → children included?)
 *  - count_with_filter parameter parity with list_with_filter
 */

import type { ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'

async function countOf(ctx: ProbeContext, params: Record<string, unknown>): Promise<number | null> {
  const res = await ctx.call('SYNO.Foto.Browse.Item', 7, 'count_with_filter', params as never)
  if (!res.success) return null
  const data = res.data as { count?: number } | undefined
  return typeof data?.count === 'number' ? data.count : null
}

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const itemV = ctx.state.apiVersions['SYNO.Foto.Browse.Item'] ?? 7
  const st = ctx.state
  const may = st.timeBuckets.find((t) => t.year === 2023 && t.month === 5)
  const timeParam = may ? [{ start_time: may.start_time, end_time: may.end_time }] : undefined

  // ---- single dimensions ----------------------------------------------------
  const total = await countOf(ctx, {})
  const mayCount = timeParam ? await countOf(ctx, { time: timeParam }) : null
  lines.push(`count_with_filter {} (whole library): ${String(total)}`)
  if (timeParam) lines.push(`count_with_filter time=[2023-05]: ${String(mayCount)}`)
  const camCount = st.cameraId !== undefined ? await countOf(ctx, { camera: [st.cameraId] }) : null
  const lensCount = st.lensId !== undefined ? await countOf(ctx, { lens: [st.lensId] }) : null
  const personCount = st.personId !== undefined ? await countOf(ctx, { person: [st.personId] }) : null
  const tagCount = st.tagId !== undefined ? await countOf(ctx, { general_tag: [st.tagId] }) : null
  lines.push(
    `single-dimension counts: camera=[${String(st.cameraId)}]=${String(camCount)} · lens=[${String(st.lensId)}]=${String(lensCount)} · ` +
      `person=[${String(st.personId)}]=${String(personCount)} · general_tag=[${String(st.tagId)}]=${String(tagCount)}`,
  )

  // ---- rating semantics (PRD #2) ---------------------------------------------
  const r0 = await countOf(ctx, { rating: [0] })
  const r5 = await countOf(ctx, { rating: [5] })
  const rAll = await countOf(ctx, { rating: [1, 2, 3, 4, 5] })
  const rAny = await countOf(ctx, { rating: [0, 1, 2, 3, 4, 5] })
  lines.push(
    `rating semantics: rating=[0]=${String(r0)} · rating=[5]=${String(r5)} · rating=[1..5]=${String(rAll)} · rating=[0..5]=${String(rAny)} · total=${String(total)}`,
  )
  if (total === 0) {
    lines.push('  → EMPTY LIBRARY: rating semantics UNDETERMINED (re-run once the Photos index is populated)')
  } else {
    lines.push(
      `  → interpretation: [0] ${r0 === total ? 'matches ALL items = unrated expression (no rated items on account)' : r0 === (total ?? 0) - (rAll ?? 0) ? 'matches exactly the unrated remainder — [0]=unrated CONFIRMED' : 'ambiguous — see numbers above'}; ` +
        `rated items on account: ${String(rAll)} (manual fixture)`,
    )
  }

  // ---- AND/OR matrix ----------------------------------------------------------
  if (timeParam && st.cameraId !== undefined) {
    const tc = await countOf(ctx, { time: timeParam, camera: [st.cameraId] })
    const tl = st.lensId !== undefined ? await countOf(ctx, { time: timeParam, lens: [st.lensId] }) : null
    const tp = st.personId !== undefined ? await countOf(ctx, { time: timeParam, person: [st.personId] }) : null
    const cl = st.cameraId !== undefined && st.lensId !== undefined ? await countOf(ctx, { camera: [st.cameraId], lens: [st.lensId] }) : null
    const tcl = st.lensId !== undefined ? await countOf(ctx, { time: timeParam, camera: [st.cameraId], lens: [st.lensId] }) : null
    const tagCombo = st.tagId !== undefined && timeParam ? await countOf(ctx, { time: timeParam, general_tag: [st.tagId] }) : null
    lines.push(
      `AND/OR matrix (counts): time+camera=${String(tc)} · time+lens=${String(tl)} · time+person=${String(tp)} · ` +
        `camera+lens=${String(cl)} · time+camera+lens=${String(tcl)} · time+tag=${String(tagCombo)}`,
    )
    const and_like =
      total === 0
        ? 'EMPTY LIBRARY — matrix inconclusive (re-run populated)'
      : tc !== null && mayCount !== null && camCount !== null
        ? tc <= Math.min(mayCount, camCount) && tc > 0
          ? 'subset of both single dims → AND (intersection) semantics'
          : tc === 0
            ? 'empty intersection (camera may have no 2023-05 shots) — consistent with AND'
            : 'NOT a subset — OR semantics or param ignored'
        : 'n/a'
    lines.push(`  → ${and_like}`)
    ctx.fixture('filter-matrix-counts.json', {
      total,
      time_2023_05: mayCount,
      camera: camCount,
      lens: lensCount,
      person: personCount,
      tag: tagCount,
      time_camera: tc,
      time_lens: tl,
      time_person: tp,
      camera_lens: cl,
      time_camera_lens: tcl,
      time_tag: tagCombo,
      rating_0: r0,
      rating_5: r5,
      rating_1_to_5: rAll,
      rating_0_to_5: rAny,
    })
  }

  // ---- album spellings (PRD #4) ----------------------------------------------
  const album = st.albums[0]
  const albumId = album?.id ?? 999999
  const spellings: Array<[string, Record<string, unknown>]> = [
    ['album_id=[id] (JSON array)', { album_id: [albumId] }],
    ['album_id=<scalar>', { album_id: albumId }],
    ['id=[id] (JSON array)', { id: [albumId] }],
    ['id=<scalar>', { id: albumId }],
  ]
  for (const [label, params] of spellings) {
    const res = await ctx.client.callRaw('SYNO.Foto.Browse.Item', itemV, 'list_with_filter', { ...params, offset: 0, limit: 1 })
    const total_ = (res.json.data as { total?: number } | undefined)?.total
    lines.push(
      `list_with_filter ${label}${album ? ` (album "${album.name}")` : ' (BOGUS id — acceptance probe)'}: success=${res.json.success} code=${res.json.error?.code} ` +
        `returned=${dataList(res.json.data).length}${total_ !== undefined ? ` total=${total_}` : ''}`,
    )
    if (album && label === 'album_id=[id] (JSON array)') ctx.fixture('item-list-with-filter-album.json', res.json.data)
  }
  if (album && timeParam) {
    const combo = await countOf(ctx, { album_id: [albumId], time: timeParam })
    lines.push(`album_id=[id] + time combo (PRD #4 stacking): count=${String(combo)}`)
  } else {
    lines.push('album_id + time combo: no album on account (manual fixture pending) — probed acceptance with bogus id above')
  }

  // ---- folder_filter recursion (PRD #8) ---------------------------------------
  if (st.parentFolderId !== undefined) {
    const parentCount = await countOf(ctx, { folder_filter: [st.parentFolderId] })
    let childSum = 0
    for (const child of st.childFolderIds) {
      const c = await countOf(ctx, { folder_filter: [child] })
      childSum += c ?? 0
    }
    lines.push(
      `folder_filter recursion: folder_filter=[/2023 parent]=${String(parentCount)} vs Σ children=${String(childSum)} ` +
        `(${st.childFolderIds.length} month folders) → ${parentCount !== null && parentCount >= childSum ? 'PARENT COUNT INCLUDES CHILDREN = RECURSIVE ✓' : parentCount === 0 ? 'parent-only (non-recursive) or parent empty' : 'compare numbers above'}`,
    )
    const plainFolder = await countOf(ctx, { folder_id: st.parentFolderId })
    lines.push(`  (spelling check: folder_id=<scalar> on list_with_filter → count=${String(plainFolder)})`)
  }
  return lines
}

export const filterMatrixProbe: ProbeModule = { name: 'filterMatrix', run }
