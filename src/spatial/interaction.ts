import type { PlacedEdge, PlacedItem, SceneDocument } from '../types/editor'
import {
  deriveElevations,
  executeSpatialCommand,
  getSpatialSpec,
  validateSceneDocument,
  type SpatialCommand,
  type SpatialValidationIssue,
} from './scene'

export type Destination =
  | { kind: 'auto' }
  | { kind: 'ground' }
  | { kind: 'support'; id: string }

export interface DestinationCommandFields {
  supportId?: string | null
  autoSupport?: boolean
}

export function destinationFields(
  destination: Destination,
  move = false,
): DestinationCommandFields {
  if (destination.kind === 'ground') return { supportId: null }
  if (destination.kind === 'support') return { supportId: destination.id }
  return move ? { autoSupport: true } : {}
}

export interface PreviewPlan {
  ok: boolean
  document: SceneDocument
  affectedIds: string[]
  error?: string
  issue?: SpatialValidationIssue
  rootId?: string
}

export type ProposedFenceEdge = Omit<PlacedEdge, 'id'> & { id?: string }

function sameItem(left: PlacedItem | undefined, right: PlacedItem | undefined): boolean {
  return left === right || Boolean(
    left && right && left.id === right.id && left.fixtureId === right.fixtureId &&
    left.x === right.x && left.y === right.y && left.rotation === right.rotation &&
    left.supportId === right.supportId && left.layer === right.layer && left.isSystem === right.isSystem,
  )
}

function sameEdge(left: PlacedEdge | undefined, right: PlacedEdge | undefined): boolean {
  return left === right || Boolean(
    left && right && left.id === right.id && left.fixtureId === right.fixtureId &&
    left.x === right.x && left.y === right.y && left.orientation === right.orientation,
  )
}

function changedIds(before: SceneDocument, after: SceneDocument): string[] {
  const ids = new Set([
    ...Object.keys(before.placedItems),
    ...Object.keys(after.placedItems),
    ...Object.keys(before.placedEdges),
    ...Object.keys(after.placedEdges),
  ])
  return [...ids].filter((id) =>
    !sameItem(before.placedItems[id], after.placedItems[id]) ||
    !sameEdge(before.placedEdges[id], after.placedEdges[id]),
  ).sort()
}

function invalidPlan(
  base: SceneDocument,
  document: SceneDocument,
  error: string,
  rootId?: string,
  issue?: SpatialValidationIssue,
): PreviewPlan {
  return {
    ok: false,
    document,
    affectedIds: changedIds(base, document),
    error,
    ...(issue ? { issue } : {}),
    ...(rootId ? { rootId } : {}),
  }
}

function validPlan(
  base: SceneDocument,
  document: SceneDocument,
  rootId?: string,
): PreviewPlan {
  return {
    ok: true,
    document,
    affectedIds: changedIds(base, document),
    ...(rootId ? { rootId } : {}),
  }
}

export function planCommand(base: SceneDocument, command: SpatialCommand): PreviewPlan {
  const result = executeSpatialCommand(base, command)
  const document = result.ok ? result.document : result.previewDocument ?? base
  const affectedIds = [...new Set([
    ...changedIds(base, document),
    ...(result.affectedIds ?? []),
  ])].sort()
  let rootId = command.id
  if (command.type === 'place' && !rootId) {
    rootId = Object.keys(document.placedItems).find((id) => !base.placedItems[id])
  }
  return {
    ok: result.ok,
    document,
    affectedIds,
    ...(result.ok ? {} : { error: result.error }),
    ...(!result.ok && result.issue ? { issue: result.issue } : {}),
    ...(rootId ? { rootId } : {}),
  }
}

/** Plans a move combined with mid-drag 90-degree CW rotation steps as a single preview. */
export function planMoveWithRotation(
  base: SceneDocument,
  command: Extract<SpatialCommand, { type: 'move' }>,
  rotationSteps: 0 | 1 | 2 | 3,
): PreviewPlan {
  if (rotationSteps === 0) return planCommand(base, command)
  let working = base
  for (let step = 0; step < rotationSteps; step++) {
    const rotated = executeSpatialCommand(working, { type: 'rotate', id: command.id, direction: 'cw' })
    working = rotated.ok ? rotated.document : rotated.previewDocument ?? working
  }
  const result = executeSpatialCommand(working, command)
  const document = result.ok ? result.document : result.previewDocument ?? working
  const affectedIds = [...new Set([
    ...changedIds(base, document),
    ...(result.affectedIds ?? []),
  ])].sort()
  return {
    ok: result.ok,
    document,
    affectedIds,
    ...(result.ok ? {} : { error: result.error }),
    ...(!result.ok && result.issue ? { issue: result.issue } : {}),
    rootId: command.id,
  }
}

function edgeLocationKey(edge: Pick<PlacedEdge, 'x' | 'y' | 'orientation'>): string {
  return `${edge.x},${edge.y},${edge.orientation}`
}

function makeEdgeId(
  edge: ProposedFenceEdge,
  items: Record<string, PlacedItem>,
  placedEdges: Record<string, PlacedEdge>,
): string {
  if (edge.id !== undefined) return edge.id
  const prefix = `fence-${edge.fixtureId}-${edge.x}-${edge.y}-${edge.orientation}`
  let id = prefix
  let suffix = 1
  while (Object.hasOwn(items, id) || Object.hasOwn(placedEdges, id)) {
    id = `${prefix}-${suffix}`
    suffix += 1
  }
  return id
}

function isSafeRecordId(id: string): boolean {
  return id.trim().length > 0 && id !== '__proto__' && id !== 'constructor' && id !== 'prototype'
}

/** Prepares a whole fence stroke without mutating the source document. */
export function planFence(
  base: SceneDocument,
  proposedEdges: readonly ProposedFenceEdge[],
  overwrite: boolean,
): PreviewPlan {
  const placedEdges = { ...base.placedEdges }
  for (const proposed of proposedEdges) {
    const existing = Object.values(placedEdges).find(
      (edge) => edgeLocationKey(edge) === edgeLocationKey(proposed),
    )
    if (existing) {
      if (existing.fixtureId === proposed.fixtureId) continue
      if (!overwrite) {
        placedEdges[existing.id] = { ...existing, fixtureId: proposed.fixtureId }
        const draft = { ...base, placedEdges }
        return invalidPlan(base, draft, 'An edge of a different fixture already occupies this position.')
      }
      placedEdges[existing.id] = { ...existing, fixtureId: proposed.fixtureId }
      continue
    }

    const id = makeEdgeId(proposed, base.placedItems, placedEdges)
    if (!isSafeRecordId(id)) return invalidPlan(base, base, 'The proposed edge needs a valid id.')
    if (Object.hasOwn(base.placedItems, id) || Object.hasOwn(placedEdges, id)) {
      const previewId = makeEdgeId({ ...proposed, id: undefined }, base.placedItems, placedEdges)
      placedEdges[previewId] = { ...proposed, id: previewId }
      return invalidPlan(
        base,
        { ...base, placedEdges },
        'The proposed edge id is already in use.',
      )
    }
    placedEdges[id] = { ...proposed, id }
  }

  const document = { ...base, placedEdges }
  const validation = validateSceneDocument(document)
  if (!validation.valid) return invalidPlan(base, document, validation.error, undefined, validation.issue)
  return validPlan(base, document)
}

/** Plans a multi-selection erase as one all-or-nothing scene change. */
export function planErase(base: SceneDocument, ids: readonly string[]): PreviewPlan {
  let document = base
  for (const id of ids) {
    if (Object.hasOwn(document.placedItems, id)) {
      const result = executeSpatialCommand(document, { type: 'remove', id })
      if (!result.ok) return invalidPlan(base, base, result.error, undefined, result.issue)
      document = result.document
    } else if (Object.hasOwn(document.placedEdges, id)) {
      const placedEdges = { ...document.placedEdges }
      delete placedEdges[id]
      document = { ...document, placedEdges }
    }
  }

  const validation = validateSceneDocument(document, base)
  if (!validation.valid) return invalidPlan(base, document, validation.error, undefined, validation.issue)
  return validPlan(base, document, ids.length === 1 ? ids[0] : undefined)
}

/** Returns every item whose effective rotated footprint covers this grid point. */
export function overlappingItems(
  document: SceneDocument,
  x: number,
  y: number,
): PlacedItem[] {
  const elevations = deriveElevations(document.placedItems)
  return Object.values(document.placedItems)
    .filter((item) => {
      const { width, depth } = getSpatialSpec(item.fixtureId).gridSize
      const effectiveWidth = item.rotation === 90 || item.rotation === 270 ? depth : width
      const effectiveDepth = item.rotation === 90 || item.rotation === 270 ? width : depth
      return x >= item.x && x < item.x + effectiveWidth && y >= item.y && y < item.y + effectiveDepth
    })
    .sort((left, right) =>
      (elevations[right.id] ?? 0) - (elevations[left.id] ?? 0) || left.id.localeCompare(right.id),
    )
}
