import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { mapFolderList } from '../../../src/mapping/folders.js'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(`test/fixtures/${name}`, 'utf8')) as unknown

const rootFixture = fixture('folder-list.json') as { list: Array<{ id: number; name: string }> }
const childrenFixture = fixture('folder-list-children.json')

describe('mapFolderList — recorded Folder list fixtures (API_MAP §4.6)', () => {
  it('maps root year folders with leaf display names and null parent for the virtual root', () => {
    const nodes = mapFolderList(rootFixture, 0)
    expect(nodes.length).toBe(11) // /2017 … /2026 + zz-probe-empty
    expect(nodes[0]).toEqual({ id: 10370, name: '2017', parentId: null })
  })

  it('derives the leaf segment from the official full-path name', () => {
    const nodes = mapFolderList(
      { list: [{ id: 5, name: '/2023/01' }] },
      10444,
    )
    expect(nodes[0]).toEqual({ id: 5, name: '01', parentId: 10444 })
  })

  it('maps child listings with the requested parent id', () => {
    const nodes = mapFolderList(childrenFixture, 10344)
    expect(nodes.length).toBe(12) // 2023 → 12 month children
    expect(nodes.every((n) => n.parentId === 10344)).toBe(true)
  })

  it('returns [] for missing/empty lists', () => {
    expect(mapFolderList(null, 0)).toEqual([])
    expect(mapFolderList({ list: [] }, 0)).toEqual([])
  })
})
