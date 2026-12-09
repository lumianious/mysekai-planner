import { beforeEach, describe, expect, it } from 'vitest'
import type { Fixture, GridSize } from '../../types/editor'
import {
  executeSpatialCommand,
  getSpatialSpec,
  getSubtreeIds,
  listEligibleSupports,
  registerSpatialFixtures,
  validateSceneDocument,
  validateSpatialScene,
  deriveElevations,
  type SceneDocument,
} from '../scene'

const gridSize: GridSize = { width: 10, depth: 10 }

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

beforeEach(() => registerSpatialFixtures(new Map()))

describe('spatial scene commands', () => {
  it('allows over-capacity only for a strict subtraction of unchanged scene records', () => {
    const costly: Fixture = {
      id: 990,
      name: 'costly',
      pronunciation: '',
      assetbundleName: 'costly',
      gridSize: { width: 1, depth: 1 },
      colorCode: '',
      mysekaiFixtureType: 'normal',
      mysekaiFixtureMainGenreId: 1,
      mysekaiFixtureSubGenreId: 1,
      mysekaiFixtureHandleType: 'none',
      mysekaiSettableSiteType: 'home',
      mysekaiSettableLayoutType: 'floor',
      mysekaiFixturePutType: 'none',
      firstPutCost: 6_000,
    }
    registerSpatialFixtures(new Map([[costly.id, costly]]))
    const item = (id: string, x: number) => ({
      id, fixtureId: costly.id, x, y: 1, rotation: 0 as const, layer: 'furniture' as const, isSystem: false,
    })
    const previous = {
      ...emptyScene(),
      placedItems: { first: item('first', 0), second: item('second', 2), third: item('third', 4) },
    }
    const reduced = {
      ...previous,
      placedItems: { second: previous.placedItems.second, third: previous.placedItems.third },
    }
    expect(validateSceneDocument(previous)).toMatchObject({ valid: false, error: expect.stringMatching(/capacity/i) })
    expect(validateSceneDocument(reduced)).toMatchObject({ valid: false, error: expect.stringMatching(/capacity/i) })
    expect(validateSceneDocument(previous, previous)).toMatchObject({
      valid: false, error: expect.stringMatching(/capacity/i),
    })
    expect(validateSceneDocument(reduced, previous)).toEqual({ valid: true })

    const changedSurvivor = {
      ...reduced,
      placedItems: { ...reduced.placedItems, second: { ...reduced.placedItems.second, x: 3 } },
    }
    expect(validateSceneDocument(changedSurvivor, previous)).toMatchObject({
      valid: false, error: expect.stringMatching(/capacity/i),
    })
    const addition = {
      ...reduced,
      placedItems: { ...reduced.placedItems, added: item('added', 6) },
    }
    expect(validateSceneDocument(addition, previous)).toMatchObject({
      valid: false, error: expect.stringMatching(/capacity/i),
    })
    expect(validateSceneDocument({ ...reduced, areaLevel: 2 }, previous)).toMatchObject({
      valid: false, error: expect.stringMatching(/capacity/i),
    })
    expect(validateSceneDocument({ ...reduced, gridSize: { width: 11, depth: 10 } }, previous)).toMatchObject({
      valid: false, error: expect.stringMatching(/capacity/i),
    })
  })

  it('auto-places a lamp on the highest eligible fully containing support', () => {
    let scene = emptyScene()
    scene = place(scene, { type: 'place', id: 'block-1', fixtureId: 595, x: 2, y: 2, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'block-2', fixtureId: 596, x: 2, y: 2, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'block-3', fixtureId: 604, x: 2, y: 2, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'lamp', fixtureId: 15, x: 2, y: 2, rotation: 0 })

    expect(scene.placedItems['block-2'].supportId).toBe('block-1')
    expect(scene.placedItems['block-3'].supportId).toBe('block-2')
    expect(scene.placedItems.lamp.supportId).toBe('block-3')
    expect(deriveElevations(scene.placedItems).lamp).toBe(0.75)
    expect(validateSpatialScene(scene).valid).toBe(true)
  })

  it('requires a child footprint to fit completely on an explicit support', () => {
    let scene = place(emptyScene(), { type: 'place', id: 'table', fixtureId: 7, x: 1, y: 1, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'lamp', fixtureId: 15, x: 2, y: 2, rotation: 0 })
    expect(scene.placedItems.lamp.supportId).toBe('table')

    const invalid = executeSpatialCommand(scene, {
      type: 'place',
      id: 'overhang',
      fixtureId: 15,
      x: 3,
      y: 1,
      rotation: 0,
      supportId: 'table',
    })
    expect(invalid.ok).toBe(false)
    if (!invalid.ok) expect(invalid.document).toBe(scene)
  })

  it('treats road and tile surfaces as low underlays that cannot support items', () => {
    expect(getSpatialSpec(111)).toMatchObject({ underlay: true, height: 0.008, supportHeight: 0.008 })
    let scene = place(emptyScene(), {
      type: 'place', id: 'road', fixtureId: 111, x: 2, y: 2, rotation: 0, layer: 'ground',
    })
    scene = place(scene, { type: 'place', id: 'table', fixtureId: 7, x: 2, y: 2, rotation: 0 })
    expect(validateSpatialScene(scene).valid).toBe(true)

    const stacked = executeSpatialCommand(scene, {
      type: 'place', id: 'block', fixtureId: 595, x: 2, y: 2, rotation: 0, supportId: 'road',
    })
    expect(stacked.ok).toBe(false)
  })

  it('uses registered catalogue footprints and marks catalogue rugs as schematic underlays', () => {
    const fixture = (id: number, layout: Fixture['mysekaiSettableLayoutType']): Fixture => ({
      id,
      name: `fixture-${id}`,
      pronunciation: '',
      assetbundleName: `fixture-${id}`,
      gridSize: { width: 3, depth: 2 },
      colorCode: '',
      mysekaiFixtureType: 'normal',
      mysekaiFixtureMainGenreId: 1,
      mysekaiFixtureSubGenreId: 1,
      mysekaiFixtureHandleType: 'none',
      mysekaiSettableSiteType: 'home',
      mysekaiSettableLayoutType: layout,
      mysekaiFixturePutType: 'none',
    })
    registerSpatialFixtures(new Map([[900, fixture(900, 'rug')], [901, fixture(901, 'floor')]]))

    expect(getSpatialSpec(900)).toMatchObject({
      gridSize: { width: 3, depth: 2 }, underlay: true, height: 0.008, fidelity: 'schematic',
    })
    expect(getSpatialSpec(901)).toMatchObject({
      gridSize: { width: 3, depth: 2 }, underlay: false, height: 0.25, fidelity: 'schematic',
    })
  })

  it('moves and rotates a support subtree while keeping its relationships', () => {
    let scene = place(emptyScene(), { type: 'place', id: 'table', fixtureId: 7, x: 1, y: 1, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'lamp', fixtureId: 15, x: 1, y: 1, rotation: 0 })

    const moved = executeSpatialCommand(scene, { type: 'move', id: 'table', x: 4, y: 4 })
    expect(moved.ok).toBe(true)
    if (!moved.ok) return
    scene = moved.document
    expect(scene.placedItems.lamp).toMatchObject({ x: 4, y: 4, supportId: 'table' })

    const rotated = executeSpatialCommand(scene, { type: 'rotate', id: 'table', direction: 'cw' })
    expect(rotated.ok).toBe(true)
    if (!rotated.ok) return
    expect(rotated.document.placedItems.lamp).toMatchObject({ x: 5, y: 4, rotation: 90, supportId: 'table' })
    expect(validateSpatialScene(rotated.document).valid).toBe(true)
  })

  it('preserves the current destination by default and supports explicit reparenting to ground', () => {
    let scene = place(emptyScene(), { type: 'place', id: 'table-a', fixtureId: 7, x: 1, y: 1, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'table-b', fixtureId: 7, x: 5, y: 5, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'lamp', fixtureId: 15, x: 1, y: 1, rotation: 0 })

    const ordinaryMove = executeSpatialCommand(scene, { type: 'move', id: 'lamp', x: 2, y: 2 })
    expect(ordinaryMove.ok).toBe(true)
    if (!ordinaryMove.ok) return
    scene = ordinaryMove.document
    expect(scene.placedItems.lamp.supportId).toBe('table-a')

    const implicitReparent = executeSpatialCommand(scene, { type: 'move', id: 'lamp', x: 5, y: 5 })
    expect(implicitReparent.ok).toBe(false)
    if (implicitReparent.ok) return
    expect(implicitReparent.document).toBe(scene)

    const reparented = executeSpatialCommand(scene, {
      type: 'move', id: 'lamp', x: 5, y: 5, supportId: 'table-b',
    })
    expect(reparented.ok).toBe(true)
    if (!reparented.ok) return
    scene = reparented.document
    expect(scene.placedItems.lamp.supportId).toBe('table-b')

    const grounded = executeSpatialCommand(scene, {
      type: 'move', id: 'lamp', x: 8, y: 8, supportId: null,
    })
    expect(grounded.ok).toBe(true)
    if (grounded.ok) expect(grounded.document.placedItems.lamp.supportId).toBeNull()
  })

  it('lists eligible supports by both fixture rules and full footprint containment', () => {
    let scene = place(emptyScene(), { type: 'place', id: 'table', fixtureId: 7, x: 1, y: 1, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'other-table', fixtureId: 7, x: 5, y: 5, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'lamp', fixtureId: 15, x: 1, y: 1, rotation: 0 })

    expect([...getSubtreeIds(scene.placedItems, 'table')].sort()).toEqual(['lamp', 'table'])
    const movedLamp = { ...scene.placedItems.lamp, x: 5, y: 5 }
    expect(listEligibleSupports(scene, movedLamp).map((item) => item.id)).toEqual(['other-table'])
  })

  it('rejects invalid explicit targets and keeps the original support on rotation', () => {
    let scene = place(emptyScene(), { type: 'place', id: 'table', fixtureId: 7, x: 1, y: 1, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'lamp', fixtureId: 15, x: 1, y: 1, rotation: 0 })

    const selfSupport = executeSpatialCommand(scene, {
      type: 'move', id: 'lamp', x: 1, y: 1, supportId: 'lamp',
    })
    expect(selfSupport.ok).toBe(false)
    if (!selfSupport.ok) expect(selfSupport.document).toBe(scene)

    const rotated = executeSpatialCommand(scene, { type: 'rotate', id: 'lamp', direction: 'cw' })
    expect(rotated.ok).toBe(true)
    if (rotated.ok) expect(rotated.document.placedItems.lamp.supportId).toBe('table')
  })

  it('auto-targets an eligible support while excluding the moved subtree', () => {
    let scene = place(emptyScene(), { type: 'place', id: 'table-a', fixtureId: 7, x: 1, y: 1, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'table-b', fixtureId: 7, x: 5, y: 5, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'lamp', fixtureId: 15, x: 1, y: 1, rotation: 0 })

    const moved = executeSpatialCommand(scene, {
      type: 'move', id: 'lamp', x: 5, y: 5, autoSupport: true,
    })
    expect(moved.ok).toBe(true)
    if (moved.ok) expect(moved.document.placedItems.lamp.supportId).toBe('table-b')
  })

  it('rejects moving or rotating system roots and descendants', () => {
    let scene = place(emptyScene(), {
      type: 'place', id: 'system-table', fixtureId: 7, x: 1, y: 1, rotation: 0, isSystem: true,
    })
    scene = place(scene, { type: 'place', id: 'lamp', fixtureId: 15, x: 1, y: 1, rotation: 0 })
    for (const id of ['system-table', 'lamp']) {
      expect(executeSpatialCommand(scene, { type: 'move', id, x: 4, y: 4 }).ok).toBe(false)
      expect(executeSpatialCommand(scene, { type: 'rotate', id, direction: 'cw' }).ok).toBe(false)
    }
  })

  it('rejects placement over the area firstPutCost limit atomically', () => {
    const costly: Fixture = {
      id: 990,
      name: 'costly',
      pronunciation: '',
      assetbundleName: 'costly',
      gridSize: { width: 1, depth: 1 },
      colorCode: '',
      mysekaiFixtureType: 'normal',
      mysekaiFixtureMainGenreId: 1,
      mysekaiFixtureSubGenreId: 1,
      mysekaiFixtureHandleType: 'none',
      mysekaiSettableSiteType: 'home',
      mysekaiSettableLayoutType: 'floor',
      mysekaiFixturePutType: 'none',
      firstPutCost: 10_001,
    }
    registerSpatialFixtures(new Map([[costly.id, costly]]))
    const scene = emptyScene()
    const attempted = executeSpatialCommand(scene, {
      type: 'place', id: 'costly', fixtureId: costly.id, x: 0, y: 0, rotation: 0,
    })
    expect(attempted.ok).toBe(false)
    if (!attempted.ok) {
      expect(attempted.document).toBe(scene)
      expect(attempted.error).toMatch(/capacity/i)
      expect(attempted.previewDocument?.placedItems.costly).toMatchObject({ x: 0, y: 0 })
      expect(attempted.affectedIds).toEqual(['costly'])
    }
  })

  it('rejects an invalid move without changing the input document', () => {
    let scene = place(emptyScene(), { type: 'place', id: 'table', fixtureId: 7, x: 1, y: 1, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'lamp', fixtureId: 15, x: 1, y: 1, rotation: 0 })
    const moved = executeSpatialCommand(scene, { type: 'move', id: 'table', x: 9, y: 9 })
    expect(moved.ok).toBe(false)
    if (!moved.ok) {
      expect(moved.document).toBe(scene)
      expect(moved.previewDocument?.placedItems).toMatchObject({
        table: { x: 9, y: 9 },
        lamp: { x: 9, y: 9, supportId: 'table' },
      })
      expect(moved.affectedIds).toEqual(['table', 'lamp'])
    }
    expect(scene.placedItems.table).toMatchObject({ x: 1, y: 1 })
  })

  it('cascades deletion and rejects a cascade that contains a system item', () => {
    let scene = place(emptyScene(), { type: 'place', id: 'table', fixtureId: 7, x: 1, y: 1, rotation: 0 })
    scene = place(scene, { type: 'place', id: 'lamp', fixtureId: 15, x: 1, y: 1, rotation: 0 })
    const removed = executeSpatialCommand(scene, { type: 'remove', id: 'table' })
    expect(removed.ok).toBe(true)
    if (removed.ok) expect(removed.document.placedItems).toEqual({})

    const system = { ...scene, placedItems: { ...scene.placedItems, table: { ...scene.placedItems.table, isSystem: true } } }
    const refused = executeSpatialCommand(system, { type: 'remove', id: 'table' })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.document).toBe(system)
  })

  it('keeps overwrite atomic when only system items occupy the candidate volume', () => {
    const scene = place(emptyScene(), {
      type: 'place', id: 'system', fixtureId: 999, x: 1, y: 1, rotation: 0, isSystem: true,
    })
    const attempted = executeSpatialCommand(scene, {
      type: 'place', id: 'replacement', fixtureId: 999, x: 1, y: 1, rotation: 0, overwrite: true,
    })
    expect(attempted.ok).toBe(false)
    if (!attempted.ok) expect(attempted.document).toBe(scene)
    expect(scene.placedItems.system).toBeDefined()
  })
})
