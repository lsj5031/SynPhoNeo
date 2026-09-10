import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getFacets } from '../../../../src/api/client'
import type { Facets } from '../../../../src/api/types'
import {
  clearFacetsCache,
  getCachedFacets,
  loadFacets,
} from '../../../../src/features/filters/facetsCache'

/**
 * Session facet cache keyed per space (VAL-EX-005/009): switching space
 * refetches for the new space (personal cached responses must NOT serve
 * 共享 rendering), and switching back hits the personal cache without a
 * second request.
 */

vi.mock('../../../../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/api/client')>()
  return { ...actual, getFacets: vi.fn() }
})

const getFacetsMock = vi.mocked(getFacets)

const personalFacets: Facets = {
  person: [],
  camera: [{ id: 182, name: 'ILCE-7M4' }],
  lens: [],
  tag: [],
  folder: [{ id: 10331, name: '2023' }],
  hasRating: true,
}

const sharedFacets: Facets = {
  person: [],
  camera: [],
  lens: [],
  tag: [],
  hasRating: false,
}

describe('facets cache per space', () => {
  beforeEach(() => {
    getFacetsMock.mockReset()
    clearFacetsCache()
  })

  it('fetches once per space and serves each space its own shape', async () => {
    getFacetsMock.mockImplementation(async (space: 'personal' | 'shared') =>
      space === 'personal' ? personalFacets : sharedFacets,
    )
    const personal = await loadFacets('personal')
    const shared = await loadFacets('shared')
    expect(getFacetsMock).toHaveBeenCalledTimes(2)
    expect(getFacetsMock).toHaveBeenCalledWith('personal')
    expect(getFacetsMock).toHaveBeenCalledWith('shared')
    expect(personal.camera).toHaveLength(1)
    expect(shared.camera).toHaveLength(0)
    expect(getCachedFacets('personal')?.camera).toHaveLength(1)
    expect(getCachedFacets('shared')?.camera).toHaveLength(0)
  })

  it('switching back to 个人 does not refetch', async () => {
    getFacetsMock.mockImplementation(async (space: 'personal' | 'shared') =>
      space === 'personal' ? personalFacets : sharedFacets,
    )
    await loadFacets('personal')
    await loadFacets('shared')
    await loadFacets('personal')
    expect(getFacetsMock).toHaveBeenCalledTimes(2)
  })

  it('coalesces concurrent misses for the same space into one request', async () => {
    let calls = 0
    getFacetsMock.mockImplementation(async () => {
      calls += 1
      return personalFacets
    })
    const [first, second] = await Promise.all([loadFacets('personal'), loadFacets('personal')])
    expect(calls).toBe(1)
    expect(first).toBe(second)
  })
})
