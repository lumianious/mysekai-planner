import { describe, expect, it, vi } from 'vitest'
import type { SceneDocument } from '../../types/editor'
import { DEFAULT_CAMERA_AZIMUTH_DEGREES } from '../camera'
import {
  CAMERA_VIEW_STORAGE_KEY,
  getCameraDesignIdentity,
  loadCameraView,
  saveCameraView,
  type CameraViewState,
} from '../cameraView'

function item(id: string, isSystem = false) {
  return { id, fixtureId: isSystem ? 136 : 7, x: 2, y: 3, rotation: 0 as const, supportId: null, layer: 'furniture' as const, isSystem }
}

function document(items = [item('house', true), item('chair')]): SceneDocument {
  return { placedItems: Object.fromEntries(items.map((entry) => [entry.id, entry])), placedEdges: {}, gridSize: { width: 36, depth: 36 }, areaLevel: 1 }
}

function storage() {
  let value: string | null = null
  return {
    getItem: vi.fn(() => value),
    setItem: vi.fn((_key: string, next: string) => { value = next }),
    get value() { return value },
  }
}

const savedView: CameraViewState = {
  target: [1.5, 0.75, -2], view: 'angled', pixelsPerCell: 44, zoomPercent: 183, azimuthDegrees: 211.25,
}

describe('camera view persistence', () => {
  it('keys normal designs by fixed system UUIDs and restores camera-only state', () => {
    const first = document([item('fixed-house', true), item('chair-a')])
    const afterEdit = document([item('fixed-house', true), item('chair-a'), item('chair-b')])
    expect(getCameraDesignIdentity(first)).toBe(getCameraDesignIdentity(afterEdit))

    const store = storage()
    expect(saveCameraView(first, savedView, store)).toBe(true)
    expect(store.getItem).not.toHaveBeenCalled()
    expect(store.setItem).toHaveBeenCalledTimes(1)
    expect(store.setItem).toHaveBeenCalledWith(CAMERA_VIEW_STORAGE_KEY, expect.any(String))
    expect(loadCameraView(afterEdit, store)).toEqual(savedView)
    expect(JSON.parse(store.value!)).toMatchObject({ version: 1, camera: savedView })
  })

  it('uses exact item and edge IDs when a scene has no fixed system objects', () => {
    const first = document([item('item-a')])
    const changedPosition = document([{ ...item('item-a'), x: 9 }])
    const different = document([item('item-b')])
    first.placedEdges = { fenceA: { id: 'fenceA', fixtureId: 116, x: 3, y: 4, orientation: 'h' } }
    changedPosition.placedEdges = { fenceA: { ...first.placedEdges.fenceA } }
    different.placedEdges = { fenceA: { ...first.placedEdges.fenceA } }

    expect(getCameraDesignIdentity(first)).toBe(getCameraDesignIdentity(changedPosition))
    expect(getCameraDesignIdentity(first)).not.toBe(getCameraDesignIdentity(different))
    expect(saveCameraView(first, savedView, storage())).toBe(true)
    const store = storage()
    saveCameraView(first, savedView, store)
    expect(loadCameraView(different, store)).toBeNull()
  })

  it('ignores corrupt, mismatched or unavailable camera storage', () => {
    const scene = document()
    const unavailable = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
    expect(loadCameraView(scene, unavailable)).toBeNull()
    expect(saveCameraView(scene, savedView, unavailable)).toBe(false)
    expect(loadCameraView(scene, { getItem: () => '{broken', setItem: () => undefined })).toBeNull()
    expect(loadCameraView(scene, { getItem: () => JSON.stringify({ version: 1, designId: 'another', camera: savedView }), setItem: () => undefined })).toBeNull()
    expect(loadCameraView(scene, { getItem: () => JSON.stringify({ version: 1, designId: getCameraDesignIdentity(scene), camera: { ...savedView, pixelsPerCell: 500 } }), setItem: () => undefined })).toBeNull()
    expect(loadCameraView(scene, { getItem: () => JSON.stringify({ version: 1, designId: getCameraDesignIdentity(scene), camera: { ...savedView, azimuthDegrees: 360 } }), setItem: () => undefined })).toBeNull()
  })

  it('loads version 1 camera records without azimuth at the historic default angle', () => {
    const scene = document()
    const legacyCamera = { ...savedView }
    delete legacyCamera.azimuthDegrees
    const legacyRecord = { version: 1, designId: getCameraDesignIdentity(scene), camera: legacyCamera }
    const loaded = loadCameraView(scene, {
      getItem: () => JSON.stringify(legacyRecord),
      setItem: () => undefined,
    })
    expect(loaded).toEqual({ ...legacyCamera, azimuthDegrees: DEFAULT_CAMERA_AZIMUTH_DEGREES })
  })
})
