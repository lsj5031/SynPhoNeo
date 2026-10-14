import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RefObject } from 'react'
import { SparseListEngine } from '../../../../src/features/timeline/engine'
import { GAP, HEADER } from '../../../../src/features/timeline/layout'
import { TimelineGrid } from '../../../../src/features/timeline/TimelineGrid'
import { FolderGrid } from '../../../../src/features/folders/FolderGrid'
import type { Filter } from '../../../../src/api/types'
import { appActions, appStore } from '../../../../src/app/store'

/**
 * Space-aware result sets (VAL-EX-005/010): the timeline and folder grids
 * send the active store space on every buckets/items/count request, so a
 * 共享 switch refetches under the FotoTeam-routed space instead of reusing
 * personal cached responses.
 */

const holder: { ref: RefObject<Filter> | null } = { ref: null }

function resetSpace(): void {
  act(() => {
    appStore.setState(() => ({
      keyword: '',
      keywordDraft: '',
      albumIds: [],
      personIds: [],
      cameraIds: [],
      lensIds: [],
      tagIds: [],
      ratings: [],
      itemType: null,
      dateFrom: null,
      dateTo: null,
      folderId: null,
      folderViewId: null,
      folderViewName: null,
      folderIncludeSub: true,
    }))
    appActions.setSpace('personal')
  })
}

describe('timeline grid space (VAL-EX-005)', () => {
  beforeEach(() => {
    resetSpace()
  })

  afterEach(() => {
    cleanup()
    resetSpace()
  })

  it('sends space personal by default and shared after the switch', async () => {
    const engine = new SparseListEngine(
      {
        fetchBuckets: () => Promise.resolve([]),
        fetchItems: () => Promise.resolve([]),
      },
      { gap: GAP, header: HEADER },
    )
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientWidth', { value: 1200, configurable: true })
    Object.defineProperty(container, 'clientHeight', { value: 800, configurable: true })
    document.body.appendChild(container)
    render(<TimelineGrid createEngine={(ref) => {
      holder.ref = ref
      return engine
    }} />, { container })
    expect(holder.ref?.current.space).toBe('personal')
    act(() => {
      appActions.setSpace('shared')
    })
    expect(holder.ref?.current.space).toBe('shared')
    document.body.innerHTML = ''
  })

  it('updates type queries and the empty-state reset while keyword temporarily excludes type', async () => {
    const engine = new SparseListEngine({ fetchBuckets: () => Promise.resolve([]), fetchItems: () => Promise.resolve([]) }, { gap: GAP, header: HEADER })
    const { findByRole, findByText, queryByRole } = render(<TimelineGrid createEngine={(ref) => {
      holder.ref = ref
      return engine
    }} />)
    expect(holder.ref?.current.itemType).toBeUndefined()
    act(() => appActions.setItemType('photo'))
    expect(holder.ref?.current.itemType).toBe('photo')
    act(() => appActions.setItemType('video'))
    expect(holder.ref?.current.itemType).toBe('video')
    await findByRole('button', { name: '清空筛选' })
    await findByText('没有符合条件的视频')
    act(() => {
      appActions.setKeywordDraft('needle')
      appActions.commitKeyword()
    })
    expect(holder.ref?.current.q).toBe('needle')
    expect(holder.ref?.current.itemType).toBeUndefined()
    act(() => appActions.clearKeyword())
    expect(holder.ref?.current.itemType).toBe('video')
    act(() => appActions.setSpace('shared'))
    expect(holder.ref?.current.space).toBe('shared')
    expect(holder.ref?.current.itemType).toBe('video')
    act(() => appActions.clearConditions())
    expect(holder.ref?.current.itemType).toBeUndefined()
    expect(queryByRole('button', { name: '清空筛选' })).toBeNull()
  })
})

describe('folder grid space (VAL-EX-010)', () => {
  beforeEach(() => {
    resetSpace()
  })

  afterEach(() => {
    cleanup()
    resetSpace()
  })

  it('sends the active space on the folder result set', async () => {
    const engine = new SparseListEngine(
      {
        fetchBuckets: () => Promise.resolve([]),
        fetchItems: () => Promise.resolve([]),
      },
      { gap: GAP, header: HEADER },
    )
    act(() => {
      appStore.setState(() => ({ folderViewId: 10331, folderViewName: '2023' }))
    })
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientWidth', { value: 1200, configurable: true })
    Object.defineProperty(container, 'clientHeight', { value: 800, configurable: true })
    document.body.appendChild(container)
    render(<FolderGrid createEngine={(ref) => {
      holder.ref = ref as RefObject<Filter>
      return engine
    }} />, { container })
    expect(holder.ref?.current.space).toBe('personal')
    act(() => appActions.setItemType('video'))
    expect(holder.ref?.current.itemType).toBeUndefined()
    act(() => {
      appActions.setSpace('shared')
    })
    expect(holder.ref?.current.space).toBe('shared')
    document.body.innerHTML = ''
  })
})
