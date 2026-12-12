import type {
  AreaLevel,
  Fixture,
  GridSize,
  ItemLayer,
  PlacedItem,
  Rotation,
  SceneDocument,
} from '../types/editor'
import { DEFAULT_HOUSE_FIXTURE_ID, getGroundSubtype, getSystemRole, getSystemRoleByFixtureId, PINNED_FIXTURES } from '../data/fixtures'
import { getGateStyleFixture } from '../data/gateStyles'
import { getGridSize, getPutCostLimit } from '../data/areaLevels'
import { computeLayoutCost } from '../data/cost'
import { getFixtureSpatialMetadata } from './fixtureSpatialMetadata'

export type { SceneDocument } from '../types/editor'

export const WORLD_UNIT = 0.25

export interface SpatialSpec {
  gridSize: GridSize
  /** Authored occupied height in integer site-grid cells. */
  gridHeight: number
  height: number
  supportHeight: number
  underlay: boolean
  metadataAvailable: boolean
  supportCells: readonly (readonly [number, number])[]
  putType: 'none' | 'put_base' | 'put_either' | 'put_target'
  siteType: 'any' | 'home' | 'room'
  fixtureType: string
  canRestOnGround: boolean
  canRestOnFixture: boolean
  canSupport: boolean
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
  | { type: 'swapFixture'; id: string; fixtureId: number }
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
      issue?: SpatialValidationIssue
      /** Optional draft for showing a rejected move/rotation/placement preview. */
      previewDocument?: SceneDocument
      affectedIds?: string[]
    }

const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270]
const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype'])

function isSafeId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !RESERVED_IDS.has(value)
}

function isEligibleOutdoorFence(fixtureId: number): boolean {
  const fixture = fixtureResolver.get(fixtureId)
  const metadata = getFixtureSpatialMetadata(fixtureId)
  if (!fixture && !metadata) return false
  const handleType = metadata?.mysekaiFixtureHandleType ?? fixture?.mysekaiFixtureHandleType
  const siteType = metadata?.mysekaiSettableSiteType ?? fixture?.mysekaiSettableSiteType
  const fixtureType = metadata?.mysekaiFixtureType ?? fixture?.mysekaiFixtureType
  return handleType === 'fence' && siteType !== 'room' && fixtureType === 'normal'
}

let fixtureResolver = new Map<number, Fixture>(PINNED_FIXTURES.map((fixture) => [fixture.id, fixture]))

export function registerSpatialFixtures(fixtures: Map<number, Fixture>): void {
  fixtureResolver = fixtures
}

export function getSpatialSpec(fixtureId: number): SpatialSpec {
  const fixture = fixtureResolver.get(fixtureId) ?? getGateStyleFixture(fixtureId)
  const metadata = getFixtureSpatialMetadata(fixtureId)
  const gridSize = metadata
    ? { width: metadata.gridSize.width, depth: metadata.gridSize.depth }
    : fixture?.gridSize ?? { width: 1, depth: 1 }
  const gridHeight = metadata?.gridSize.height ?? 0
  const groundSubtype = fixture ? getGroundSubtype(fixture) : null
  const layoutType = metadata?.mysekaiSettableLayoutType ?? fixture?.mysekaiSettableLayoutType
  const underlay = layoutType === 'rug' || layoutType === 'road' ||
    (metadata?.mysekaiFixtureHandleType === 'road' && layoutType === 'floor_appearance') ||
    groundSubtype === 'rug' || groundSubtype === 'road' || groundSubtype === 'color-tile'
  const height = Math.max(gridHeight, 1) * WORLD_UNIT
  const authoredSupportHeight = metadata?.supportStatus === 'authenticated'
    ? metadata.stackHeightFloat32
    : 0
  const putType = metadata?.mysekaiFixturePutType ?? 'none'
  const supportCells: Array<readonly [number, number]> = []
  if (
    metadata?.supportStatus === 'authenticated' &&
    (putType === 'put_base' || putType === 'put_either') &&
    !underlay
  ) {
    const maskRows = typeof metadata.stackEnables[0] === 'boolean'
      ? [metadata.stackEnables as unknown as boolean[]]
      : metadata.stackEnables as boolean[][]
    const rowCount = maskRows.length
    const columnCount = maskRows.reduce((width, row) => Math.max(width, row.length), 0)
    const maskCenterX = Math.floor((columnCount - 1) / 2)
    const maskCenterZ = Math.floor((rowCount - 1) / 2)
    const footprintCenterX = Math.floor((metadata.gridSize.width - 1) / 2)
    const footprintCenterZ = Math.floor((metadata.gridSize.depth - 1) / 2)
    for (let row = 0; row < rowCount; row += 1) {
      for (let column = 0; column < (maskRows[row]?.length ?? 0); column += 1) {
        if (maskRows[row]?.[column] !== true) continue
        supportCells.push([
          footprintCenterX + column - maskCenterX,
          footprintCenterZ + row - maskCenterZ,
        ])
      }
    }
  }
  return {
    gridSize: { width: gridSize.width, depth: gridSize.depth },
    gridHeight,
    height,
    supportHeight: authoredSupportHeight > 0 ? authoredSupportHeight : height,
    underlay,
    metadataAvailable: metadata !== undefined,
    supportCells,
    putType,
    siteType: metadata?.mysekaiSettableSiteType ?? fixture?.mysekaiSettableSiteType ?? 'room',
    fixtureType: metadata?.mysekaiFixtureType ?? fixture?.mysekaiFixtureType ?? 'normal',
    canRestOnGround: metadata !== undefined && metadata.mysekaiSettableSiteType !== 'room' &&
      gridSize.width > 0 && gridSize.depth > 0 && gridHeight > 0,
    canRestOnFixture: putType === 'put_target' || putType === 'put_either',
    canSupport: supportCells.length > 0,
  }
}

export function getPlacementRuleLabel(fixtureId: number): string {
  const spec = getSpatialSpec(fixtureId)
  if (!spec.metadataAvailable) return '空间规则数据未加载'
  if (spec.siteType === 'room') return '仅适用于室内'
  if (!spec.canRestOnGround) return '无户外格子占地数据'
  if (spec.underlay) return '地面铺设 · 不参与叠放'
  if (spec.putType === 'put_either') return spec.canSupport ? '可承托 · 可叠放' : '可叠放 · 无有效承托格'
  if (spec.putType === 'put_base') return spec.canSupport ? '可承托 · 不可叠放' : '不可叠放 · 无有效承托格'
  if (spec.putType === 'put_target') return '可叠放 · 不承托'
  return '仅地面放置'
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

/** Move the existing house and gate anchors with the grid, preserving their IDs and styles. */
export function repositionSystemAnchors(
  placedItems: Record<string, PlacedItem>,
  gridSize: GridSize,
): Record<string, PlacedItem> {
  const next = { ...placedItems }
  for (const role of ['gate', 'house'] as const) {
    const root = Object.values(placedItems).find(
      (item) => item.isSystem && getSystemRoleByFixtureId(item.fixtureId) === role,
    )
    if (!root) continue
    const { width: w, depth: d } = getEffectiveSize(root)
    const targetX = Math.max(0, Math.floor((gridSize.width - w) / 2))
    const targetY =
      role === 'gate'
        ? Math.max(0, gridSize.depth - d)
        : Math.max(0, Math.floor((gridSize.depth - d) / 2) - 4)
    const dx = targetX - root.x
    const dy = targetY - root.y
    if (dx === 0 && dy === 0) continue
    for (const id of getSubtreeIds(placedItems, root.id)) {
      const item = placedItems[id]
      if (item) next[id] = { ...item, x: item.x + dx, y: item.y + dy }
    }
  }
  return next
}

/** New editor designs use UUIDs. Reproducible plans can supply their own anchor IDs. */
export function createInitialScene(
  areaLevel: AreaLevel,
  gateId: string = crypto.randomUUID(),
  houseId: string = crypto.randomUUID(),
): SceneDocument {
  const gridSize = getGridSize(areaLevel)
  const anchor = (id: string, fixtureId: number): PlacedItem => ({
    id, fixtureId, x: 0, y: 0, rotation: 0, layer: 'furniture', isSystem: true, supportId: null,
  })
  const placedItems = repositionSystemAnchors({
    [gateId]: anchor(gateId, 900002),
    [houseId]: anchor(houseId, DEFAULT_HOUSE_FIXTURE_ID),
  }, gridSize)
  return { areaLevel, gridSize, placedItems, placedEdges: {} }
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

function canRestOnFixture(item: PlacedItem): boolean {
  const spec = getSpatialSpec(item.fixtureId)
  return !spec.underlay && spec.canRestOnFixture
}

function getEnabledSupportCells(item: PlacedItem): Set<string> {
  const spec = getSpatialSpec(item.fixtureId)
  const result = new Set<string>()
  if (!spec.canSupport) return result
  for (const [localX, localY] of spec.supportCells) {
    let x = localX
    let y = localY
    switch (item.rotation) {
      case 0: break
      case 90: [x, y] = [spec.gridSize.depth - 1 - localY, localX]; break
      case 180: [x, y] = [spec.gridSize.width - 1 - localX, spec.gridSize.depth - 1 - localY]; break
      case 270: [x, y] = [localY, spec.gridSize.width - 1 - localX]; break
    }
    result.add(`${item.x + x},${item.y + y}`)
  }
  return result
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

/** Returns each item's integer bottom grid level; rendering offsets are separate. */
export function deriveGridBottomLevels(
  items: Record<string, PlacedItem>,
): Record<string, number> {
  const byId = asRecord(items)
  const levels: Record<string, number> = {}
  const visiting = new Set<string>()

  const visit = (id: string): number => {
    if (!isSafeId(id)) throw new Error(`Invalid placed item id ${id}`)
    if (Object.hasOwn(levels, id)) return levels[id]
    if (visiting.has(id)) throw new Error(`Support graph contains a cycle at ${id}`)
    const item = byId.get(id)
    if (!item) throw new Error(`Unknown placed item ${id}`)
    visiting.add(id)
    const bottom = item.supportId == null
      ? 0
      : visit(item.supportId) + getSpatialSpec(byId.get(item.supportId)?.fixtureId ?? 0).gridHeight
    visiting.delete(id)
    levels[id] = bottom
    return bottom
  }

  for (const id of byId.keys()) visit(id)
  return levels
}

interface SupportOccupant {
  item: PlacedItem
  topLevel: number
}

function buildSupportIndex(
  items: Record<string, PlacedItem>,
  bottomLevels: Record<string, number>,
  excludedIds: ReadonlySet<string> = new Set(),
): Map<string, SupportOccupant[]> {
  const index = new Map<string, SupportOccupant[]>()
  for (const item of Object.values(items)) {
    if (excludedIds.has(item.id)) continue
    const spec = getSpatialSpec(item.fixtureId)
    if (!spec.canSupport || spec.underlay || !isRotation(item.rotation)) continue
    const topLevel = (bottomLevels[item.id] ?? 0) + spec.gridHeight - 1
    for (const cell of getEnabledSupportCells(item)) {
      const entries = index.get(cell) ?? []
      entries.push({ item, topLevel })
      index.set(cell, entries)
    }
  }
  return index
}

function candidateBottomLevel(
  supportId: string,
  items: Record<string, PlacedItem>,
  bottomLevels: Record<string, number>,
): number | null {
  const support = items[supportId]
  const spec = support ? getSpatialSpec(support.fixtureId) : undefined
  if (!support || !spec?.canSupport || spec.underlay) return null
  return (bottomLevels[support.id] ?? 0) + spec.gridHeight
}

function isFullySupportedAt(
  candidate: PlacedItem,
  bottomLevel: number,
  supportId: string,
  supportIndex: Map<string, SupportOccupant[]>,
): boolean {
  const size = getEffectiveSize(candidate)
  let anchorSupportsAtLeastOneCell = false
  for (let x = candidate.x; x < candidate.x + size.width; x += 1) {
    for (let y = candidate.y; y < candidate.y + size.depth; y += 1) {
      const occupants = supportIndex.get(`${x},${y}`) ?? []
      const matching = occupants.filter((entry) => entry.topLevel === bottomLevel - 1)
      if (matching.length === 0) return false
      if (matching.some((entry) => entry.item.id === supportId)) anchorSupportsAtLeastOneCell = true
    }
  }
  return anchorSupportsAtLeastOneCell
}

function getPhysicalSupportIdsAt(
  candidate: PlacedItem,
  bottomLevel: number,
  supportIndex: Map<string, SupportOccupant[]>,
): Set<string> {
  const size = getEffectiveSize(candidate)
  const supportIds = new Set<string>()
  for (let x = candidate.x; x < candidate.x + size.width; x += 1) {
    for (let y = candidate.y; y < candidate.y + size.depth; y += 1) {
      for (const entry of supportIndex.get(`${x},${y}`) ?? []) {
        if (entry.topLevel === bottomLevel - 1) supportIds.add(entry.item.id)
      }
    }
  }
  return supportIds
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
  const houses: PlacedItem[] = []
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
    if (!spec.metadataAvailable) {
      issue('missing-fixture-metadata', `Fixture ${item.fixtureId} has no pinned spatial metadata`, item.id)
    }
    if (!isPositiveInteger(spec.gridSize.width) || !isPositiveInteger(spec.gridSize.depth)) {
      issue('invalid-footprint', `Fixture ${item.fixtureId} has an invalid footprint`, item.id)
    }
    if (!isPositiveInteger(spec.gridHeight)) {
      issue('invalid-grid-height', `Fixture ${item.fixtureId} has an invalid vertical grid size`, item.id)
    }
    if (!Number.isFinite(spec.height) || spec.height <= 0 || !Number.isFinite(spec.supportHeight) || spec.supportHeight < 0 || spec.supportHeight > spec.height) {
      issue('invalid-height', `Fixture ${item.fixtureId} has invalid height data`, item.id)
    }
    if (spec.siteType === 'room' && !item.isSystem) {
      issue('indoor-only', `Fixture ${item.fixtureId} is not available on the outdoor site`, item.id)
    }
    const fixtureIsSystem = spec.fixtureType === 'system' || spec.fixtureType === 'gate'
    if (fixtureIsSystem !== item.isSystem) {
      issue('invalid-system-flag', `Fixture ${item.fixtureId} must keep its system placement status`, item.id)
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
      isPositiveInteger(spec.gridSize.depth)
    ) {
      if (!inBounds(item, gridSize)) issue('out-of-bounds', `Item ${item.id} is outside the grid`, item.id)
      else if (item.isSystem && getSystemRoleByFixtureId(item.fixtureId) === 'house') houses.push(item)
    }
  }

  let elevations: Record<string, number> = {}
  let bottomLevels: Record<string, number> = {}
  try {
    elevations = deriveElevations(placedItems)
    bottomLevels = deriveGridBottomLevels(placedItems)
  } catch (error) {
    issue('invalid-support-graph', error instanceof Error ? error.message : 'Invalid support graph')
  }

  const supportIndex = buildSupportIndex(placedItems, bottomLevels)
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
    const itemSpec = getSpatialSpec(item.fixtureId)
    const supportBottom = candidateBottomLevel(support.id, placedItems, bottomLevels)
    if (!canRestOnFixture(item)) {
      issue('not-a-put-target', `Fixture ${item.fixtureId} is not eligible for elevated placement`, item.id, support.id)
      continue
    }
    if (supportBottom === null) {
      issue('not-a-put-base', `Fixture ${support.fixtureId} has no eligible support surface`, item.id, support.id)
      continue
    }
    if (supportBottom + itemSpec.gridHeight > 15) {
      issue('site-height-limit', `Item ${item.id} exceeds the outdoor site's 15-cell height limit`, item.id, support.id)
    }
    if (!isFullySupportedAt(item, supportBottom, support.id, supportIndex)) {
      issue('unsupported-relation', `Fixture ${item.fixtureId} is not supported under every occupied cell by eligible support masks`, item.id, support.id)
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
    if (!isPositiveInteger(edge.fixtureId) || !isEligibleOutdoorFence(edge.fixtureId)) {
      issue('invalid-edge-fixture', `Edge ${key} does not reference a known outdoor fence fixture`, key)
    }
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

  // The native grid occupies integer levels from the item's bottom through its
  // authored height. Underlays can share the floor with furniture and gates,
  // but must stay clear of houses and other underlays.
  const occupantsByCell = new Map<string, string[]>()
  const underlaysByCell = new Map<string, string>()
  const checkedPairs = new Set<string>()
  for (const item of byId.values()) {
    if (!isRotation(item.rotation) || !isNonnegativeInteger(item.x) || !isNonnegativeInteger(item.y)) continue
    const spec = getSpatialSpec(item.fixtureId)
    if (!isPositiveInteger(spec.gridSize.width) || !isPositiveInteger(spec.gridSize.depth) ||
        !isPositiveInteger(spec.gridHeight) || !inBounds(item, gridSize)) continue
    const size = getEffectiveSize(item)
    if (spec.underlay) {
      for (const house of houses) {
        if (footprintsIntersect(house, item)) {
          issue('house-underlay-overlap', `House ${house.id} overlaps underlay ${item.id}`, house.id, item.id)
        }
      }
    }
    for (let x = item.x; x < item.x + size.width; x += 1) {
      for (let y = item.y; y < item.y + size.depth; y += 1) {
        const cell = `${x},${y}`
        if (spec.underlay) {
          const otherId = underlaysByCell.get(cell)
          if (otherId) {
            const pair = [item.id, otherId].sort().join('\u0000')
            if (!checkedPairs.has(pair)) {
              checkedPairs.add(pair)
              issue('underlay-overlap', `Underlays ${item.id} and ${otherId} overlap`, item.id, otherId)
            }
          }
          underlaysByCell.set(cell, item.id)
          continue
        }
        for (let level = bottomLevels[item.id] ?? 0; level < (bottomLevels[item.id] ?? 0) + spec.gridHeight; level += 1) {
          const occupied = `${cell},${level}`
          const occupants = occupantsByCell.get(occupied) ?? []
          for (const otherId of occupants) {
            const pair = [item.id, otherId].sort().join('\u0000')
            if (checkedPairs.has(pair)) continue
            checkedPairs.add(pair)
            issue('volume-overlap', `Items ${item.id} and ${otherId} occupy the same site grid cell`, item.id, otherId)
          }
          occupants.push(item.id)
          occupantsByCell.set(occupied, occupants)
        }
      }
    }
  }

  const edgesAtGround = new Set(edgeKeys)
  for (const item of byId.values()) {
    const spec = getSpatialSpec(item.fixtureId)
    if (spec.underlay || (bottomLevels[item.id] ?? 0) > 0 || !inBounds(item, gridSize)) continue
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

function rotate(rotation: Rotation, direction: 'cw' | 'ccw'): Rotation {
  const index = ROTATIONS.indexOf(rotation)
  return ROTATIONS[(index + (direction === 'cw' ? 1 : 3)) % ROTATIONS.length]
}

function chooseSupport(
  document: SceneDocument,
  candidate: PlacedItem,
  excludedIds: ReadonlySet<string> = new Set(),
): string | null {
  const bottomLevels = deriveGridBottomLevels(document.placedItems)
  const eligible = listEligibleSupports(document, candidate, excludedIds)
    .sort((left, right) => {
      const leftTop = bottomLevels[left.id] + getSpatialSpec(left.fixtureId).gridHeight
      const rightTop = bottomLevels[right.id] + getSpatialSpec(right.fixtureId).gridHeight
      return rightTop - leftTop || left.id.localeCompare(right.id)
    })
  return eligible[0]?.id ?? null
}

function usesMultiplePhysicalSupports(document: SceneDocument, supportId: string): boolean {
  try {
    const bottomLevels = deriveGridBottomLevels(document.placedItems)
    const supportIndex = buildSupportIndex(document.placedItems, bottomLevels)
    return Object.values(document.placedItems).some((item) => {
      if (item.supportId == null) return false
      const bottomLevel = candidateBottomLevel(item.supportId, document.placedItems, bottomLevels)
      if (bottomLevel === null) return false
      const supportIds = getPhysicalSupportIdsAt(item, bottomLevel, supportIndex)
      return supportIds.size > 1 && supportIds.has(supportId)
    })
  } catch {
    return false
  }
}

/** Returns every item that can support the candidate at its current footprint. */
export function listEligibleSupports(
  document: SceneDocument,
  candidate: PlacedItem,
  excludedIds: ReadonlySet<string> = new Set(),
): PlacedItem[] {
  if (!canRestOnFixture(candidate)) return []
  const excluded = new Set(excludedIds)
  if (Object.hasOwn(document.placedItems, candidate.id)) {
    for (const id of getSubtreeIds(document.placedItems, candidate.id)) excluded.add(id)
  }
  try {
    const bottomLevels = deriveGridBottomLevels(document.placedItems)
    const supportIndex = buildSupportIndex(document.placedItems, bottomLevels, excluded)
    return Object.values(document.placedItems).filter((support) => {
      if (excluded.has(support.id)) return false
      const bottomLevel = candidateBottomLevel(support.id, document.placedItems, bottomLevels)
      return bottomLevel !== null && isFullySupportedAt(candidate, bottomLevel, support.id, supportIndex)
    })
  } catch {
    return []
  }
}

export interface EligibleSupportOption {
  support: PlacedItem
  x: number
  y: number
}

/** Returns supports that admit the candidate at some legal, mask-covered position. */
export function listEligibleSupportOptions(
  document: SceneDocument,
  candidate: PlacedItem,
): EligibleSupportOption[] {
  if (!canRestOnFixture(candidate)) return []

  const excluded = new Set<string>()
  if (Object.hasOwn(document.placedItems, candidate.id)) {
    for (const id of getSubtreeIds(document.placedItems, candidate.id)) excluded.add(id)
  }

  try {
    const bottomLevels = deriveGridBottomLevels(document.placedItems)
    const supportIndex = buildSupportIndex(document.placedItems, bottomLevels, excluded)
    const candidateSpec = getSpatialSpec(candidate.fixtureId)
    const size = getEffectiveSize(candidate)
    const options: EligibleSupportOption[] = []

    for (const support of Object.values(document.placedItems)) {
      if (excluded.has(support.id)) continue
      const supportBottom = candidateBottomLevel(support.id, document.placedItems, bottomLevels)
      if (supportBottom === null || supportBottom + candidateSpec.gridHeight > 15) continue

      let placement: EligibleSupportOption | undefined
      for (const key of getEnabledSupportCells(support)) {
        const [supportX, supportY] = key.split(',').map(Number)
        for (let offsetY = 0; offsetY < size.depth && !placement; offsetY += 1) {
          for (let offsetX = 0; offsetX < size.width; offsetX += 1) {
            const x = supportX - offsetX
            const y = supportY - offsetY
            const proposed = { ...candidate, x, y }
            if (!inBounds(proposed, document.gridSize)) continue
            if (isFullySupportedAt(proposed, supportBottom, support.id, supportIndex)) {
              placement = { support, x, y }
              break
            }
          }
        }
        if (placement) break
      }
      if (placement) options.push(placement)
    }

    return options
  } catch {
    return []
  }
}

function failed(
  document: SceneDocument,
  error: string,
  previewDocument?: SceneDocument,
  affectedIds?: string[],
  issue?: SpatialValidationIssue,
): SpatialCommandResult {
  return {
    ok: false,
    document,
    error,
    ...(issue ? { issue } : {}),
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
    ? `放置容量不足（${cost.toLocaleString()} / ${limit.toLocaleString()}），请删除物品或提高场地等级。`
    : null
}

export function validateSceneDocument(
  document: SceneDocument,
  previous?: SceneDocument,
): { valid: true } | { valid: false; error: string; issue: SpatialValidationIssue } {
  const spatial = validateSpatialScene(document)
  if (!spatial.valid) {
    if (
      spatial.errors.every((issue) => issue.code === 'house-underlay-overlap') &&
      isStrictSubtraction(document, previous)
    ) return { valid: true }
    const issue = spatial.errors[0] ?? { code: 'invalid-scene', message: 'Invalid spatial scene' }
    return { valid: false, error: issue.message, issue }
  }
  const capacity = capacityError(document)
  if (!capacity || isStrictSubtraction(document, previous)) return { valid: true }
  return { valid: false, error: capacity, issue: { code: 'capacity-limit', message: capacity } }
}

/**
 * A legacy save may exceed capacity or contain paving under the house.
 * Allow incremental removal without changing any surviving records.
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
  if (!result.valid) return failed(original, result.error, next, affectedIds, result.issue)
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
        const bottomLevels = deriveGridBottomLevels(document.placedItems)
        const candidateBottom = item.supportId == null
          ? 0
          : candidateBottomLevel(item.supportId, document.placedItems, bottomLevels) ?? 0
        const candidateSpec = getSpatialSpec(item.fixtureId)
        const conflicts = Object.values(document.placedItems).filter((existing) => {
          if (!footprintsIntersect(existing, item)) return false
          const existingSpec = getSpatialSpec(existing.fixtureId)
          if (candidateSpec.underlay && existingSpec.underlay) return true
          if (candidateSpec.underlay || existingSpec.underlay) return false
          const existingBottom = bottomLevels[existing.id] ?? 0
          return (
            candidateBottom < existingBottom + existingSpec.gridHeight &&
            existingBottom < candidateBottom + candidateSpec.gridHeight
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
      return failed(document, error instanceof Error ? error.message : '无法确定放置承托关系。')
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
    if (usesMultiplePhysicalSupports(document, root.id)) {
      const error = 'Cannot remove a support used by an item bridging multiple support surfaces.'
      return failed(document, error, undefined, undefined, {
        code: 'shared-support-removal',
        message: error,
      })
    }
    const ids = getSubtreeIds(document.placedItems, root.id)
    const systemItem = [...ids].map((id) => document.placedItems[id]).find((item) => item?.isSystem)
    if (systemItem) return failed(document, `System item ${systemItem.id} cannot be deleted`)
    const placedItems = { ...document.placedItems }
    for (const id of ids) delete placedItems[id]
    return commit(document, { ...document, placedItems }, [...ids])
  }

  const ids = getSubtreeIds(document.placedItems, root.id)
  const placedItems = { ...document.placedItems }
  if (command.type === 'swapFixture') {
    const currentRole =
      getSystemRole(fixtureResolver.get(root.fixtureId) ?? getGateStyleFixture(root.fixtureId)) ?? getSystemRoleByFixtureId(root.fixtureId)
    const targetRole =
      getSystemRole(fixtureResolver.get(command.fixtureId) ?? getGateStyleFixture(command.fixtureId)) ?? getSystemRoleByFixtureId(command.fixtureId)
    if (!root.isSystem || currentRole === null || currentRole !== targetRole) {
      return failed(document, 'Only matching house or gate styles can be swapped')
    }
    if (root.fixtureId === command.fixtureId) {
      return { ok: true, document, affectedIds: [] }
    }
    const oldSize = getEffectiveSize(root)
    const newSize = getEffectiveSize({ ...root, fixtureId: command.fixtureId })
    const fitsGrid = newSize.width <= document.gridSize.width && newSize.depth <= document.gridSize.depth
    const nextX = fitsGrid
      ? Math.max(0, Math.min(document.gridSize.width - newSize.width, root.x + Math.round((oldSize.width - newSize.width) / 2)))
      : root.x
    const nextY = fitsGrid
      ? Math.max(0, Math.min(document.gridSize.depth - newSize.depth, root.y + Math.round((oldSize.depth - newSize.depth) / 2)))
      : root.y
    const dx = nextX - root.x
    const dy = nextY - root.y
    for (const id of ids) {
      const item = document.placedItems[id]
      placedItems[id] = { ...item, x: item.x + dx, y: item.y + dy }
    }
    placedItems[root.id] = { ...placedItems[root.id], fixtureId: command.fixtureId }
    const next: SceneDocument = { ...document, placedItems }
    return commit(document, next, [...ids])
  }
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
