import { describe, expect, it } from 'vitest'
import { compressToEncodedURIComponent } from 'lz-string'
import type { PlacedEdge, PlacedItem } from '../../types/editor'
import { decodeBlueprint } from '../decodeBlueprint'
import { encodeBlueprint } from '../encodeBlueprint'

const tableId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const lampId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

function encodeRaw(version: number, payload: unknown): string {
  return `v${version}.${compressToEncodedURIComponent(JSON.stringify(payload))}`
}

describe('spatial blueprint persistence', () => {
  it('v2 preserves stable instance ids, support relationships, and edge ids', () => {
    const placedItems: Record<string, PlacedItem> = {
      [tableId]: {
        id: tableId,
        fixtureId: 7,
        x: 2,
        y: 2,
        rotation: 0,
        supportId: null,
        layer: 'furniture',
        isSystem: false,
      },
      [lampId]: {
        id: lampId,
        fixtureId: 15,
        x: 2,
        y: 2,
        rotation: 0,
        supportId: tableId,
        layer: 'furniture',
        isSystem: false,
      },
    }
    const edgeId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    const placedEdges: Record<string, PlacedEdge> = {
      [edgeId]: { id: edgeId, fixtureId: 116, x: 0, y: 0, orientation: 'h' },
    }

    const decoded = decodeBlueprint(encodeBlueprint({ placedItems, placedEdges, areaLevel: 1 }))
    expect(decoded?.sourceVersion).toBe(2)
    expect(decoded?.placedItems).toEqual(placedItems)
    expect(decoded?.placedEdges).toEqual(placedEdges)
  })

  it('decodes v1 designs as grounded items with newly assigned stable ids', () => {
    const decoded = decodeBlueprint(encodeRaw(1, {
      v: 1,
      a: 2,
      i: [[7, 4, 5, 0]],
      e: [[116, 1, 2, 1]],
    }))
    expect(decoded?.sourceVersion).toBe(1)
    const item = Object.values(decoded!.placedItems)[0]
    expect(item).toMatchObject({ fixtureId: 7, x: 4, y: 5, supportId: null })
    expect(item.id).not.toBe('')
    expect(Object.values(decoded!.placedEdges)[0]).toMatchObject({ fixtureId: 116, orientation: 'v' })
  })

  it.each([
    ['non-integer position', { v: 2, a: 1, i: [['item', 7, 0.5, 0, 0, null]], e: [] }],
    ['empty id', { v: 2, a: 1, i: [['', 7, 0, 0, 0, null]], e: [] }],
    ['duplicate id', { v: 2, a: 1, i: [['same', 7, 0, 0, 0, null], ['same', 7, 1, 0, 0, null]], e: [] }],
    ['item and edge share an id', { v: 2, a: 1, i: [['same', 7, 2, 2, 0, null]], e: [['same', 116, 0, 0, 0]] }],
    ['invalid rotation packing', { v: 2, a: 1, i: [['item', 7, 0, 0, 16, null]], e: [] }],
    ['dangling support index', { v: 2, a: 1, i: [['item', 7, 0, 0, 0, 1]], e: [] }],
    ['support cycle', { v: 2, a: 1, i: [['first', 595, 0, 0, 0, 1], ['second', 596, 0, 0, 0, 0]], e: [] }],
  ])('rejects malformed v2 data: %s', (_label, payload) => {
    expect(decodeBlueprint(encodeRaw(2, payload))).toBeNull()
  })
})
