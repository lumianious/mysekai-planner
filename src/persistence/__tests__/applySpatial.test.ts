import { beforeEach, describe, expect, it } from 'vitest'
import type { PlacedItem } from '../../types/editor'
import { useEditorStore } from '../../stores/editorStore'
import { applyBlueprint } from '../applyBlueprint'
import { decodeBlueprint } from '../decodeBlueprint'
import { encodeBlueprint } from '../encodeBlueprint'
import { PINNED_FIXTURES } from '../../data/fixtures'
import { registerSpatialFixtures } from '../../spatial/scene'

beforeEach(() => {
  registerSpatialFixtures(new Map(PINNED_FIXTURES.map((entry) => [entry.id, entry])))
  useEditorStore.setState({
    areaLevel: 1,
    gridSize: { width: 36, depth: 36 },
    placedItems: {},
    placedEdges: {},
    selectedItemId: null,
    sceneError: null,
  })
  useEditorStore.temporal.getState().clear()
})

function blueprint(items: Record<string, PlacedItem>) {
  return decodeBlueprint(encodeBlueprint({ placedItems: items, placedEdges: {}, areaLevel: 1 }))!
}

describe('apply spatial blueprint', () => {
  it('rejects over-capacity imports without changing the scene, inventory or redo', () => {
    const fixture = PINNED_FIXTURES.find((entry) => entry.id === 7)!
    registerSpatialFixtures(new Map(PINNED_FIXTURES.map((entry) => [entry.id, entry])))
    useEditorStore.getState().placeItem({ fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false })
    useEditorStore.temporal.getState().undo()
    useEditorStore.setState({ inventory: { 1: 123 } })
    const before = useEditorStore.getState(), future = useEditorStore.temporal.getState().futureStates
    registerSpatialFixtures(new Map([[7, { ...fixture, firstPutCost: 10001 }]]))
    const table: PlacedItem = { id: 'over-capacity', fixtureId: 7, x: 2, y: 2, rotation: 0, layer: 'furniture', isSystem: false }
    const result = applyBlueprint({ placedItems: { [table.id]: table }, placedEdges: {}, areaLevel: 1, sourceVersion: 2 })
    expect(result).toMatchObject({ ok: false, issue: { code: 'capacity-limit' } })
    expect(useEditorStore.getState().placedItems).toBe(before.placedItems)
    expect(useEditorStore.getState().inventory).toBe(before.inventory)
    expect(useEditorStore.getState().sceneError).toBe(before.sceneError)
    expect(useEditorStore.temporal.getState().futureStates).toBe(future)
    registerSpatialFixtures(new Map(PINNED_FIXTURES.map((entry) => [entry.id, entry])))
  })
  it('imports a validated support graph with stable ids and clears history', () => {
    const table: PlacedItem = {
      id: 'table-id', fixtureId: 7, x: 3, y: 3, rotation: 0, supportId: null, layer: 'furniture', isSystem: false,
    }
    const lamp: PlacedItem = {
      id: 'lamp-id', fixtureId: 15, x: 3, y: 3, rotation: 0, supportId: table.id, layer: 'furniture', isSystem: false,
    }
    useEditorStore.getState().placeItem({ fixtureId: 999, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false })

    applyBlueprint(blueprint({ [table.id]: table, [lamp.id]: lamp }))

    expect(useEditorStore.getState().placedItems).toMatchObject({
      [table.id]: { id: table.id, supportId: null },
      [lamp.id]: { id: lamp.id, supportId: table.id },
    })
    expect(useEditorStore.temporal.getState().pastStates).toEqual([])
    expect(useEditorStore.getState().sceneError).toBeNull()
  })

  it('rejects an overhanging support graph without replacing the current scene', () => {
    const existing: PlacedItem = {
      id: 'existing-id', fixtureId: 999, x: 10, y: 10, rotation: 0, supportId: null, layer: 'furniture', isSystem: false,
    }
    useEditorStore.setState({ placedItems: { [existing.id]: existing } })
    const previous = useEditorStore.getState().placedItems
    const table: PlacedItem = {
      id: 'table-id', fixtureId: 7, x: 2, y: 2, rotation: 0, supportId: null, layer: 'furniture', isSystem: false,
    }
    const lamp: PlacedItem = {
      id: 'lamp-id', fixtureId: 15, x: 4, y: 2, rotation: 0, supportId: table.id, layer: 'furniture', isSystem: false,
    }

    const result = applyBlueprint(blueprint({ [table.id]: table, [lamp.id]: lamp }))

    expect(result).toMatchObject({ ok: false, issue: { code: 'unsupported-relation' } })
    expect(useEditorStore.getState().placedItems).toBe(previous)
    expect(useEditorStore.getState().sceneError).toBeNull()
  })

  it('rejects imported edges whose fixture is not an outdoor fence without changing the scene', () => {
    const existing = { id: 'existing-id', fixtureId: 6, x: 10, y: 10, rotation: 0 as const, layer: 'furniture' as const, isSystem: false }
    useEditorStore.setState({ placedItems: { [existing.id]: existing } })
    const before = useEditorStore.getState()
    const past = useEditorStore.temporal.getState().pastStates
    const result = applyBlueprint({
      placedItems: {},
      placedEdges: { edge: { id: 'edge', fixtureId: 7, x: 0, y: 0, orientation: 'h' } },
      areaLevel: 1,
      sourceVersion: 2,
    })

    expect(result).toMatchObject({ ok: false, issue: { code: 'invalid-edge-fixture' } })
    expect(useEditorStore.getState().placedItems).toBe(before.placedItems)
    expect(useEditorStore.getState().placedEdges).toBe(before.placedEdges)
    expect(useEditorStore.temporal.getState().pastStates).toBe(past)
  })
})
