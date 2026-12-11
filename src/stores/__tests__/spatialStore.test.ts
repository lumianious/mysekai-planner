import { beforeEach, describe, expect, it } from 'vitest'
import type { Fixture, PlacedItem, SceneDocument } from '../../types/editor'
import { commitSceneDocument, useEditorStore } from '../editorStore'
import { planErase } from '../../spatial/interaction'
import { registerSpatialFixtures, validateSceneDocument } from '../../spatial/scene'

const pause = () => new Promise((resolve) => setTimeout(resolve, 60))

beforeEach(() => {
  registerSpatialFixtures(new Map())
  useEditorStore.setState({
    areaLevel: 1,
    gridSize: { width: 36, depth: 36 },
    placedItems: {},
    placedEdges: {},
    selectedItemId: null,
    overwriteEnabled: false,
    sceneError: null,
  })
  useEditorStore.temporal.getState().clear()
})

function makeFixture(id: number, firstPutCost = 0): Fixture {
  return {
    id,
    name: `fixture-${id}`,
    pronunciation: '',
    assetbundleName: `fixture-${id}`,
    gridSize: { width: 1, depth: 1 },
    colorCode: '',
    mysekaiFixtureType: 'normal',
    mysekaiFixtureMainGenreId: 1,
    mysekaiFixtureSubGenreId: 1,
    mysekaiFixtureHandleType: 'none',
    mysekaiSettableSiteType: 'home',
    mysekaiSettableLayoutType: 'floor',
    mysekaiFixturePutType: 'none',
    firstPutCost,
  }
}

describe('spatial editor store', () => {
  it('clears a rejected-move error with a no-op without consuming redo or adding undo', () => {
    useEditorStore.getState().placeItem({ fixtureId: 7, x: 5, y: 5, rotation: 0, layer: 'furniture', isSystem: false })
    const id = Object.keys(useEditorStore.getState().placedItems)[0]
    useEditorStore.temporal.getState().clear()
    useEditorStore.getState().moveItem(id, 8, 5)
    useEditorStore.temporal.getState().undo()
    const before = useEditorStore.getState()
    const past = useEditorStore.temporal.getState().pastStates
    const future = useEditorStore.temporal.getState().futureStates
    expect(future).toHaveLength(1)

    useEditorStore.getState().moveItem(id, -1, 5)
    expect(useEditorStore.getState().sceneError).toContain('不小于 0 的整数')
    useEditorStore.getState().moveItem(id, 5, 5)

    expect(useEditorStore.getState().sceneError).toBeNull()
    expect(useEditorStore.getState().placedItems).toBe(before.placedItems)
    expect(useEditorStore.getState().placedEdges).toBe(before.placedEdges)
    expect(useEditorStore.getState().gridSize).toBe(before.gridSize)
    expect(useEditorStore.temporal.getState().pastStates).toBe(past)
    expect(useEditorStore.temporal.getState().futureStates).toBe(future)
    expect(past).toHaveLength(0)
    useEditorStore.temporal.getState().redo()
    expect(useEditorStore.getState().placedItems[id].x).toBe(8)
  })

  it('rejects an invalid subtree move without changing scene history', async () => {
    const store = useEditorStore.getState()
    store.placeItem({ fixtureId: 7, x: 1, y: 1, rotation: 0, layer: 'furniture', isSystem: false })
    const tableId = Object.keys(useEditorStore.getState().placedItems)[0]
    useEditorStore.getState().placeItem({ fixtureId: 15, x: 1, y: 1, rotation: 0, layer: 'furniture', isSystem: false })
    await pause()
    const before = useEditorStore.getState().placedItems
    const historyLength = useEditorStore.temporal.getState().pastStates.length

    useEditorStore.getState().moveItem(tableId, 35, 35)
    await pause()

    expect(useEditorStore.getState().placedItems).toBe(before)
    expect(useEditorStore.getState().sceneError).toContain('超出当前场地边界')
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(historyLength)
  })

  it('cascades delete and restores the complete support graph through undo and redo', async () => {
    useEditorStore.getState().placeItem({ fixtureId: 7, x: 1, y: 1, rotation: 0, layer: 'furniture', isSystem: false })
    const tableId = Object.keys(useEditorStore.getState().placedItems)[0]
    useEditorStore.getState().placeItem({ fixtureId: 15, x: 1, y: 1, rotation: 0, layer: 'furniture', isSystem: false })
    const lampId = Object.keys(useEditorStore.getState().placedItems).find((id) => id !== tableId)!
    expect(useEditorStore.getState().placedItems[lampId].supportId).toBe(tableId)

    useEditorStore.getState().removeItem(tableId)
    expect(useEditorStore.getState().placedItems).toEqual({})
    await pause()
    useEditorStore.temporal.getState().undo()
    expect(useEditorStore.getState().placedItems[tableId]).toBeDefined()
    expect(useEditorStore.getState().placedItems[lampId].supportId).toBe(tableId)
    useEditorStore.temporal.getState().redo()
    expect(useEditorStore.getState().placedItems).toEqual({})
  })

  it('rejects removal of either base beneath a bridging child without changing hierarchy or history', async () => {
    const store = useEditorStore.getState()
    store.placeItem({ fixtureId: 595, x: 5, y: 5, rotation: 0, layer: 'furniture', isSystem: false })
    store.placeItem({ fixtureId: 595, x: 6, y: 5, rotation: 0, layer: 'furniture', isSystem: false })
    const leftId = Object.values(useEditorStore.getState().placedItems).find((item) => item.x === 5)?.id
    const rightId = Object.values(useEditorStore.getState().placedItems).find((item) => item.x === 6)?.id
    expect(leftId).toBeDefined()
    expect(rightId).toBeDefined()
    store.placeItem({ fixtureId: 183, x: 5, y: 5, rotation: 0, supportId: leftId, layer: 'furniture', isSystem: false })
    const bridgeId = Object.values(useEditorStore.getState().placedItems).find((item) => item.fixtureId === 183)?.id
    expect(bridgeId).toBeDefined()

    store.placeItem({ fixtureId: 7, x: 20, y: 20, rotation: 0, layer: 'furniture', isSystem: false })
    await pause()
    useEditorStore.temporal.getState().undo()
    await pause()
    const beforeItems = useEditorStore.getState().placedItems
    const past = useEditorStore.temporal.getState().pastStates
    const future = useEditorStore.temporal.getState().futureStates
    expect(future).toHaveLength(1)

    for (const id of [leftId!, rightId!]) {
      useEditorStore.getState().removeItem(id)
      expect(useEditorStore.getState().placedItems).toBe(beforeItems)
      expect(useEditorStore.getState().placedItems[bridgeId!].supportId).toBe(leftId)
      expect(useEditorStore.temporal.getState().pastStates).toBe(past)
      expect(useEditorStore.temporal.getState().futureStates).toBe(future)
      expect(useEditorStore.getState().sceneError).toContain('跨越多个承托面')
    }
  })

  it('records area level and grid dimensions together in history', async () => {
    useEditorStore.getState().setAreaLevel(3)
    await pause()
    expect(useEditorStore.getState()).toMatchObject({ areaLevel: 3, gridSize: { width: 70, depth: 70 } })

    useEditorStore.temporal.getState().undo()
    expect(useEditorStore.getState()).toMatchObject({ areaLevel: 1, gridSize: { width: 36, depth: 36 } })
    useEditorStore.temporal.getState().redo()
    expect(useEditorStore.getState()).toMatchObject({ areaLevel: 3, gridSize: { width: 70, depth: 70 } })
  })

  it('allows removal from a stored over-capacity layout while it remains over capacity', async () => {
    const costly = makeFixture(7, 6_000)
    registerSpatialFixtures(new Map([[costly.id, costly]]))
    const placedItems: Record<string, PlacedItem> = {
      first: { id: 'first', fixtureId: costly.id, x: 1, y: 1, rotation: 0, layer: 'furniture', isSystem: false },
      second: { id: 'second', fixtureId: costly.id, x: 3, y: 3, rotation: 0, layer: 'furniture', isSystem: false },
      third: { id: 'third', fixtureId: costly.id, x: 5, y: 5, rotation: 0, layer: 'furniture', isSystem: false },
    }
    useEditorStore.setState({ placedItems, placedEdges: {} })
    useEditorStore.temporal.getState().clear()
    const previous: SceneDocument = {
      placedItems, placedEdges: {}, gridSize: { width: 36, depth: 36 }, areaLevel: 1,
    }
    expect(validateSceneDocument(previous)).toMatchObject({
      valid: false, error: expect.stringMatching(/容量不足/),
    })

    useEditorStore.getState().removeItem('first')

    const afterRemoval: SceneDocument = {
      placedItems: useEditorStore.getState().placedItems,
      placedEdges: useEditorStore.getState().placedEdges,
      gridSize: useEditorStore.getState().gridSize,
      areaLevel: useEditorStore.getState().areaLevel,
    }
    expect(Object.keys(afterRemoval.placedItems).sort()).toEqual(['second', 'third'])
    expect(validateSceneDocument(afterRemoval)).toMatchObject({
      valid: false, error: expect.stringMatching(/容量不足/),
    })
    await pause()
    useEditorStore.temporal.getState().undo()
    expect(useEditorStore.getState().placedItems).toEqual(placedItems)
    useEditorStore.temporal.getState().redo()
    expect(Object.keys(useEditorStore.getState().placedItems).sort()).toEqual(['second', 'third'])
  })

  it('commits a full over-capacity subtree erase as one undoable scene change', async () => {
    const table = makeFixture(7, 2_000)
    const lamp = makeFixture(15, 1_000)
    const costly = makeFixture(222, 4_000)
    registerSpatialFixtures(new Map([[7, table], [15, lamp], [222, costly]]))
    const placedItems: Record<string, PlacedItem> = {
      table: { id: 'table', fixtureId: 7, x: 1, y: 1, rotation: 0, layer: 'furniture', isSystem: false },
      lamp: { id: 'lamp', fixtureId: 15, x: 1, y: 1, rotation: 0, supportId: 'table', layer: 'furniture', isSystem: false },
      costlyA: { id: 'costlyA', fixtureId: 222, x: 5, y: 5, rotation: 0, layer: 'furniture', isSystem: false },
      costlyB: { id: 'costlyB', fixtureId: 222, x: 7, y: 7, rotation: 0, layer: 'furniture', isSystem: false },
      costlyC: { id: 'costlyC', fixtureId: 222, x: 9, y: 9, rotation: 0, layer: 'furniture', isSystem: false },
    }
    const base: SceneDocument = {
      placedItems, placedEdges: {}, gridSize: { width: 36, depth: 36 }, areaLevel: 1,
    }
    useEditorStore.setState({ ...base, sceneError: null })
    useEditorStore.temporal.getState().clear()
    expect(validateSceneDocument(base)).toMatchObject({
      valid: false, error: expect.stringMatching(/容量不足/),
    })

    const plan = planErase(base, ['table'])
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.document.placedItems).not.toHaveProperty('table')
    expect(plan.document.placedItems).not.toHaveProperty('lamp')
    expect(validateSceneDocument(plan.document)).toMatchObject({
      valid: false, error: expect.stringMatching(/容量不足/),
    })
    expect(validateSceneDocument(plan.document, base)).toEqual({ valid: true })
    expect(commitSceneDocument(plan.document)).toBe(true)
    await pause()

    useEditorStore.temporal.getState().undo()
    expect(useEditorStore.getState().placedItems).toEqual(placedItems)
    useEditorStore.temporal.getState().redo()
    expect(useEditorStore.getState().placedItems).not.toHaveProperty('table')
    expect(useEditorStore.getState().placedItems).not.toHaveProperty('lamp')
  })

  it('keeps over-capacity adds, moves, and general commits rejected without consuming redo', async () => {
    const originalCost = makeFixture(222)
    const free = makeFixture(333)
    registerSpatialFixtures(new Map([[222, originalCost], [333, free]]))
    useEditorStore.getState().placeItem({ fixtureId: 222, x: 1, y: 1, rotation: 0, layer: 'furniture', isSystem: false })
    await pause()
    useEditorStore.getState().placeItem({ fixtureId: 333, x: 3, y: 3, rotation: 0, layer: 'furniture', isSystem: false })
    await pause()
    useEditorStore.temporal.getState().undo()
    const existingId = Object.keys(useEditorStore.getState().placedItems)[0]
    const expensive = makeFixture(222, 11_000)
    registerSpatialFixtures(new Map([[222, expensive], [333, free]]))
    const beforeItems = useEditorStore.getState().placedItems
    const future = useEditorStore.temporal.getState().futureStates

    useEditorStore.getState().placeItem({ fixtureId: 333, x: 5, y: 5, rotation: 0, layer: 'furniture', isSystem: false })
    expect(useEditorStore.getState().placedItems).toBe(beforeItems)
    expect(useEditorStore.getState().sceneError).toMatch(/容量不足/)
    expect(useEditorStore.temporal.getState().futureStates).toBe(future)

    useEditorStore.getState().moveItem(existingId, 6, 6)
    expect(useEditorStore.getState().placedItems).toBe(beforeItems)
    expect(useEditorStore.getState().sceneError).toMatch(/容量不足/)
    expect(useEditorStore.temporal.getState().futureStates).toBe(future)

    const state = useEditorStore.getState()
    const modified = {
      placedItems: { ...state.placedItems, [existingId]: { ...state.placedItems[existingId], x: 8 } },
      placedEdges: state.placedEdges,
      gridSize: state.gridSize,
      areaLevel: state.areaLevel,
    }
    expect(commitSceneDocument(modified)).toBe(false)
    expect(useEditorStore.getState().placedItems).toBe(beforeItems)
    expect(useEditorStore.temporal.getState().futureStates).toBe(future)

    useEditorStore.temporal.getState().redo()
    expect(Object.keys(useEditorStore.getState().placedItems)).toHaveLength(2)
  })

  it('reuses the existing house and gate IDs when area anchors move on shrink and increase', async () => {
    useEditorStore.getState().startEditor(5)
    const itemsBefore = useEditorStore.getState().placedItems
    const houseId = Object.values(itemsBefore).find((item) => item.fixtureId === 136)!.id
    const gateId = Object.values(itemsBefore).find((item) => item.fixtureId === 900002)!.id
    expect(itemsBefore[houseId]).toMatchObject({ x: 44, y: 40, isSystem: true })
    expect(itemsBefore[gateId]).toMatchObject({ x: 46, y: 98, isSystem: true })

    useEditorStore.getState().setAreaLevel(1)
    expect(useEditorStore.getState()).toMatchObject({ areaLevel: 1, gridSize: { width: 36, depth: 36 } })
    expect(useEditorStore.getState().placedItems[houseId]).toMatchObject({ x: 12, y: 8 })
    expect(useEditorStore.getState().placedItems[gateId]).toMatchObject({ x: 14, y: 34 })
    await pause()

    useEditorStore.getState().setAreaLevel(5)
    expect(useEditorStore.getState()).toMatchObject({ areaLevel: 5, gridSize: { width: 100, depth: 100 } })
    expect(useEditorStore.getState().placedItems[houseId]).toMatchObject({ x: 44, y: 40 })
    expect(useEditorStore.getState().placedItems[gateId]).toMatchObject({ x: 46, y: 98 })
  })

  it('keeps invalid overwrite atomic and out of undo history', async () => {
    useEditorStore.getState().placeItem({ fixtureId: 900002, x: 4, y: 4, rotation: 0, layer: 'furniture', isSystem: true })
    await pause()
    const before = useEditorStore.getState().placedItems
    const historyLength = useEditorStore.temporal.getState().pastStates.length
    useEditorStore.setState({ overwriteEnabled: true })

    useEditorStore.getState().placeItem({ fixtureId: 6, x: 4, y: 4, rotation: 0, layer: 'furniture', isSystem: false })
    await pause()

    expect(useEditorStore.getState().placedItems).toBe(before)
    expect(useEditorStore.getState().sceneError).toContain('系统物品')
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(historyLength)
  })

  it('can reparent a selected item to another table and explicitly return it to ground', () => {
    useEditorStore.getState().placeItem({ fixtureId: 7, x: 1, y: 1, rotation: 0, layer: 'furniture', isSystem: false })
    const tableA = Object.keys(useEditorStore.getState().placedItems)[0]
    useEditorStore.getState().placeItem({ fixtureId: 7, x: 5, y: 5, rotation: 0, layer: 'furniture', isSystem: false })
    const tableB = Object.keys(useEditorStore.getState().placedItems).find((id) => id !== tableA)!
    useEditorStore.getState().placeItem({ fixtureId: 15, x: 1, y: 1, rotation: 0, layer: 'furniture', isSystem: false })
    const lamp = Object.keys(useEditorStore.getState().placedItems).find((id) => id !== tableA && id !== tableB)!

    useEditorStore.getState().moveItem(lamp, 5, 5, tableB)
    expect(useEditorStore.getState().placedItems[lamp]).toMatchObject({ x: 5, y: 5, supportId: tableB })
    useEditorStore.getState().moveItem(lamp, 8, 8, null)
    expect(useEditorStore.getState().placedItems[lamp]).toMatchObject({ x: 8, y: 8, supportId: null })
  })

  it('a rejected command leaves redo history available', async () => {
    useEditorStore.getState().placeItem({ fixtureId: 111, x: 1, y: 1, rotation: 0, layer: 'ground', isSystem: false })
    await pause()
    useEditorStore.temporal.getState().undo()
    const future = useEditorStore.temporal.getState().futureStates

    useEditorStore.getState().moveItem('missing-item', 2, 2)

    expect(useEditorStore.getState().placedItems).toEqual({})
    expect(useEditorStore.temporal.getState().futureStates).toBe(future)
    useEditorStore.temporal.getState().redo()
    expect(Object.keys(useEditorStore.getState().placedItems)).toHaveLength(1)
  })

  it('records a prepared document and keeps redo when a prepared document is rejected', async () => {
    const initial = useEditorStore.getState()
    const item: PlacedItem = {
      id: 'prepared', fixtureId: 111, x: 1, y: 1, rotation: 0, layer: 'ground', isSystem: false,
    }
    const valid = {
      placedItems: { prepared: item }, placedEdges: {}, gridSize: initial.gridSize, areaLevel: initial.areaLevel,
    }
    expect(commitSceneDocument(valid)).toBe(true)
    expect(useEditorStore.getState().placedItems.prepared).toEqual(item)
    await pause()
    useEditorStore.temporal.getState().undo()

    const beforeItems = useEditorStore.getState().placedItems
    const future = useEditorStore.temporal.getState().futureStates
    expect(commitSceneDocument({ ...valid, placedItems: { prepared: { ...item, x: 99 } } })).toBe(false)
    expect(useEditorStore.getState().placedItems).toBe(beforeItems)
    expect(useEditorStore.getState().sceneError).toContain('超出当前场地边界')
    expect(useEditorStore.temporal.getState().futureStates).toBe(future)
    useEditorStore.temporal.getState().redo()
    expect(useEditorStore.getState().placedItems.prepared).toEqual(item)
  })

  it('rejects an area shrink that would put content out of bounds and preserves redo', async () => {
    useEditorStore.getState().startEditor(5)
    useEditorStore.temporal.getState().clear()
    useEditorStore.getState().placeEdge({ fixtureId: 116, x: 90, y: 90, orientation: 'h' })
    await pause()
    useEditorStore.getState().placeItem({ fixtureId: 6, x: 80, y: 80, rotation: 0, layer: 'furniture', isSystem: false })
    await pause()
    useEditorStore.getState().placeItem({ fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false })
    await pause()
    useEditorStore.temporal.getState().undo()
    const beforeItems = useEditorStore.getState().placedItems
    const beforeEdges = useEditorStore.getState().placedEdges
    const future = useEditorStore.temporal.getState().futureStates

    useEditorStore.getState().setAreaLevel(1)

    expect(useEditorStore.getState()).toMatchObject({ areaLevel: 5, gridSize: { width: 100, depth: 100 } })
    expect(useEditorStore.getState().placedItems).toBe(beforeItems)
    expect(useEditorStore.getState().placedEdges).toBe(beforeEdges)
    expect(useEditorStore.getState().sceneError).toContain('超出当前场地边界')
    expect(useEditorStore.temporal.getState().futureStates).toBe(future)
    useEditorStore.temporal.getState().redo()
    expect(Object.keys(useEditorStore.getState().placedItems)).toHaveLength(4)
    expect(useEditorStore.getState().placedEdges).toEqual(beforeEdges)
  })

  it('rejects a lower area whose placement limit cannot hold the current scene', () => {
    const costly = makeFixture(222, 10_500)
    const free = makeFixture(333)
    registerSpatialFixtures(new Map([[costly.id, costly], [free.id, free]]))
    useEditorStore.getState().setAreaLevel(5)
    useEditorStore.getState().placeItem({ fixtureId: costly.id, x: 1, y: 1, rotation: 0, layer: 'furniture', isSystem: false })
    useEditorStore.getState().placeItem({ fixtureId: free.id, x: 3, y: 3, rotation: 0, layer: 'furniture', isSystem: false })
    useEditorStore.temporal.getState().undo()
    const beforeItems = useEditorStore.getState().placedItems
    const future = useEditorStore.temporal.getState().futureStates

    useEditorStore.getState().setAreaLevel(1)

    expect(useEditorStore.getState().areaLevel).toBe(5)
    expect(useEditorStore.getState().placedItems).toBe(beforeItems)
    expect(useEditorStore.getState().sceneError).toMatch(/容量不足/)
    expect(useEditorStore.temporal.getState().futureStates).toBe(future)
  })

  it('rejects a fence edge that would exceed the area placement capacity', () => {
    const costlyFence = makeFixture(116, 10_001)
    registerSpatialFixtures(new Map([[costlyFence.id, costlyFence]]))
    const beforeEdges = useEditorStore.getState().placedEdges

    useEditorStore.getState().placeEdge({ fixtureId: costlyFence.id, x: 0, y: 0, orientation: 'h' })

    expect(useEditorStore.getState().placedEdges).toBe(beforeEdges)
    expect(useEditorStore.getState().sceneError).toMatch(/容量不足/)
  })

  it('rejects normal and unknown fixture IDs from interactive fence placement', () => {
    const beforeEdges = useEditorStore.getState().placedEdges
    const past = useEditorStore.temporal.getState().pastStates

    for (const fixtureId of [7, 999999]) {
      useEditorStore.getState().placeEdge({ fixtureId, x: 0, y: 0, orientation: 'h' })
      expect(useEditorStore.getState().placedEdges).toBe(beforeEdges)
      expect(useEditorStore.getState().sceneError).toContain('可用于户外围栏')
    }

    expect(useEditorStore.temporal.getState().pastStates).toBe(past)
  })

  it('preserves selected edge IDs across document commits and clears them on edge removal', () => {
    useEditorStore.getState().placeEdge({ fixtureId: 116, x: 0, y: 0, orientation: 'h' })
    const edgeId = Object.keys(useEditorStore.getState().placedEdges)[0]
    useEditorStore.getState().setSelectedItem(edgeId)
    const state = useEditorStore.getState()

    expect(commitSceneDocument({
      placedItems: state.placedItems,
      placedEdges: state.placedEdges,
      areaLevel: state.areaLevel,
      gridSize: state.gridSize,
    })).toBe(true)
    expect(useEditorStore.getState().selectedItemId).toBe(edgeId)
    useEditorStore.getState().removeEdge(edgeId)
    expect(useEditorStore.getState().selectedItemId).toBeNull()
  })

  it('swaps house styles in a single undo step and repositions swapped houses across area changes', async () => {
    useEditorStore.getState().startEditor(5)
    const items = useEditorStore.getState().placedItems
    const house = Object.values(items).find((item) => item.fixtureId === 136)!
    useEditorStore.temporal.getState().clear()

    useEditorStore.getState().swapItemFixture(house.id, 1470)
    expect(useEditorStore.getState().placedItems[house.id]).toMatchObject({
      fixtureId: 1470, x: 42, y: 40, isSystem: true,
    })
    await pause()
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(1)

    useEditorStore.getState().setAreaLevel(1)
    expect(useEditorStore.getState().placedItems[house.id]).toMatchObject({
      fixtureId: 1470, x: 10, y: 8, isSystem: true,
    })
    await pause()

    useEditorStore.temporal.getState().undo()
    expect(useEditorStore.getState().placedItems[house.id]).toMatchObject({
      fixtureId: 1470, x: 42, y: 40,
    })
    useEditorStore.temporal.getState().undo()
    expect(useEditorStore.getState().placedItems[house.id]).toMatchObject({
      fixtureId: 136, x: 44, y: 40,
    })
  })
})
