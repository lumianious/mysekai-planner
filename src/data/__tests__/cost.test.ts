// ======== 成本聚合测试 ========
import { describe, it, expect } from 'vitest'
import { buildCostIndex, computeBuildSheet, computeLayoutCost, computeMaterialTotals } from '../cost'
import type {
  Blueprint,
  Material,
  MaterialCost,
} from '../../types/cost'
import type { Fixture, PlacedEdge, PlacedItem } from '../../types/editor'

const M = (id: number, type: string, name: string): Material => ({
  id,
  seq: id,
  mysekaiMaterialType: type,
  name,
  pronunciation: name,
  mysekaiMaterialRarityType: 'rarity_1',
  iconAssetbundleName: `icon_${id}`,
})

const F = (id: number, firstPutCost = 0): Fixture =>
  ({
    id,
    name: `fix_${id}`,
    assetbundleName: `bundle_${id}`,
    gridSize: { width: 1, depth: 1, height: 1 },
    firstPutCost,
  }) as unknown as Fixture

function makeIndex(
  materials: Material[],
  blueprints: Blueprint[],
  costs: MaterialCost[],
) {
  return buildCostIndex(materials, blueprints, costs)
}

describe('cost.ts', () => {
  it('groups build-sheet quantities by fixture, including children, roads and every edge', () => {
    const materials = [M(1, 'wood', '木')]
    const blueprints: Blueprint[] = [
      { id: 10, mysekaiCraftType: 'mysekai_fixture', craftTargetId: 100 },
      { id: 20, mysekaiCraftType: 'mysekai_fixture', craftTargetId: 200 },
      { id: 40, mysekaiCraftType: 'mysekai_fixture', craftTargetId: 400 },
    ]
    const costs: MaterialCost[] = [
      { id: 1, mysekaiBlueprintId: 10, mysekaiMaterialId: 1, seq: 1, quantity: 2 },
      { id: 2, mysekaiBlueprintId: 20, mysekaiMaterialId: 1, seq: 1, quantity: 3 },
      { id: 3, mysekaiBlueprintId: 40, mysekaiMaterialId: 1, seq: 1, quantity: 5 },
    ]
    const index = makeIndex(materials, blueprints, costs)
    const fixtureMap = new Map<number, Fixture>([
      [100, F(100)], [200, F(200)], [300, F(300)], [400, F(400)],
    ])
    const items: PlacedItem[] = [
      { id: 'road', fixtureId: 300, x: 0, y: 0, rotation: 0, layer: 'ground', isSystem: false },
      { id: 'child', fixtureId: 200, x: 1, y: 0, rotation: 0, layer: 'furniture', isSystem: false, supportId: 'table' },
      { id: 'house', fixtureId: 100, x: 2, y: 0, rotation: 0, layer: 'furniture', isSystem: true },
      { id: 'table', fixtureId: 100, x: 3, y: 0, rotation: 0, layer: 'furniture', isSystem: false },
    ]
    const edges: PlacedEdge[] = [
      { id: 'fence-1', fixtureId: 400, x: 0, y: 0, orientation: 'h' },
      { id: 'fence-2', fixtureId: 400, x: 1, y: 0, orientation: 'v' },
    ]

    expect(computeBuildSheet(items, fixtureMap, index, edges)).toEqual([
      { fixtureId: 100, name: 'fix_100', quantity: 1, hasRecipe: true },
      { fixtureId: 200, name: 'fix_200', quantity: 1, hasRecipe: true },
      { fixtureId: 300, name: 'fix_300', quantity: 1, hasRecipe: false },
      { fixtureId: 400, name: 'fix_400', quantity: 2, hasRecipe: true },
    ])
  })

  it('marks recipe availability unknown when cost data is not loaded', () => {
    const item: PlacedItem = {
      id: 'flower', fixtureId: 999, x: 0, y: 0, rotation: 0, layer: 'ground', isSystem: false,
    }

    expect(computeBuildSheet([item], new Map(), null)).toEqual([
      { fixtureId: 999, name: '#999', quantity: 1, hasRecipe: null },
    ])
  })

  it('aggregates per-material totals across multiple placedItems', () => {
    const materials = [M(1, 'wood', '木'), M(2, 'stone', '石')]
    const blueprints: Blueprint[] = [
      { id: 10, mysekaiCraftType: 'mysekai_fixture', craftTargetId: 100 },
      { id: 11, mysekaiCraftType: 'mysekai_fixture', craftTargetId: 200 },
    ]
    const costs: MaterialCost[] = [
      { id: 1, mysekaiBlueprintId: 10, mysekaiMaterialId: 1, seq: 1, quantity: 5 },
      { id: 2, mysekaiBlueprintId: 10, mysekaiMaterialId: 2, seq: 2, quantity: 3 },
      { id: 3, mysekaiBlueprintId: 11, mysekaiMaterialId: 1, seq: 1, quantity: 2 },
    ]
    const index = makeIndex(materials, blueprints, costs)
    const fixtureMap = new Map<number, Fixture>([[100, F(100)], [200, F(200)]])
    const placed: PlacedItem[] = [
      { id: 'a', fixtureId: 100, x: 0, y: 0, rotation: 0, layer: 'furniture' } as PlacedItem,
      { id: 'b', fixtureId: 100, x: 1, y: 0, rotation: 0, layer: 'furniture' } as PlacedItem,
      { id: 'c', fixtureId: 200, x: 2, y: 0, rotation: 0, layer: 'furniture' } as PlacedItem,
    ]
    const rows = computeMaterialTotals(placed, fixtureMap, index, {})
    const wood = rows.find((r) => r.material.id === 1)!
    const stone = rows.find((r) => r.material.id === 2)!
    expect(wood.needed).toBe(5 + 5 + 2)  // 12
    expect(stone.needed).toBe(3 + 3)     // 6
  })

  it('subtracts inventory and reports remaining (clamped >= 0)', () => {
    const materials = [M(1, 'wood', '木')]
    const blueprints: Blueprint[] = [
      { id: 10, mysekaiCraftType: 'mysekai_fixture', craftTargetId: 100 },
    ]
    const costs: MaterialCost[] = [
      { id: 1, mysekaiBlueprintId: 10, mysekaiMaterialId: 1, seq: 1, quantity: 10 },
    ]
    const index = makeIndex(materials, blueprints, costs)
    const fixtureMap = new Map([[100, F(100)]])
    const placed = [
      { id: 'a', fixtureId: 100, x: 0, y: 0, rotation: 0, layer: 'furniture' } as PlacedItem,
    ]
    expect(
      computeMaterialTotals(placed, fixtureMap, index, { 1: 4 })[0].remaining,
    ).toBe(6)
    // owned > needed: remaining clamps to 0, not negative
    expect(
      computeMaterialTotals(placed, fixtureMap, index, { 1: 999 })[0].remaining,
    ).toBe(0)
  })

  it('skips system items (item.isSystem) — they are pre-placed, no cost', () => {
    const materials = [M(1, 'wood', '木')]
    const blueprints: Blueprint[] = [
      { id: 10, mysekaiCraftType: 'mysekai_fixture', craftTargetId: 100 },
    ]
    const costs: MaterialCost[] = [
      { id: 1, mysekaiBlueprintId: 10, mysekaiMaterialId: 1, seq: 1, quantity: 7 },
    ]
    const index = makeIndex(materials, blueprints, costs)
    const fixtureMap = new Map([[100, F(100)]])
    const placed: PlacedItem[] = [
      {
        id: 'a',
        fixtureId: 100,
        x: 0,
        y: 0,
        rotation: 0,
        layer: 'furniture',
        isSystem: true,
      } as PlacedItem,
    ]
    expect(computeMaterialTotals(placed, fixtureMap, index, {})).toEqual([])
  })

  it('returns empty array when nothing placed', () => {
    const index = makeIndex([], [], [])
    expect(computeMaterialTotals([], new Map(), index, {})).toEqual([])
  })

  it('includes supported children and each fence edge in materials and placement cost', () => {
    const materials = [M(1, 'wood', '木'), M(2, 'stone', '石')]
    const blueprints: Blueprint[] = [
      { id: 10, mysekaiCraftType: 'mysekai_fixture', craftTargetId: 100 },
      { id: 11, mysekaiCraftType: 'mysekai_fixture', craftTargetId: 200 },
      { id: 12, mysekaiCraftType: 'mysekai_fixture', craftTargetId: 300 },
    ]
    const costs: MaterialCost[] = [
      { id: 1, mysekaiBlueprintId: 10, mysekaiMaterialId: 1, seq: 1, quantity: 2 },
      { id: 2, mysekaiBlueprintId: 11, mysekaiMaterialId: 2, seq: 1, quantity: 3 },
      { id: 3, mysekaiBlueprintId: 12, mysekaiMaterialId: 1, seq: 1, quantity: 4 },
    ]
    const index = makeIndex(materials, blueprints, costs)
    const fixtureMap = new Map<number, Fixture>([
      [100, F(100, 10)],
      [200, F(200, 5)],
      [300, F(300, 2)],
    ])
    const items: PlacedItem[] = [
      { id: 'table', fixtureId: 100, x: 0, y: 0, rotation: 0, layer: 'furniture', isSystem: false },
      { id: 'lamp', fixtureId: 200, x: 0, y: 0, rotation: 0, layer: 'furniture', isSystem: false, supportId: 'table' },
      { id: 'house', fixtureId: 100, x: 3, y: 3, rotation: 0, layer: 'furniture', isSystem: true },
    ]
    const edges: PlacedEdge[] = [
      { id: 'fence-1', fixtureId: 300, x: 0, y: 0, orientation: 'h' },
      { id: 'fence-2', fixtureId: 300, x: 1, y: 0, orientation: 'h' },
    ]

    expect(computeLayoutCost(items, fixtureMap, edges)).toBe(19)
    const rows = computeMaterialTotals(items, fixtureMap, index, { 1: 1 }, edges)
    expect(rows.find((row) => row.material.id === 1)).toMatchObject({ needed: 10, owned: 1, remaining: 9 })
    expect(rows.find((row) => row.material.id === 2)).toMatchObject({ needed: 3, owned: 0, remaining: 3 })
  })

  it('ignores blueprints whose craftType is not mysekai_fixture', () => {
    const materials = [M(1, 'wood', '木')]
    const blueprints: Blueprint[] = [
      // Wrong craftType — should be skipped during index build
      {
        id: 10,
        mysekaiCraftType: 'mysekai_other',
        craftTargetId: 100,
      } as Blueprint,
    ]
    const costs: MaterialCost[] = [
      { id: 1, mysekaiBlueprintId: 10, mysekaiMaterialId: 1, seq: 1, quantity: 5 },
    ]
    const index = makeIndex(materials, blueprints, costs)
    const fixtureMap = new Map([[100, F(100)]])
    const placed = [
      { id: 'a', fixtureId: 100, x: 0, y: 0, rotation: 0, layer: 'furniture' } as PlacedItem,
    ]
    expect(computeMaterialTotals(placed, fixtureMap, index, {})).toEqual([])
  })
})
