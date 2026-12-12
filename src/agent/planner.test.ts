import { beforeEach, expect, it } from 'vitest'
import { useEditorStore } from '../stores/editorStore'
import { planner } from './browser'
import { buildPlan, supplies, type AgentCommand } from './plan'
import { decodeBlueprint } from '../persistence/decodeBlueprint'
import { encodeBlueprint } from '../persistence/encodeBlueprint'
import { markSaveReady, markSaveRecovery } from '../persistence/saveStatus'
import garden from '../../layouts/french-garden.json?raw'

beforeEach(() => {
  useEditorStore.getState().startEditor(2)
  useEditorStore.temporal.getState().clear()
})

it('reports the failing command and leaves the design and undo stack intact', () => {
  const before = planner.read()
  const result = planner.apply([
    { type: 'place', fixtureId: 191, id: 'fountain', x: 0, y: 0 },
    { type: 'place', fixtureId: 178, id: 'bench', x: 1, y: 2 },
  ])
  expect(result).toMatchObject({
    ok: false, index: 1, issue: { code: 'volume-overlap', itemId: 'bench', withId: 'fountain' },
  })
  expect(planner.read()).toEqual(before)
  expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
})

it('previews a paved terrace with a bench and hedge, then applies it in one undo step', () => {
  const commands: AgentCommand[] = [
    { type: 'fill', fixtureId: 741, x: 0, y: 0, width: 4, depth: 6 },
    { type: 'place', fixtureId: 178, id: 'bench', x: 0, y: 0 },
    { type: 'fence', fixtureId: 117, x: 4, y: 5, toX: 0, toY: 5 },
  ]
  const before = planner.read()
  const preview = planner.preview(commands)
  expect(preview).toMatchObject({ ok: true, items: 9, edges: 4, cost: 145, limit: 11000 })
  expect(planner.read()).toEqual(before)
  expect(planner.apply(commands)).toMatchObject(preview)
  const { placedItems, placedEdges } = planner.read()
  expect(placedItems.bench.fixtureId).toBe(178)
  expect(Object.values(placedItems)).toContainEqual(expect.objectContaining({ fixtureId: 741, x: 2, y: 4 }))
  expect(Object.values(placedEdges)[0]).toMatchObject({ fixtureId: 117, x: 0, y: 5, orientation: 'h' })
  useEditorStore.temporal.getState().undo()
  expect(planner.read()).toEqual(before)
})

it('builds a reproducible blueprint with a different house and a furnished tea table', () => {
  const request = {
    areaLevel: 2,
    commands: [
      { type: 'swapFixture', id: 'house', fixtureId: 1016 },
      { type: 'move', id: 'house', x: 12, y: 0 },
      { type: 'place', id: 'tea', fixtureId: 1024, x: 1, y: 1 },
      { type: 'place', fixtureId: 1027, x: 1, y: 1, supportId: 'tea' },
      { type: 'rotate', id: 'tea', direction: 'cw' },
      { type: 'move', id: 'tea', x: 5, y: 5 },
      { type: 'place', id: 'spare', fixtureId: 178, x: 2, y: 8 },
      { type: 'remove', id: 'spare' },
    ],
  } as const
  const result = buildPlan(request)
  if (!result.ok) throw Error(result.error)
  const code = encodeBlueprint(result.document)
  const decoded = decodeBlueprint(code)!
  expect(decoded.placedItems.house).toMatchObject({ isSystem: true, fixtureId: 1016, x: 12, y: 0 })
  expect(decoded.placedItems.gate).toMatchObject({ isSystem: true, x: 14, y: 34 })
  expect(Object.values(decoded.placedItems)).toContainEqual(expect.objectContaining({
    fixtureId: 1027, x: 5, y: 5, rotation: 90, supportId: 'tea',
  }))
  expect(decoded.placedItems.spare).toBeUndefined()
  const again = buildPlan(request)
  expect(again.ok && encodeBlueprint(again.document)).toBe(code)
})

it('exposes the outdoor catalogue, identifies road dimensions and lists system style choices', () => {
  expect(planner.catalog()).toHaveLength(1493)
  expect(planner.catalog('白砂')).toContainEqual(expect.objectContaining({
    id: 741, kind: 'road', width: 2, depth: 2, cost: 10,
  }))
  expect(planner.catalog('fountain').map((f) => f.id)).toContain(191)
  expect(planner.catalog('house').map((f) => f.id)).toContain(1016)
  expect(planner.catalog('gate')).toHaveLength(6)
  expect(planner.catalog('1016').map(f => f.id)).toEqual([1016])
  expect(planner.catalog('900007').map(f => f.id)).toEqual([900007])
  expect(planner.catalog('1').map(f => f.id)).toEqual([1])
})

it('rejects a string overwrite flag before it can replace any furniture', () => {
  const bench = { type: 'place', fixtureId: 178, x: 0, y: 0 } as const
  expect(planner.apply([bench]).ok).toBe(true)
  const before = planner.read()
  expect(planner.apply([{ ...bench, overwrite: 'false' } as unknown as AgentCommand]).ok).toBe(false)
  expect(planner.read()).toEqual(before)
})

it('round-trips the French garden including its roads, hedges and supported tea sets', () => {
  const result = buildPlan(JSON.parse(garden))
  if (!result.ok) throw Error(result.error)
  const decoded = decodeBlueprint(encodeBlueprint(result.document))!
  expect(decoded.placedItems).toEqual(result.document.placedItems)
  expect(decoded.placedEdges).toEqual(result.document.placedEdges)
  expect(Object.values(decoded.placedItems).filter(item => item.supportId)).toHaveLength(2)
  expect(Object.keys(decoded.placedEdges)).toHaveLength(154)
  expect(supplies(result.document, null).fixtures).toHaveLength(22)
})

it('edits an exported design by ID without starting over or touching the open design', () => {
  const blueprint = planner.blueprint()
  const gate = Object.values(planner.read().placedItems).find((item) => item.fixtureId === 900002)!
  const result = buildPlan({ blueprint, commands: [{ type: 'swapFixture', id: gate.id, fixtureId: 900007 }] })
  expect(result.ok && result.document.placedItems[gate.id].fixtureId).toBe(900007)
  expect(planner.blueprint()).toBe(blueprint)
  expect(buildPlan({ blueprint: 'v2.invalid', commands: [] })).toMatchObject({ ok: false })
})

it('starts a new plan only in an empty, writable editor and protects later manual edits', () => {
  useEditorStore.setState({ placedItems: {}, placedEdges: {}, isEditorReady: false })
  markSaveReady()
  const fresh = { areaLevel: 3, commands: [] } as const
  expect(planner.apply([{ type: 'place', fixtureId: 178, x: 0, y: 0 }]).ok).toBe(false)
  markSaveRecovery('unreadable', 'local', 'invalid')
  expect(planner.start(fresh).ok).toBe(false)
  markSaveReady()
  expect(planner.start(fresh)).toMatchObject({ ok: true, areaLevel: 3, items: 2 })
  useEditorStore.getState().moveItem('house', 3, 2)
  expect(planner.start(fresh).ok).toBe(false)
  expect(planner.read().placedItems.house).toMatchObject({ x: 3, y: 2 })
})

it('includes no-recipe plants in the build sheet and counts only the known recipes in totals', () => {
  const result = buildPlan({ areaLevel: 2, commands: [
    { type: 'fill', fixtureId: 741, x: 0, y: 0, width: 4, depth: 2 },
    { type: 'fence', fixtureId: 117, x: 0, y: 0, toX: 0, toY: 3 },
    { type: 'place', fixtureId: 135, x: 6, y: 6 },
  ] })
  if (!result.ok) throw Error(result.error)
  const sheet = supplies(result.document, {
    byFixtureId: new Map([[741, [{ materialId: 6, quantity: 4 }]], [117, [{ materialId: 6, quantity: 4 }]]]),
    materialMap: new Map([[6, { id: 6, name: '石', pronunciation: '', seq: 1, mysekaiMaterialType: 'stone',
      mysekaiMaterialRarityType: 'rarity_1', iconAssetbundleName: 'stone' }]]),
  })
  expect(sheet.fixtures).toMatchObject([
    { fixtureId: 117, quantity: 3, hasRecipe: true },
    { fixtureId: 135, quantity: 1, hasRecipe: false },
    { fixtureId: 741, quantity: 2, hasRecipe: true },
  ])
  expect(sheet.materials).toEqual([{ materialId: 6, name: '石', quantity: 20 }])
})

it('lists a selected house style recipe separately without charging for the default house', () => {
  const cost = [{ materialId: 6, quantity: 15 }]
  const index = {
    byFixtureId: new Map([[1016, cost], [136, cost]]),
    materialMap: new Map([[6, { id: 6, name: '石', pronunciation: '', seq: 1, mysekaiMaterialType: 'stone',
      mysekaiMaterialRarityType: 'rarity_1', iconAssetbundleName: 'stone' }]]),
  }
  const result = buildPlan({ areaLevel: 2, commands: [{ type: 'swapFixture', id: 'house', fixtureId: 1016 }] })
  if (!result.ok) throw Error(result.error)
  expect(supplies(result.document, index)).toMatchObject({
    fixtures: [], materials: [], houseRecipe: { fixtureId: 1016, materials: [{ name: '石', quantity: 15 }] },
  })
  expect(supplies(planner.read(), index).houseRecipe).toBeNull()
})
