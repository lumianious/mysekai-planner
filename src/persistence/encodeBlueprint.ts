import { compressToEncodedURIComponent } from 'lz-string'
import type {
  PlacedItem,
  PlacedEdge,
  AreaLevel,
  Rotation,
  ItemLayer,
  EdgeOrientation,
} from '../types/editor'

export const BLUEPRINT_VERSION = 2
export const LEGACY_BLUEPRINT_VERSION = 1

export type CompactItemTuple = [number, number, number, number]
export type CompactEdgeTuple = [number, number, number, number]
export type SpatialItemTuple = [string, number, number, number, number, number | null]
export type SpatialEdgeTuple = [string, number, number, number, number]

export interface BlueprintPayload {
  v: 1
  a: AreaLevel
  i: CompactItemTuple[]
  e: CompactEdgeTuple[]
}

export interface SpatialBlueprintPayload {
  v: 2
  a: AreaLevel
  i: SpatialItemTuple[]
  e: SpatialEdgeTuple[]
}

const ROT_TO_CODE: Record<Rotation, 0 | 1 | 2 | 3> = { 0: 0, 90: 1, 180: 2, 270: 3 }
const LAYER_TO_CODE: Record<ItemLayer, 0 | 1> = { furniture: 0, ground: 1 }
const ORIENT_TO_CODE: Record<EdgeOrientation, 0 | 1> = { h: 0, v: 1 }
const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype'])

export const CODE_TO_ROT: Record<0 | 1 | 2 | 3, Rotation> = { 0: 0, 1: 90, 2: 180, 3: 270 }
export const CODE_TO_LAYER: Record<0 | 1, ItemLayer> = { 0: 'furniture', 1: 'ground' }
export const CODE_TO_ORIENT: Record<0 | 1, EdgeOrientation> = { 0: 'h', 1: 'v' }

function requireInteger(value: number, label: string, min = 0): void {
  if (!Number.isInteger(value) || value < min) throw new Error(`${label} must be an integer >= ${min}`)
}

function requireId(value: string, label: string): void {
  if (typeof value !== 'string' || value.trim().length === 0 || RESERVED_IDS.has(value)) {
    throw new Error(`${label} must be a valid non-empty string`)
  }
}

export function encodeBlueprint(slice: {
  placedItems: Record<string, PlacedItem>
  placedEdges: Record<string, PlacedEdge>
  areaLevel: AreaLevel
}): string {
  requireInteger(slice.areaLevel, 'Area level', 1)
  if (slice.areaLevel > 5) throw new Error('Area level must be from 1 to 5')

  const items = Object.values(slice.placedItems)
  const itemIndexById = new Map<string, number>()
  items.forEach((item, index) => {
    requireId(item.id, 'Placed item id')
    if (slice.placedItems[item.id] !== item) throw new Error(`Placed item key does not match id ${item.id}`)
    if (itemIndexById.has(item.id)) throw new Error(`Duplicate placed item id ${item.id}`)
    itemIndexById.set(item.id, index)
    requireInteger(item.fixtureId, 'Fixture id', 1)
    requireInteger(item.x, 'Item x')
    requireInteger(item.y, 'Item y')
    if (!Object.hasOwn(ROT_TO_CODE, item.rotation)) throw new Error(`Item ${item.id} has an invalid rotation`)
    if (!Object.hasOwn(LAYER_TO_CODE, item.layer) || typeof item.isSystem !== 'boolean') {
      throw new Error(`Item ${item.id} has invalid layer or system data`)
    }
    if (item.supportId !== undefined && item.supportId !== null) requireId(item.supportId, `Support id for ${item.id}`)
  })

  const itemTuples: SpatialItemTuple[] = items.map((item) => {
    const supportIndex = item.supportId == null ? null : itemIndexById.get(item.supportId)
    if (item.supportId != null && supportIndex === undefined) throw new Error(`Item ${item.id} references missing support ${item.supportId}`)
    if (supportIndex !== null && supportIndex === itemIndexById.get(item.id)) throw new Error(`Item ${item.id} cannot support itself`)
    const rotation = ROT_TO_CODE[item.rotation]
    const layer = LAYER_TO_CODE[item.layer]
    const packed = (rotation << 2) | (layer << 1) | (item.isSystem ? 1 : 0)
    return [item.id, item.fixtureId, item.x, item.y, packed, supportIndex ?? null]
  })

  for (const item of items) {
    const visited = new Set<string>([item.id])
    let supportId = item.supportId
    while (supportId != null) {
      if (visited.has(supportId)) throw new Error(`Support graph contains a cycle at ${supportId}`)
      visited.add(supportId)
      supportId = slice.placedItems[supportId]?.supportId
    }
  }

  const edgeTuples: SpatialEdgeTuple[] = Object.values(slice.placedEdges).map((edge) => {
    requireId(edge.id, 'Placed edge id')
    if (slice.placedEdges[edge.id] !== edge) throw new Error(`Placed edge key does not match id ${edge.id}`)
    requireInteger(edge.fixtureId, 'Edge fixture id', 1)
    requireInteger(edge.x, 'Edge x')
    requireInteger(edge.y, 'Edge y')
    if (edge.orientation !== 'h' && edge.orientation !== 'v') throw new Error(`Edge ${edge.id} has invalid orientation`)
    return [edge.id, edge.fixtureId, edge.x, edge.y, ORIENT_TO_CODE[edge.orientation]]
  })

  const payload: SpatialBlueprintPayload = {
    v: BLUEPRINT_VERSION,
    a: slice.areaLevel,
    i: itemTuples,
    e: edgeTuples,
  }
  return `v${BLUEPRINT_VERSION}.${compressToEncodedURIComponent(JSON.stringify(payload))}`
}
