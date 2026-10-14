import { describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { DsmClient } from '../../src/dsm/client.js'
import { enumerateFolders } from '../../src/folderEnumeration.js'
import { NasBadResponseError } from '../../src/errors.js'
import { silentLogger } from './helpers/fakeDsm.js'

const session = { sid: 'SID', cacheNs: 'NS' }
const signal = () => new AbortController().signal

function client() {
  return new DsmClient({ config: loadConfig({ NAS_URL: 'https://unused.test' }), logger: silentLogger })
}

describe('folder enumeration flights', () => {
  it('coalesces matching readers; one can cancel; completed data is never cached', async () => {
    const dsm = client()
    let finish!: (value: unknown) => void
    const page = new Promise<unknown>(resolve => { finish = resolve })
    const call = vi.spyOn(dsm, 'call').mockImplementation(async (_api, _method, params = {}) =>
      params.offset === 0 ? page : { list: [] })
    const cancelled = new AbortController()
    const first = enumerateFolders(dsm, session, 'personal', 0, cancelled.signal)
    const rejection = expect(first).rejects.toMatchObject({ name: 'AbortError' })
    const second = enumerateFolders(dsm, session, 'personal', 0, signal())
    await Promise.resolve()
    cancelled.abort()
    await rejection
    expect(call.mock.calls[0]?.[3]?.signal?.aborted).toBe(false)
    finish({ list: [{ id: 7, name: '/seven' }] })
    expect(await second).toEqual({ list: [{ id: 7, name: '/seven' }] })
    expect(call).toHaveBeenCalledTimes(2)
    await enumerateFolders(dsm, session, 'personal', 0, signal())
    expect(call).toHaveBeenCalledTimes(4)
  })

  it('keeps namespace, SID, space, parent and DSM client scopes separate', async () => {
    const dsm = client()
    const other = client()
    const call = vi.spyOn(dsm, 'call').mockResolvedValue({ list: [] })
    const otherCall = vi.spyOn(other, 'call').mockResolvedValue({ list: [] })
    await Promise.all([
      enumerateFolders(dsm, session, 'personal', 0, signal()),
      enumerateFolders(dsm, { ...session, cacheNs: 'OTHER' }, 'personal', 0, signal()),
      enumerateFolders(dsm, { ...session, sid: 'OTHER' }, 'personal', 0, signal()),
      enumerateFolders(dsm, session, 'shared', 0, signal()),
      enumerateFolders(dsm, session, 'personal', 8, signal()),
      enumerateFolders(other, session, 'personal', 0, signal()),
    ])
    expect(call).toHaveBeenCalledTimes(5)
    expect(otherCall).toHaveBeenCalledTimes(1)
    expect(call.mock.calls[3]?.[0]).toBe('SYNO.FotoTeam.Browse.Folder')
    expect(call.mock.calls[4]?.[2]).toEqual({ id: 8, offset: 0, limit: 1000 })
  })

  it('rejects malformed pages rather than serving a partial success, then retries cleanly', async () => {
    const dsm = client()
    const call = vi.spyOn(dsm, 'call')
      .mockResolvedValueOnce({ list: [{ id: 1, name: '/one' }] })
      .mockResolvedValueOnce({})
      .mockResolvedValue({ list: [] })
    await expect(enumerateFolders(dsm, session, 'personal', 0, signal())).rejects.toBeInstanceOf(NasBadResponseError)
    expect(await enumerateFolders(dsm, session, 'personal', 0, signal())).toEqual({ list: [] })
    expect(call.mock.calls.map(args => args[2]?.offset)).toEqual([0, 1, 0])
  })

  it('aborting the last consumer releases the flight and a replacement starts at zero', async () => {
    const dsm = client()
    const call = vi.spyOn(dsm, 'call').mockImplementation(async (_api, _method, _params, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => { reject(options.signal?.reason) }, { once: true })
      }))
    const controller = new AbortController()
    const first = enumerateFolders(dsm, session, 'personal', 0, controller.signal)
    const rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' })
    await Promise.resolve()
    controller.abort()
    await rejected
    expect(call.mock.calls[0]?.[3]?.signal?.aborted).toBe(true)
    call.mockResolvedValue({ list: [] })
    expect(await enumerateFolders(dsm, session, 'personal', 0, signal())).toEqual({ list: [] })
    expect(call.mock.calls.map(args => args[2]?.offset)).toEqual([0, 0])
  })
})
