import { AREA_LEVELS, getGridSize, getPutCostLimit } from '../data/areaLevels'
import { computeBuildSheet, computeLayoutCost, computeMaterialTotals, getHouseRecipe, type CostIndex } from '../data/cost'
import {
  filterOutdoorFixtures, getGroundSubtype, getItemLayer, getSystemRole, getSystemRoleByFixtureId,
  getSystemStyleCandidates, PINNED_FIXTURES, searchFixtures,
} from '../data/fixtures'
import { decodeBlueprint } from '../persistence/decodeBlueprint'
import { planErase, planFence } from '../spatial/interaction'
import {
  createInitialScene, executeSpatialCommand, getSpatialSpec, validateSceneDocument,
  type SpatialCommand, type SpatialValidationIssue,
} from '../spatial/scene'
import type { AreaLevel, SceneDocument } from '../types/editor'
import { rasterizeEdgeLine } from '../utils/edgeRasterize'
import { isInBounds } from '../utils/grid'

const fixtures = new Map(PINNED_FIXTURES.map((fixture) => [fixture.id, fixture]))

export function catalog(query = '') {
  const text = String(query).trim().toLowerCase()
  const id = /^\d+$/.test(text) ? Number(text) : null
  const role = text === 'gate' || text === 'house' ? text : id === null ? null : getSystemRoleByFixtureId(id)
  const rows = role ? getSystemStyleCandidates(PINNED_FIXTURES, role) : filterOutdoorFixtures(PINNED_FIXTURES)
  const matches = new Set(searchFixtures(rows, text))
  return rows.filter((f) => id !== null ? f.id === id : role || matches.has(f) ||
    f.assetbundleName.toLowerCase().includes(text) || getGroundSubtype(f) === text)
    .map((f) => {
      const spec = getSpatialSpec(f.id)
      const role = getSystemRole(f)
      return {
        id: f.id, name: f.name, kind: role ?? getGroundSubtype(f) ?? 'furniture',
        ...spec.gridSize, height: spec.gridHeight, cost: role ? 0 : f.firstPutCost ?? 0,
        canSupport: spec.canSupport, canStack: spec.canRestOnFixture, asset: f.assetbundleName,
      }
    })
}

type Place = Extract<SpatialCommand, { type: 'place' }>
export type AgentCommand =
  | Exclude<SpatialCommand, Place>
  | (Omit<Place, 'layer' | 'isSystem' | 'rotation'> & { rotation?: Place['rotation'] })
  | { type: 'fill'; fixtureId: number; x: number; y: number; width: number; depth: number }
  | { type: 'fence'; fixtureId: number; x: number; y: number; toX: number; toY: number }

export interface Rejection {
  ok: false
  index: number
  error: string
  issue?: SpatialValidationIssue
}

export type LayoutPlan = ({ areaLevel: AreaLevel } | { blueprint: string }) & {
  commands: readonly AgentCommand[]
}

export function buildPlan(plan: LayoutPlan): ReturnType<typeof runCommands> {
  if (!plan || typeof plan !== 'object' || ('blueprint' in plan) === ('areaLevel' in plan)) {
    return { ok: false, index: -1, error: 'Supply either areaLevel or a blueprint code' }
  }
  if ('blueprint' in plan) {
    const decoded = typeof plan.blueprint === 'string' && decodeBlueprint(plan.blueprint.trim())
    if (!decoded) return { ok: false, index: -1, error: 'Invalid blueprint code' }
    const { areaLevel, placedItems, placedEdges } = decoded
    const base = { areaLevel, placedItems, placedEdges, gridSize: getGridSize(areaLevel) }
    const validation = validateSceneDocument(base)
    if (!validation.valid) return { ok: false, index: -1, error: validation.error, issue: validation.issue }
    return runCommands(base, plan.commands)
  }
  if (!Number.isInteger(plan.areaLevel) || !Object.hasOwn(AREA_LEVELS, plan.areaLevel)) {
    return { ok: false, index: -1, error: 'Expected an areaLevel from 1 to 5' }
  }
  return runCommands(createInitialScene(plan.areaLevel, 'gate', 'house'), plan.commands)
}

export function summary(document: SceneDocument) {
  const items = Object.values(document.placedItems)
  const edges = Object.values(document.placedEdges)
  return {
    areaLevel: document.areaLevel, gridSize: { ...document.gridSize },
    items: items.length, edges: edges.length,
    cost: computeLayoutCost(items, fixtures, edges), limit: getPutCostLimit(document.areaLevel),
  }
}

export function supplies(document: SceneDocument, index: CostIndex | null) {
  const items = Object.values(document.placedItems)
  const edges = Object.values(document.placedEdges)
  return {
    fixtures: computeBuildSheet(items, fixtures, index, edges),
    houseRecipe: getHouseRecipe(items, fixtures, index),
    materials: index && computeMaterialTotals(items, fixtures, index, {}, edges)
      .map(({ material, needed }) => ({ materialId: material.id, name: material.name, quantity: needed })),
  }
}

export function runCommands(base: SceneDocument, commands: readonly AgentCommand[]):
  | { ok: true; document: SceneDocument; affectedIds: string[] }
  | Rejection {
  if (!Array.isArray(commands)) return { ok: false, index: -1, error: 'Expected a commands array' }
  let document = base
  const affected = new Set<string>()
  let serial = Object.keys(base.placedItems).length + Object.keys(base.placedEdges).length
  function nextId() {
    let id: string
    do { id = 'p' + (++serial).toString(36) }
    while (Object.hasOwn(document.placedItems, id) || Object.hasOwn(document.placedEdges, id))
    return id
  }
  for (const [index, command] of commands.entries()) {
    const reject = (error: string, issue?: SpatialValidationIssue): Rejection => ({ ok: false, index, error, issue })
    if (command?.type === 'place' && command.overwrite !== undefined && typeof command.overwrite !== 'boolean') {
      return reject('Expected a boolean overwrite flag')
    }
    if (command?.type === 'move' && command.autoSupport !== undefined && typeof command.autoSupport !== 'boolean') {
      return reject('Expected a boolean autoSupport flag')
    }
    if (command?.type === 'move' || command?.type === 'rotate' || command?.type === 'swapFixture' || command?.type === 'remove') {
      if (typeof command.id !== 'string') return reject('Expected an item or edge ID')
      if (command.type === 'rotate' && command.direction !== 'cw' && command.direction !== 'ccw') {
        return reject('Expected a rotation direction of cw or ccw')
      }
      const result = command.type === 'remove' && Object.hasOwn(document.placedEdges, command.id)
        ? planErase(document, [command.id])
        : executeSpatialCommand(document, command)
      if (!result.ok) return reject(result.error!, result.issue)
      document = result.document
      for (const id of result.affectedIds) affected.add(id)
      continue
    }
    const { width, depth } = document.gridSize
    if (command?.type === 'fence') {
      const { x, y, toX, toY, fixtureId } = command
      if (![x, y, toX, toY].every(Number.isInteger) || (x === toX) === (y === toY) ||
          Math.min(x, y, toX, toY) < 0 || Math.max(x, toX) > width || Math.max(y, toY) > depth) {
        return reject('Expected a nonempty horizontal or vertical fence between grid corners')
      }
      const edges = rasterizeEdgeLine({ x, y }, { x: toX, y: toY }, x === toX ? 'v' : 'h', fixtureId)
      const result = planFence(document, edges.map((edge) => ({ ...edge, id: nextId() })), false)
      if (!result.ok) return reject(result.error!, result.issue)
      document = result.document
      for (const id of result.affectedIds) affected.add(id)
      continue
    }
    if (command?.type !== 'place' && command?.type !== 'fill') return reject('Unknown command')
    const fixture = fixtures.get(command.fixtureId)
    if (!fixture || fixture.mysekaiFixtureHandleType === 'fence') {
      return reject('Expected a catalogue item. Use fence for edges.')
    }
    const placements: Place[] = []
    if (command.type === 'fill') {
      const { x, y, width: w, depth: d } = command
      const tile = fixture.gridSize
      if (fixture.mysekaiFixtureHandleType !== 'road' || ![x, y, w, d].every(Number.isInteger) ||
          w <= 0 || d <= 0 || w % tile.width || d % tile.depth || !isInBounds(x, y, w, d, width, depth)) {
        return reject('Fill needs a road or color tile and an in-bounds rectangle of whole tiles')
      }
      for (let row = y; row < y + d; row += tile.depth) {
        for (let col = x; col < x + w; col += tile.width) {
          placements.push({ type: 'place', fixtureId: fixture.id, x: col, y: row, rotation: 0, supportId: null })
        }
      }
    } else {
      placements.push({ ...command, rotation: command.rotation ?? 0 })
    }
    for (const place of placements) {
      const result = executeSpatialCommand(document, {
        ...place, id: place.id ?? nextId(), layer: getItemLayer(fixture), isSystem: false,
      })
      if (!result.ok) return reject(result.error, result.issue)
      document = result.document
      for (const id of result.affectedIds) affected.add(id)
    }
  }
  return { ok: true, document, affectedIds: [...affected] }
}
