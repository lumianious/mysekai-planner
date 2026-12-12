import { LAYOUT_SUFFIX } from '../persistence/storageKey'
import type { SceneDocument } from '../types/editor'
import {
  DEFAULT_CAMERA_AZIMUTH_DEGREES,
  isValidCameraState,
  type CameraTarget,
  type ViewMode,
} from './camera'

export const CAMERA_VIEW_STORAGE_KEY = 'mysekai:camera-view:v1' + LAYOUT_SUFFIX

export interface CameraViewState {
  target: CameraTarget
  view: ViewMode
  pixelsPerCell: number
  zoomPercent?: number
  azimuthDegrees?: number
  fullBoard?: boolean
}

interface CameraViewRecord {
  version: 1
  designId: string
  camera: CameraViewState
}

type CameraViewStorage = Pick<Storage, 'getItem' | 'setItem'>

function browserStorage(): CameraViewStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** System UUIDs identify a normal editor design; IDs are the fallback for imported scenes. */
export function getCameraSystemIdentity(document: SceneDocument): string | null {
  const systemIds = Object.values(document.placedItems)
    .filter((item) => item.isSystem)
    .map((item) => item.id)
    .sort()
  return systemIds.length ? `systems:${JSON.stringify(systemIds)}` : null
}

export function getCameraDesignIdentity(document: SceneDocument): string | null {
  const systemIdentity = getCameraSystemIdentity(document)
  if (systemIdentity) return systemIdentity

  const itemIds = Object.keys(document.placedItems).sort()
  const edgeIds = Object.keys(document.placedEdges).sort()
  if (!itemIds.length && !edgeIds.length) return null
  return `content:${JSON.stringify({ items: itemIds, edges: edgeIds })}`
}

export function loadCameraView(
  document: SceneDocument,
  storage: CameraViewStorage | null = browserStorage(),
): CameraViewState | null {
  const designId = getCameraDesignIdentity(document)
  if (!storage || !designId) return null

  try {
    const raw = storage.getItem(CAMERA_VIEW_STORAGE_KEY)
    if (!raw) return null
    const record = JSON.parse(raw) as Partial<CameraViewRecord>
    if (record.version !== 1 || record.designId !== designId || !isValidCameraState(record.camera)) return null
    return {
      target: [...record.camera.target] as CameraTarget,
      view: record.camera.view,
      pixelsPerCell: record.camera.pixelsPerCell,
      ...(typeof record.camera.zoomPercent === 'number' && Number.isFinite(record.camera.zoomPercent)
        ? { zoomPercent: record.camera.zoomPercent }
        : {}),
      azimuthDegrees: record.camera.azimuthDegrees ?? DEFAULT_CAMERA_AZIMUTH_DEGREES,
      ...(record.camera.fullBoard === true ? { fullBoard: true } : {}),
    }
  } catch {
    return null
  }
}

/** Store only the non-editable camera state; storage failures never affect design persistence. */
export function saveCameraView(
  document: SceneDocument,
  camera: CameraViewState,
  storage: CameraViewStorage | null = browserStorage(),
): boolean {
  const designId = getCameraDesignIdentity(document)
  if (!storage || !designId || !isValidCameraState(camera)) return false

  const record: CameraViewRecord = { version: 1, designId, camera }
  try {
    storage.setItem(CAMERA_VIEW_STORAGE_KEY, JSON.stringify(record))
    return true
  } catch {
    return false
  }
}
