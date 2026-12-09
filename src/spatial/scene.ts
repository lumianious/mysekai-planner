import type {
  Fixture,
  GridSize,
  ItemLayer,
  PlacedItem,
  Rotation,
  SceneDocument,
} from '../types/editor'
import { getGroundSubtype, PINNED_FIXTURES } from '../data/fixtures'
import { getPutCostLimit } from '../data/areaLevels'
import { computeLayoutCost } from '../data/cost'

export type { SceneDocument } from '../types/editor'

export const WORLD_UNIT = 0.25

export type SpatialFidelity = 'extracted-unverified' | 'schematic'

export interface SpatialSpec {
  gridSize: GridSize
  height: number
  supportHeight: number
  underlay: boolean
  assetKey?: 'table' | 'lamp'
  fidelity: SpatialFidelity
  canRestOnGround: boolean
  canRestOnFixtureIds: readonly number[]
  canSupportFixtureIds: readonly number[]
}

export type SpatialCommand =
  | {
      type: 'place'
      fixtureId: number
      x: number
      y: number
      rotation: Rotation
      supportId?: string | null
      id?: string
      layer?: ItemLayer
      isSystem?: boolean
      overwrite?: boolean
    }
  | {
      type: 'move'
      id: string
      x: number
      y: number
      /** Omitted keeps the current destination; null explicitly selects ground. */
      supportId?: string | null
      /** Selects the highest eligible support at the new position. */
      autoSupport?: boolean
    }
  | { type: 'rotate'; id: string; direction: 'cw' | 'ccw' }
  | { type: 'remove'; id: string }

export interface SpatialValidationIssue {
  code: string
  message: string
  itemId?: string
  withId?: string
}

export interface SpatialValidationResult {
  valid: boolean
  errors: SpatialValidationIssue[]
  elevations: Record<string, number>
}

export type SpatialCommandResult =
  | {
      ok: true
      document: SceneDocument
      affectedIds: string[]
      createdId?: string
    }
  | {
      ok: false
      document: SceneDocument
      error: string
      /** Optional draft for showing a rejected move/rotation/placement preview. */
      previewDocument?: SceneDocument
      affectedIds?: string[]
    }

const BLOCK_IDS = [595, 596, 604, 612] as const
const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270]
const EPSILON = 1e-9
const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype'])

function isSafeId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !RESERVED_IDS.has(value)
}

// Measured dimensions and provisional eligibility cover the selected subset. Everything
// else uses its catalogue footprint and a schematic 0.25-unit height, with
// ground placement and no stacking. The table/lamp meshes are extracted but
// their rendered game appearance remains unverified.
const SELECTED_SPECS: Readonly<Record<number, Partial<SpatialSpec>>> = {
  7: {
    gridSize: { width: 2, depth: 2 },
    height: 0.35,
    supportHeight: 0.35,
    assetKey: 'table',
    fidelity: 'extracted-unverified',
    canRestOnGround: true,
    canRestOnFixtureIds: [],
    canSupportFixtureIds: [15],
  },
  15: {
    gridSize: { width: 1, depth: 1 },
    height: 0.30512085557,
    supportHeight: 0.30512085557,
    assetKey: 'lamp',
    fidelity: 'extracted-unverified',
    canRestOnGround: true,
    canRestOnFixtureIds: [7, ...BLOCK_IDS],
    canSupportFixtureIds: [],
  },
  111: {
    gridSize: { width: 2, depth: 2 },
    height: 0.008,
    supportHeight: 0.008,
    underlay: true,
  },
  544: {
    gridSize: { width: 2, depth: 2 },
    height: 0.008,
    supportHeight: 0.008,
    underlay: true,
  },
  560: {
    gridSize: { width: 2, depth: 2 },
    height: 0.008,
    supportHeight: 0.008,
    underlay: true,
  },
  595: {
    gridSize: { width: 1, depth: 1 },
    height: WORLD_UNIT,
    supportHeight: WORLD_UNIT,
    canRestOnGround: true,
    canRestOnFixtureIds: [...BLOCK_IDS],
    canSupportFixtureIds: [...BLOCK_IDS, 15],
  },
  596: {
    gridSize: { width: 1, depth: 1 },
    height: WORLD_UNIT,
    supportHeight: WORLD_UNIT,
    canRestOnGround: true,
    canRestOnFixtureIds: [...BLOCK_IDS],
    canSupportFixtureIds: [...BLOCK_IDS, 15],
  },
  604: {
    gridSize: { width: 1, depth: 1 },
    height: WORLD_UNIT,
    supportHeight: WORLD_UNIT,
    canRestOnGround: true,
    canRestOnFixtureIds: [...BLOCK_IDS],
    canSupportFixtureIds: [...BLOCK_IDS, 15],
  },
  612: {
    gridSize: { width: 1, depth: 1 },
    height: WORLD_UNIT,
    supportHeight: WORLD_UNIT,
    canRestOnGround: true,
    canRestOnFixtureIds: [...BLOCK_IDS],
    canSupportFixtureIds: [...BLOCK_IDS, 15],
  },
}

let fixtureResolver = new Map<number, Fixture>(PINNED_FIXTURES.map((fixture) => [fixture.id, fixture]))

export function registerSpatialFixtures(fixtures: Map<number, Fixture>): void {
  fixtureResolver = fixtures
}

export function getSpatialSpec(fixtureId: number): SpatialSpec {
  const fixture = fixtureResolver.get(fixtureId)
  const override = SELECTED_SPECS[fixtureId]
  const gridSize = override?.gridSize ?? fixture?.gridSize ?? { width: 1, depth: 1 }
  const groundSubtype = fixture ? getGroundSubtype(fixture) : null
  const inferredUnderlay = groundSubtype === 'rug' || groundSubtype === 'road' || groundSubtype === 'color-tile'
  const underlay = override?.underlay ?? inferredUnderlay
  const height = override?.height ?? (underlay ? 0.008 : WORLD_UNIT)
  return {
    gridSize: { width: gridSize.width, depth: gridSize.depth },
    height,
    supportHeight: override?.supportHeight ?? height,
    underlay,
    ...(override?.assetKey ? { assetKey: override.assetKey } : {}),
    fidelity: override?.fidelity ?? 'schematic',
    canRestOnGround: override?.canRestOnGround ?? true,
    canRestOnFixtureIds: override?.canRestOnFixtureIds ?? [],
    canSupportFixtureIds: override?.canSupportFixtureIds ?? [],
  }
}

function isRotation(value: unknown): value is Rotation {
  return ROTATIONS.includes(value as Rotation)
}

function getEffectiveSize(item: Pick<PlacedItem, 'fixtureId' | 'rotation'>): GridSize {
  const size = getSpatialSpec(item.fixtureId).gridSize
  return item.rotation === 90 || item.rotation === 270
    ? { width: size.depth, depth: size.width }
    : size
}

function footprintContains(outer: PlacedItem, inner: PlacedItem): boolean {
  const outerSize = getEffectiveSize(outer)
  const innerSize = getEffectiveSize(inner)
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + innerSize.width <= outer.x + outerSize.width &&
    inner.y + innerSize.depth <= outer.y + outerSize.depth
  )
}

function footprintsIntersect(left: PlacedItem, right: PlacedItem): boolean {
  const leftSize = getEffectiveSize(left)
  const rightSize = getEffectiveSize(right)
  return (
    left.x < right.x + rightSize.width &&
    left.x + leftSize.width > right.x &&
    left.y < right.y + rightSize.depth &&
    left.y + leftSize.depth > right.y
  )
}

function inBounds(item: PlacedItem, gridSize: GridSize): boolean {
  const size = getEffectiveSize(item)
  return (
    item.x >= 0 &&
    item.y >= 0 &&
    item.x + size.width <= gridSize.width &&
    item.y + size.depth <= gridSize.depth
  )
}

function canRestOn(item: PlacedItem, support: PlacedItem): boolean {
  const childSpec = getSpatialSpec(item.fixtureId)
  const supportSpec = getSpatialSpec(support.fixtureId)
  return (
    !childSpec.underlay &&
    !supportSpec.underlay &&
    childSpec.canRestOnFixtureIds.includes(support.fixtureId) &&
    supportSpec.canSupportFixtureIds.includes(item.fixtureId) &&
    footprintContains(support, item)
  )
}

function asRecord(items: Record<string, PlacedItem>): Map<string, PlacedItem> {
  const byId = new Map<string, PlacedItem>()
  for (const item of Object.values(items)) {
    if (typeof item?.id === 'string' && item.id.length > 0) byId.set(item.id, item)
  }
  return byId
}

export function deriveElevations(
  items: Record<string, PlacedItem>,
): Record<string, number> {
  const byId = asRecord(items)
  const elevations: Record<string, number> = {}
  const visiting = new Set<string>()

  const visit = (id: string): number => {
    if (!isSafeId(id)) throw new Error(`Invalid placed item id ${id}`)
    if (Object.hasOwn(elevations, id)) return elevations[id]
    if (visiting.has(id)) throw new Error(`Support graph contains a cycle at ${id}`)
    const item = byId.get(id)
    if (!item) throw new Error(`Unknown placed item ${id}`)
    visiting.add(id)
    let elevation = 0
    if (item.supportId != null) {
      const support = byId.get(item.supportId)
      if (!support) throw new Error(`Missing support ${item.supportId} for ${id}`)
      elevation = visit(support.id) + getSpatialSpec(support.fixtureId).supportHeight
    }
    visiting.delete(id)
    elevations[id] = elevation
    return elevation
  }

  for (const id of byId.keys()) visit(id)
  return elevations
}

function edgeKey(x: number, y: number, orientation: 'h' | 'v'): string {
  return `${x},${y},${orientation}`
}

function footprintEdgeKeys(item: PlacedItem): string[] {
  const size = getEffectiveSize(item)
  const keys: string[] = []
  for (let x = item.x; x < item.x + size.width; x += 1) {
    for (let y = item.y; y <= item.y + size.depth; y += 1) {
      keys.push(edgeKey(x, y, 'h'))
    }
  }
  for (let x = item.x; x <= item.x + size.width; x += 1) {
    for (let y = item.y; y < item.y + size.depth; y += 1) {
      keys.push(edgeKey(x, y, 'v'))
    }
  }
  return keys
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

export function validateSpatialScene(document: SceneDocument): SpatialValidationResult {
  const errors: SpatialValidationIssue[] = []
  const issue = (code: string, message: string, itemId?: string, withId?: string) => {
    errors.push({ code, message, ...(itemId ? { itemId } : {}), ...(withId ? { withId } : {}) })
  }

  const gridSize = document?.gridSize ?? { width: 0, depth: 0 }
  const placedItems = document?.placedItems && typeof document.placedItems === 'object' ? document.placedItems : {}
  const placedEdges = document?.placedEdges && typeof document.placedEdges === 'object' ? document.placedEdges : {}
  if (!isPositiveInteger(gridSize?.width) || !isPositiveInteger(gridSize?.depth)) {
    issue('invalid-grid', 'Grid dimensions must be positive integers')
  }
  if (!isPositiveInteger(document.areaLevel) || document.areaLevel > 5) {
    issue('invalid-area', 'Area level must be an integer from 1 to 5')
  }

  const byId = new Map<string, PlacedItem>()
  for (const [key, item] of Object.entries(placedItems)) {
    if (!item || typeof item !== 'object') {
      issue('invalid-item', `Placed item ${key} is malformed`, key)
      continue
    }
    if (!isSafeId(item.id)) {
      issue('invalid-id', `Placed item ${key} has an invalid id`, key)
      continue
    }
    if (item.id !== key) issue('id-key-mismatch', `Placed item key does not match id ${item.id}`, item.id)
    if (byId.has(item.id)) issue('duplicate-id', `Duplicate placed item id ${item.id}`, item.id)
    byId.set(item.id, item)
    if (!isPositiveInteger(item.fixtureId)) issue('invalid-fixture', `Item ${item.id} has an invalid fixture id`, item.id)
    if (!isNonnegativeInteger(item.x) || !isNonnegativeInteger(item.y)) {
      issue('invalid-position', `Item ${item.id} coordinates must be nonnegative integers`, item.id)
    }
    if (!isRotation(item.rotation)) issue('invalid-rotation', `Item ${item.id} has an invalid rotation`, item.id)
    if (item.layer !== 'ground' && item.layer !== 'furniture') issue('invalid-layer', `Item ${item.id} has an invalid layer`, item.id)
    if (typeof item.isSystem !== 'boolean') issue('invalid-system-flag', `Item ${item.id} has an invalid system flag`, item.id)
    if (item.supportId !== undefined && item.supportId !== null && !isSafeId(item.supportId)) {
      issue('invalid-support-id', `Item ${item.id} has an invalid support id`, item.id)
    }

    const spec = getSpatialSpec(item.fixtureId)
    if (!isPositiveInteger(spec.gridSize.width) || !isPositiveInteger(spec.gridSize.depth)) {
      issue('invalid-footprint', `Fixture ${item.fixtureId} has an invalid footprint`, item.id)
    }
    if (!Number.isFinite(spec.height) || spec.height <= 0 || !Number.isFinite(spec.supportHeight) || spec.supportHeight < 0 || spec.supportHeight > spec.height) {
      issue('invalid-height', `Fixture ${item.fixtureId} has invalid height data`, item.id)
    }
    if (spec.underlay && item.supportId != null) {
      issue('underlay-support', `Underlay ${item.id} cannot be placed on a support`, item.id)
    }
    if (item.supportId == null && !spec.canRestOnGround) {
      issue('unsupported', `Item ${item.id} cannot be placed on the ground`, item.id)
    }
    if (
      isRotation(item.rotation) &&
      isNonnegativeInteger(item.x) &&
      isNonnegativeInteger(item.y) &&
      isPositiveInteger(spec.gridSize.width) &&
      isPositiveInteger(spec.gridSize.depth) &&
      !inBounds(item, gridSize)
    ) {
      issue('out-of-bounds', `Item ${item.id} is outside the grid`, item.id)
    }
  }

  let elevations: Record<string, number> = {}
  try {
    elevations = deriveElevations(placedItems)
  } catch (error) {
    issue('invalid-support-graph', error instanceof Error ? error.message : 'Invalid support graph')
  }

  for (const item of byId.values()) {
    if (item.supportId == null) continue
    const support = byId.get(item.supportId)
    if (!support) {
      issue('missing-support', `Item ${item.id} references missing support ${item.supportId}`, item.id)
      continue
    }
    if (item.id === support.id) {
      issue('support-cycle', `Item ${item.id} cannot support itself`, item.id)
      continue
    }
    if (!canRestOn(item, support)) {
      issue('unsupported-relation', `Fixture ${item.fixtureId} cannot rest on fixture ${support.fixtureId} there`, item.id, support.id)
    }
  }

  const edgeKeys = new Set<string>()
  for (const [key, edge] of Object.entries(placedEdges)) {
    if (!edge || typeof edge !== 'object') {
      issue('invalid-edge', `Placed edge ${key} is malformed`, key)
      continue
    }
    if (!isSafeId(edge.id) || edge.id !== key) {
      issue('invalid-edge-id', `Placed edge ${key} has an invalid id`, key)
    }
    if (byId.has(edge.id)) issue('duplicate-id', `An item and edge share id ${edge.id}`, key)
    if (!isPositiveInteger(edge.fixtureId)) issue('invalid-edge-fixture', `Edge ${key} has an invalid fixture id`, key)
    if (!isNonnegativeInteger(edge.x) || !isNonnegativeInteger(edge.y) || (edge.orientation !== 'h' && edge.orientation !== 'v')) {
      issue('invalid-edge-position', `Edge ${key} has invalid coordinates or orientation`, key)
      continue
    }
    const inEdgeBounds = edge.orientation === 'h'
      ? edge.x < gridSize.width && edge.y <= gridSize.depth
      : edge.x <= gridSize.width && edge.y < gridSize.depth
    if (!inEdgeBounds) issue('edge-out-of-bounds', `Edge ${key} is outside the grid`, key)
    const keyForEdge = edgeKey(edge.x, edge.y, edge.orientation)
    if (edgeKeys.has(keyForEdge)) issue('duplicate-edge', `Multiple edges occupy ${keyForEdge}`, key)
    edgeKeys.add(keyForEdge)
  }

  // Index each footprint cell once; pair checks scale with actual occupied
  // overlap rather than comparing every object against every other object.
  const occupantsByCell = new Map<string, string[]>()
  const checkedPairs = new Set<string>()
  for (const item of byId.values()) {
    if (!isRotation(item.rotation) || !isNonnegativeInteger(item.x) || !isNonnegativeInteger(item.y)) continue
    const spec = getSpatialSpec(item.fixtureId)
    if (!isPositiveInteger(spec.gridSize.width) || !isPositiveInteger(spec.gridSize.depth) || !inBounds(item, gridSize)) continue
    const size = getEffectiveSize(item)
    for (let x = item.x; x < item.x + size.width; x += 1) {
      for (let y = item.y; y < item.y + size.depth; y += 1) {
        const cell = `${x},${y}`
        const occupants = occupantsByCell.get(cell) ?? []
        for (const otherId of occupants) {
          const pair = [item.id, otherId].sort().join('\u0000')
          if (checkedPairs.has(pair)) continue
          checkedPairs.add(pair)
          const other = byId.get(otherId)
          if (!other) continue
          const otherSpec = getSpatialSpec(other.fixtureId)
          if (spec.underlay && otherSpec.underlay) {
            issue('underlay-overlap', `Underlays ${item.id} and ${other.id} overlap`, item.id, other.id)
            continue
          }
          if (spec.underlay || otherSpec.underlay) continue
          const itemBottom = elevations[item.id] ?? 0
          const otherBottom = elevations[other.id] ?? 0
          const verticalOverlap =
            itemBottom < otherBottom + otherSpec.height - EPSILON &&
            otherBottom < itemBottom + spec.height - EPSILON
          if (verticalOverlap) issue('volume-overlap', `Items ${item.id} and ${other.id} occupy the same space`, item.id, other.id)
        }
        occupants.push(item.id)
        occupantsByCell.set(cell, occupants)
      }
    }
  }

  const edgesAtGround = new Set(edgeKeys)
  for (const item of byId.values()) {
    const spec = getSpatialSpec(item.fixtureId)
    if (spec.underlay || (elevations[item.id] ?? 0) > EPSILON || !inBounds(item, gridSize)) continue
    const collision = footprintEdgeKeys(item).find((key) => edgesAtGround.has(key))
    if (collision) issue('edge-collision', `Item ${item.id} intersects placed edge ${collision}`, item.id)
  }

  return { valid: errors.length === 0, errors, elevations }
}

export function getSubtreeIds(items: Record<string, PlacedItem>, rootId: string): Set<string> {
  const children = new Map<string, string[]>()
  for (const item of Object.values(items)) {
    if (item.supportId == null) continue
    const list = children.get(item.supportId) ?? []
    list.push(item.id)
    children.set(item.supportId, list)
  }
  const result = new Set<string>()
  const pending = [rootId]
  while (pending.length > 0) {
    const id = pending.pop()!
    if (result.has(id)) continue
    result.add(id)
    pending.push(...(children.get(id) ?? []))
  }
  return result
}

function findSystemAncestor(items: Record<string, PlacedItem>, itemId: string): PlacedItem | undefined {
  const visited = new Set<string>()
  let item: PlacedItem | undefined = items[itemId]
  while (item && !visited.has(item.id)) {
    if (item.isSystem) return item
    visited.add(item.id)
    item = item.supportId == null ? undefined : items[item.supportId]
  }
  return undefined
}

function rotate(rotation: Rotation, direction: 'cw' | 'ccw'): Rotation {
  const index = ROTATIONS.indexOf(rotation)
  return ROTATIONS[(index + (direction === 'cw' ? 1 : 3)) % ROTATIONS.length]
}

function chooseSupport(
  document: SceneDocument,
  candidate: PlacedItem,
  excludedIds: ReadonlySet<string> = new Set(),
): string | null {
  const elevationById = deriveElevations(document.placedItems)
  const eligible = listEligibleSupports(document, candidate, excludedIds)
    .sort((left, right) => {
      const leftTop = elevationById[left.id] + getSpatialSpec(left.fixtureId).supportHeight
      const rightTop = elevationById[right.id] + getSpatialSpec(right.fixtureId).supportHeight
      return rightTop - leftTop || left.id.localeCompare(right.id)
    })
  return eligible[0]?.id ?? null
}

/** Returns every item that can support the candidate at its current footprint. */
export function listEligibleSupports(
  document: SceneDocument,
  candidate: PlacedItem,
  excludedIds: ReadonlySet<string> = new Set(),
): PlacedItem[] {
  const excluded = new Set(excludedIds)
  if (Object.hasOwn(document.placedItems, candidate.id)) {
    for (const id of getSubtreeIds(document.placedItems, candidate.id)) excluded.add(id)
  }
  return Object.values(document.placedItems).filter(
    (support) => !excluded.has(support.id) && canRestOn(candidate, support),
  )
}

function failed(
  document: SceneDocument,
  error: string,
  previewDocument?: SceneDocument,
  affectedIds?: string[],
): SpatialCommandResult {
  return {
    ok: false,
    document,
    error,
    ...(previewDocument ? { previewDocument } : {}),
    ...(affectedIds ? { affectedIds } : {}),
  }
}

function capacityError(document: SceneDocument): string | null {
  const cost = computeLayoutCost(
    Object.values(document.placedItems),
    fixtureResolver,
    Object.values(document.placedEdges),
  )
  const limit = getPutCostLimit(document.areaLevel)
  return cost > limit
    ? `Placement capacity exceeded (${cost.toLocaleString()} / ${limit.toLocaleString()}).`
    : null
}

export function validateSceneDocument(
  document: SceneDocument,
  previous?: SceneDocument,
): { valid: true } | { valid: false; error: string } {
  const spatial = validateSpatialScene(document)
  if (!spatial.valid) {
    return { valid: false, error: spatial.errors[0]?.message ?? 'Invalid spatial scene' }
  }
  const capacity = capacityError(document)
  if (!capacity || isStrictSubtraction(document, previous)) return { valid: true }
  return { valid: false, error: capacity }
}

/**
 * Legacy saved scenes may exceed a later capacity limit. Permit an over-limit
 * result only when the operation removes records without changing any survivors.
 */
function isStrictSubtraction(document: SceneDocument, previous?: SceneDocument): boolean {
  if (!previous || document.areaLevel !== previous.areaLevel ||
      document.gridSize.width !== previous.gridSize.width ||
      document.gridSize.depth !== previous.gridSize.depth) return false

  const containsOnlyOriginalItems = Object.entries(document.placedItems).every(
    ([id, item]) => Object.hasOwn(previous.placedItems, id) && previous.placedItems[id] === item,
  )
  if (!containsOnlyOriginalItems) return false

  const containsOnlyOriginalEdges = Object.entries(document.placedEdges).every(
    ([id, edge]) => Object.hasOwn(previous.placedEdges, id) && previous.placedEdges[id] === edge,
  )
  if (!containsOnlyOriginalEdges) return false

  return Object.keys(document.placedItems).length < Object.keys(previous.placedItems).length ||
    Object.keys(document.placedEdges).length < Object.keys(previous.placedEdges).length
}

function commit(
  original: SceneDocument,
  next: SceneDocument,
  affectedIds: string[],
  createdId?: string,
): SpatialCommandResult {
  const result = validateSceneDocument(next, original)
  if (!result.valid) return failed(original, result.error, next, affectedIds)
  return { ok: true, document: next, affectedIds, ...(createdId ? { createdId } : {}) }
}

export function executeSpatialCommand(
  document: SceneDocument,
  command: SpatialCommand,
): SpatialCommandResult {
  if (command.type === 'place') {
    const id = command.id ?? crypto.randomUUID()
    if (!isSafeId(id)) return failed(document, 'A placed item needs a valid id')
    if (Object.hasOwn(document.placedItems, id)) return failed(document, `Placed item ${id} already exists`)
    const item: PlacedItem = {
      id,
      fixtureId: command.fixtureId,
      x: command.x,
      y: command.y,
      rotation: command.rotation,
      layer: command.layer ?? (getSpatialSpec(command.fixtureId).underlay ? 'ground' : 'furniture'),
      isSystem: command.isSystem ?? false,
      supportId: command.supportId,
    }
    let baseDocument = document
    const replacedIds = new Set<string>()
    try {
      if (command.supportId === undefined) item.supportId = chooseSupport(document, item)

      if (command.overwrite) {
        const elevations = deriveElevations(document.placedItems)
        const candidateElevation = item.supportId == null
          ? 0
          : (elevations[item.supportId] ?? 0) + getSpatialSpec(document.placedItems[item.supportId]?.fixtureId ?? 0).supportHeight
        const candidateSpec = getSpatialSpec(item.fixtureId)
        const conflicts = Object.values(document.placedItems).filter((existing) => {
          if (existing.layer !== item.layer || !footprintsIntersect(existing, item)) return false
          const existingSpec = getSpatialSpec(existing.fixtureId)
          if (candidateSpec.underlay && existingSpec.underlay) return true
          if (candidateSpec.underlay || existingSpec.underlay) return false
          const existingBottom = elevations[existing.id] ?? 0
          return (
            candidateElevation < existingBottom + existingSpec.height - EPSILON &&
            existingBottom < candidateElevation + candidateSpec.height - EPSILON
          )
        })
        for (const conflict of conflicts) {
          for (const id of getSubtreeIds(document.placedItems, conflict.id)) replacedIds.add(id)
        }
        const systemItem = [...replacedIds].map((existingId) => document.placedItems[existingId]).find((existing) => existing?.isSystem)
        if (systemItem) return failed(document, `System item ${systemItem.id} cannot be replaced`)
        if (replacedIds.size > 0) {
          const placedItems = { ...document.placedItems }
          for (const existingId of replacedIds) delete placedItems[existingId]
          baseDocument = { ...document, placedItems }
          if (command.supportId === undefined) item.supportId = chooseSupport(baseDocument, item)
        }
      }
    } catch (error) {
      return failed(document, error instanceof Error ? error.message : 'Could not resolve placement support')
    }
    const next: SceneDocument = {
      ...baseDocument,
      placedItems: { ...baseDocument.placedItems, [id]: item },
    }
    return commit(document, next, [...replacedIds, id], id)
  }

  const root = Object.hasOwn(document.placedItems, command.id) ? document.placedItems[command.id] : undefined
  if (!root) return failed(document, `Placed item ${command.id} does not exist`)

  if (command.type === 'remove') {
    const ids = getSubtreeIds(document.placedItems, root.id)
    const systemItem = [...ids].map((id) => document.placedItems[id]).find((item) => item?.isSystem)
    if (systemItem) return failed(document, `System item ${systemItem.id} cannot be deleted`)
    const placedItems = { ...document.placedItems }
    for (const id of ids) delete placedItems[id]
    return commit(document, { ...document, placedItems }, [...ids])
  }

  const ids = getSubtreeIds(document.placedItems, root.id)
  const systemItem = [...ids].map((id) => document.placedItems[id]).find((item) => item?.isSystem)
  const systemAncestor = findSystemAncestor(document.placedItems, root.id)
  if (systemItem || systemAncestor) {
    const protectedItem = systemItem ?? systemAncestor!
    return failed(document, `System item ${protectedItem.id} cannot be moved or rotated`)
  }
  const placedItems = { ...document.placedItems }
  if (command.type === 'move') {
    if (!isNonnegativeInteger(command.x) || !isNonnegativeInteger(command.y)) {
      return failed(document, 'Item coordinates must be nonnegative integers')
    }
    const dx = command.x - root.x
    const dy = command.y - root.y
    for (const id of ids) {
      const item = document.placedItems[id]
      placedItems[id] = { ...item, x: item.x + dx, y: item.y + dy }
    }
    const movedRoot = placedItems[root.id]
    if (command.autoSupport) {
      movedRoot.supportId = chooseSupport(document, movedRoot, ids)
    } else if (command.supportId !== undefined) {
      movedRoot.supportId = command.supportId
    }
  } else {
    const rootSize = getEffectiveSize(root)
    const sign = command.direction === 'cw' ? 1 : -1
    for (const id of ids) {
      const item = document.placedItems[id]
      const itemSize = getEffectiveSize(item)
      const relativeX = item.x - root.x
      const relativeY = item.y - root.y
      const nextItem = { ...item }
      if (sign > 0) {
        nextItem.x = root.x + rootSize.depth - relativeY - itemSize.depth
        nextItem.y = root.y + relativeX
      } else {
        nextItem.x = root.x + relativeY
        nextItem.y = root.y + rootSize.width - relativeX - itemSize.width
      }
      nextItem.rotation = rotate(item.rotation, command.direction)
      placedItems[id] = nextItem
    }
    const rotatedRoot = placedItems[root.id]
    // Rotation carries the selected destination with the root. Invalid support
    // geometry is rejected by validation instead of silently reparenting it.
    rotatedRoot.supportId = root.supportId
  }

  const next: SceneDocument = { ...document, placedItems }
  return commit(document, next, [...ids])
}
