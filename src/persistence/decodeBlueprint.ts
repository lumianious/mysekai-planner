import { decompressFromEncodedURIComponent } from 'lz-string'
import type { PlacedItem, PlacedEdge, AreaLevel } from '../types/editor'
import {
  BLUEPRINT_VERSION,
  LEGACY_BLUEPRINT_VERSION,
  CODE_TO_ROT,
  CODE_TO_LAYER,
  CODE_TO_ORIENT,
  type BlueprintPayload,
  type SpatialBlueprintPayload,
} from './encodeBlueprint'

export interface DecodedBlueprint {
  placedItems: Record<string, PlacedItem>
  placedEdges: Record<string, PlacedEdge>
  areaLevel: AreaLevel
  sourceVersion: 1 | 2
}

function isInteger(value: unknown, min = 0): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min
}

function isValidAreaLevel(value: unknown): value is AreaLevel {
  return isInteger(value, 1) && value <= 5
}

function isValidId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 &&
    value !== '__proto__' && value !== 'constructor' && value !== 'prototype'
}

function decodeLegacy(parsed: BlueprintPayload): DecodedBlueprint | null {
  if (parsed.v !== LEGACY_BLUEPRINT_VERSION || !isValidAreaLevel(parsed.a)) return null
  if (!Array.isArray(parsed.i) || !Array.isArray(parsed.e)) return null

  const placedItems: Record<string, PlacedItem> = {}
  for (const tuple of parsed.i) {
    if (!Array.isArray(tuple) || tuple.length !== 4) return null
    const [fixtureId, x, y, packed] = tuple
    if (!isInteger(fixtureId, 1) || !isInteger(x) || !isInteger(y) || !isInteger(packed) || packed > 15) return null
    const rotation = CODE_TO_ROT[((packed >> 2) & 0b11) as 0 | 1 | 2 | 3]
    const layer = CODE_TO_LAYER[((packed >> 1) & 0b1) as 0 | 1]
    if (rotation === undefined || layer === undefined) return null
    const id = crypto.randomUUID()
    placedItems[id] = {
      id,
      fixtureId,
      x,
      y,
      rotation,
      layer,
      isSystem: (packed & 0b1) === 1,
      supportId: null,
    }
  }

  const placedEdges: Record<string, PlacedEdge> = {}
  for (const tuple of parsed.e) {
    if (!Array.isArray(tuple) || tuple.length !== 4) return null
    const [fixtureId, x, y, orientationCode] = tuple
    if (!isInteger(fixtureId, 1) || !isInteger(x) || !isInteger(y) || !isInteger(orientationCode) || orientationCode > 1) return null
    const id = crypto.randomUUID()
    placedEdges[id] = {
      id,
      fixtureId,
      x,
      y,
      orientation: CODE_TO_ORIENT[orientationCode as 0 | 1],
    }
  }

  return { placedItems, placedEdges, areaLevel: parsed.a, sourceVersion: 1 }
}

function decodeSpatial(parsed: SpatialBlueprintPayload): DecodedBlueprint | null {
  if (parsed.v !== BLUEPRINT_VERSION || !isValidAreaLevel(parsed.a)) return null
  if (!Array.isArray(parsed.i) || !Array.isArray(parsed.e)) return null

  const ids: string[] = []
  const rows: Array<{
    id: string
    fixtureId: number
    x: number
    y: number
    packed: number
    supportIndex: number | null
  }> = []
  const seenIds = new Set<string>()
  for (const tuple of parsed.i) {
    if (!Array.isArray(tuple) || tuple.length !== 6) return null
    const [id, fixtureId, x, y, packed, supportIndex] = tuple
    if (
      !isValidId(id) ||
      seenIds.has(id) ||
      !isInteger(fixtureId, 1) ||
      !isInteger(x) ||
      !isInteger(y) ||
      !isInteger(packed) ||
      packed > 15 ||
      !(supportIndex === null || isInteger(supportIndex))
    ) return null
    seenIds.add(id)
    ids.push(id)
    rows.push({ id, fixtureId, x, y, packed, supportIndex })
  }

  const placedItems: Record<string, PlacedItem> = {}
  for (const [index, row] of rows.entries()) {
    if (row.supportIndex !== null && (row.supportIndex >= rows.length || row.supportIndex === index)) return null
    const rotation = CODE_TO_ROT[((row.packed >> 2) & 0b11) as 0 | 1 | 2 | 3]
    const layer = CODE_TO_LAYER[((row.packed >> 1) & 0b1) as 0 | 1]
    if (rotation === undefined || layer === undefined) return null
    placedItems[row.id] = {
      id: row.id,
      fixtureId: row.fixtureId,
      x: row.x,
      y: row.y,
      rotation,
      layer,
      isSystem: (row.packed & 0b1) === 1,
      supportId: row.supportIndex === null ? null : ids[row.supportIndex],
    }
  }

  // Every support reference is an in-range item index; walk every chain to
  // reject cycles before returning a graph that the renderer cannot resolve.
  for (const item of Object.values(placedItems)) {
    const visited = new Set<string>([item.id])
    let supportId = item.supportId
    while (supportId != null) {
      if (visited.has(supportId)) return null
      visited.add(supportId)
      supportId = placedItems[supportId]?.supportId
    }
  }

  const placedEdges: Record<string, PlacedEdge> = {}
  const seenEdgeIds = new Set<string>()
  for (const tuple of parsed.e) {
    if (!Array.isArray(tuple) || tuple.length !== 5) return null
    const [id, fixtureId, x, y, orientationCode] = tuple
    if (
      !isValidId(id) ||
      seenEdgeIds.has(id) ||
      seenIds.has(id) ||
      !isInteger(fixtureId, 1) ||
      !isInteger(x) ||
      !isInteger(y) ||
      !isInteger(orientationCode) ||
      orientationCode > 1
    ) return null
    seenEdgeIds.add(id)
    placedEdges[id] = {
      id,
      fixtureId,
      x,
      y,
      orientation: CODE_TO_ORIENT[orientationCode as 0 | 1],
    }
  }

  return { placedItems, placedEdges, areaLevel: parsed.a, sourceVersion: 2 }
}

export function decodeBlueprint(raw: string): DecodedBlueprint | null {
  const match = raw.match(/^v(\d+)\.(.+)$/)
  if (!match) return null
  const version = Number(match[1])
  if (version !== LEGACY_BLUEPRINT_VERSION && version !== BLUEPRINT_VERSION) return null

  let json: string | null
  try {
    json = decompressFromEncodedURIComponent(match[2])
  } catch {
    return null
  }
  if (!json) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null

  try {
    return version === LEGACY_BLUEPRINT_VERSION
      ? decodeLegacy(parsed as BlueprintPayload)
      : decodeSpatial(parsed as SpatialBlueprintPayload)
  } catch {
    return null
  }
}
