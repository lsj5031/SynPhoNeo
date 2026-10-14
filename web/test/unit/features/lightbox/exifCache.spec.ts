import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../../src/api/client'
import { appStore } from '../../../../src/app/store'
import { clearExifCache, EXIF_CACHE_LIMIT, fetchExifOnce } from '../../../../src/features/lightbox/exifCache'
import type { ExifMap } from '../../../../src/api/types'

const { getExif } = vi.hoisted(() => ({ getExif: vi.fn() }))
vi.mock('../../../../src/api/client', async importOriginal => ({
  ...await importOriginal<typeof import('../../../../src/api/client')>(), getExif,
}))

beforeEach(() => {
  clearExifCache()
  getExif.mockReset().mockResolvedValue({ Model: 'Camera' })
})

describe('bounded session EXIF cache', () => {
  it('cancels only after the final consumer releases and retries the cancelled entry', async () => {
    getExif.mockImplementationOnce(() => new Promise(() => {}))
    const a = new AbortController(), b = new AbortController()
    const first = fetchExifOnce(10, 'personal', a.signal)
    const second = fetchExifOnce(10, 'personal', b.signal)
    const transportSignal = getExif.mock.calls[0][2] as AbortSignal
    a.abort()
    expect(await first).toBeNull()
    expect(transportSignal.aborted).toBe(false)
    b.abort()
    expect(await second).toBeNull()
    expect(transportSignal.aborted).toBe(true)
    expect(await fetchExifOnce(10)).toEqual({ Model: 'Camera' })
    expect(getExif).toHaveBeenCalledTimes(2)
  })

  it('coalesces pending reads and keeps recently used entries within the bound', async () => {
    const first = fetchExifOnce(0)
    expect(fetchExifOnce(0)).toBe(first)
    await first
    for (let id = 1; id < EXIF_CACHE_LIMIT; id++) await fetchExifOnce(id)
    await fetchExifOnce(0)
    await fetchExifOnce(EXIF_CACHE_LIMIT)
    await fetchExifOnce(0)
    expect(getExif).toHaveBeenCalledTimes(EXIF_CACHE_LIMIT + 1)
    await fetchExifOnce(1)
    expect(getExif).toHaveBeenCalledTimes(EXIF_CACHE_LIMIT + 2)
  })

  it('isolates spaces and caches 404s while allowing transient failures to retry', async () => {
    getExif.mockRejectedValueOnce(new ApiError(404, 'missing'))
    expect(await fetchExifOnce(1)).toBeNull()
    expect(await fetchExifOnce(1)).toBeNull()
    await fetchExifOnce(1, 'shared')
    expect(getExif).toHaveBeenCalledTimes(2)
    getExif.mockRejectedValueOnce(new Error('network'))
    expect(await fetchExifOnce(2)).toBeNull()
    expect(await fetchExifOnce(2)).toEqual({ Model: 'Camera' })
    expect(getExif).toHaveBeenCalledTimes(4)
  })

  it('discards successful results after session invalidation and preserves the replacement request', async () => {
    let resolveOld!: (map: ExifMap) => void
    getExif.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
    const old = fetchExifOnce(1)
    appStore.setState(state => ({ sessionEpoch: state.sessionEpoch + 1 }))
    const current = fetchExifOnce(1)
    resolveOld({ Model: 'Old account' })
    expect(await old).toBeNull()
    expect(await current).toEqual({ Model: 'Camera' })
    expect(fetchExifOnce(1)).toBe(current)
  })

  it('an old failed request cannot evict the replacement after clear', async () => {
    let rejectOld!: (reason: Error) => void
    getExif.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject }))
    const old = fetchExifOnce(1)
    clearExifCache()
    const current = fetchExifOnce(1)
    rejectOld(new Error('expired session'))
    expect(await old).toBeNull()
    expect(fetchExifOnce(1)).toBe(current)
  })

  it('bounds pending entries and does not reinsert evicted late results', async () => {
    let resolveOld!: (map: ExifMap) => void
    getExif.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
    const old = fetchExifOnce(0)
    for (let id = 1; id <= EXIF_CACHE_LIMIT; id++) await fetchExifOnce(id)
    resolveOld({ Model: 'Late' })
    await old
    expect(await fetchExifOnce(0)).toEqual({ Model: 'Camera' })
    expect(getExif).toHaveBeenCalledTimes(EXIF_CACHE_LIMIT + 2)
  })
})
