import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Facets } from '../../../../src/api/types'
import { appStore } from '../../../../src/app/store'
import { ChipBar } from '../../../../src/features/filters/ChipBar'
import { clearFacetsCache, seedFacetsCache } from '../../../../src/features/filters/facetsCache'

/**
 * Boot-restore facet reconciliation (web-session-restore). A remembered
 * session can carry condition ids the library no longer exposes: such an id
 * renders no chip (ChipBar resolves names from facets) and cannot be removed
 * through the UI, while still poisoning every buckets/items call — observed
 * restored tagIds → NAS 120, restored albumIds → D31 400. The chip bar drops
 * them once, on the boot space (个人) only (VAL-EX-011).
 */

vi.mock('../../../../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/api/client')>()
  return {
    ...actual,
    getFacets: vi.fn(),
  }
})

/** Recorded personal facets: camera 182/180 exist, tag is honest-empty, no album key (D31). */
const personalFacets: Facets = {
  person: [],
  camera: [
    { id: 182, name: 'ILCE-7M4' },
    { id: 180, name: 'Canon EOS R6' },
  ],
  lens: [],
  tag: [],
  folder: [{ id: 10331, name: '2023' }],
  hasRating: true,
}

/** 共享 on the isolated test account: well-formed but empty DTOs (VAL-EX-012). */
const sharedFacets: Facets = {
  person: [],
  camera: [],
  lens: [],
  tag: [],
  folder: [],
  hasRating: true,
}

function resetState(patch: Record<string, unknown> = {}): void {
  act(() => {
    appStore.setState(() => ({
      space: 'personal',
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
      ...patch,
    }))
  })
}

describe('boot-restore facet reconciliation (web-session-restore)', () => {
  beforeEach(() => {
    resetState()
    clearFacetsCache()
  })

  afterEach(() => {
    cleanup()
    clearFacetsCache()
  })

  it('never reconciles the personal conditions from a 共享 render (VAL-EX-011)', () => {
    resetState({ space: 'shared', cameraIds: [182, 999], tagIds: [3], albumIds: [9] })
    seedFacetsCache(sharedFacets, 'shared')
    render(<ChipBar />)
    // 共享's honest-empty facets must not clear the personal selection.
    expect(appStore.getState().cameraIds).toEqual([182, 999])
    expect(appStore.getState().tagIds).toEqual([3])
    expect(appStore.getState().albumIds).toEqual([9])
  })

  it('drops boot-restored ids the personal facets no longer expose', () => {
    resetState({ cameraIds: [182, 999], tagIds: [3], personIds: [7], albumIds: [9] })
    seedFacetsCache(personalFacets)
    render(<ChipBar />)
    const state = appStore.getState()
    expect(state.cameraIds).toEqual([182]) // known facet id survives
    expect(state.tagIds).toEqual([]) // honest-empty tag facet → id dropped
    expect(state.personIds).toEqual([]) // empty person facet → id dropped
    expect(state.albumIds).toEqual([]) // absent album key (D31) → dimension dropped
    // The chip bar keeps rendering (no crash) with the reconciled selection.
    expect(appStore.getState().cameraIds).not.toContain(999)
  })
})