import { WORLD_UNIT } from './scene'

export type ViewMode = 'top' | 'angled'
export type CameraTarget = [number, number, number]

export interface CameraBounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
  minZ: number
  maxZ: number
}

export interface CameraViewport {
  width: number
  height: number
}

export interface ProjectedBounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

export interface CameraFit {
  target: CameraTarget
  pixelsPerCell: number
  projectedBounds: ProjectedBounds
}

export interface GridFootprint {
  x: number
  y: number
  width: number
  depth: number
}

const TOP_RIGHT: CameraTarget = [1, 0, 0]
const TOP_UP: CameraTarget = [0, 0, -1]
const ANGLED_HORIZONTAL_RADIUS = 30
const ANGLED_HEIGHT = 22
const ANGLED_DISTANCE = Math.hypot(ANGLED_HORIZONTAL_RADIUS, ANGLED_HEIGHT)

/** The historic (18, 22, 24) camera direction, expressed as yaw from +Z. */
export const DEFAULT_CAMERA_AZIMUTH_DEGREES = Math.atan2(18, 24) * 180 / Math.PI

export function normalizeCameraAzimuth(degrees: number): number {
  const normalized = ((degrees % 360) + 360) % 360
  return Object.is(normalized, -0) ? 0 : normalized
}

/** Camera direction from its target; pitch stays fixed at the historic default. */
export function getAngledCameraDirection(azimuthDegrees = DEFAULT_CAMERA_AZIMUTH_DEGREES): CameraTarget {
  const azimuth = normalizeCameraAzimuth(azimuthDegrees) * Math.PI / 180
  const horizontal = ANGLED_HORIZONTAL_RADIUS / ANGLED_DISTANCE
  return [
    horizontal * Math.sin(azimuth),
    ANGLED_HEIGHT / ANGLED_DISTANCE,
    horizontal * Math.cos(azimuth),
  ]
}

function normalize(vector: CameraTarget): CameraTarget {
  const length = Math.hypot(...vector)
  return vector.map((part) => part / length) as CameraTarget
}

/** Match the renderer camera's local screen axes without depending on Three.js. */
export function getViewBasis(
  view: ViewMode,
  azimuthDegrees = DEFAULT_CAMERA_AZIMUTH_DEGREES,
): { right: CameraTarget; up: CameraTarget } {
  if (view === 'top') return { right: TOP_RIGHT, up: TOP_UP }

  const azimuth = normalizeCameraAzimuth(azimuthDegrees) * Math.PI / 180
  const sinAzimuth = Math.sin(azimuth)
  const cosAzimuth = Math.cos(azimuth)
  const sinTilt = ANGLED_HEIGHT / ANGLED_DISTANCE
  const cosTilt = ANGLED_HORIZONTAL_RADIUS / ANGLED_DISTANCE
  const right = normalize([cosAzimuth, 0, -sinAzimuth])
  const up = normalize([-sinAzimuth * sinTilt, cosTilt, -cosAzimuth * sinTilt])
  return { right, up }
}

function dot(a: CameraTarget, b: CameraTarget): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function corners(bounds: CameraBounds): CameraTarget[] {
  const points: CameraTarget[] = []
  for (const x of [bounds.minX, bounds.maxX]) {
    for (const y of [bounds.minY, bounds.maxY]) {
      for (const z of [bounds.minZ, bounds.maxZ]) points.push([x, y, z])
    }
  }
  return points
}

export function projectBounds(
  bounds: CameraBounds,
  view: ViewMode,
  azimuthDegrees = DEFAULT_CAMERA_AZIMUTH_DEGREES,
): ProjectedBounds {
  const { right, up } = getViewBasis(view, azimuthDegrees)
  const projected = corners(bounds).map((point) => ({ x: dot(point, right), y: dot(point, up) }))
  return {
    minX: Math.min(...projected.map(({ x }) => x)),
    maxX: Math.max(...projected.map(({ x }) => x)),
    minY: Math.min(...projected.map(({ y }) => y)),
    maxY: Math.max(...projected.map(({ y }) => y)),
  }
}

/** Fit all eight corners inside the drawable CSS-pixel viewport. */
export function fitCameraBounds(
  bounds: CameraBounds,
  viewport: CameraViewport,
  view: ViewMode,
  options: { padding?: number; maxPixelsPerCell?: number } = {},
  azimuthDegrees = DEFAULT_CAMERA_AZIMUTH_DEGREES,
): CameraFit | null {
  if (![viewport.width, viewport.height, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY, bounds.minZ, bounds.maxZ].every(Number.isFinite)
    || viewport.width <= 0 || viewport.height <= 0
    || bounds.minX > bounds.maxX || bounds.minY > bounds.maxY || bounds.minZ > bounds.maxZ) return null

  const projectedBounds = projectBounds(bounds, view, azimuthDegrees)
  const projectedWidthCells = Math.max((projectedBounds.maxX - projectedBounds.minX) / WORLD_UNIT, 0.01)
  const projectedHeightCells = Math.max((projectedBounds.maxY - projectedBounds.minY) / WORLD_UNIT, 0.01)
  const padding = Math.min(Math.max(options.padding ?? 0.84, 0.1), 0.98)
  const maxPixelsPerCell = options.maxPixelsPerCell ?? 160
  const pixelsPerCell = Math.min(
    viewport.width * padding / projectedWidthCells,
    viewport.height * padding / projectedHeightCells,
    maxPixelsPerCell,
  )

  return {
    target: [
      (bounds.minX + bounds.maxX) / 2,
      (bounds.minY + bounds.maxY) / 2,
      (bounds.minZ + bounds.maxZ) / 2,
    ],
    pixelsPerCell,
    projectedBounds,
  }
}

/** Smallest scale at which the complete board remains visible. */
export function getBoardMinimumPixelsPerCell(
  width: number,
  depth: number,
  viewport: CameraViewport,
  view: ViewMode,
  padding = 0.88,
  azimuthDegrees = DEFAULT_CAMERA_AZIMUTH_DEGREES,
  maxY = 0,
): number {
  const fit = fitCameraBounds({
    minX: -width * WORLD_UNIT / 2,
    maxX: width * WORLD_UNIT / 2,
    minY: -0.04,
    maxY,
    minZ: -depth * WORLD_UNIT / 2,
    maxZ: depth * WORLD_UNIT / 2,
  }, viewport, view, { padding, maxPixelsPerCell: 160 }, azimuthDegrees)
  return Math.max(0.5, fit?.pixelsPerCell ?? 0.5)
}

export function getEditingReferencePixelsPerCell(viewportWidth: number): number {
  return viewportWidth <= 760 ? 20 : 24
}

/** Find the nearest fully empty footprint near the field centre for a fresh design. */
export function findNearestEmptyGridAnchor(
  gridWidth: number,
  gridDepth: number,
  footprintWidth: number,
  footprintDepth: number,
  occupied: GridFootprint[],
): [number, number] | null {
  const candidates: Array<{ x: number; y: number; distance: number }> = []
  for (let y = 0; y <= gridDepth - footprintDepth; y++) {
    for (let x = 0; x <= gridWidth - footprintWidth; x++) {
      const centerX = x + footprintWidth / 2
      const centerY = y + footprintDepth / 2
      candidates.push({
        x,
        y,
        distance: (centerX - gridWidth / 2) ** 2 + (centerY - gridDepth / 2) ** 2,
      })
    }
  }
  candidates.sort((a, b) => a.distance - b.distance || a.y - b.y || a.x - b.x)
  const anchor = candidates.find(({ x, y }) => !occupied.some((area) => (
    x < area.x + area.width && x + footprintWidth > area.x
      && y < area.y + area.depth && y + footprintDepth > area.y
  )))
  return anchor ? [anchor.x, anchor.y] : null
}

export function getZoomPercent(pixelsPerCell: number, viewportWidth: number): number {
  return Math.round(pixelsPerCell / getEditingReferencePixelsPerCell(viewportWidth) * 100)
}

export function isValidCameraState(value: unknown): value is {
  target: CameraTarget
  view: ViewMode
  pixelsPerCell: number
  zoomPercent?: number
  azimuthDegrees?: number
  fullBoard?: boolean
} {
  if (!value || typeof value !== 'object') return false
  const state = value as Record<string, unknown>
  return Array.isArray(state.target) && state.target.length === 3
    && state.target.every((part) => typeof part === 'number' && Number.isFinite(part) && Math.abs(part) <= 10_000)
    && (state.view === 'top' || state.view === 'angled')
    && typeof state.pixelsPerCell === 'number' && Number.isFinite(state.pixelsPerCell)
    && state.pixelsPerCell >= 0.5 && state.pixelsPerCell <= 160
    && (state.fullBoard === undefined || typeof state.fullBoard === 'boolean')
    && (state.azimuthDegrees === undefined
      || (typeof state.azimuthDegrees === 'number' && Number.isFinite(state.azimuthDegrees)
        && state.azimuthDegrees >= 0 && state.azimuthDegrees < 360))
}
