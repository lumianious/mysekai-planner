import { beforeEach, describe, expect, it } from 'vitest'
import { PINNED_FIXTURES } from '../../data/fixtures'
import type { PlacedItem, SceneDocument } from '../../types/editor'
import { loadFixtureSpatialMetadata } from '../fixtureSpatialMetadata'
import { spatialErrorMessage } from '../sceneErrors'
import {
  deriveElevations,
  deriveGridBottomLevels,
  executeSpatialCommand,
  getPlacementRuleLabel,
  getSpatialSpec,
  getSubtreeIds,
  listEligibleSupportOptions,
  listEligibleSupports,
  registerSpatialFixtures,
  validateSceneDocument,
  validateSpatialScene,
} from '../scene'

const gridSize = { width: 36, depth: 36 }

function emptyScene(): SceneDocument {
  return { placedItems: {}, placedEdges: {}, gridSize, areaLevel: 1 }
}

function place(
  document: SceneDocument,
  command: Extract<Parameters<typeof executeSpatialCommand>[1], { type: 'place' }>,
): SceneDocument {
  const result = executeSpatialCommand(document, command)
  if (!result.ok) throw new Error(result.error)
  return result.document
}

beforeEach(async () => {
  await loadFixtureSpatialMetadata()
  registerSpatialFixtures(new Map(PINNED_FIXTURES.map((fixture) => [fixture.id, fixture])))
})

describe('catalogue-wide 7.1.1 spatial rules', () => {
  it('uses authored grid sizes, support masks, put types, and Float32 stack offsets', () => {
    expect(getSpatialSpec(7)).toMatchObject({
      gridSize: { width: 2, depth: 2 },
      gridHeight: 2,
      supportHeight: Math.fround(0.35),
      canSupport: true,
      putType: 'put_base',
    })
    expect(getSpatialSpec(15)).toMatchObject({
      gridHeight: 2,
      supportHeight: 0.5,
      canRestOnFixture: true,
      canSupport: false,
    })
    expect(getSpatialSpec(307)).toMatchObject({
      gridHeight: 5,
      supportHeight: 1.25,
      canSupport: true,
    })
    expect(getPlacementRuleLabel(235)).toBe('可承托 · 不可叠放')
    expect(getPlacementRuleLabel(15)).toBe('可叠放 · 不承托')
  })

  it('keeps authored support masks distinct from fixture footprints', () => {
    for (const [fixtureId, expectedMaskCells] of [[142, 8], [699, 4], [987, 4], [1505, 10], [1828, 4]]) {
      expect(getSpatialSpec(fixtureId).supportCells).toHaveLength(expectedMaskCells)
    }
    expect(getSpatialSpec(699).gridSize).toEqual({ width: 2, depth: 2 })
    expect(getSpatialSpec(699).supportCells).toHaveLength(4)
    expect(getSpatialSpec(1828).gridSize).toEqual({ width: 4, depth: 2 })
    expect(getSpatialSpec(1828).supportCells).toHaveLength(4)
  })

  it.each([
    [0, 2, 1],
    [90, 1, 2],
    [180, 1, 1],
    [270, 1, 1],
  ] as const)('rotates the asymmetric desk support cell by %i degrees', (rotation, offsetX, offsetY) => {
    const scene = place(emptyScene(), {
      type: 'place', id: 'desk', fixtureId: 235, x: 10, y: 10, rotation,
    })
    const supported = executeSpatialCommand(scene, {
      type: 'place', id: 'lamp', fixtureId: 15, x: 10 + offsetX, y: 10 + offsetY,
      rotation: 0, supportId: 'desk',
    })
    expect(supported.ok, supported.ok ? undefined : supported.error).toBe(true)
    if (!supported.ok) return
    expect(supported.document.placedItems.lamp.supportId).toBe('desk')
    expect(deriveGridBottomLevels(supported.document.placedItems).lamp).toBe(3)
    expect(deriveElevations(supported.document.placedItems).lamp).toBe(Math.fround(0.35))

    const unsupported = executeSpatialCommand(scene, {
      type: 'place', id: 'unsupported-lamp', fixtureId: 15, x: 10, y: 10,
      rotation: 0, supportId: 'desk',
    })
    expect(unsupported.ok).toBe(false)
    if (!unsupported.ok) expect(unsupported.document).toBe(scene)
  })

  it('rejects the rounded table corners for every rotation', () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      const scene = place(emptyScene(), {
        type: 'place', id: `round-${rotation}`, fixtureId: 271, x: 12, y: 12, rotation,
      })
      const invalid = executeSpatialCommand(scene, {
        type: 'place', id: `corner-${rotation}`, fixtureId: 15, x: 12, y: 12,
        rotation: 0, supportId: `round-${rotation}`,
      })
      expect(invalid.ok).toBe(false)
    }
  })

  it('derives the occupied grid level separately from the exact render offset', () => {
    const table = place(emptyScene(), { type: 'place', id: 'table', fixtureId: 7, x: 2, y: 2, rotation: 0 })
    const lamp = place(table, { type: 'place', id: 'lamp', fixtureId: 15, x: 2, y: 2, rotation: 0 })
    expect(deriveGridBottomLevels(lamp.placedItems).lamp).toBe(2)
    expect(deriveElevations(lamp.placedItems).lamp).toBe(Math.fround(0.35))

    const crane = place(emptyScene(), { type: 'place', id: 'crane', fixtureId: 307, x: 10, y: 10, rotation: 0 })
    const craneLamp = place(crane, {
      type: 'place', id: 'crane-lamp', fixtureId: 15, x: 10, y: 11, rotation: 0,
    })
    expect(deriveGridBottomLevels(craneLamp.placedItems)['crane-lamp']).toBe(5)
    expect(deriveElevations(craneLamp.placedItems)['crane-lamp']).toBe(1.25)
  })

  it('allows a fully supported bridge across adjacent coplanar bases', () => {
    let scene = place(emptyScene(), { type: 'place', id: 'left', fixtureId: 595, x: 5, y: 5, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'right', fixtureId: 595, x: 6, y: 5, rotation: 0 })
    scene = place(scene, {
      type: 'place', id: 'pot', fixtureId: 183, x: 5, y: 5, rotation: 0, supportId: 'left',
    })
    expect(scene.placedItems.pot.supportId).toBe('left')
    expect(deriveGridBottomLevels(scene.placedItems).pot).toBe(1)
    expect(listEligibleSupports(scene, { ...scene.placedItems.pot, id: 'other-pot', x: 5, y: 5 }))
      .toEqual(expect.arrayContaining([scene.placedItems.left, scene.placedItems.right]))

    for (const id of ['left', 'right']) {
      const removed = executeSpatialCommand(scene, { type: 'remove', id })
      expect(removed.ok).toBe(false)
      expect(removed.document).toBe(scene)
      if (!removed.ok) expect(removed.issue?.code).toBe('shared-support-removal')
    }

    expect(listEligibleSupportOptions(scene, scene.placedItems.pot).map(({ support }) => support.id))
      .toEqual(expect.arrayContaining(['left', 'right']))

    const withoutRight = { ...scene, placedItems: { ...scene.placedItems } }
    delete withoutRight.placedItems.right
    expect(validateSpatialScene(withoutRight).errors.map((error) => error.code)).toContain('unsupported-relation')
  })

  it.each([
    [0, 12, 11],
    [90, 11, 12],
    [180, 11, 11],
    [270, 11, 11],
  ] as const)('finds a legal support placement on the rotated desk mask at %i degrees', (rotation, x, y) => {
    const scene = place(emptyScene(), {
      type: 'place', id: 'desk', fixtureId: 235, x: 10, y: 10, rotation,
    })
    const candidate: PlacedItem = {
      id: 'candidate', fixtureId: 15, x: 0, y: 0, rotation: 0,
      layer: 'furniture', isSystem: false,
    }

    expect(listEligibleSupportOptions(scene, candidate)).toEqual([
      { support: scene.placedItems.desk, x, y },
    ])
  })

  it('rejects unsupported overhang and targets that cannot be stacked', () => {
    const table = place(emptyScene(), { type: 'place', id: 'table', fixtureId: 7, x: 2, y: 2, rotation: 0 })
    const overhang = executeSpatialCommand(table, {
      type: 'place', id: 'overhang', fixtureId: 15, x: 4, y: 2, rotation: 0, supportId: 'table',
    })
    expect(overhang.ok).toBe(false)
    if (!overhang.ok) expect(overhang.document).toBe(table)

    const lamp = place(emptyScene(), { type: 'place', id: 'lamp', fixtureId: 15, x: 2, y: 2, rotation: 0 })
    const onLamp = executeSpatialCommand(lamp, {
      type: 'place', id: 'second-lamp', fixtureId: 15, x: 2, y: 2, rotation: 0, supportId: 'lamp',
    })
    expect(onLamp.ok).toBe(false)
  })

  it('accepts pinned outdoor fence fixtures and rejects normal or unknown edge fixtures', () => {
    for (const fixtureId of [114, 115, 116, 117, 701, 702, 703]) {
      const id = `fence-${fixtureId}`
      const valid = validateSpatialScene({
        ...emptyScene(),
        placedEdges: { [id]: { id, fixtureId, x: 0, y: 0, orientation: 'h' } },
      })
      expect(valid.errors.map((entry) => entry.code)).not.toContain('invalid-edge-fixture')
    }

    for (const fixtureId of [7, 999999]) {
      const id = `invalid-${fixtureId}`
      const invalid = validateSpatialScene({
        ...emptyScene(),
        placedEdges: { [id]: { id, fixtureId, x: 0, y: 0, orientation: 'h' } },
      })
      expect(invalid.errors.map((entry) => entry.code)).toContain('invalid-edge-fixture')
    }
  })

  it('enforces the 15-cell ceiling only for elevated placements', () => {
    let scene = emptyScene()
    for (let level = 0; level < 15; level += 1) {
      scene = place(scene, {
        type: 'place', id: `block-${level}`, fixtureId: 595, x: 1, y: 1, rotation: 0,
      })
    }
    expect(deriveGridBottomLevels(scene.placedItems)['block-14']).toBe(14)
    const sixteenth = executeSpatialCommand(scene, {
      type: 'place', id: 'block-15', fixtureId: 595, x: 1, y: 1, rotation: 0,
    })
    expect(sixteenth.ok).toBe(false)
    if (!sixteenth.ok) expect(sixteenth.error).toMatch(/15-cell height limit/)

    const tallSystem = {
      ...emptyScene(),
      placedItems: {
        house: {
          id: 'house', fixtureId: 1016, x: 1, y: 1, rotation: 0 as const,
          supportId: null, layer: 'furniture' as const, isSystem: true,
        },
      },
    }
    expect(getSpatialSpec(1016).gridHeight).toBeGreaterThan(15)
    expect(validateSpatialScene(tallSystem).valid).toBe(true)
  })

  it('moves, rotates, deletes, and restores a supported subtree as one scene result', () => {
    let scene = place(emptyScene(), { type: 'place', id: 'desk', fixtureId: 235, x: 3, y: 3, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'lamp', fixtureId: 15, x: 5, y: 4, rotation: 0 })
    expect([...getSubtreeIds(scene.placedItems, 'desk')].sort()).toEqual(['desk', 'lamp'])

    const moved = executeSpatialCommand(scene, { type: 'move', id: 'desk', x: 10, y: 10 })
    expect(moved.ok).toBe(true)
    if (!moved.ok) return
    expect(moved.document.placedItems.lamp).toMatchObject({ x: 12, y: 11, supportId: 'desk' })
    const rotated = executeSpatialCommand(moved.document, { type: 'rotate', id: 'desk', direction: 'cw' })
    expect(rotated.ok).toBe(true)
    if (!rotated.ok) return
    expect(rotated.document.placedItems.lamp).toMatchObject({ x: 11, y: 12, supportId: 'desk' })
    expect(validateSpatialScene(rotated.document).valid).toBe(true)

    const removed = executeSpatialCommand(rotated.document, { type: 'remove', id: 'desk' })
    expect(removed.ok).toBe(true)
    if (removed.ok) expect(removed.document.placedItems).toEqual({})
  })

  it('still removes ordinary single-parent subtrees together', () => {
    const table = place(emptyScene(), { type: 'place', id: 'table', fixtureId: 7, x: 2, y: 2, rotation: 0 })
    const lamp = place(table, { type: 'place', id: 'lamp', fixtureId: 15, x: 2, y: 2, rotation: 0 })
    const removed = executeSpatialCommand(lamp, { type: 'remove', id: 'table' })

    expect(removed.ok).toBe(true)
    expect(removed.document.placedItems).toEqual({})
  })

  it('uses catalogue grid height for physical collisions and keeps ground placement independent of put type', () => {
    const scene = place(emptyScene(), { type: 'place', id: 'bed', fixtureId: 6, x: 1, y: 1, rotation: 0 })
    expect(getSpatialSpec(6).gridHeight).toBe(3)
    const overlapping = executeSpatialCommand(scene, {
      type: 'place', id: 'chair', fixtureId: 8, x: 1, y: 1, rotation: 0,
    })
    expect(overlapping.ok).toBe(false)
    if (!overlapping.ok) expect(overlapping.error).toMatch(/same site grid cell/)

    const noneTypeGround = executeSpatialCommand(emptyScene(), {
      type: 'place', id: 'ground-bed', fixtureId: 6, x: 8, y: 8, rotation: 0,
    })
    expect(noneTypeGround.ok).toBe(true)
  })

  it('keeps capacity rejections actionable in Chinese preview copy', () => {
    expect(spatialErrorMessage('放置容量不足（10,001 / 10,000）'))
      .toContain('请删除物品或提高场地等级')
  })

  it('rejects edits atomically when area capacity is exceeded', () => {
    const fixture = PINNED_FIXTURES.find((entry) => entry.id === 7)!
    registerSpatialFixtures(new Map([[7, { ...fixture, firstPutCost: 10_001 }]]))
    const scene = emptyScene()
    const attempted = executeSpatialCommand(scene, {
      type: 'place', id: 'costly-table', fixtureId: 7, x: 1, y: 1, rotation: 0,
    })
    expect(attempted.ok).toBe(false)
    if (!attempted.ok) {
      expect(attempted.document).toBe(scene)
      expect(attempted.previewDocument?.placedItems['costly-table']).toMatchObject({ x: 1, y: 1 })
    }
  })

  it('validates a fresh default system scene for all supported area levels', () => {
    for (const [areaLevel, width] of [[1, 36], [2, 36], [3, 70], [4, 90], [5, 100]] as const) {
      const document = {
        ...emptyScene(),
        areaLevel,
        gridSize: { width, depth: width },
        placedItems: {
          gate: {
            id: 'gate', fixtureId: 900002, x: Math.floor((width - 8) / 2), y: width - 2,
            rotation: 0 as const, supportId: null, layer: 'furniture' as const, isSystem: true,
          },
          house: {
            id: 'house', fixtureId: 136, x: Math.floor((width - 12) / 2), y: Math.floor((width - 12) / 2) - 4,
            rotation: 0 as const, supportId: null, layer: 'furniture' as const, isSystem: true,
          },
        },
      }
      expect(validateSceneDocument(document)).toEqual({ valid: true })
    }
  })

  it.each([136, 1016, 1470])('rejects road and rug overlap with house style %i in either placement order', (houseFixtureId) => {
    for (const underlayFixtureId of [111, 1155]) {
      const underlayFirst = place(emptyScene(), {
        type: 'place', id: 'paving', fixtureId: underlayFixtureId, x: 10, y: 10, rotation: 0,
      })
      const houseAfterPaving = executeSpatialCommand(underlayFirst, {
        type: 'place', id: 'house', fixtureId: houseFixtureId, x: 8, y: 8, rotation: 0, isSystem: true,
      })
      expect(houseAfterPaving.ok).toBe(false)
      if (!houseAfterPaving.ok) {
        expect(houseAfterPaving.issue?.code).toBe('house-underlay-overlap')
        expect(spatialErrorMessage(houseAfterPaving.issue ?? houseAfterPaving.error)).toBe(
          '住宅占地内不能铺设道路、地毯或色块。请移开住宅或地面铺装。',
        )
        expect(spatialErrorMessage('House house overlaps underlay paving')).toBe(
          '住宅占地内不能铺设道路、地毯或色块。请移开住宅或地面铺装。',
        )
      }

      const houseFirst = place(emptyScene(), {
        type: 'place', id: 'house', fixtureId: houseFixtureId, x: 8, y: 8, rotation: 0, isSystem: true,
      })
      const pavingAfterHouse = executeSpatialCommand(houseFirst, {
        type: 'place', id: 'paving', fixtureId: underlayFixtureId, x: 10, y: 10, rotation: 0,
      })
      expect(pavingAfterHouse.ok).toBe(false)
      if (!pavingAfterHouse.ok) expect(pavingAfterHouse.issue?.code).toBe('house-underlay-overlap')
    }
  })

  it('rejects house moves and rotations into paving, but allows edge touching', () => {
    const edgeTouching: SceneDocument = {
      ...emptyScene(),
      placedItems: {
        house: {
          id: 'house', fixtureId: 1016, x: 8, y: 8,
          rotation: 0, supportId: null, layer: 'furniture', isSystem: true,
        },
        road: {
          id: 'road', fixtureId: 111, x: 20, y: 8,
          rotation: 0, supportId: null, layer: 'ground', isSystem: false,
        },
      },
    }
    expect(validateSpatialScene(edgeTouching).valid).toBe(true)

    const movedIntoRoad = executeSpatialCommand(edgeTouching, { type: 'move', id: 'house', x: 9, y: 8 })
    expect(movedIntoRoad.ok).toBe(false)
    if (!movedIntoRoad.ok) expect(movedIntoRoad.issue?.code).toBe('house-underlay-overlap')

    const rotatedIntoRoad = executeSpatialCommand(edgeTouching, { type: 'rotate', id: 'house', direction: 'cw' })
    expect(rotatedIntoRoad.ok).toBe(false)
    if (!rotatedIntoRoad.ok) expect(rotatedIntoRoad.issue?.code).toBe('house-underlay-overlap')
  })

  it('allows ordinary furniture and gates to cover paving', () => {
    for (const [fixtureId, isSystem] of [[7, false], [900002, true]] as const) {
      const document: SceneDocument = {
        ...emptyScene(),
        placedItems: {
          item: {
            id: 'item', fixtureId, x: 10, y: 10,
            rotation: 0, supportId: null, layer: 'furniture', isSystem,
          },
          road: {
            id: 'road', fixtureId: 111, x: 10, y: 10,
            rotation: 0, supportId: null, layer: 'ground', isSystem: false,
          },
        },
      }
      expect(validateSpatialScene(document).valid).toBe(true)
    }
  })

  it('allows strict removal of overlapping paving from an existing scene only when no other validation errors remain', () => {
    const existing: SceneDocument = {
      ...emptyScene(),
      placedItems: {
        house: {
          id: 'house', fixtureId: 1016, x: 8, y: 8,
          rotation: 0, supportId: null, layer: 'furniture', isSystem: true,
        },
        rugA: {
          id: 'rugA', fixtureId: 1155, x: 8, y: 8,
          rotation: 0, supportId: null, layer: 'ground', isSystem: false,
        },
        rugB: {
          id: 'rugB', fixtureId: 1155, x: 12, y: 8,
          rotation: 0, supportId: null, layer: 'ground', isSystem: false,
        },
      },
    }
    expect(validateSceneDocument(existing).valid).toBe(false)

    const removedOne = executeSpatialCommand(existing, { type: 'remove', id: 'rugA' })
    expect(removedOne.ok).toBe(true)
    if (removedOne.ok) {
      expect(validateSpatialScene(removedOne.document).errors.map((error) => error.code)).toContain('house-underlay-overlap')
      expect(validateSceneDocument(removedOne.document, existing)).toEqual({ valid: true })
    }

    const alsoOutOfBounds: SceneDocument = {
      ...existing,
      placedItems: {
        ...existing.placedItems,
        outside: { ...existing.placedItems.rugA, id: 'outside', x: existing.gridSize.width },
      },
    }
    const remaining = { ...alsoOutOfBounds.placedItems }
    delete remaining.rugA
    expect(validateSceneDocument({ ...alsoOutOfBounds, placedItems: remaining }, alsoOutOfBounds)).toMatchObject({
      valid: false,
      issue: { code: 'out-of-bounds' },
    })
  })

  it('allows moving, rotating, and swapping system house and gate styles while blocking removal and overwrite', () => {
    const start: SceneDocument = {
      ...emptyScene(),
      placedItems: {
        gate: {
          id: 'gate', fixtureId: 900002, x: 14, y: 34,
          rotation: 0, supportId: null, layer: 'furniture', isSystem: true,
        },
        house: {
          id: 'house', fixtureId: 136, x: 12, y: 8,
          rotation: 0, supportId: null, layer: 'furniture', isSystem: true,
        },
      },
    }

    const movedHouse = executeSpatialCommand(start, { type: 'move', id: 'house', x: 10, y: 6 })
    expect(movedHouse.ok).toBe(true)
    if (!movedHouse.ok) return
    expect(movedHouse.document.placedItems.house).toMatchObject({ x: 10, y: 6, isSystem: true })

    const movedGate = executeSpatialCommand(movedHouse.document, { type: 'move', id: 'gate', x: 14, y: 26 })
    expect(movedGate.ok).toBe(true)
    if (!movedGate.ok) return
    const rotatedGate = executeSpatialCommand(movedGate.document, { type: 'rotate', id: 'gate', direction: 'cw' })
    expect(rotatedGate.ok).toBe(true)
    if (!rotatedGate.ok) return
    expect(rotatedGate.document.placedItems.gate.rotation).toBe(90)

    // 1470 is 16x12 vs 136's 12x12 -> recenters X by -2 cleanly
    const swappedHouse = executeSpatialCommand(rotatedGate.document, { type: 'swapFixture', id: 'house', fixtureId: 1470 })
    expect(swappedHouse.ok).toBe(true)
    if (!swappedHouse.ok) return
    expect(swappedHouse.document.placedItems.house).toMatchObject({
      fixtureId: 1470, x: 8, y: 6, isSystem: true,
    })

    // Cross-role swap is rejected
    const badSwap = executeSpatialCommand(swappedHouse.document, { type: 'swapFixture', id: 'house', fixtureId: 900002 })
    expect(badSwap.ok).toBe(false)

    // Colliding swap is rejected atomically
    const backTo136 = executeSpatialCommand(swappedHouse.document, { type: 'swapFixture', id: 'house', fixtureId: 136 })
    expect(backTo136.ok).toBe(true)
    if (backTo136.ok) {
      // 136 recentered to (10, 6); place chair at (8, 6), then swap back to wider 1470 (8..23) -> collides
      const blocked = place(backTo136.document, { type: 'place', id: 'chair', fixtureId: 7, x: 8, y: 6, rotation: 0 })
      const collidingSwap = executeSpatialCommand(blocked, { type: 'swapFixture', id: 'house', fixtureId: 1470 })
      expect(collidingSwap.ok).toBe(false)
      if (!collidingSwap.ok) expect(collidingSwap.document).toBe(blocked)
    }

    // Removal and overwrite still fail on system items
    expect(executeSpatialCommand(swappedHouse.document, { type: 'remove', id: 'house' }).ok).toBe(false)
    expect(executeSpatialCommand(swappedHouse.document, {
      type: 'place', id: 'override', fixtureId: 7, x: 8, y: 6, rotation: 0, overwrite: true,
    }).ok).toBe(false)

    // Gate style swapping preserves position/rotation and system flag, while cross-role swaps reject
    const gateSwapped = executeSpatialCommand(movedGate.document, { type: 'swapFixture', id: 'gate', fixtureId: 900003 })
    expect(gateSwapped.ok).toBe(true)
    if (!gateSwapped.ok) return
    expect(gateSwapped.document.placedItems.gate).toMatchObject({ fixtureId: 900003, x: 14, y: 26, rotation: 0, isSystem: true })
    const gateShuffle = executeSpatialCommand(gateSwapped.document, { type: 'swapFixture', id: 'gate', fixtureId: 900007 })
    expect(gateShuffle.ok).toBe(true)
    if (gateShuffle.ok) {
      expect(gateShuffle.document.placedItems.gate).toMatchObject({ fixtureId: 900007, x: 14, y: 26, isSystem: true })
      expect(executeSpatialCommand(gateShuffle.document, { type: 'swapFixture', id: 'gate', fixtureId: 136 }).ok).toBe(false)
    }
  })
})
