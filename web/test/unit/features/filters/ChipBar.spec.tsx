import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRef } from 'react'
import { getFacets } from '../../../../src/api/client'
import type { Facets } from '../../../../src/api/types'
import { appActions, appStore } from '../../../../src/app/store'
import { useGlobalKeys } from '../../../../src/app/useGlobalKeys'
import { ChipBar, computeChipFit, dismissFilterPopover } from '../../../../src/features/filters/ChipBar'
import { SearchDimensionPopover } from '../../../../src/features/filters/DimensionPopovers'
import { SearchableList } from '../../../../src/features/filters/popover'
import { clearFacetsCache } from '../../../../src/features/filters/facetsCache'

/**
 * Filter chip bar + popovers (PRD §5.5/§7.3). The recorded-facet fixtures
 * below mirror gateway/test/fixtures/search-filter-list.json + album-list.json
 * (architecture §7 allows recorded fixtures in component tests).
 */

vi.mock('../../../../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/api/client')>()
  return {
    ...actual,
    getFacets: vi.fn(),
  }
})

const getFacetsMock = vi.mocked(getFacets)

const fullFacets: Facets = {
  person: [],
  camera: [
    { id: 182, name: 'ILCE-7M4' },
    { id: 180, name: 'Canon EOS R6' },
    { id: 183, name: 'NIKON D5500' },
    { id: 179, name: 'Pixel 5' },
    { id: 181, name: 'X-T5' },
  ],
  lens: [
    { id: 78, name: 'FE 35mm F1.4 GM' },
    { id: 91, name: 'AF-S DX 18-140mm' },
    { id: 89, name: 'RF 24-70mm' },
    { id: 90, name: 'XF 23mm' },
  ],
  tag: [],
  album: [{ id: 9, name: 'Mission Fixture', count: 13, coverId: 260776, coverCacheKey: '260776_1787892' }],
  folder: [
    { id: 10370, name: '2017' },
    { id: 10357, name: '2018' },
    { id: 10344, name: '2019' },
    { id: 10331, name: '2023' },
  ],
  hasRating: true,
}

/** Facets with the `lens` key REMOVED — the facet-missing fixture (VAL-FLT-002). */
const missingLensFacets: Facets = {
  ...fullFacets,
  lens: undefined as unknown as Facets['lens'],
}

function resetState(): void {
  act(() => {
    appStore.setState(() => ({
      space: 'personal',
      view: 'timeline',
      itemType: null,
      keyword: '',
      keywordDraft: '',
      albumIds: [],
      personIds: [],
      cameraIds: [],
      lensIds: [],
      tagIds: [],
      ratings: [],
      dateFrom: null,
      dateTo: null,
      folderId: null,
      totalCount: null,
    }))
  })
  clearFacetsCache()
}

function Harness({ children }: { children: React.ReactNode }) {
  const keywordRef = useRef<HTMLInputElement | null>(null)
  useGlobalKeys(keywordRef)
  return <>{children}</>
}

describe('filter chip bar', () => {
  beforeEach(() => {
    getFacetsMock.mockReset()
    getFacetsMock.mockResolvedValue(fullFacets)
    resetState()
    // jsdom has no layout: give every element a 480px clientHeight so the
    // popover's virtual list renders its full window (VAL-FLT-003/006).
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get() {
        return 480
      },
    })
  })

  afterEach(() => {
    cleanup()
    resetState()
    delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight
  })

  it('renders one button per available dimension (VAL-FLT-001)', async () => {
    render(<ChipBar />)
    for (const label of ['日期', '人物', '相册', '相机', '镜头', '标签', '评分', '文件夹']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy()
    }
    expect(screen.getByRole('button', { name: '全部' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: '照片' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '视频' })).toBeTruthy()
  })

  it('筛选 toggle hides dimension buttons, keeps selected chips, and shows the active count', () => {
    appActions.setCondition('ratings', [5])
    render(<ChipBar />)
    const toggle = screen.getByRole('button', { name: '筛选 1 ▾' })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: '日期' })).toBeNull()
    expect(screen.getByRole('button', { name: /5 ×/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '筛选 1 ▸' }))
    expect(screen.getByRole('button', { name: '日期' })).toBeTruthy()
  })

  it('commits types, removes their chip, and disables selection during keyword search', () => {
    const { container } = render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '照片' }))
    expect(appStore.getState().itemType).toBe('photo')
    fireEvent.click(screen.getByRole('button', { name: '视频' }))
    expect(appStore.getState().itemType).toBe('video')
    expect(screen.getByRole('button', { name: '视频' }).getAttribute('aria-pressed')).toBe('true')
    act(() => {
      appActions.setKeywordDraft('needle')
      appActions.commitKeyword()
    })
    expect((screen.getByRole('button', { name: '照片' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '照片' }))
    expect(appStore.getState().itemType).toBe('video')
    act(() => appActions.clearKeyword())
    fireEvent.click(container.querySelector('.chip-bar > .filter-chip')!)
    expect(appStore.getState().itemType).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '照片' }))
    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    expect(appStore.getState().itemType).toBeNull()
    act(() => appActions.setView('folder'))
    expect(screen.queryByRole('group', { name: '媒体类型' })).toBeNull()
  })

  it('hides a dimension whose facet key is missing — no error, no hint (VAL-FLT-002/UI-011)', async () => {
    getFacetsMock.mockResolvedValue(missingLensFacets)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<ChipBar />)
    // Buttons render once the facets cache resolves (first open triggers it).
    fireEvent.click(screen.getByRole('button', { name: '相册' }))
    await act(async () => {})
    // Close the popover, then assert the final button set.
    act(() => {
      document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    })
    await act(async () => {})
    expect(screen.getByRole('button', { name: '日期' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '人物' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '相机' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '标签' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '评分' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '镜头' })).toBeNull()
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('reports initial facet failure, hides unknown dimensions, and restores them after retry', async () => {
    getFacetsMock.mockRejectedValueOnce(new Error('gateway unavailable')).mockResolvedValueOnce(fullFacets)
    render(<ChipBar />)

    expect((await screen.findByRole('status')).textContent).toContain('筛选项加载失败')
    expect(screen.getByRole('button', { name: '日期' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '相册' })).toBeNull()
    expect(screen.queryByRole('button', { name: '相机' })).toBeNull()
    expect(screen.queryByRole('button', { name: '评分' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '相机' })).toBeTruthy())
    expect(screen.getByRole('button', { name: '相册' })).toBeTruthy()
  })

  it('shows facet fetch failures separately from a successful empty list and retries in place', async () => {
    getFacetsMock.mockRejectedValueOnce(new Error('gateway unavailable')).mockResolvedValueOnce(fullFacets)
    render(<SearchDimensionPopover anchor={null} onClose={() => {}} dimension="camera" committed={[]} />)

    expect((await screen.findByRole('alert')).textContent).toContain('筛选列表加载失败')
    expect(screen.queryByText('暂无相机')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(screen.getByRole('option', { name: /ILCE-7M4/ })).toBeTruthy())
  })

  it('rating is a static multi-select 1–5 with no facet dependency (VAL-FLT-003)', async () => {
    vi.useFakeTimers()
    try {
      render(<ChipBar />)
      fireEvent.click(screen.getByRole('button', { name: '评分' }))
      // The bar fetches the active space's facets once on mount (VAL-EX-005);
      // opening the static 评分 popover fires NO further fetch.
      expect(getFacetsMock).toHaveBeenCalledTimes(1)
      expect(getFacetsMock).toHaveBeenCalledWith('personal', expect.any(AbortSignal))
      const options = screen.getAllByRole('option')
      expect(options).toHaveLength(5)
      expect(options.map((option) => option.textContent)).toEqual(['1', '2', '3', '4', '5'])
      fireEvent.click(options[2])
      act(() => {
        vi.advanceTimersByTime(300)
      })
      expect(appStore.getState().ratings).toEqual([3])
    } finally {
      vi.useRealTimers()
    }
  })

  it('person button renders with an honest empty popover (VAL-FLT-004)', async () => {
    render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '人物' }))
    await waitFor(() => expect(screen.getByText('暂无人物')).toBeTruthy())
    expect(screen.queryAllByRole('option')).toHaveLength(0)
  })

  it('popover is an overlay with auto-focused search and no confirm button (VAL-FLT-005)', async () => {
    render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '相机' }))
    await act(async () => {})
    expect(document.querySelector('.filter-popover')).toBeTruthy()
    const search = document.querySelector('.filter-popover-search') as HTMLInputElement
    expect(search).toBeTruthy()
    expect(document.activeElement).toBe(search)
    // No 确定 button anywhere in the popover.
    expect(screen.queryByRole('button', { name: '确定' })).toBeNull()
  })

  it('camera rows show name + checkbox but no count; album rows show cover + count (VAL-FLT-007)', async () => {
    render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '相机' }))
    await waitFor(() => expect(screen.getByRole('option', { name: /ILCE-7M4/ })).toBeTruthy())
    expect(document.querySelector('.filter-row-count')).toBeNull()
    // Close, then open the album popover.
    act(() => {
      document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    })
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: '相册' }))
    await waitFor(() => expect(screen.getByRole('option', { name: /Mission Fixture/ })).toBeTruthy())
    const row = screen.getByRole('option', { name: /Mission Fixture/ })
    expect(row.querySelector('.filter-row-cover img')).toBeTruthy()
    expect(row.querySelector('.filter-row-count')?.textContent).toBe('13')
  })

  it('a check applies after the 300ms debounce, rapid checks coalesce (VAL-FLT-008)', async () => {
    vi.useFakeTimers()
    try {
      render(<ChipBar />)
      fireEvent.click(screen.getByRole('button', { name: '相机' }))
      await act(async () => {})
      const ilce = screen.getByRole('option', { name: /ILCE-7M4/ })
      const canon = screen.getByRole('option', { name: /Canon EOS R6/ })
      fireEvent.click(ilce)
      // Not applied immediately.
      expect(appStore.getState().cameraIds).toEqual([])
      fireEvent.click(canon) // second check within the debounce window
      expect(appStore.getState().cameraIds).toEqual([])
      act(() => {
        vi.advanceTimersByTime(300)
      })
      // ONE coalesced commit.
      expect(appStore.getState().cameraIds).toEqual([182, 180])
    } finally {
      vi.useRealTimers()
    }
  })

  it('click-outside keeps a pending check; re-open does not refetch (VAL-FLT-009, audit issue 4)', async () => {
    render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '相机' }))
    await waitFor(() => expect(screen.getByRole('option', { name: /ILCE-7M4/ })).toBeTruthy())
    expect(getFacetsMock).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('option', { name: /ILCE-7M4/ }))
    // Close via click-outside BEFORE the 300ms debounce fires — the check is
    // flushed, not dropped (a check applies without a confirm button).
    act(() => {
      document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    })
    expect(document.querySelector('.filter-popover')).toBeNull()
    expect(appStore.getState().cameraIds).toEqual([182])
    // Re-open the same popover (the trigger now carries its count badge):
    // zero new facet requests (session cache).
    fireEvent.click(screen.getByRole('button', { name: '相机 1' }))
    await waitFor(() => expect(screen.getByRole('option', { name: /ILCE-7M4/ })).toBeTruthy())
    expect(getFacetsMock).toHaveBeenCalledTimes(1)
  })

  it('rapid checks then dismissal commit once, not twice (audit issue 4)', async () => {
    render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '相机' }))
    await waitFor(() => expect(screen.getByRole('option', { name: /ILCE-7M4/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('option', { name: /ILCE-7M4/ }))
    fireEvent.click(screen.getByRole('option', { name: /Canon EOS R6/ }))
    expect(appStore.getState().cameraIds).toEqual([]) // still inside the debounce
    act(() => {
      document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    })
    expect(appStore.getState().cameraIds).toEqual([182, 180])
  })

  it('switching space drops a pending check instead of applying it (audit issue 4)', async () => {
    vi.useFakeTimers()
    try {
      render(<ChipBar />)
      fireEvent.click(screen.getByRole('button', { name: '相机' }))
      await act(async () => {})
      fireEvent.click(screen.getByRole('option', { name: /ILCE-7M4/ }))
      act(() => {
        appStore.setState(() => ({ space: 'shared' }))
      })
      act(() => {
        vi.advanceTimersByTime(300)
      })
      expect(appStore.getState().cameraIds).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('sign-out teardown drops a pending check (audit issue 4)', async () => {
    vi.useFakeTimers()
    try {
      const view = render(<ChipBar />)
      fireEvent.click(screen.getByRole('button', { name: '相机' }))
      await act(async () => {})
      fireEvent.click(screen.getByRole('option', { name: /ILCE-7M4/ }))
      act(() => view.unmount())
      act(() => {
        vi.advanceTimersByTime(300)
      })
      expect(appStore.getState().cameraIds).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('a debounced date edit survives dismissal (audit issue 4)', async () => {
    render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '日期' }))
    fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2024-03-01' } })
    expect(appStore.getState().dateFrom).toBeNull() // still inside the debounce
    act(() => {
      document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    })
    expect(appStore.getState().dateFrom).toBe(Date.UTC(2024, 2, 1) / 1000)
  })

  it('shows exactly 3 gray placeholder rows while facets load, no spinner (VAL-FLT-010)', async () => {
    let resolveFacets: (value: Facets) => void = () => {}
    getFacetsMock.mockReturnValue(new Promise<Facets>((resolve) => (resolveFacets = resolve)))
    render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '相机' }))
    expect(document.querySelectorAll('.filter-row-placeholder')).toHaveLength(3)
    expect(screen.queryByRole('progressbar')).toBeNull()
    await act(async () => {
      resolveFacets(fullFacets)
    })
    await waitFor(() => expect(screen.getByRole('option', { name: /ILCE-7M4/ })).toBeTruthy())
    expect(document.querySelectorAll('.filter-row-placeholder')).toHaveLength(0)
  })

  it('search input filters the list live; zero matches show an honest empty list (VAL-FLT-027)', async () => {
    render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '相机' }))
    await waitFor(() => expect(screen.getByRole('option', { name: /ILCE-7M4/ })).toBeTruthy())
    const search = document.querySelector('.filter-popover-search') as HTMLInputElement
    fireEvent.change(search, { target: { value: 'ILCE' } })
    expect(screen.getByRole('option', { name: /ILCE-7M4/ })).toBeTruthy()
    expect(screen.queryByRole('option', { name: /Canon/ })).toBeNull()
    fireEvent.change(search, { target: { value: 'zzzz' } })
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText('暂无相机')).toBeTruthy()
  })

  it('selected state: badge counts, removable chips, 清空 visibility (VAL-FLT-018)', async () => {
    // Seed the facets cache + committed conditions directly (the selection the
    // popovers would have produced).
    getFacetsMock.mockResolvedValue(fullFacets)
    render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '相机' }))
    await act(async () => {})
    act(() => {
      document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    })
    await act(async () => {})
    // No conditions yet → no 清空.
    expect(screen.queryByRole('button', { name: '清空' })).toBeNull()

    act(() => {
      appStore.setState(() => ({ cameraIds: [182, 180] }))
    })
    expect(screen.getByRole('button', { name: '相机 2' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'ILCE-7M4 ×' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Canon EOS R6 ×' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '清空' })).toBeTruthy()

    // Removing one chip refilters to the remaining camera.
    fireEvent.click(screen.getByRole('button', { name: 'ILCE-7M4 ×' }))
    expect(appStore.getState().cameraIds).toEqual([180])
    expect(screen.getByRole('button', { name: '相机 1' })).toBeTruthy()

    // 清空 drops everything.
    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    expect(appStore.getState().cameraIds).toEqual([])
    expect(screen.getByRole('button', { name: '相机' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '清空' })).toBeNull()
  })

  it('keyword mode greys every chip, shows the D3 hint, and makes clicks no-ops (VAL-FLT-021)', async () => {
    act(() => {
      appStore.setState(() => ({ keyword: 'synphoneo' }))
    })
    render(<ChipBar />)
    expect(screen.getByText('关键词搜索暂不能叠加其他条件')).toBeTruthy()
    for (const label of ['日期', '人物', '相册', '相机', '镜头', '标签', '评分']) {
      const button = screen.getByRole('button', { name: label })
      expect((button as HTMLButtonElement).disabled).toBe(true)
    }
    fireEvent.click(screen.getByRole('button', { name: '相机' }))
    expect(document.querySelector('.filter-popover')).toBeNull()
    expect(appStore.getState().cameraIds).toEqual([])
  })

  it('the active keyword renders as a removable chip that exits keyword mode (VAL-FLT-022)', async () => {
    act(() => {
      appStore.setState(() => ({ keyword: 'synphoneo' }))
    })
    render(<ChipBar />)
    // Clear path (a): the keyword chip with ×.
    const keywordChip = screen.getByRole('button', { name: 'synphoneo ×' })
    expect(keywordChip).toBeTruthy()
    fireEvent.click(keywordChip)
    expect(appStore.getState().keyword).toBe('')
    expect(appStore.getState().keywordDraft).toBe('')
    expect(screen.queryByText('关键词搜索暂不能叠加其他条件')).toBeNull()
    for (const label of ['日期', '人物', '相册', '相机', '镜头', '标签', '评分']) {
      expect((screen.getByRole('button', { name: label }) as HTMLButtonElement).disabled).toBe(false)
    }
  })

  it('filter dialog is named and Escape closes it back to its trigger (VAL-UI-015)', async () => {
    render(
      <Harness>
        <ChipBar />
      </Harness>,
    )
    fireEvent.click(screen.getByRole('button', { name: '相机' }))
    await waitFor(() => expect(document.querySelector('.filter-popover')).toBeTruthy())
    expect(screen.getByRole('dialog', { name: '筛选相机' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(document.querySelector('.filter-popover')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '相机' }))
  })

  it('opening the lightbox path dismisses the popover (VAL-LB-022 stacking)', async () => {
    render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '相机' }))
    await waitFor(() => expect(document.querySelector('.filter-popover')).toBeTruthy())
    act(() => dismissFilterPopover())
    expect(document.querySelector('.filter-popover')).toBeNull()
  })

  it('virtualizes long lists: bounded DOM rows, all items reachable (VAL-FLT-006)', async () => {
    // A long synthetic camera list — the virtual window must cap DOM rows.
    const manyCameras: Facets = {
      ...fullFacets,
      camera: Array.from({ length: 200 }, (_, i) => ({ id: 1000 + i, name: `CAM ${i}` })),
    }
    getFacetsMock.mockResolvedValue(manyCameras)
    render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '相机' }))
    await waitFor(() => expect(screen.getByRole('option', { name: /CAM 0/ })).toBeTruthy())
    // Bounded window (±4 overscan around the visible band), not all 200 rows.
    const domRows = document.querySelectorAll('.filter-row').length
    expect(domRows).toBeLessThanOrEqual(16)
    expect(domRows).toBeGreaterThan(4)
    // Scrolling to the middle reaches far-off rows via the window.
    const list = document.querySelector('.filter-popover-list') as HTMLDivElement
    act(() => {
      list.scrollTop = 100 * 40 // row 100
      list.dispatchEvent(new Event('scroll'))
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40)) // rAF flush
    })
    expect(screen.getByRole('option', { name: /CAM 100/ })).toBeTruthy()
  })

  it('supports keyboard navigation and selection across virtualized rows', () => {
    const rows = Array.from({ length: 60 }, (_, id) => ({ id, name: `CAM ${id}` }))
    const onToggle = vi.fn()
    render(
      <SearchableList
        search=""
        onSearch={() => {}}
        searchPlaceholder="相机搜索"
        loading={false}
        rows={rows}
        checked={new Set()}
        onToggle={onToggle}
        emptyCopy="暂无相机"
      />,
    )
    const search = screen.getByRole('textbox', { name: '相机搜索' })
    const list = screen.getByRole('listbox', { name: '相机' })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(list)

    fireEvent.keyDown(list, { key: 'End' })
    const activeOptionId = list.getAttribute('aria-activedescendant')
    expect(document.getElementById(activeOptionId ?? '')?.textContent).toContain('CAM 59')
    fireEvent.keyDown(list, { key: 'ArrowUp' })
    fireEvent.keyDown(list, { key: 'Enter' })
    expect(onToggle).toHaveBeenCalledWith(58)
  })

  it('chip overflow collapses to +N and expands (VAL-FLT-018, pure fit)', () => {
    const chips = [
      { key: 'a', width: 120 },
      { key: 'b', width: 120 },
      { key: 'c', width: 120 },
      { key: 'd', width: 120 },
    ]
    expect(computeChipFit(chips, 300, 6)).toEqual({ visible: ['a', 'b'], overflow: ['c', 'd'] })
    expect(computeChipFit(chips.slice(0, 2), 300, 6)).toEqual({ visible: ['a', 'b'], overflow: [] })
  })

  it('folder is single-select: picking replaces, clicking the selected row clears (VAL-FLT-016)', async () => {
    render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '文件夹' }))
    await act(async () => {})
    // No facets fetch for folder either (session cache).
    fireEvent.click(screen.getByRole('option', { name: /2023/ }))
    expect(appStore.getState().folderId).toBe(10331)
    expect(screen.getByRole('button', { name: '2023 ×' })).toBeTruthy()

    // Selecting a different folder REPLACES — never accumulates.
    fireEvent.click(screen.getByRole('option', { name: /2017/ }))
    expect(appStore.getState().folderId).toBe(10370)
    expect(screen.getByRole('button', { name: '2017 ×' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '2023 ×' })).toBeNull()

    // Clicking the selected row clears the folder condition.
    fireEvent.click(screen.getByRole('option', { name: /2017/ }))
    expect(appStore.getState().folderId).toBeNull()
    expect(screen.queryByRole('button', { name: /×/ })).toBeNull()
  })

  it('removing the folder chip clears only the folder condition (VAL-FLT-016/028)', async () => {
    render(<ChipBar />)
    fireEvent.click(screen.getByRole('button', { name: '文件夹' }))
    await act(async () => {})
    fireEvent.click(screen.getByRole('option', { name: /2023/ }))
    expect(appStore.getState().folderId).toBe(10331)
    fireEvent.click(screen.getByRole('button', { name: '2023 ×' }))
    expect(appStore.getState().folderId).toBeNull()
    expect(screen.getByRole('button', { name: '文件夹' })).toBeTruthy() // plain label, no badge
  })

  it('date quick item applies an immediate date range (今年/去年/近 30 天)', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-09T12:00:00Z'))
    try {
      render(<ChipBar />)
      fireEvent.click(screen.getByRole('button', { name: '日期' }))
      fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2024-03-01' } })
      fireEvent.click(screen.getByRole('button', { name: '去年' }))
      await act(async () => { vi.advanceTimersByTime(1000) })
      const state = appStore.getState()
      expect(state.dateFrom).toBe(Date.UTC(2025, 0, 1) / 1000)
      expect(state.dateTo).toBe(Date.UTC(2025, 11, 31, 23, 59, 59) / 1000)
      // Chip bar now shows the removable date chip + 清空.
      expect(screen.getByRole('button', { name: '2025-01-01 — 2025-12-31 ×' })).toBeTruthy()
      expect(screen.getByRole('button', { name: '清空' })).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })
})
describe('chip bar space (VAL-EX-005/012)', () => {
  it('renders the active space facets and hides missing dimensions in 共享', async () => {
    const { seedFacetsCache } = await import('../../../../src/features/filters/facetsCache')
    const sharedEmpty: Facets = {
      person: [],
      camera: undefined as unknown as Facets['camera'],
      lens: undefined as unknown as Facets['lens'],
      tag: undefined as unknown as Facets['tag'],
      folder: undefined as unknown as Facets['folder'],
      hasRating: false,
    }
    act(() => {
      seedFacetsCache(fullFacets, 'personal')
      seedFacetsCache(sharedEmpty, 'shared')
      appStore.setState(() => ({ space: 'shared' }))
    })
    render(<ChipBar />)
    // 共享 with empty facet arrays: only 日期 renders (VAL-EX-012); 评分
    // hides too (hasRating false). No crash, no dead buttons.
    expect(screen.queryByRole('button', { name: '相机' })).toBeNull()
    expect(screen.queryByRole('button', { name: '镜头' })).toBeNull()
    expect(screen.queryByRole('button', { name: '文件夹' })).toBeNull()
    expect(screen.queryByRole('button', { name: '人物' })).toBeNull()
    expect(screen.queryByRole('button', { name: '标签' })).toBeNull()
    expect(screen.queryByRole('button', { name: '评分' })).toBeNull()
    expect(screen.getByRole('button', { name: '日期' })).toBeTruthy()

    // Back to 个人: the personal entry renders its dimensions again.
    act(() => {
      appStore.setState(() => ({ space: 'personal' }))
    })
    expect(screen.getByRole('button', { name: '相机' })).toBeTruthy()
  })
})
