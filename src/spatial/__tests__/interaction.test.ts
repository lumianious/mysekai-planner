import { beforeEach, describe, expect, it } from 'vitest'
import type { Fixture, PlacedEdge, SceneDocument } from '../../types/editor'
import { registerSpatialFixtures, executeSpatialCommand } from '../scene'
import {
  destinationFields,
  overlappingItems,
  planCommand,
  planErase,
  planFence,
} from '../interaction'

function emptyScene(): SceneDocument {
  return { placedItems: {}, placedEdges: {}, gridSize: { width: 10, depth: 10 }, areaLevel: 1 }
}

function place(scene: SceneDocument, id: string, fixtureId: number, x: number, y: number, isSystem = false): SceneDocument {
  const result = executeSpatialCommand(scene, {
    type: 'place', id, fixtureId, x, y, rotation: 0, isSystem,
  })
  if (!result.ok) throw new Error(result.error)
  return result.document
}

function fixture(id: number, width = 1, depth = 1): Fixture {
  return {
    id,
    name: `fixture-${id}`,
    pronunciation: '',
    assetbundleName: `fixture-${id}`,
    gridSize: { width, depth },
    colorCode: '',
    mysekaiFixtureType: 'normal',
    mysekaiFixtureMainGenreId: 1,
    mysekaiFixtureSubGenreId: 1,
    mysekaiFixtureHandleType: 'none',
    mysekaiSettableSiteType: 'home',
    mysekaiSettableLayoutType: 'floor',
    mysekaiFixturePutType: 'none',
  }
}

beforeEach(() => registerSpatialFixtures(new Map([[900, fixture(900, 2, 1)]])))

describe('spatial interaction plans', () => {
  it('maps explicit destinations to command fields while auto placement keeps its default', () => {
    expect(destinationFields({ kind: 'auto' })).toEqual({})
    expect(destinationFields({ kind: 'auto' }, true)).toEqual({ autoSupport: true })
    expect(destinationFields({ kind: 'ground' })).toEqual({ supportId: null })
    expect(destinationFields({ kind: 'support', id: 'table' }, true)).toEqual({ supportId: 'table' })
  })

  it('previews a moved parent and all descendants with one affected-id set', () => {
    let scene = place(emptyScene(), 'table', 7, 1, 1)
    scene = place(scene, 'lamp', 15, 1, 1)

    const plan = planCommand(scene, { type: 'move', id: 'table', x: 4, y: 4 })

    expect(plan.ok).toBe(true)
    expect(plan.rootId).toBe('table')
    expect(plan.affectedIds).toEqual(['lamp', 'table'])
    expect(plan.document.placedItems).toMatchObject({
      table: { x: 4, y: 4 },
      lamp: { x: 4, y: 4, supportId: 'table' },
    })
    expect(scene.placedItems).toMatchObject({ table: { x: 1, y: 1 }, lamp: { x: 1, y: 1 } })
  })

  it('keeps the full affected subtree for a no-translation parent move', () => {
    let scene = place(emptyScene(), 'table', 7, 1, 1)
    scene = place(scene, 'lamp', 15, 1, 1)

    const plan = planCommand(scene, { type: 'move', id: 'table', x: 1, y: 1 })

    expect(plan.ok).toBe(true)
    expect(plan.affectedIds).toEqual(['lamp', 'table'])
  })

  it('returns a rejected move draft without changing the base scene', () => {
    let scene = place(emptyScene(), 'table', 7, 1, 1)
    scene = place(scene, 'lamp', 15, 1, 1)

    const plan = planCommand(scene, { type: 'move', id: 'table', x: 9, y: 9 })

    expect(plan.ok).toBe(false)
    expect(plan.error).toMatch(/outside the grid/)
    expect(plan.affectedIds).toEqual(['lamp', 'table'])
    expect(plan.document.placedItems).toMatchObject({
      table: { x: 9, y: 9 },
      lamp: { x: 9, y: 9, supportId: 'table' },
    })
    expect(scene.placedItems.table.x).toBe(1)
  })

  it('plans all fence corners, skips same-fixture duplicates, and replaces only with overwrite', () => {
    const base = emptyScene()
    const stroke: Array<Omit<PlacedEdge, 'id'>> = [
      { fixtureId: 116, x: 1, y: 1, orientation: 'h' },
      { fixtureId: 116, x: 1, y: 1, orientation: 'v' },
      { fixtureId: 116, x: 2, y: 1, orientation: 'h' },
      { fixtureId: 116, x: 1, y: 2, orientation: 'v' },
    ]
    const corners = planFence(base, stroke, false)
    expect(corners.ok).toBe(true)
    expect(Object.values(corners.document.placedEdges).map((edge) => [edge.x, edge.y, edge.orientation])).toHaveLength(4)
    expect(Object.keys(base.placedEdges)).toHaveLength(0)

    const withEdge: SceneDocument = {
      ...base,
      placedEdges: {
        old: { id: 'old', fixtureId: 116, x: 1, y: 1, orientation: 'h' },
      },
    }
    const duplicate = planFence(withEdge, [{ ...stroke[0], id: 'duplicate-id' }], false)
    expect(duplicate.ok).toBe(true)
    expect(duplicate.affectedIds).toEqual([])
    expect(Object.keys(duplicate.document.placedEdges)).toEqual(['old'])

    const conflict = planFence(withEdge, [{ ...stroke[0], fixtureId: 117 }], false)
    expect(conflict.ok).toBe(false)
    expect(conflict.document.placedEdges.old.fixtureId).toBe(117)
    expect(withEdge.placedEdges.old.fixtureId).toBe(116)

    const replacement = planFence(withEdge, [{ ...stroke[0], fixtureId: 117 }], true)
    expect(replacement.ok).toBe(true)
    expect(replacement.document.placedEdges.old.fixtureId).toBe(117)
    expect(replacement.affectedIds).toEqual(['old'])
  })

  it('returns a fence draft with a validation error when the stroke hits furniture', () => {
    const scene = place(emptyScene(), 'table', 7, 1, 1)
    const plan = planFence(scene, [{ fixtureId: 116, x: 1, y: 1, orientation: 'h' }], false)

    expect(plan.ok).toBe(false)
    expect(plan.error).toMatch(/intersects placed edge/)
    expect(plan.affectedIds).toHaveLength(1)
    expect(Object.keys(scene.placedEdges)).toHaveLength(0)
  })

  it('plans subtree and edge erasure together, but refuses a partial erase containing a system item', () => {
    let scene = place(emptyScene(), 'table', 7, 1, 1)
    scene = place(scene, 'lamp', 15, 1, 1)
    scene = place(scene, 'system', 999, 5, 5, true)
    scene = {
      ...scene,
      placedEdges: { fence: { id: 'fence', fixtureId: 116, x: 8, y: 8, orientation: 'h' } },
    }
    const erased = planErase(scene, ['table', 'fence'])
    expect(erased.ok).toBe(true)
    expect(erased.affectedIds).toEqual(['fence', 'lamp', 'table'])
    expect(erased.document.placedItems).toHaveProperty('system')
    expect(erased.document.placedEdges).toEqual({})
    expect(scene.placedItems).toHaveProperty('lamp')
    expect(scene.placedEdges).toHaveProperty('fence')

    const rejected = planErase(scene, ['table', 'system'])
    expect(rejected.ok).toBe(false)
    expect(rejected.error).toMatch(/cannot be deleted/)
    expect(rejected.document).toBe(scene)
    expect(rejected.affectedIds).toEqual([])
  })

  it('selects overlapping fixtures by derived height and includes their supports', () => {
    let scene = place(emptyScene(), 'table', 7, 1, 1)
    scene = place(scene, 'lamp', 15, 1, 1)

    expect(overlappingItems(scene, 1, 1).map((item) => item.id)).toEqual(['lamp', 'table'])
  })

  it('uses rotated effective footprints when finding overlapping items', () => {
    const scene: SceneDocument = {
      ...emptyScene(),
      placedItems: {
        rotated: { id: 'rotated', fixtureId: 900, x: 2, y: 2, rotation: 90, layer: 'furniture', isSystem: false },
      },
    }

    expect(overlappingItems(scene, 2.5, 3.5).map((item) => item.id)).toEqual(['rotated'])
    expect(overlappingItems(scene, 3.5, 2.5)).toEqual([])
  })
})
