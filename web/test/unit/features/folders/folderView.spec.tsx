import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SparseListEngine } from '../../../../src/features/timeline/engine'
import { GAP, HEADER } from '../../../../src/features/timeline/layout'
import { FolderGrid } from '../../../../src/features/folders/FolderGrid'
import { FolderView } from '../../../../src/features/folders/FolderView'
import type { Asset, FolderNode } from '../../../../src/api/types'
import { appStore } from '../../../../src/app/store'
import { makeAssets } from '../timeline/fixtures'

/**
 * Folder view (PRD §5.4/§7.1, VAL-FOLDER-001..016): tree laziness + cache,
 * collapsible persisted width, and the engine-backed grid over one
 * pseudo-bucket. The tree is exercised through FolderView with a mocked
 * getFolders transport; the grid through FolderGrid with injected engine
 * doubles (D15: transport doubles only, same as the timeline grid spec).
 */

/** Parent ids requested, in order — the VAL-FOLDER-003/004 request ledger. */
const folderRequests: number[] = []
/** Space of each getFolders call, in order (VAL-EX-010 ledger). */
const spaceRequests: string[] = []

const yearChildren: Record<number, FolderNode[]> = {
  2017: [
    { id: 201701, name: '01', parentId: 2017 },
    { id: 201712, name: '12', parentId: 2017 },
  ],
  2023: [{ id: 202301, name: '01', parentId: 2023 }],
  2026: [],
}

vi.mock('../../../../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/api/client')>()
  return {
    ...actual,
    getFolders: async (space: string, parent?: number): Promise<FolderNode[]> => {
      const requested = parent ?? 0
      folderRequests.push(requested)
      spaceRequests.push(space)
      // The isolated account's shared space is honestly empty (VAL-EX-006).
      if (space === 'shared') return []
      if (requested === 0) {
        return [
          { id: 2017, name: '2017', parentId: null },
          { id: 2023, name: '2023', parentId: null },
          { id: 2026, name: '2026', parentId: null },
        ]
      }
      return yearChildren[requested] ?? []
    },
  }
})

function allReady(assets: Asset[]): Asset[] {
  return assets.map((asset) => ({ ...asset, thumb: { sm: true, m: true, xl: true } }))
}

function stubContainer(width: number, height: number): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientWidth', { value: width, configurable: true })
  Object.defineProperty(el, 'clientHeight', { value: height, configurable: true })
  document.body.appendChild(el)
  return el
}

function setFolderState(state: {
  folderViewId?: number | null
  folderViewName?: string | null
  includeSub?: boolean
}): void {
  act(() => {
    appStore.setState(() => ({
      folderViewId: state.folderViewId ?? null,
      folderViewName: state.folderViewName ?? null,
      folderIncludeSub: state.includeSub ?? true,
      view: 'folder',
    }))
  })
}

function rowContaining(text: string): HTMLElement {
  // Scoped to the tree: once a folder is selected, the folder-grid toolbar
  // also shows its name — the tree row must be found by tree text only.
  const tree = document.querySelector('.folder-tree')
  if (tree === null) throw new Error('no folder tree')
  const label = within(tree as HTMLElement).getByText(text)
  const row = label.closest('.folder-tree-row')
  if (row === null) throw new Error(`no tree row for ${text}`)
  return row as HTMLElement
}

beforeEach(() => {
  folderRequests.length = 0
  spaceRequests.length = 0
  act(() => {
    appStore.setState(() => ({ space: 'personal' }))
  })
  setFolderState({})
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  localStorage.clear()
  act(() => {
    appStore.setState(() => ({ space: 'personal' }))
  })
  setFolderState({})
})

describe('FolderTree — laziness + cache (VAL-FOLDER-003/004)', () => {
  it('loads the root once and exactly one request per newly expanded level', async () => {
    render(<FolderView />)
    await waitFor(() => expect(screen.getByText('照片')).toBeTruthy())
    // Root (parent 0) fetched on mount; years visible.
    expect(folderRequests).toEqual([0])
    expect(screen.getByText('2017')).toBeTruthy()
    expect(screen.getByText('2023')).toBeTruthy()
    expect(screen.getByText('2026')).toBeTruthy()

    // Expand 2023 → second request, months appear with their own expanders.
    fireEvent.click(within(rowContaining('2023')).getByRole('button', { name: '展开' }))
    await waitFor(() => expect(folderRequests).toEqual([0, 2023]))
    expect(screen.getByText('01')).toBeTruthy()

    // Expand month 01 → third request; its fetch returns [] → leaf, no expander.
    fireEvent.click(within(rowContaining('01')).getByRole('button', { name: '展开' }))
    await waitFor(() => expect(folderRequests).toEqual([0, 2023, 202301]))
    expect(within(rowContaining('01')).queryByRole('button', { name: '展开' })).toBeNull()
  })

  it('collapse → re-expand and folder switches never re-request cached levels (VAL-FOLDER-004)', async () => {
    render(<FolderView />)
    await waitFor(() => expect(screen.getByText('2023')).toBeTruthy())
    expect(folderRequests).toEqual([0])

    // Expand + collapse 2023, then re-expand — still the one 2023 request.
    fireEvent.click(within(rowContaining('2023')).getByRole('button', { name: '展开' }))
    await waitFor(() => expect(folderRequests).toEqual([0, 2023]))
    fireEvent.click(within(rowContaining('2023')).getByRole('button', { name: '折叠' }))
    fireEvent.click(within(rowContaining('2023')).getByRole('button', { name: '展开' }))
    await waitFor(() => expect(within(rowContaining('2023')).getByRole('button', { name: '折叠' })).toBeTruthy())
    expect(folderRequests).toEqual([0, 2023])

    // Selecting folders is a store write only — zero requests.
    fireEvent.click(within(rowContaining('2017')).getByRole('button', { name: '2017' }))
    expect(appStore.getState().folderViewId).toBe(2017)
    expect(appStore.getState().folderViewName).toBe('2017')
    fireEvent.click(within(rowContaining('2026')).getByRole('button', { name: '2026' }))
    expect(appStore.getState().folderViewId).toBe(2026)
    expect(folderRequests).toEqual([0, 2023])

    // Root collapse-all + re-expand: cached children, no new request.
    fireEvent.click(within(rowContaining('照片')).getByRole('button', { name: '折叠' }))
    expect(screen.queryByText('2017')).toBeNull()
    fireEvent.click(within(rowContaining('照片')).getByRole('button', { name: '展开' }))
    await waitFor(() => expect(screen.getByText('2017')).toBeTruthy())
    expect(folderRequests).toEqual([0, 2023])
  })

  it('selected node carries the highlight (VAL-FOLDER-016)', async () => {
    render(<FolderView />)
    await waitFor(() => expect(screen.getByText('2023')).toBeTruthy())
    fireEvent.click(within(rowContaining('2023')).getByRole('button', { name: '2023' }))
    await waitFor(() =>
      expect(rowContaining('2023').classList.contains('is-selected')).toBe(true),
    )
    expect(rowContaining('2017').classList.contains('is-selected')).toBe(false)
  })
})

describe('FolderView — tree width persistence (VAL-FOLDER-002)', () => {
  it('collapses to 0, persists, and restores after a remount (reload)', async () => {
    const { unmount } = render(<FolderView />)
    await waitFor(() => expect(document.querySelector('.folder-tree-pane')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '折叠文件夹树' }))
    await waitFor(() => expect(document.querySelector('.folder-tree-pane')?.classList.contains('is-collapsed')).toBe(true))
    expect(localStorage.getItem('synphoneo.folderTreeWidth')).toBe('0')
    expect(screen.getByRole('button', { name: '展开文件夹树' })).toBeTruthy()
    // The tree stays MOUNTED while collapsed (session cache survives).
    expect(screen.getByText('照片')).toBeTruthy()

    // "Reload": the persisted 0 restores the collapsed strip.
    unmount()
    cleanup()
    render(<FolderView />)
    await waitFor(() => expect(screen.getByRole('button', { name: '展开文件夹树' })).toBeTruthy())
    expect(document.querySelector('.folder-tree-pane')?.classList.contains('is-collapsed')).toBe(true)

    // Re-expand → 240 back, persisted.
    fireEvent.click(screen.getByRole('button', { name: '展开文件夹树' }))
    await waitFor(() => expect(document.querySelector('.folder-tree-pane')?.classList.contains('is-collapsed')).toBe(false))
    expect(localStorage.getItem('synphoneo.folderTreeWidth')).toBe('240')
  })
})

describe('FolderGrid — one pseudo-bucket (VAL-FOLDER-006/007/008)', () => {
  it('renders a single section with NO month headers, placeholders then items, and the count', async () => {
    setFolderState({ folderViewId: 202301, folderViewName: '01' })
    const container = stubContainer(1200, 800)
    const engine = new SparseListEngine(
      {
        fetchBuckets: () => Promise.resolve([{ year: 0, month: 0, count: 3 }]),
        fetchItems: (offset, limit) => Promise.resolve(allReady(makeAssets(offset, limit)).slice(0, 3)),
      },
      { gap: GAP, header: HEADER },
    )
    render(<FolderGrid createEngine={() => engine} />, { container })

    // Toolbar: folder name + count derived from the count call (VAL-FOLDER-007).
    await waitFor(() => expect(screen.getByText('约 3 项')).toBeTruthy())
    expect(screen.getByText('01')).toBeTruthy()
    // No month headers in folder view (VAL-FOLDER-006), yet cells render.
    expect(document.querySelector('.month-header')).toBeNull()
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBe(3))
    // 含下级 control exists (probe #8 = recursive) and reflects the store.
    const toggle = screen.getByLabelText('含下级') as HTMLInputElement
    expect(toggle.checked).toBe(true)
  })

  it('placeholders render before items land; no axis in folder view (VAL-FOLDER-008/013)', async () => {
    setFolderState({ folderViewId: 202301, folderViewName: '01' })
    const container = stubContainer(1200, 800)
    const engine = new SparseListEngine(
      {
        fetchBuckets: () => Promise.resolve([{ year: 0, month: 0, count: 12 }]),
        fetchItems: () => new Promise<Asset[]>(() => {}), // items never land
      },
      { gap: GAP, header: HEADER },
    )
    render(<FolderGrid createEngine={() => engine} />, { container })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell.is-placeholder').length).toBeGreaterThan(0))
    expect(document.querySelectorAll('.grid-cell img').length).toBe(0)
    // The right time axis is a timeline-only affordance (VAL-FOLDER-013).
    expect(document.querySelector('.axis')).toBeNull()
  })

  it('含下级 toggle flips the store and refetches through the engine (VAL-FOLDER-011)', async () => {
    setFolderState({ folderViewId: 202301, folderViewName: '01', includeSub: true })
    const container = stubContainer(1200, 800)
    const engine = new SparseListEngine(
      {
        fetchBuckets: () => Promise.resolve([{ year: 0, month: 0, count: 3 }]),
        fetchItems: (offset, limit) => Promise.resolve(allReady(makeAssets(offset, limit)).slice(0, 3)),
      },
      { gap: GAP, header: HEADER },
    )
    const setFilter = vi.spyOn(engine, 'setFilter')
    render(<FolderGrid createEngine={() => engine} />, { container })
    await waitFor(() => expect(screen.getByText('约 3 项')).toBeTruthy())

    fireEvent.click(screen.getByLabelText('含下级'))
    expect(appStore.getState().folderIncludeSub).toBe(false)
    // The folder-filter change routes through engine.setFilter (new count +
    // direct-only items per the gateway includeSub=false path).
    await waitFor(() => expect(setFilter).toHaveBeenCalled())
    const arg = setFilter.mock.calls.at(-1)?.[0] as { folderId: number; includeSub: boolean }
    expect(arg.folderId).toBe(202301)
    expect(arg.includeSub).toBe(false)
  })

  it('empty folder renders the centered copy and no cells (VAL-FOLDER-010)', async () => {
    setFolderState({ folderViewId: 202301, folderViewName: '01' })
    const container = stubContainer(1200, 800)
    const engine = new SparseListEngine(
      {
        fetchBuckets: () => Promise.resolve([{ year: 0, month: 0, count: 0 }]),
        fetchItems: () => Promise.resolve([]),
      },
      { gap: GAP, header: HEADER },
    )
    render(<FolderGrid createEngine={() => engine} />, { container })
    await waitFor(() => expect(screen.getByText('这个文件夹没有照片')).toBeTruthy())
    expect(screen.getByRole('status')).toBeTruthy()
    expect(document.querySelectorAll('.grid-cell').length).toBe(0)
    expect(document.querySelector('.month-header')).toBeNull()
  })
})
describe('FolderTree — space (VAL-EX-006/008/010)', () => {
  it('fetches the tree in the active space and resets on switch', async () => {
    const { appActions } = await import('../../../../src/app/store')
    render(<FolderView />)
    await waitFor(() => expect(screen.getByText('2023')).toBeTruthy())
    expect(spaceRequests).toEqual(['personal'])

    // Switch to 共享: the tree resets (no personal rows) and loads the
    // shared root — honestly empty, so the year rows disappear.
    act(() => {
      appActions.setSpace('shared')
    })
    await waitFor(() => expect(spaceRequests).toEqual(['personal', 'shared']))
    expect(screen.queryByText('2023')).toBeNull()
    expect(screen.getByText('照片')).toBeTruthy()

    // Switch back: the personal root reloads under 个人.
    act(() => {
      appActions.setSpace('personal')
    })
    await waitFor(() => expect(spaceRequests).toEqual(['personal', 'shared', 'personal']))
    await waitFor(() => expect(screen.getByText('2023')).toBeTruthy())
  })
})

describe('FolderTree — selection-path restore (VAL-EX-002)', () => {
  it('re-expands the persisted ancestor chain and highlights the selection', async () => {
    const { saveRemembered } = await import('../../../../src/app/remember')
    // Selection made last session: month 01 under year 2023.
    act(() => {
      saveRemembered({ folderViewId: 202301, folderViewName: '01', folderPath: [2023, 202301] })
    })
    setFolderState({ folderViewId: 202301, folderViewName: '01' })
    render(<FolderView />)
    await waitFor(() => expect(screen.getByText('2023')).toBeTruthy())
    // Root + year + month levels, one request each — no duplicate root pull
    // beside the mount fetch (the walk awaits the shared single-flight).
    await waitFor(() => expect(folderRequests).toEqual([0, 2023, 202301]))
    const row = rowContaining('01')
    expect(row.className).toContain('is-selected')
  })
})
