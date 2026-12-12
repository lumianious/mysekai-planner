import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Object3D } from 'three'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import * as THREE from 'three'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import type { Fixture, PlacedEdge, PlacedItem, SceneDocument } from '../../types/editor'
import { DESIGN_STORAGE_KEY } from '../../persistence/storageKey'
import { useEditorStore } from '../../stores/editorStore'
import { PINNED_FIXTURES } from '../../data/fixtures'
import { CAMERA_VIEW_STORAGE_KEY, saveCameraView } from '../cameraView'
import { PREVIEW_INVALID_COLOR, PREVIEW_VALID_COLOR, SpatialRenderer, type RendererCameraState } from '../renderer'
import { planCommand, planFence } from '../interaction'
import { getFixtureAppearance, requestModelRetry, useModelAvailability } from '../modelAvailability'
import { getRuntimeAsset } from '../assetManifest'
import { DEFAULT_CAMERA_AZIMUTH_DEGREES, getBoardMinimumPixelsPerCell, getViewBasis } from '../camera'

const loadGameModelMock = vi.hoisted(() => vi.fn())

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>()
  class MockWebGLRenderer {
    domElement = document.createElement('canvas')
    shadowMap = { enabled: false }
    outputColorSpace = actual.SRGBColorSpace
    setPixelRatio = vi.fn()
    setSize = vi.fn((width: number, height: number) => {
      this.domElement.width = width
      this.domElement.height = height
    })
    render = vi.fn()
    dispose = vi.fn()
  }
  return { ...actual, WebGLRenderer: MockWebGLRenderer }
})

vi.mock('../gameModels', () => {
  return {
    disposeObject: (root: Object3D) => root.removeFromParent(),
    loadGameModel: loadGameModelMock,
  }
})

class TestResizeObserver {
  static instances: TestResizeObserver[] = []
  private callback: ResizeObserverCallback
  disconnect = vi.fn()
  observe = vi.fn()

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
    TestResizeObserver.instances.push(this)
  }

  trigger() { this.callback([], this as unknown as ResizeObserver) }
}

interface Host {
  element: HTMLDivElement
  resize: (width: number, height: number) => void
}

function makeHost(width = 1280, height = 720): Host {
  let currentWidth = width
  let currentHeight = height
  const element = document.createElement('div')
  Object.defineProperties(element, {
    clientWidth: { configurable: true, get: () => currentWidth },
    clientHeight: { configurable: true, get: () => currentHeight },
  })
  document.body.appendChild(element)
  return {
    element,
    resize: (nextWidth, nextHeight) => { currentWidth = nextWidth; currentHeight = nextHeight },
  }
}

const fixtures = new Map<number, Fixture>(PINNED_FIXTURES.map((fixture) => [fixture.id, fixture]))

function item(id: string, fixtureId: number, x: number, y: number, options: { system?: boolean; supportId?: string | null } = {}): PlacedItem {
  return {
    id, fixtureId, x, y, rotation: 0, supportId: options.supportId ?? null,
    layer: 'furniture', isSystem: options.system ?? false,
  }
}

function edge(id: string, x: number, y: number, orientation: PlacedEdge['orientation'] = 'h', fixtureId = 116): PlacedEdge {
  return { id, fixtureId, x, y, orientation }
}

const FENCE_VARIANTS = [
  'center', 'center_up', 'center_down', 'right', 'right_up', 'right_down', 'left', 'left_up', 'left_down',
  'default', 'short_right', 'short_left', 'short_center_up', 'short_center_down',
  'short_right_up', 'short_right_down', 'short_left_up', 'short_left_down',
] as const
const FENCE_POLE_VARIANTS = FENCE_VARIANTS.filter((name) => !name.startsWith('short') && name !== 'default')

function nativeFenceModel(): THREE.Group {
  const root = new THREE.Group()
  for (const name of FENCE_VARIANTS) {
    const isPole = !name.startsWith('short') && name !== 'default'
    const length = name === 'default' ? 0.5 : name.startsWith('short') ? 0.25 : 0.07
    const geometry = new THREE.BoxGeometry(length, isPole ? 0.4 : 0.28, 0.02)
    const material = new THREE.MeshStandardMaterial({ color: '#888888' })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = name
    mesh.userData.fenceKind = isPole ? 'pole' : 'wing'
    mesh.visible = name === 'left' || name === 'right' || name === 'default'
    if (name === 'left') mesh.position.x = 0.25
    if (name === 'right') mesh.position.x = -0.25
    if (name === 'short_left') mesh.position.x = 0.125
    if (name === 'short_right') mesh.position.x = -0.125
    if (name === 'center_up') mesh.position.z = 0.25
    if (name === 'center_down') mesh.position.z = -0.25
    if (name === 'short_center_up') { mesh.position.z = 0.125; mesh.rotation.y = -Math.PI / 2 }
    if (name === 'short_center_down') { mesh.position.z = -0.125; mesh.rotation.y = Math.PI / 2 }
    if (name.includes('_up')) mesh.position.z = 0.25
    if (name.includes('_down')) mesh.position.z = -0.25
    if (name.startsWith('short_') && name.includes('_up')) mesh.position.z = 0.125
    if (name.startsWith('short_') && name.includes('_down')) mesh.position.z = -0.125
    if (name.includes('right_up') || name.includes('right_down')) mesh.position.x = -0.25
    if (name.includes('left_up') || name.includes('left_down')) mesh.position.x = 0.25
    root.add(mesh)
  }
  return root
}

function loadPublishedModel(fixtureId: number): { root: THREE.Group; textureUrls: string[] } {
  const asset = getRuntimeAsset(fixtureId)
  const directory = asset?.key.split('/').pop()
  const modelFile = asset?.export?.model
  if (!directory || !modelFile) throw new Error(`Fixture ${fixtureId} has no published model`)
  const filename = resolve('public/spatial-assets', directory, modelFile)
  const buffer = readFileSync(filename)
  const textureUrls: string[] = []
  const textureLoader = vi.spyOn(THREE.TextureLoader.prototype, 'load').mockImplementation((url) => {
    textureUrls.push(url)
    const texture = new THREE.Texture() as THREE.Texture<HTMLImageElement>
    texture.name = url
    return texture
  })
  try {
    const root = new FBXLoader().parse(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), `${dirname(filename)}\\`)
    return { root, textureUrls }
  } finally {
    textureLoader.mockRestore()
  }
}

function loadPublishedFenceModel(fixtureId: number): THREE.Group {
  return loadPublishedModel(fixtureId).root
}

function roadModel(sourceMap = new THREE.Texture(), configureMaterial?: (material: THREE.MeshStandardMaterial) => void): THREE.Group {
  const root = new THREE.Group()
  for (const [x, z] of [[-0.125, -0.125], [-0.125, 0.125], [0.125, -0.125], [0.125, 0.125]]) {
    const materials = ['RD', 'LD', 'RU', 'LU'].map((corner) => {
      const material = new THREE.MeshStandardMaterial({ map: sourceMap })
      material.name = `mat_test_road_${corner}`
      configureMaterial?.(material)
      return material
    })
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.008, 0.25), materials)
    mesh.name = `road-cell-${x > 0 ? 1 : 0}-${z > 0 ? 1 : 0}`
    mesh.position.set(x, 0, z)
    root.add(mesh)
  }
  return root
}

function compileRoadShaderHook(material: THREE.Material) {
  const shader = {
    uniforms: {},
    vertexShader: '#include <common>\nvoid main() {\n#include <project_vertex>\n}',
    fragmentShader: '#include <common>\nvoid main() {\n#include <map_fragment>\n}',
  } as Parameters<THREE.Material['onBeforeCompile']>[0]
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer)
  return shader
}

function visibleVariantNames(root: THREE.Object3D): string[] {
  const visible: string[] = []
  root.traverse((node) => { if (FENCE_VARIANTS.includes(node.name as typeof FENCE_VARIANTS[number]) && node.visible) visible.push(node.name) })
  return visible.sort()
}

function visibleVariantBounds(root: THREE.Object3D, name: string): THREE.Box3[] {
  root.updateWorldMatrix(true, true)
  const boxes: THREE.Box3[] = []
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || node.name !== name || !node.visible) return
    node.geometry.computeBoundingBox()
    if (node.geometry.boundingBox) boxes.push(node.geometry.boundingBox.clone().applyMatrix4(node.matrixWorld))
  })
  return boxes
}

function visiblePoleSiteKeys(assemblies: THREE.Group[], boardSize: number): string[] {
  const sites = new Set<string>()
  for (const assembly of assemblies) {
    for (const variant of FENCE_POLE_VARIANTS) {
      for (const bounds of visibleVariantBounds(assembly, variant)) {
        const center = bounds.getCenter(new THREE.Vector3())
        const x = (center.x / 0.25) + boardSize / 2
        const z = (center.z / 0.25) + boardSize / 2
        sites.add(`${Math.round(x * 2)}:${Math.round(z * 2)}`)
      }
    }
  }
  return [...sites].sort()
}

function fenceAssemblies(renderer: SpatialRenderer): THREE.Group[] {
  const result: THREE.Group[] = []
  sceneAccess(renderer).edges.traverse((node) => {
    if (node.userData.fenceVertexKey) result.push(node as THREE.Group)
  })
  return result
}

function roadCell(renderer: SpatialRenderer, itemId: string, cellName: string): THREE.Mesh {
  let result: THREE.Mesh | null = null
  sceneAccess(renderer).items.get(itemId)?.group.traverse((node) => {
    if (node instanceof THREE.Mesh && node.name === cellName) result = node
  })
  if (!result) throw new Error(`Road cell ${cellName} was not rendered for ${itemId}`)
  return result
}

function edgeBetween(id: string, a: [number, number], b: [number, number], fixtureId = 116): PlacedEdge {
  return a[1] === b[1]
    ? edge(id, Math.min(a[0], b[0]), a[1], 'h', fixtureId)
    : edge(id, a[0], Math.min(a[1], b[1]), 'v', fixtureId)
}

function rotatePoint(point: [number, number], quarterTurns: number, origin: [number, number]): [number, number] {
  let [x, y] = [point[0] - origin[0], point[1] - origin[1]]
  for (let index = 0; index < quarterTurns; index++) [x, y] = [-y, x]
  return [x + origin[0], y + origin[1]]
}

function assertEdgesHaveContinuousWings(assemblies: THREE.Group[], edges: PlacedEdge[], boardSize: number): void {
  const boxes: THREE.Box3[] = []
  for (const assembly of assemblies) {
    assembly.updateWorldMatrix(true, true)
    assembly.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !node.visible || !node.name.startsWith('short') && node.name !== 'default') return
      node.geometry.computeBoundingBox()
      if (node.geometry.boundingBox) boxes.push(node.geometry.boundingBox.clone().applyMatrix4(node.matrixWorld))
    })
  }

  for (const placedEdge of edges) {
    const startX = (placedEdge.x - boardSize / 2) * 0.25
    const startZ = (placedEdge.y - boardSize / 2) * 0.25
    const horizontal = placedEdge.orientation === 'h'
    const axisStart = horizontal ? startX : startZ
    const axisEnd = axisStart + 0.25
    const lineCoordinate = horizontal ? startZ : startX
    const segments = boxes.flatMap((box) => {
      const minimum = horizontal ? box.min.x : box.min.z
      const maximum = horizontal ? box.max.x : box.max.z
      const crossMinimum = horizontal ? box.min.z : box.min.x
      const crossMaximum = horizontal ? box.max.z : box.max.x
      const crossCenter = (crossMinimum + crossMaximum) / 2
      if (Math.abs(crossCenter - lineCoordinate) > 0.016) return []
      const clippedStart = Math.max(axisStart, minimum)
      const clippedEnd = Math.min(axisEnd, maximum)
      return clippedEnd > clippedStart ? [[clippedStart, clippedEnd] as const] : []
    }).sort((left, right) => left[0] - right[0])
    let coveredUntil = axisStart
    for (const [segmentStart, segmentEnd] of segments) {
      if (segmentStart > coveredUntil + 1e-4) continue
      coveredUntil = Math.max(coveredUntil, segmentEnd)
      if (coveredUntil >= axisEnd - 1e-4) break
    }
    expect(coveredUntil, `edge ${placedEdge.id} must have no wing gap`).toBeGreaterThanOrEqual(axisEnd - 1e-4)
  }
}

function scene(placedItems: PlacedItem[], placedEdges: PlacedEdge[] = [], size = 100): SceneDocument {
  return {
    placedItems: Object.fromEntries(placedItems.map((placedItem) => [placedItem.id, placedItem])),
    placedEdges: Object.fromEntries(placedEdges.map((placedEdge) => [placedEdge.id, placedEdge])),
    gridSize: { width: size, depth: size }, areaLevel: size === 100 ? 5 : 1,
  }
}

const systemOnlyScene = (houseId = 'house-a', gateId = 'gate-a') => scene([
  item(houseId, 136, 44, 40, { system: true }),
  item(gateId, 900002, 46, 98, { system: true }),
])

let renderers: SpatialRenderer[] = []
let hosts: Host[] = []
let oldWindowWidth: number

function createRenderer(host: Host, onCameraChange = vi.fn<(state: RendererCameraState) => void>(), onAssetError = vi.fn()) {
  const renderer = new SpatialRenderer(host.element, onAssetError, onCameraChange)
  const canvasRect = () => ({ left: 0, top: 0, width: host.element.clientWidth, height: host.element.clientHeight, right: host.element.clientWidth, bottom: host.element.clientHeight, x: 0, y: 0, toJSON: () => ({}) })
  Object.defineProperty(renderer.canvas, 'getBoundingClientRect', { configurable: true, value: canvasRect })
  renderers.push(renderer)
  hosts.push(host)
  return { renderer, onCameraChange, onAssetError }
}

interface RendererPreviewAccess {
  items: Map<string, { signature: string; group: THREE.Group }>
  preview: THREE.Group
  previewIds: Set<string>
}

function previewAccess(renderer: SpatialRenderer): RendererPreviewAccess {
  return renderer as unknown as RendererPreviewAccess
}

interface RendererSceneAccess extends RendererPreviewAccess {
  edges: THREE.Group
  selection: THREE.Group
}

function sceneAccess(renderer: SpatialRenderer): RendererSceneAccess {
  return renderer as unknown as RendererSceneAccess
}

function previewObject(renderer: SpatialRenderer, id: string): THREE.Group {
  const group = previewAccess(renderer).preview.children.find((child) => child.userData.instanceId === id)
  if (!group) throw new Error(`Preview object ${id} was not rendered`)
  return group as THREE.Group
}

beforeEach(() => {
  loadGameModelMock.mockReset()
  loadGameModelMock.mockImplementation(async () => new THREE.Group())
  useModelAvailability.setState({ models: {} })
  vi.stubGlobal('ResizeObserver', TestResizeObserver)
  TestResizeObserver.instances = []
  oldWindowWidth = window.innerWidth
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
  localStorage.clear()
  useEditorStore.temporal.getState().clear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  renderers.forEach((renderer) => renderer.dispose())
  hosts.forEach(({ element }) => element.remove())
  renderers = []
  hosts = []
  useEditorStore.temporal.getState().clear()
  useModelAvailability.setState({ models: {} })
  localStorage.clear()
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: oldWindowWidth })
  vi.unstubAllGlobals()
})

describe('SpatialRenderer camera integration', () => {
  it('keeps a full field framed across viewport changes until the user pans', () => {
    const host = makeHost(1500, 1000)
    const { renderer } = createRenderer(host)
    renderer.sync(systemOnlyScene(), fixtures, null)
    renderer.setView('angled')
    renderer.frame('board')
    const wide = renderer.getCameraState()
    host.resize(390, 844)
    TestResizeObserver.instances[0].trigger()
    expect(renderer.getCameraState().pixelsPerCell).toBeLessThan(wide.pixelsPerCell)
    renderer.pan(20, 10)
    const panned = renderer.getCameraState()
    renderer.setAzimuth(85)
    expect(renderer.getCameraState().target).toEqual(panned.target)
  })

  it('frames the tall château and entrance together when orbiting a full garden', () => {
    const { renderer } = createRenderer(makeHost(1500, 1000))
    renderer.sync(scene([
      item('house', 1016, 12, 0, { system: true }),
      item('gate', 900002, 14, 34, { system: true }),
    ], [], 36), fixtures, null)
    renderer.setView('angled')
    renderer.setAzimuth(0)
    renderer.frame('board')
    for (const angle of [0, 45, 90, 180]) {
      renderer.setAzimuth(angle)
      const { pixelsPerCell, target, view } = renderer.getCameraState()
      const { up } = getViewBasis(view, angle)
      for (const [x, y, z] of [[6, 20, -18], [-6, 20, -18], [18, 0, 18], [-18, 0, 18], [-18, 0, -18]]) {
        const offset = [x, y, z].reduce((sum, n, i) => sum + (n - 4 * target[i]) * up[i], 0)
        expect(Math.abs(offset * pixelsPerCell)).toBeLessThan(500)
      }
    }
  })

  it.each(['top', 'angled'] as const)('anchors pointer zoom to the same ground cell in %s view', (view) => {
    const host = makeHost(1024, 563)
    const { renderer } = createRenderer(host)
    renderer.sync(systemOnlyScene(), fixtures, null)
    renderer.setCameraState({ target: [0, 0, 0], view, pixelsPerCell: 24, azimuthDegrees: 228 })
    const before = renderer.hit(640, 430, 0)
    renderer.zoomAt(1.8, 640, 430)
    expect(renderer.hit(640, 430, 0)).toEqual(before)
    expect(renderer.getCameraState().target).not.toEqual([0, 0, 0])
    expect(renderer.getCameraState().pixelsPerCell).toBeCloseTo(43.2)
  })

  it('eases orbit steps through north, counting rapid presses and yielding to a drag', () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const { renderer } = createRenderer(makeHost())
    renderer.setView('angled')
    renderer.setAzimuth(350)
    renderer.stepAzimuth(15)
    vi.advanceTimersByTime(32)
    expect(renderer.getCameraState().azimuthDegrees).toBeGreaterThan(350)
    expect(renderer.getCameraState().azimuthDegrees).toBeLessThan(360)
    renderer.stepAzimuth(15)
    vi.advanceTimersByTime(200)
    expect(renderer.getCameraState().azimuthDegrees).toBe(20)
    renderer.stepAzimuth(-15)
    vi.advanceTimersByTime(32)
    renderer.setAzimuth(90)
    vi.advanceTimersByTime(200)
    expect(renderer.getCameraState().azimuthDegrees).toBe(90)
  })

  it('applies the whole orbit step immediately for reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }))
    const { renderer } = createRenderer(makeHost())
    renderer.setView('angled')
    renderer.setAzimuth(10)
    renderer.stepAzimuth(-15)
    expect(renderer.getCameraState().azimuthDegrees).toBe(355)
  })

  it('finishes one eased orbit step when a hold is released before the first destination', () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const { renderer } = createRenderer(makeHost())
    renderer.setAzimuth(350)
    renderer.stepAzimuth(15, true)
    vi.advanceTimersByTime(64)
    const beforeRelease = renderer.getCameraState().azimuthDegrees
    const beforeReleaseTravel = (beforeRelease - 350 + 360) % 360
    expect(beforeReleaseTravel).toBeGreaterThan(0)
    expect(beforeReleaseTravel).toBeLessThan(15)

    renderer.releaseOrbit()
    vi.advanceTimersByTime(300)
    expect(renderer.getCameraState().azimuthDegrees).toBe(5)
  })

  it('continues a held orbit at steady speed and releases at the current fractional angle', () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const { renderer } = createRenderer(makeHost())
    renderer.setAzimuth(350)
    renderer.stepAzimuth(15, true)
    vi.advanceTimersByTime(600)

    const angle = renderer.getCameraState().azimuthDegrees
    const traveled = (angle - 350 + 360) % 360
    expect(traveled).toBeGreaterThan(30)
    expect(traveled).toBeLessThan(60)
    expect(Math.abs(traveled - Math.round(traveled / 15) * 15)).toBeGreaterThan(0.1)
    vi.advanceTimersByTime(160)
    const continued = renderer.getCameraState().azimuthDegrees
    expect(continued - angle).toBeCloseTo(14.4)
    renderer.releaseOrbit()
    vi.advanceTimersByTime(500)
    expect(renderer.getCameraState().azimuthDegrees).toBe(continued)
  })

  it('reverses a continuing orbit from the visible angle and stops on interruption', () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const { renderer } = createRenderer(makeHost())
    renderer.setAzimuth(350)
    renderer.stepAzimuth(15, true)
    vi.advanceTimersByTime(500)
    const visible = renderer.getCameraState().azimuthDegrees

    renderer.stepAzimuth(-15, true)
    expect(renderer.getCameraState().azimuthDegrees).toBe(visible)
    vi.advanceTimersByTime(100)
    expect(renderer.getCameraState().azimuthDegrees).toBeLessThan(visible)

    renderer.stopOrbit()
    const interrupted = renderer.getCameraState().azimuthDegrees
    vi.advanceTimersByTime(500)
    expect(renderer.getCameraState().azimuthDegrees).toBe(interrupted)
  })

  it('allows a deliberate held orbit to continue with reduced motion enabled', () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }))
    const { renderer } = createRenderer(makeHost())
    renderer.setAzimuth(10)
    renderer.stepAzimuth(15, true)
    expect(renderer.getCameraState().azimuthDegrees).toBe(25)
    vi.advanceTimersByTime(80)
    expect(renderer.getCameraState().azimuthDegrees).toBe(25)
    vi.advanceTimersByTime(420)

    expect(renderer.getCameraState().azimuthDegrees).toBeGreaterThan(25)
    renderer.releaseOrbit()
  })

  it('accumulates rapid physical orbit taps before the first animation frame', () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const { renderer } = createRenderer(makeHost())
    renderer.setAzimuth(350)

    renderer.stepAzimuth(15, true)
    renderer.releaseOrbit()
    renderer.stepAzimuth(15, true)
    renderer.releaseOrbit()
    vi.advanceTimersByTime(200)

    expect(renderer.getCameraState().azimuthDegrees).toBe(20)
  })

  it.each([1, 2])('reverses a held orbit immediately after %i pending right taps', (taps) => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const { renderer } = createRenderer(makeHost())
    renderer.setAzimuth(90)
    for (let i = 0; i < taps; i++) {
      renderer.stepAzimuth(15, true)
      renderer.releaseOrbit()
    }
    renderer.stepAzimuth(-15, true)
    vi.advanceTimersByTime(64)
    expect(renderer.getCameraState().azimuthDegrees).toBeLessThan(90)
    vi.advanceTimersByTime(560)
    renderer.releaseOrbit()
    expect(renderer.getCameraState().azimuthDegrees).toBeLessThan(60)
  })

  it('uses the selected azimuth for picking and restores the north-up angle after top view', () => {
    const host = makeHost(1024, 563)
    const { renderer } = createRenderer(host)
    renderer.sync(systemOnlyScene(), fixtures, null)
    renderer.setCameraState({ target: [0, 0, 0], view: 'angled', pixelsPerCell: 24, azimuthDegrees: 0 })
    const centerX = 512, centerY = 281.5
    const frontRight = renderer.hit(centerX + 100, centerY, 0)!
    expect(frontRight.x).toBeGreaterThan(50)
    expect(frontRight.y).toBeGreaterThanOrEqual(49)
    expect(frontRight.y).toBeLessThanOrEqual(50)

    renderer.setAzimuth(90)
    const sideRight = renderer.hit(centerX + 100, centerY, 0)!
    expect(sideRight.x).toBeGreaterThanOrEqual(49)
    expect(sideRight.x).toBeLessThanOrEqual(50)
    expect(sideRight.y).toBeLessThan(50)

    renderer.setView('top')
    expect(renderer.getCameraState().azimuthDegrees).toBe(90)
    const northTop = renderer.hit(centerX, centerY - 100, 0)!
    expect(northTop.y).toBeLessThan(50)
    renderer.setView('angled')
    expect(renderer.getCameraState().azimuthDegrees).toBe(90)
  })

  it('keeps the full board in view after rotating past its minimum zoom limit', () => {
    const host = makeHost(1024, 563)
    const { renderer } = createRenderer(host)
    renderer.sync(systemOnlyScene(), fixtures, null)
    renderer.setCameraState({ target: [0, 0, 0], view: 'angled', pixelsPerCell: 5, azimuthDegrees: 45 })
    renderer.setAzimuth(0)
    const state = renderer.getCameraState()
    expect(state.pixelsPerCell).toBeGreaterThanOrEqual(
      getBoardMinimumPixelsPerCell(100, 100, { width: 1024, height: 563 }, 'angled', 0.94, 0, 13 * 0.25),
    )
    expect(state.azimuthDegrees).toBe(0)
  })

  it('restores a matching saved view before its first camera callback and resets for a new system design', () => {
    const original = systemOnlyScene()
    const saved = { target: [1.25, 3.5, -2.75] as [number, number, number], view: 'angled' as const, pixelsPerCell: 64 }
    expect(saveCameraView(original, saved)).toBe(true)

    const host = makeHost()
    const { renderer, onCameraChange } = createRenderer(host)
    renderer.sync(original, fixtures, null)
    expect(onCameraChange).toHaveBeenCalledTimes(1)
    expect(renderer.getCameraState()).toMatchObject(saved)
    expect(renderer.getCameraState().azimuthDegrees).toBeCloseTo(DEFAULT_CAMERA_AZIMUTH_DEGREES)
    expect(onCameraChange.mock.calls[0][0]).toMatchObject(saved)
    expect(JSON.parse(localStorage.getItem(CAMERA_VIEW_STORAGE_KEY)!)).toMatchObject({ camera: expect.objectContaining(saved) })

    const newDesign = systemOnlyScene('house-b', 'gate-b')
    renderer.sync(newDesign, fixtures, null)
    const resetState = renderer.getCameraState()
    expect(resetState.view).toBe('top')
    expect(resetState.pixelsPerCell).toBe(24)
    expect(resetState.target).not.toEqual(saved.target)
    expect(onCameraChange).toHaveBeenCalledTimes(2)

    const edited = scene([...Object.values(newDesign.placedItems), item('chair', 596, 25, 25)])
    const beforeEditSync = renderer.getCameraState()
    renderer.sync(edited, fixtures, null)
    expect(renderer.getCameraState()).toEqual(beforeEditSync)
    expect(onCameraChange).toHaveBeenCalledTimes(2)
  })

  it('updates fallback content identity without resetting the view and restores the updated identity', () => {
    const first = scene([item('chair-a', 596, 12, 14)])
    const updated = scene([item('chair-a', 596, 12, 14), item('chair-b', 596, 20, 22)])
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(first, fixtures, null)
    const saved = { target: [-2.5, 1, 4] as [number, number, number], view: 'angled' as const, pixelsPerCell: 46, azimuthDegrees: 176.5 }
    expect(renderer.setCameraState(saved)).toBe(true)
    renderer.sync(updated, fixtures, null)
    expect(renderer.getCameraState()).toMatchObject(saved)

    const reopenHost = makeHost()
    const reopened = createRenderer(reopenHost).renderer
    reopened.sync(updated, fixtures, null)
    expect(reopened.getCameraState()).toMatchObject(saved)
  })

  it('preserves target and CSS-pixel scale across view switches and host resizing', () => {
    const host = makeHost(900, 650)
    const { renderer } = createRenderer(host)
    renderer.sync(systemOnlyScene(), fixtures, null)
    expect(renderer.setCameraState({ target: [-1.5, 2, 3.25], view: 'top', pixelsPerCell: 37, azimuthDegrees: 125 })).toBe(true)
    const before = renderer.getCameraState()

    renderer.setView('angled')
    expect(renderer.getCameraState()).toMatchObject({ target: before.target, pixelsPerCell: before.pixelsPerCell, view: 'angled', azimuthDegrees: 125 })
    const afterView = renderer.getCameraState()
    host.resize(540, 640)
    TestResizeObserver.instances[0].trigger()
    expect(renderer.getCameraState()).toMatchObject({ target: afterView.target, pixelsPerCell: afterView.pixelsPerCell, view: 'angled' })
  })

  it('pans in the ground plane without changing target elevation and updates zoom reference on viewport resize', () => {
    const host = makeHost()
    const { renderer, onCameraChange } = createRenderer(host)
    renderer.sync(systemOnlyScene(), fixtures, null)
    renderer.setCameraState({ target: [0, 2, 0], view: 'angled', pixelsPerCell: 24, azimuthDegrees: 247 })
    renderer.pan(24, 18)
    expect(renderer.getCameraState().target[1]).toBe(2)
    expect(renderer.getCameraState().target).not.toEqual([0, 2, 0])

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    window.dispatchEvent(new Event('resize'))
    expect(renderer.getCameraState().pixelsPerCell).toBe(24)
    expect(renderer.getCameraState().zoomPercent).toBe(120)
    expect(onCameraChange).toHaveBeenLastCalledWith(expect.objectContaining({ zoomPercent: 120 }))
  })

  it('frames the selected support subtree and design content while excluding fixed systems', () => {
    const arrangement = scene([
      item('fixed-house', 136, 0, 0, { system: true }),
      item('fixed-gate', 900002, 92, 98, { system: true }),
      item('table', 7, 10, 10),
      item('lamp', 15, 10, 10, { supportId: 'table' }),
      item('distant-block', 596, 80, 70),
    ], [edge('fence', 40, 5)])
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(arrangement, fixtures, 'table')
    expect(renderer.frame('selection')).toBe(true)
    const selection = renderer.getCameraState()
    expect(selection.target[1]).toBeGreaterThan(0.3)

    expect(renderer.frame('design')).toBe(true)
    const design = renderer.getCameraState()
    expect(design.target[0]).toBeCloseTo(-1.125)
    expect(design.target[2]).toBeCloseTo(-3.00625)
    expect(renderer.frame('selection')).toBe(true)
    renderer.sync(arrangement, fixtures, 'fence')
    expect(renderer.frame('selection')).toBe(true)
    expect(renderer.frame('design')).toBe(true)
  })

  it('keeps camera actions out of the scene, design save and undo history', () => {
    const state = useEditorStore.getState()
    state.startEditor(5)
    useEditorStore.temporal.getState().clear()
    const host = makeHost()
    const { renderer } = createRenderer(host)
    const store = useEditorStore.getState()
    const documentBefore = JSON.stringify({
      placedItems: store.placedItems, placedEdges: store.placedEdges,
      gridSize: store.gridSize, areaLevel: store.areaLevel,
    })
    const designSaveBefore = localStorage.getItem(DESIGN_STORAGE_KEY)
    const historyBefore = useEditorStore.temporal.getState().pastStates.length
    renderer.sync({ placedItems: store.placedItems, placedEdges: store.placedEdges, gridSize: store.gridSize, areaLevel: store.areaLevel }, fixtures, null)
    renderer.setView('angled')
    renderer.setAzimuth(123)
    renderer.frame('board')
    renderer.zoomAt(1.1)
    renderer.pan(12, -7)

    expect(JSON.stringify({
      placedItems: useEditorStore.getState().placedItems,
      placedEdges: useEditorStore.getState().placedEdges,
      gridSize: useEditorStore.getState().gridSize,
      areaLevel: useEditorStore.getState().areaLevel,
    })).toBe(documentBefore)
    expect(localStorage.getItem(DESIGN_STORAGE_KEY)).toBe(designSaveBefore)
    expect(localStorage.getItem(CAMERA_VIEW_STORAGE_KEY)).not.toBeNull()
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(historyBefore)
  })

  it('loads both real fresh-editor system anchors by their distinct fixture IDs', async () => {
    useEditorStore.getState().startEditor(5)
    const store = useEditorStore.getState()
    const fixedItems = Object.values(store.placedItems).filter((placedItem) => placedItem.isSystem)
    expect(fixedItems.map((placedItem) => placedItem.fixtureId).sort((a, b) => a - b)).toEqual([136, 900002])

    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync({
      placedItems: store.placedItems, placedEdges: store.placedEdges,
      gridSize: store.gridSize, areaLevel: store.areaLevel,
    }, fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const houseAsset = getRuntimeAsset(136)
    const gateAsset = getRuntimeAsset(900002)
    expect(houseAsset?.export?.model).toBeTruthy()
    expect(houseAsset?.key).not.toBe(getRuntimeAsset(1)?.key)
    expect(loadGameModelMock).toHaveBeenCalledWith(houseAsset!.key)
    expect(loadGameModelMock).toHaveBeenCalledWith(gateAsset!.key)
    for (const placedItem of fixedItems) {
      expect(sceneAccess(renderer).items.get(placedItem.id)?.group.userData.modelLoaded).toBe(true)
    }
  })

  it('parses the fixed #136 house bundle with visible geometry and its default base texture', () => {
    const asset = getRuntimeAsset(136)!
    const { root, textureUrls } = loadPublishedModel(136)
    const baseBinding = asset.export!.materials!.find((binding) => binding.texture)!
    const textureFile = resolve('public/spatial-assets', asset.export!.directory, baseBinding.texture!)
    const meshes: THREE.Mesh[] = []
    root.traverse((node) => { if (node instanceof THREE.Mesh && node.visible) meshes.push(node) })
    const baseMesh = meshes.find((mesh) => !Array.isArray(mesh.material) && mesh.material.name === baseBinding.name)

    expect(asset.key).toBe('mysekai/fixture/mdl_ext0001_house_house1')
    expect(asset.source?.modelPath).toContain('mdl_ext0001_house_house1/model.glb')
    expect(readFileSync(textureFile).byteLength).toBeGreaterThan(0)
    expect(meshes.length).toBeGreaterThan(0)
    expect(baseMesh).toBeDefined()
    expect(baseMesh!.geometry.getAttribute('position').count).toBeGreaterThan(0)
    expect(baseMesh!.material).toMatchObject({ name: baseBinding.name, map: expect.any(THREE.Texture) })
    expect(asset.export!.hiddenNodes).toContain('mdl_shadow')
    expect(textureUrls.some((url) => url.endsWith(baseBinding.texture!))).toBe(true)
  })

  it('keeps the fixed house on its footprint while loading or failed, then swaps the native model after retry', async () => {
    const asset = getRuntimeAsset(136)!
    const document = scene([item('fixed-house', 136, 44, 44, { system: true })])
    const nativeModel = new THREE.Group()
    nativeModel.add(new THREE.Mesh(
      new THREE.BoxGeometry(4, 4, 4),
      new THREE.MeshStandardMaterial({ color: '#b6c5ce' }),
    ))
    loadGameModelMock.mockRejectedValueOnce(new Error('house bundle temporarily unavailable'))
      .mockResolvedValueOnce(nativeModel)
    const host = makeHost()
    const { renderer, onAssetError } = createRenderer(host)
    renderer.sync(document, fixtures, null)
    renderer.setCameraState({ target: [0, 0, 0], view: 'top', pixelsPerCell: 24 })

    const initialGroup = sceneAccess(renderer).items.get('fixed-house')!.group
    const fallback = initialGroup.children[0] as THREE.Mesh
    const fallbackGeometry = fallback.geometry as THREE.BoxGeometry
    const fallbackMaterial = fallback.material as THREE.MeshStandardMaterial
    expect(fallbackGeometry.parameters).toMatchObject({
      width: 12 * 0.25 * 0.94,
      height: 0.008,
      depth: 12 * 0.25 * 0.94,
    })
    expect(fallback.position.y).toBeCloseTo(0.004)
    expect(fallbackMaterial.transparent).toBe(true)
    expect(fallbackMaterial.opacity).toBeLessThan(1)
    expect(renderer.hit(640, 360)).toMatchObject({ x: 50, y: 50, id: 'fixed-house' })

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onAssetError).toHaveBeenCalledWith(expect.stringContaining('模型加载失败'))
    expect(fallback.parent).toBe(initialGroup)
    expect(renderer.hit(640, 360)).toMatchObject({ x: 50, y: 50, id: 'fixed-house' })

    requestModelRetry(asset.key)
    renderer.sync(document, fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const recoveredGroup = sceneAccess(renderer).items.get('fixed-house')!.group
    expect(recoveredGroup).not.toBe(initialGroup)
    expect(recoveredGroup.userData.modelLoaded).toBe(true)
    expect(recoveredGroup.children).toEqual([nativeModel])
    expect(initialGroup.parent).toBeNull()
    expect(renderer.hit(640, 360)).toMatchObject({ x: 50, y: 50, id: 'fixed-house' })
  })
})

describe('SpatialRenderer ground appearance', () => {
  it('keeps the neutral board by default and reuses the lazy grass texture across toggles and board rebuilds', async () => {
    const texture = new THREE.Texture()
    const disposeTexture = vi.spyOn(texture, 'dispose')
    const loadTexture = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync')
      .mockResolvedValue(texture as THREE.Texture<HTMLImageElement>)
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(scene([item('table', 7, 10, 10)]), fixtures, null)
    const access = renderer as unknown as { board: THREE.Group; items: Map<string, { group: THREE.Group }> }
    const neutralMesh = access.board.children[0] as THREE.Mesh
    const neutralMaterial = neutralMesh.material as THREE.MeshStandardMaterial
    const table = access.items.get('table')!.group

    expect(neutralMaterial.color.getHexString()).toBe('d9ddd8')
    expect(neutralMaterial.roughness).toBe(1)
    expect(loadTexture).not.toHaveBeenCalled()

    await expect(renderer.setGroundStyle('grass')).resolves.toBe(true)
    const grass = access.board.children.find((child) => child.userData.groundStyle === 'grass') as THREE.Mesh
    expect(grass).toBeDefined()
    expect((grass.material as THREE.MeshStandardMaterial).map).toBe(texture)
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(texture.wrapS).toBe(THREE.RepeatWrapping)
    expect(texture.wrapT).toBe(THREE.RepeatWrapping)
    expect(texture.repeat.x).toBe(100 / 16)
    expect(texture.repeat.y).toBe(100 / 16)
    expect(loadTexture).toHaveBeenCalledTimes(1)
    expect(loadTexture.mock.calls[0][0]).toContain('grass-texture.png')
    expect(access.items.get('table')!.group).toBe(table)

    await expect(renderer.setGroundStyle('neutral')).resolves.toBe(true)
    expect(access.board.children.some((child) => child.userData.groundStyle === 'grass')).toBe(false)
    expect(disposeTexture).not.toHaveBeenCalled()
    await expect(renderer.setGroundStyle('grass')).resolves.toBe(true)
    expect(loadTexture).toHaveBeenCalledTimes(1)
    expect((access.board.children.find((child) => child.userData.groundStyle === 'grass') as THREE.Mesh).material)
      .toMatchObject({ map: texture })

    renderer.sync(scene([item('table', 7, 10, 10)], [], 48), fixtures, null)
    const rebuiltGrass = access.board.children.find((child) => child.userData.groundStyle === 'grass') as THREE.Mesh
    expect(rebuiltGrass).toBeDefined()
    expect(texture.repeat.x).toBe(3)
    expect(texture.repeat.y).toBe(3)
    expect(access.items.get('table')!.group).toBe(table)

    renderer.dispose()
    expect(disposeTexture).toHaveBeenCalledTimes(1)
  })

  it('disposes a texture that finishes loading after renderer teardown', async () => {
    let resolveTexture!: (texture: THREE.Texture<HTMLImageElement>) => void
    const texture = new THREE.Texture()
    const disposeTexture = vi.spyOn(texture, 'dispose')
    vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(() =>
      new Promise((resolve) => { resolveTexture = resolve }),
    )
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(systemOnlyScene(), fixtures, null)
    const loading = renderer.setGroundStyle('grass')
    renderer.dispose()
    resolveTexture(texture as THREE.Texture<HTMLImageElement>)

    await expect(loading).resolves.toBe(false)
    expect(disposeTexture).toHaveBeenCalledTimes(1)
    expect((renderer as unknown as { board: THREE.Group }).board.children.some((child) => child.userData.groundStyle === 'grass')).toBe(false)
  })
})

describe('SpatialRenderer scene previews', () => {
  it('filters placed items and fences across sync while preserving support visibility', () => {
    const document = scene([
      item('clear-support', 595, 10, 10),
      item('table', 7, 14, 10),
    ], [edge('fence', 20, 20)])
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.setSupportsVisible(false)
    renderer.setHiddenIds(new Set(['clear-support', 'fence']))
    renderer.sync(document, fixtures, 'clear-support')

    const access = sceneAccess(renderer)
    const clearSupport = access.items.get('clear-support')!.group
    const table = access.items.get('table')!.group
    expect(clearSupport.visible).toBe(false)
    expect(table.visible).toBe(true)
    expect(access.selection.visible).toBe(false)
    expect(clearSupport.parent).not.toBeNull()

    const updated = scene([
      item('clear-support', 595, 10, 10),
      item('table', 7, 14, 10),
    ], [edge('fence', 21, 20)])
    renderer.sync(updated, fixtures, 'clear-support')
    const updatedFence = access.edges.children.find((child) => child.userData.instanceId === 'fence')
    expect(access.items.get('clear-support')!.group).toBe(clearSupport)
    expect(updatedFence?.visible).toBe(false)

    renderer.setSupportsVisible(true)
    expect(clearSupport.visible).toBe(false)
    renderer.setHiddenIds(new Set(['fence']))
    expect(clearSupport.visible).toBe(true)
    expect(access.selection.visible).toBe(true)
    expect(updatedFence?.visible).toBe(false)

    renderer.setHiddenIds(new Set())
    expect(updatedFence?.visible).toBe(true)
  })

  it('hides scene preview ghosts by ID while keeping new previews and restoring on clear', () => {
    const base = scene([
      item('clear-support', 595, 10, 10),
      item('table', 7, 14, 10),
    ], [edge('fence', 20, 20)])
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(base, fixtures, 'clear-support')
    renderer.setSupportsVisible(false)
    renderer.setHiddenIds(new Set(['clear-support', 'fence']))

    const proposed = scene([
      item('clear-support', 595, 12, 10),
      item('new-item', 7, 22, 22),
    ])
    renderer.showScenePreview(proposed, ['clear-support', 'new-item', 'fence'], true)
    const access = sceneAccess(renderer)
    expect(previewObject(renderer, 'clear-support').visible).toBe(false)
    expect(previewObject(renderer, 'new-item').visible).toBe(true)
    expect(access.preview.children.find((child) => child.userData.instanceId === 'fence')?.visible).toBe(false)

    renderer.setHiddenIds(new Set(['clear-support', 'fence', 'new-item']))
    expect(previewObject(renderer, 'new-item').visible).toBe(false)
    renderer.setHiddenIds(new Set(['clear-support', 'fence']))
    expect(previewObject(renderer, 'new-item').visible).toBe(true)

    renderer.showScenePreview(null)
    expect(access.preview.children).toHaveLength(0)
    expect(access.items.get('clear-support')!.group.visible).toBe(false)
    expect(access.edges.children.find((child) => child.userData.instanceId === 'fence')?.visible).toBe(false)
    renderer.setSupportsVisible(true)
    expect(access.items.get('clear-support')!.group.visible).toBe(false)
    renderer.setHiddenIds(new Set())
    expect(access.items.get('clear-support')!.group.visible).toBe(true)
    expect(access.edges.children.find((child) => child.userData.instanceId === 'fence')?.visible).toBe(true)
  })

  it('does not return hidden item or fence geometry from ray picking and restores both', () => {
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(scene([item('house', 136, 44, 44, { system: true })]), fixtures, null)
    renderer.setCameraState({ target: [0, 0, 0], view: 'top', pixelsPerCell: 24 })
    expect(renderer.hit(640, 360)?.id).toBe('house')
    renderer.setHiddenIds(new Set(['house']))
    expect(renderer.hit(640, 360)?.id).not.toBe('house')
    renderer.setHiddenIds(new Set())
    expect(renderer.hit(640, 360)?.id).toBe('house')

    renderer.sync(scene([], [edge('fence', 50, 50)]), fixtures, null)
    renderer.setCameraState({ target: [0.125, 0, 0], view: 'top', pixelsPerCell: 24 })
    expect(renderer.hit(640, 360)?.id).toBe('fence')
    renderer.setHiddenIds(new Set(['fence']))
    expect(renderer.hit(640, 360)?.id).not.toBe('fence')
    renderer.setHiddenIds(new Set())
    expect(renderer.hit(640, 360)?.id).toBe('fence')
  })

  it('applies approximate clear support translucency per instance and preserves support visibility', async () => {
    const source = new THREE.Group()
    const sourceMaterial = new THREE.MeshStandardMaterial({ color: '#ffffff', opacity: 1, transparent: false })
    const sourceMesh = new THREE.Mesh(new THREE.BoxGeometry(), sourceMaterial)
    sourceMesh.castShadow = true
    source.add(sourceMesh)
    loadGameModelMock.mockImplementation(async () => source.clone(true))
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(scene([item('clear-a', 595, 10, 10), item('clear-b', 595, 12, 10)]), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const firstGroup = previewAccess(renderer).items.get('clear-a')!.group
    const secondGroup = previewAccess(renderer).items.get('clear-b')!.group
    const firstMesh = (firstGroup.children[0] as THREE.Group).children[0] as THREE.Mesh
    const secondMesh = (secondGroup.children[0] as THREE.Group).children[0] as THREE.Mesh
    const firstMaterial = firstMesh.material as THREE.MeshStandardMaterial
    const secondMaterial = secondMesh.material as THREE.MeshStandardMaterial
    expect(firstMaterial).not.toBe(sourceMaterial)
    expect(secondMaterial).not.toBe(sourceMaterial)
    expect(secondMaterial).not.toBe(firstMaterial)
    expect(firstMaterial).toMatchObject({ transparent: true, opacity: 0.35 })
    expect(secondMaterial).toMatchObject({ transparent: true, opacity: 0.35 })
    expect(firstMesh.castShadow).toBe(false)
    expect(sourceMaterial).toMatchObject({ transparent: false, opacity: 1 })
    expect(sourceMesh.castShadow).toBe(true)

    renderer.setSupportsVisible(false)
    expect(firstGroup.visible).toBe(false)
    expect(secondGroup.visible).toBe(false)
    renderer.setSupportsVisible(true)
    expect(firstGroup.visible).toBe(true)
    expect(secondGroup.visible).toBe(true)
  })

  it('keeps cached model resources unchanged in a tinted move preview', async () => {
    const model = new THREE.Group()
    const bone = new THREE.Bone()
    bone.name = 'fixture-bone'
    model.add(bone)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0], 4))
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0], 4))
    const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial({ color: '#ffffff' }))
    mesh.bind(new THREE.Skeleton([bone]))
    model.add(mesh)
    loadGameModelMock.mockResolvedValue(model)
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(scene([item('table', 7, 10, 10)]), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const originalGroup = previewAccess(renderer).items.get('table')!.group
    let originalMesh: THREE.SkinnedMesh | undefined
    originalGroup.traverse((node) => { if (node instanceof THREE.SkinnedMesh) originalMesh = node })
    expect(originalMesh).toBeDefined()
    const originalSkinnedMesh = originalMesh!
    const originalMaterial = originalSkinnedMesh.material as THREE.MeshStandardMaterial
    const originalGeometry = originalSkinnedMesh.geometry
    const originalBone = originalSkinnedMesh.skeleton.bones[0]
    const moved = scene([item('table', 7, 14, 16)])
    renderer.showScenePreview(moved, ['table'], true)
    const previewGroup = previewObject(renderer, 'table')
    let previewMesh: THREE.SkinnedMesh | undefined
    previewGroup.traverse((node) => { if (node instanceof THREE.SkinnedMesh) previewMesh = node })
    expect(previewMesh).toBeDefined()
    const previewSkinnedMesh = previewMesh!

    expect(previewSkinnedMesh.geometry).not.toBe(originalGeometry)
    expect(previewSkinnedMesh.material).not.toBe(originalMaterial)
    expect(previewSkinnedMesh.skeleton.bones[0]).toBe(previewGroup.getObjectByName('fixture-bone'))
    expect(previewSkinnedMesh.skeleton.bones[0]).not.toBe(originalBone)
    expect(originalMaterial.color.getHexString()).toBe('ffffff')
    const previewMaterial = previewSkinnedMesh.material as THREE.MeshStandardMaterial
    expect(previewMaterial.color.getHexString()).not.toBe('ffffff')
    expect(previewMaterial.transparent).toBe(true)
    expect(previewMaterial.emissive.getHexString()).toBe('2ea8ee')
  })

  it('hides the selection footprint while the selected item is previewed and restores it on clear', () => {
    const base = scene([item('table', 7, 10, 10)])
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(base, fixtures, 'table')
    expect(sceneAccess(renderer).selection.visible).toBe(true)

    const moved = planCommand(base, { type: 'move', id: 'table', x: 14, y: 14 })
    renderer.showScenePreview(moved.document, moved.affectedIds, moved.ok)
    expect(sceneAccess(renderer).selection.visible).toBe(false)

    renderer.showScenePreview(null)
    expect(sceneAccess(renderer).selection.visible).toBe(true)
  })

  it('renders moved parent and child previews with proposed positions, rotation, and elevation', () => {
    const base = scene([
      item('table', 7, 10, 10),
      item('lamp', 15, 10, 10, { supportId: 'table' }),
    ])
    const moved = planCommand(base, { type: 'move', id: 'table', x: 12, y: 14 })
    expect(moved.ok).toBe(true)
    const rotated = planCommand(moved.document, { type: 'rotate', id: 'table', direction: 'cw' })
    expect(rotated.ok).toBe(true)

    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(base, fixtures, null)
    const originalItems = previewAccess(renderer).items
    const tableBefore = originalItems.get('table')!.group.position.clone()
    const lampBefore = originalItems.get('lamp')!.group.position.clone()

    renderer.showScenePreview(rotated.document, rotated.affectedIds, true)

    const tablePreview = previewObject(renderer, 'table')
    const lampPreview = previewObject(renderer, 'lamp')
    expect(tablePreview.position.x).toBeCloseTo((12 + 1 - 50) * 0.25)
    expect(tablePreview.position.z).toBeCloseTo((14 + 1 - 50) * 0.25)
    expect(tablePreview.rotation.y).toBeCloseTo(-Math.PI / 2)
    expect(lampPreview.position.x).toBeCloseTo((13 + 0.5 - 50) * 0.25)
    expect(lampPreview.position.y).toBeCloseTo(0.35)
    expect(lampPreview.position.z).toBeCloseTo((14 + 0.5 - 50) * 0.25)
    expect(lampPreview.rotation.y).toBeCloseTo(-Math.PI / 2)
    expect(originalItems.get('table')!.group.visible).toBe(false)
    expect(originalItems.get('lamp')!.group.visible).toBe(false)
    expect(originalItems.get('table')!.group.position).toEqual(tableBefore)
    expect(originalItems.get('lamp')!.group.position).toEqual(lampBefore)
    expect(base.placedItems.table).toMatchObject({ x: 10, y: 10, rotation: 0 })
  })

  it('shows an overwritten root as a removal ghost and includes proposed fence edges', () => {
    const base = scene([item('old-chair', 999, 4, 4)], [], 10)
    const replacement = planCommand(base, {
      type: 'place', id: 'new-chair', fixtureId: 999, x: 4, y: 4, rotation: 0, overwrite: true,
    })
    expect(replacement.ok).toBe(true)
    const fence = planFence(replacement.document, [edge('corner-edge', 6, 6)], false)
    expect(fence.ok).toBe(true)
    const affectedIds = [...new Set([...replacement.affectedIds, ...fence.affectedIds])].sort()

    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(base, fixtures, null)
    renderer.showScenePreview(fence.document, affectedIds, true)

    expect(affectedIds).toEqual(['corner-edge', 'new-chair', 'old-chair'])
    expect(previewObject(renderer, 'old-chair').userData.previewColor).toBe(PREVIEW_INVALID_COLOR)
    expect(previewObject(renderer, 'new-chair').userData.previewColor).toBe(PREVIEW_VALID_COLOR)
    expect(previewAccess(renderer).items.get('old-chair')!.group.visible).toBe(false)
    const edgeGhost = previewAccess(renderer).preview.children.find((child) =>
      child instanceof THREE.Mesh && child.geometry.type === 'BoxGeometry' &&
      (child.geometry as THREE.BoxGeometry).parameters.height === 0.22,
    ) as THREE.Mesh | undefined
    expect(edgeGhost).toBeDefined()
    expect((edgeGhost!.material as THREE.MeshBasicMaterial).color.getHexString()).toBe(PREVIEW_VALID_COLOR.slice(1))
    expect(edgeGhost!.position.x).toBeCloseTo(0.375)
    expect(edgeGhost!.position.z).toBeCloseTo(0.25)
    expect(base.placedItems).toHaveProperty('old-chair')
  })

  it('cancels previews without changing original resources or support visibility', () => {
    const base = scene([
      item('support', 595, 10, 10),
      item('lamp', 15, 10, 10, { supportId: 'support' }),
    ])
    const plan = planCommand(base, { type: 'move', id: 'support', x: 20, y: 21 })
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(base, fixtures, null)
    renderer.setSupportsVisible(false)

    const access = previewAccess(renderer)
    const originalGroup = access.items.get('support')!.group
    const originalMesh = originalGroup.children[0] as THREE.Mesh
    const originalGeometry = originalMesh.geometry
    const originalMaterial = originalMesh.material
    expect(originalGroup.visible).toBe(false)

    renderer.showScenePreview(plan.document, plan.affectedIds, true)
    const ghost = previewObject(renderer, 'support')
    const ghostMesh = ghost.children[0] as THREE.Mesh
    expect(ghost.visible).toBe(true)
    expect(ghostMesh.geometry).not.toBe(originalGeometry)
    expect(ghostMesh.material).not.toBe(originalMaterial)
    expect(access.items.get('support')!.group.visible).toBe(false)

    renderer.showScenePreview(null)

    expect(access.preview.children).toHaveLength(0)
    expect(access.previewIds.size).toBe(0)
    expect(access.items.get('support')!.group).toBe(originalGroup)
    expect(originalGroup.visible).toBe(false)
    expect(originalMesh.geometry).toBe(originalGeometry)
    expect(originalMesh.material).toBe(originalMaterial)
    expect(originalGroup.position.x).toBeCloseTo((10 + 0.5 - 50) * 0.25)
  })

  it.each([111, 544, 560])('maps four atlas slots and refreshes native connection state for road %i', async (fixtureId) => {
    loadGameModelMock.mockImplementation(async () => roadModel())
    const host = makeHost()
    const { renderer } = createRenderer(host)
    const firstRoad = item('road-a', fixtureId, 10, 10)
    renderer.sync(scene([firstRoad]), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const cell = roadCell(renderer, 'road-a', 'road-cell-1-0')
    const originalRoadGroup = sceneAccess(renderer).items.get('road-a')?.group
    const materials = cell.material as THREE.MeshStandardMaterial[]
    expect(materials).toHaveLength(4)
    expect(materials[0].map?.repeat.toArray()).toEqual([0.5, 0.5])
    expect(materials[0].map?.offset.toArray()).toEqual([0.5, 0.5])
    expect(materials[0].alphaTest).toBe(0.5)
    expect(materials[1].map?.offset.toArray()).toEqual([0, 0])
    expect(materials[1].alphaTest).toBe(0.5)
    expect(materials[2].map?.offset.toArray()).toEqual([0.5, 0])
    expect(materials[2].alphaTest).toBe(0)
    expect(new Set(materials.map((material) => material.map)).size).toBe(4)

    const neighbor = item('road-b', fixtureId, 12, 10)
    renderer.sync(scene([firstRoad, neighbor]), fixtures, null)
    expect(sceneAccess(renderer).items.get('road-a')?.group).toBe(originalRoadGroup)
    expect(materials[1].map?.offset.toArray()).toEqual([0, 0.5])
    expect(materials[3].map?.offset.toArray()).toEqual([0.5, 0])
    expect(materials[3].alphaTest).toBe(0)
    expect(materials[3].userData.roadConnections).toMatchObject({ L: true, U: true, R: true })

    renderer.sync(scene([firstRoad]), fixtures, null)
    expect(materials[1].map?.offset.toArray()).toEqual([0, 0])
    expect(materials[3].alphaTest).toBe(0.5)

    const rotated = { ...item('rotated-road', fixtureId, 10, 10), rotation: 90 as const }
    const northNeighbor = item('north-road', fixtureId, 10, 12)
    renderer.sync(scene([rotated, northNeighbor]), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const rotatedCell = roadCell(renderer, 'rotated-road', 'road-cell-1-1')
    const rotatedMaterial = (rotatedCell.material as THREE.MeshStandardMaterial[])[2]
    expect(rotatedMaterial.userData.roadConnections.L).toBe(true)
    const worldCenter = rotatedCell.getWorldPosition(new THREE.Vector3())
    expect(worldCenter.x).toBeCloseTo((10.5 - 50) * 0.25)
    expect(worldCenter.z).toBeCloseTo((11.5 - 50) * 0.25)
  })

  it('updates compiled road shader uniforms from world-space cells and preserves authored hooks across edits', async () => {
    const authoredShaderHook = vi.fn((shader: Parameters<THREE.Material['onBeforeCompile']>[0]) => {
      shader.fragmentShader += '\n// authored road shader hook'
    })
    const authoredProgramKey = vi.fn(() => 'authored-road')
    loadGameModelMock.mockImplementation(async () => roadModel(new THREE.Texture(), (material) => {
      material.onBeforeCompile = authoredShaderHook
      material.customProgramCacheKey = authoredProgramKey
    }))
    const host = makeHost()
    const { renderer } = createRenderer(host)
    const firstRoad = item('road-a', 111, 10, 10)
    renderer.sync(scene([firstRoad]), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const cell = roadCell(renderer, 'road-a', 'road-cell-1-0')
    const material = (cell.material as THREE.MeshStandardMaterial[])[2]
    const shader = compileRoadShaderHook(material)

    expect(authoredShaderHook).toHaveBeenCalledTimes(1)
    expect(material.customProgramCacheKey()).toBe('authored-road|mysekai-road-edge-v1')
    expect(shader.vertexShader).toContain('vRoadWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    expect(shader.vertexShader).toContain('vRoadRawUv = MAP_UV;')
    expect(shader.fragmentShader).toContain('// authored road shader hook')
    expect(shader.fragmentShader).not.toContain('#include <map_fragment>')
    expect(shader.fragmentShader).toContain('vRoadWorldPosition.xz * uRoadTextureScale')
    expect(shader.fragmentShader).toContain('uRoadAlphaTransform')
    expect(shader.fragmentShader).toContain('mix(1.0 - uRoadEdgeShadowIntensity, 1.0, roadEdgeMask)')
    expect(shader.fragmentShader).toContain('vRoadWorldPosition.xz - uRoadCellCenter')

    const cellCenter = shader.uniforms.uRoadCellCenter.value as THREE.Vector2
    const connections = shader.uniforms.uRoadConnections.value as THREE.Vector4
    const alphaTransform = shader.uniforms.uRoadAlphaTransform.value as THREE.Vector4
    expect(cellCenter.toArray()).toEqual([(11.5 - 50) * 0.25, (10.5 - 50) * 0.25])
    expect(connections.toArray()).toEqual([0, 1, 1, 0])
    expect(alphaTransform.toArray()).toEqual([0.5, 0.5, 0.5, 0])

    renderer.sync(scene([firstRoad, item('road-b', 111, 12, 10)]), fixtures, null)
    expect(shader.uniforms.uRoadConnections.value).toBe(connections)
    expect(connections.toArray()).toEqual([1, 1, 1, 0])
    expect(alphaTransform.toArray()).toEqual([0.5, 0.5, 0.5, 0])
    const seSlotMaterial = (cell.material as THREE.MeshStandardMaterial[])[1]
    const seSlotShader = compileRoadShaderHook(seSlotMaterial)
    expect((seSlotShader.uniforms.uRoadAlphaTransform.value as THREE.Vector4).toArray()).toEqual([0.5, 0.5, 0, 0.5])
    await new Promise((resolve) => setTimeout(resolve, 0))
    const adjacentCell = roadCell(renderer, 'road-b', 'road-cell-0-0')
    const adjacentMaterial = (adjacentCell.material as THREE.MeshStandardMaterial[])[2]
    const adjacentShader = compileRoadShaderHook(adjacentMaterial)
    expect((adjacentShader.uniforms.uRoadConnections.value as THREE.Vector4).toArray()).toEqual([1, 1, 1, 0])

    renderer.sync(scene([firstRoad, item('mixed-road', 544, 12, 10)]), fixtures, null)
    expect(connections.toArray()).toEqual([0, 1, 1, 0])
    const rotatedRoad = { ...item('rotated-road', 111, 10, 10), rotation: 90 as const }
    renderer.sync(scene([rotatedRoad, item('north-road', 111, 10, 12)]), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const rotatedCell = roadCell(renderer, 'rotated-road', 'road-cell-1-1')
    const rotatedMaterial = (rotatedCell.material as THREE.MeshStandardMaterial[])[2]
    const rotatedShader = compileRoadShaderHook(rotatedMaterial)
    const rotatedConnections = rotatedShader.uniforms.uRoadConnections.value as THREE.Vector4
    expect(rotatedConnections.z).toBe(1)
    expect((rotatedShader.uniforms.uRoadCellCenter.value as THREE.Vector2).toArray()).toEqual([
      (10.5 - 50) * 0.25,
      (11.5 - 50) * 0.25,
    ])
  })

  it('keeps same-mesh road styles disconnected at mixed-style boundaries', async () => {
    loadGameModelMock.mockImplementation(async () => roadModel())
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(scene([item('road-soil', 111, 10, 10), item('road-red-tile', 544, 12, 10)]), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const boundary = roadCell(renderer, 'road-soil', 'road-cell-1-0')
    const materials = boundary.material as THREE.MeshStandardMaterial[]
    expect(materials[1].userData.roadConnections.L).toBe(false)
    expect(materials[3].userData.roadConnections.L).toBe(false)
    expect(materials[3].alphaTest).toBe(0.5)
  })

  it('connects real published brick road tiles seamlessly at outer corners, shared seams, and L-turns', async () => {
    const prototype = loadPublishedModel(113).root
    loadGameModelMock.mockImplementation(async () => prototype.clone(true) as THREE.Group)
    const host = makeHost()
    const { renderer } = createRenderer(host)

    const cellByLocal = (itemId: string, localX: number, localZ: number): THREE.Mesh => {
      let match: THREE.Mesh | null = null
      sceneAccess(renderer).items.get(itemId)?.group.traverse((node) => {
        const local = node.userData.roadLocalCell as [number, number] | undefined
        if (node instanceof THREE.Mesh && local && local[0] === localX && local[1] === localZ) match = node
      })
      if (!match) throw new Error(`Missing local cell (${localX},${localZ}) on ${itemId}`)
      return match
    }

    // Isolated 2x2 brick road: outer corners clip at (0,0), center intersection is solid fill at (0.5,0) with alphaTest 0
    renderer.sync(scene([item('brick-a', 113, 10, 10)]), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const outerSlots: [number, number, number][] = [[0, 0, 0], [1, 0, 1], [0, 1, 2], [1, 1, 3]]
    const innerSlots: [number, number, number][] = [[0, 0, 3], [1, 0, 2], [0, 1, 1], [1, 1, 0]]
    for (const [lx, lz, slot] of outerSlots) {
      const mat = (cellByLocal('brick-a', lx, lz).material as THREE.MeshStandardMaterial[])[slot]
      expect(mat.map?.offset.toArray()).toEqual([0, 0])
      expect(mat.alphaTest).toBe(0.5)
    }
    for (const [lx, lz, slot] of innerSlots) {
      const mat = (cellByLocal('brick-a', lx, lz).material as THREE.MeshStandardMaterial[])[slot]
      expect(mat.map?.offset.toArray()).toEqual([0.5, 0])
      expect(mat.alphaTest).toBe(0)
    }

    // L-turn: (10,10) + east (12,10) + north (10,12) seals seams and cuts concave corner cleanly at (11,11) LU slot
    renderer.sync(scene([
      item('brick-a', 113, 10, 10),
      item('brick-e', 113, 12, 10),
      item('brick-n', 113, 10, 12),
    ]), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const concaveCornerMat = (cellByLocal('brick-a', 1, 1).material as THREE.MeshStandardMaterial[])[3]
    expect(concaveCornerMat.userData.roadConnections).toMatchObject({ U: true, L: true, LU: false })
    expect(concaveCornerMat.map?.offset.toArray()).toEqual([0.5, 0])
    expect(concaveCornerMat.alphaTest).toBe(0.5)

    const seamMat = (cellByLocal('brick-a', 1, 0).material as THREE.MeshStandardMaterial[])[3]
    expect(seamMat.userData.roadConnections).toMatchObject({ U: true, L: true, LU: true })
    expect(seamMat.map?.offset.toArray()).toEqual([0.5, 0])
    expect(seamMat.alphaTest).toBe(0)
  })

  it('disposes per-cell road texture transforms when a road is erased', async () => {
    const sourceMap = new THREE.Texture()
    const disposeSource = vi.spyOn(sourceMap, 'dispose')
    loadGameModelMock.mockImplementation(async () => roadModel(sourceMap))
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(scene([item('road', 111, 10, 10)]), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const roadTextures = new Set<THREE.Texture>()
    sceneAccess(renderer).items.get('road')?.group.traverse((node) => {
      if (node instanceof THREE.Mesh && Array.isArray(node.material)) {
        node.material.forEach((material) => {
          const map = (material as THREE.MeshStandardMaterial).map
          if (map) roadTextures.add(map)
        })
      }
    })
    expect(roadTextures.size).toBe(16)
    const disposeRoadTexture = [...roadTextures].map((texture) => vi.spyOn(texture, 'dispose'))
    renderer.sync(scene([]), fixtures, null)

    expect(disposeRoadTexture.every((dispose) => dispose.mock.calls.length === 1)).toBe(true)
    expect(disposeSource).not.toHaveBeenCalled()
  })

  it.each(['h', 'v'] as const)('renders the native fence assembly on a %s edge', async (orientation) => {
    const asset = getRuntimeAsset(116)
    expect(asset?.export?.model).toBeTruthy()
    expect(getFixtureAppearance(116).assetKey).toBe(asset?.key)
    loadGameModelMock.mockImplementation(async () => nativeFenceModel())
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(scene([], [edge(`fence-${orientation}`, 5, 7, orientation)]), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(loadGameModelMock).toHaveBeenCalledWith(asset!.key)
    expect(sceneAccess(renderer).edges.children[0].userData.instanceId).toBe(`fence-${orientation}`)
    const assemblies = fenceAssemblies(renderer)
    expect(assemblies).toHaveLength(2)
    expect(assemblies.every((assembly) => assembly.userData.modelLoaded)).toBe(true)
    expect(assemblies.map((assembly) => visibleVariantNames(assembly))).toContainEqual(['center', 'short_left'])
    expect(assemblies.map((assembly) => visibleVariantNames(assembly))).toContainEqual(['center', 'short_right'])
    for (const assembly of assemblies) {
      const model = assembly.children.find((child) => child.userData.fenceConnections) as THREE.Group
      expect(assembly.rotation.y).toBeCloseTo(orientation === 'v' ? -Math.PI / 2 : 0)
      expect(model.scale.x).toBeCloseTo(0.5)
    }
  })

  it.each([114, 115, 116, 117, 701, 702, 703])('keeps the published fence %i geometry continuous through editor junctions', async (fixtureId) => {
    const prototype = loadPublishedFenceModel(fixtureId)
    loadGameModelMock.mockImplementation(async () => prototype.clone(true) as THREE.Group)
    const host = makeHost()
    const { renderer } = createRenderer(host)
    const lTurns = Array.from({ length: 4 }, (_, rotation) => {
      const origin: [number, number] = [2 + rotation * 4, 14]
      const segments: [[number, number], [number, number]][] = [
        [origin, [origin[0] + 1, origin[1]]],
        [[origin[0] + 1, origin[1]], [origin[0] + 1, origin[1] + 1]],
      ]
      return segments.map(([start, end], index) => edgeBetween(
        `turn-${rotation}-${index}`, rotatePoint(start, rotation, origin), rotatePoint(end, rotation, origin), fixtureId,
      ))
    }).flat()
    const edges = [
      edge('isolated', 22, 14, 'h', fixtureId), ...lTurns,
      edge('straight-west', 4, 6, 'h', fixtureId), edge('straight-east', 5, 6, 'h', fixtureId),
      edge('turn-horizontal', 10, 6, 'h', fixtureId), edge('turn-vertical', 11, 6, 'v', fixtureId),
      edge('tee-west', 17, 6, 'h', fixtureId), edge('tee-east', 18, 6, 'h', fixtureId), edge('tee-north', 18, 6, 'v', fixtureId),
      edge('cross-west', 24, 6, 'h', fixtureId), edge('cross-east', 25, 6, 'h', fixtureId),
      edge('cross-south', 25, 5, 'v', fixtureId), edge('cross-north', 25, 6, 'v', fixtureId),
    ]
    renderer.sync(scene([], edges, 40), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const assemblies = fenceAssemblies(renderer)
    expect(assemblies.every((assembly) => assembly.userData.modelLoaded)).toBe(true)
    expect(new Set(assemblies.map((assembly) => `${assembly.userData.vertexX}:${assembly.userData.vertexZ}`)).size).toBe(assemblies.length)
    assertEdgesHaveContinuousWings(assemblies, edges, 40)
    expect(sceneAccess(renderer).edges.children.every((group) => group.children.some((child) => child.userData.hitTarget))).toBe(true)
  })

  it.each([114, 115, 116, 117, 701, 702, 703])('projects directional return roles from real fence %i geometry', async (fixtureId) => {
    const prototype = loadPublishedFenceModel(fixtureId)
    loadGameModelMock.mockImplementation(async () => prototype.clone(true) as THREE.Group)
    const host = makeHost()
    const { renderer } = createRenderer(host)
    const incoming = edgeBetween('incoming', [5, 6], [6, 6], fixtureId)
    const turn = edgeBetween('turn', [6, 6], [6, 7], fixtureId)
    renderer.sync(scene([], [incoming, turn], 40), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const assemblies = fenceAssemblies(renderer)
    const returned = assemblies.find((assembly) => assembly.userData.assemblyKind === 'return')
    expect(returned).toBeDefined()
    expect(returned?.userData.ownerEdgeId).toBe('incoming')
    expect(returned?.userData.anchorX).toBe(5.5)
    expect(returned?.userData.anchorZ).toBe(6)
    expect(returned?.userData.activeWings).toEqual(['short_left', 'short_left_up'])
    expect(returned?.userData.activePoles).toEqual(['left', 'left_up'])
    expect(returned?.userData.modelLoaded).toBe(true)
    expect(returned?.parent?.userData.instanceId).toBe('incoming')

    const shortLeft = visibleVariantBounds(returned!, 'short_left')[0]
    const shortLeftUp = visibleVariantBounds(returned!, 'short_left_up')[0]
    expect((shortLeft.min.x / 0.25) + 20).toBeCloseTo(5.5, 2)
    expect((shortLeft.max.x / 0.25) + 20).toBeCloseTo(6, 2)
    expect((shortLeft.getCenter(new THREE.Vector3()).z / 0.25) + 20).toBeCloseTo(6, 2)
    expect((shortLeftUp.min.z / 0.25) + 20).toBeCloseTo(6, 2)
    expect((shortLeftUp.max.z / 0.25) + 20).toBeCloseTo(6.5, 2)
    expect((shortLeftUp.getCenter(new THREE.Vector3()).x / 0.25) + 20).toBeCloseTo(6, 2)

    const junction = assemblies.find((assembly) => assembly.userData.assemblyKind === 'vertex' && assembly.userData.vertexX === 6 && assembly.userData.vertexZ === 6)
    expect(junction?.userData.activeWings).toEqual([])
    expect(junction?.userData.activePoles).toEqual([])
    expect(visibleVariantBounds(junction!, 'center')).toHaveLength(0)
    const sidePole = visibleVariantBounds(returned!, 'left')[0].getCenter(new THREE.Vector3())
    const cornerPole = visibleVariantBounds(returned!, 'left_up')[0].getCenter(new THREE.Vector3())
    expect((sidePole.x / 0.25) + 20).toBeCloseTo(6, 2)
    expect((sidePole.z / 0.25) + 20).toBeCloseTo(6, 2)
    expect((cornerPole.x / 0.25) + 20).toBeCloseTo(6, 2)
    expect((cornerPole.z / 0.25) + 20).toBeCloseTo(6.5, 2)
    expect(cornerPole.y).toBeCloseTo(sidePole.y, 2)
    expect(visiblePoleSiteKeys(assemblies, 40)).toEqual(['10:12', '12:12', '12:13', '12:14'])
  })

  it('keeps real mixed fence styles disconnected while drawing one coincident post', async () => {
    const woodAsset = getRuntimeAsset(114)!
    const ironAsset = getRuntimeAsset(116)!
    const models = new Map([
      [woodAsset.key, loadPublishedFenceModel(114)],
      [ironAsset.key, loadPublishedFenceModel(116)],
    ])
    loadGameModelMock.mockImplementation(async (key) => models.get(key)!.clone(true) as THREE.Group)
    const host = makeHost()
    const { renderer } = createRenderer(host)
    const edges = [edge('wood-edge', 9, 10, 'h', 114), edge('iron-edge', 10, 10, 'v', 116)]
    renderer.sync(scene([], edges, 24), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const shared = fenceAssemblies(renderer).filter((assembly) => assembly.userData.vertexX === 10 && assembly.userData.vertexZ === 10)
    expect(shared).toHaveLength(2)
    expect(shared.map((assembly) => assembly.userData.fenceConnections)).toContainEqual({ R: true, L: false, U: false, D: false })
    expect(shared.map((assembly) => assembly.userData.fenceConnections)).toContainEqual({ R: false, L: true, U: false, D: false })
    expect(shared.flatMap(visibleVariantNames).filter((name) => name === 'center')).toHaveLength(1)
    expect(shared.flatMap(visibleVariantNames).filter((name) => name.startsWith('short_'))).toHaveLength(2)
    expect(sceneAccess(renderer).edges.children.map((group) => group.userData.instanceId).sort()).toEqual(['iron-edge', 'wood-edge'])
    assertEdgesHaveContinuousWings(fenceAssemblies(renderer), edges, 24)
  })

  it.each([
    { name: 'isolated', edges: [edge('solo', 5, 5)], poles: 2, defaultWings: 0, shortWings: 2, directionalWings: 0 },
    { name: 'horizontal straight', edges: [edge('left', 5, 5), edge('right', 6, 5)], poles: 2, defaultWings: 1, shortWings: 2, directionalWings: 0 },
    { name: 'vertical straight', edges: [edge('south', 5, 4, 'v'), edge('north', 5, 5, 'v')], poles: 2, defaultWings: 1, shortWings: 2, directionalWings: 0 },
    { name: 'L turn', edges: [edge('horizontal', 5, 5), edge('vertical', 6, 5, 'v')], poles: 2, defaultWings: 0, shortWings: 3, directionalWings: 1 },
    { name: 'T junction', edges: [edge('west', 5, 5), edge('east', 6, 5), edge('north', 6, 5, 'v')], poles: 3, defaultWings: 0, shortWings: 4, directionalWings: 2 },
    { name: 'cross', edges: [edge('west', 5, 5), edge('east', 6, 5), edge('south', 6, 4, 'v'), edge('north', 6, 5, 'v')], poles: 4, defaultWings: 1, shortWings: 8, directionalWings: 0 },
  ])('selects continuous native pole and wing pieces for a $name graph', async ({ edges, poles, defaultWings, shortWings, directionalWings }) => {
    loadGameModelMock.mockImplementation(async () => nativeFenceModel())
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(scene([], edges, 20), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const assemblies = fenceAssemblies(renderer)
    const visibleNames = assemblies.flatMap(visibleVariantNames)
    expect(visibleNames.filter((name) => name === 'center')).toHaveLength(poles)
    expect(visibleNames.filter((name) => name === 'default')).toHaveLength(defaultWings)
    expect(visibleNames.filter((name) => name.startsWith('short_') && !name.includes('_up') && !name.includes('_down') || name.startsWith('short_center_')))
      .toHaveLength(shortWings)
    expect(visibleNames.filter((name) => /^short_(left|right)_(up|down)$/.test(name))).toHaveLength(directionalWings)
    assertEdgesHaveContinuousWings(assemblies, edges, 20)
  })

  it('rotates L turns through four directions without gaps or duplicate posts', async () => {
    loadGameModelMock.mockImplementation(async () => nativeFenceModel())
    const host = makeHost()
    const { renderer } = createRenderer(host)
    const origin: [number, number] = [10, 10]
    const segments: [[number, number], [number, number]][] = [
      [[10, 10], [11, 10]],
      [[11, 10], [11, 11]],
    ]

    for (let rotation = 0; rotation < 4; rotation++) {
      const edges = segments.map(([a, b], index) => edgeBetween(`turn-${rotation}-${index}`, rotatePoint(a, rotation, origin), rotatePoint(b, rotation, origin)))
      renderer.sync(scene([], edges, 32), fixtures, null)
      await new Promise((resolve) => setTimeout(resolve, 0))
      const assemblies = fenceAssemblies(renderer)
      const visibleNames = assemblies.flatMap(visibleVariantNames)
      expect(assemblies).toHaveLength(4)
      expect(visibleNames.filter((name) => name === 'center')).toHaveLength(2)
      expect(visibleNames.filter((name) => name.startsWith('short_'))).toHaveLength(4)
      expect(visibleNames.filter((name) => name === 'default')).toHaveLength(0)
      assertEdgesHaveContinuousWings(assemblies, edges, 32)
      const returned = assemblies.find((assembly) => assembly.userData.assemblyKind === 'return')
      expect(returned?.userData.anchorX).toBeCloseTo([10.5, 9.5, 9.5, 10.5][rotation])
      expect(returned?.userData.anchorZ).toBeCloseTo([10, 11, 10, 9][rotation])
      expect(returned?.userData.activeWings).toEqual([
        ['short_left', 'short_left_up'], ['short_left', 'short_left_down'],
        ['short_right', 'short_right_down'], ['short_right', 'short_right_up'],
      ][rotation])
      expect(returned?.userData.activePoles).toEqual([
        ['left', 'left_up'], ['left', 'left_down'],
        ['right', 'right_down'], ['right', 'right_up'],
      ][rotation])
    }
  })

  it.each([
    {
      name: 'north',
      edges: [edge('west', 9, 10), edge('east', 10, 10), edge('north', 10, 10, 'v')],
      anchor: [10, 10.5], owner: 'north',
      wings: ['short_right', 'short_right_down', 'short_right_up'],
      poles: ['right', 'right_down', 'right_up'],
      sites: ['18:20', '19:20', '20:20', '20:22', '21:20', '22:20'],
    },
    {
      name: 'south',
      edges: [edge('west', 9, 10), edge('east', 10, 10), edge('south', 10, 9, 'v')],
      anchor: [10, 9.5], owner: 'south',
      wings: ['short_left', 'short_left_down', 'short_left_up'],
      poles: ['left', 'left_down', 'left_up'],
      sites: ['18:20', '19:20', '20:18', '20:20', '21:20', '22:20'],
    },
    {
      name: 'east',
      edges: [edge('north', 10, 10, 'v'), edge('south', 10, 9, 'v'), edge('east', 10, 10)],
      anchor: [10.5, 10], owner: 'east',
      wings: ['short_right', 'short_right_up', 'short_right_down'],
      poles: ['right', 'right_up', 'right_down'],
      sites: ['20:18', '20:19', '20:20', '20:21', '20:22', '22:20'],
    },
    {
      name: 'west',
      edges: [edge('north', 10, 10, 'v'), edge('south', 10, 9, 'v'), edge('west', 9, 10)],
      anchor: [9.5, 10], owner: 'west',
      wings: ['short_left', 'short_left_up', 'short_left_down'],
      poles: ['left', 'left_up', 'left_down'],
      sites: ['18:20', '20:18', '20:19', '20:20', '20:21', '20:22'],
    },
  ])('selects the $name T stem and its authored return roles on the published FBX', async ({ edges, anchor, owner, wings, poles, sites }) => {
    const prototype = loadPublishedFenceModel(116)
    loadGameModelMock.mockImplementation(async () => prototype.clone(true) as THREE.Group)
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(scene([], edges, 40), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const assemblies = fenceAssemblies(renderer)
    const returned = assemblies.find((assembly) => assembly.userData.assemblyKind === 'return')
    expect(returned?.userData.anchorX).toBeCloseTo(anchor[0])
    expect(returned?.userData.anchorZ).toBeCloseTo(anchor[1])
    expect(returned?.userData.ownerEdgeId).toBe(owner)
    expect(returned?.parent?.userData.instanceId).toBe(owner)
    expect(returned?.userData.activeWings).toEqual(wings)
    expect(returned?.userData.activePoles).toEqual(poles)
    expect(visiblePoleSiteKeys(assemblies, 40)).toEqual(sites)
    assertEdgesHaveContinuousWings(assemblies, edges, 40)
  })

  it('keeps mixed fixture IDs disconnected and deterministically deduplicates coincident posts', async () => {
    loadGameModelMock.mockImplementation(async () => nativeFenceModel())
    const host = makeHost()
    const { renderer } = createRenderer(host)
    const edges = [edge('a-soil', 9, 10, 'h', 114), edge('b-iron', 10, 10, 'v', 116)]
    renderer.sync(scene([], edges, 24), fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const assemblies = fenceAssemblies(renderer)
    const shared = assemblies.filter((assembly) => assembly.userData.vertexX === 10 && assembly.userData.vertexZ === 10)
    expect(shared).toHaveLength(2)
    expect(shared.every((assembly) => assembly.userData.fenceConnections)).toBe(true)
    expect(shared.reduce((count, assembly) => count + visibleVariantNames(assembly).filter((name) => name === 'center').length, 0)).toBe(1)
    expect(shared.flatMap(visibleVariantNames).filter((name) => name.startsWith('short_'))).toHaveLength(2)
    expect(sceneAccess(renderer).edges.children.map((group) => group.userData.instanceId).sort()).toEqual(['a-soil', 'b-iron'])
    expect(sceneAccess(renderer).edges.children.every((group) => group.children.some((child) => child.userData.hitTarget))).toBe(true)
  })

  it('drops a late fence model after its edge has been removed', async () => {
    let resolveModel!: (model: THREE.Group) => void
    loadGameModelMock.mockReturnValue(new Promise<THREE.Group>((resolve) => { resolveModel = resolve }))
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(scene([], [edge('removed-fence', 5, 7)]), fixtures, null)
    const staleGroup = (renderer as unknown as { edges: THREE.Group }).edges.children[0]
    renderer.sync(scene([]), fixtures, null)
    expect(staleGroup.parent).toBeNull()

    const lateModel = new THREE.Group()
    resolveModel(lateModel)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(lateModel.parent).toBeNull()
    expect((renderer as unknown as { edges: THREE.Group }).edges.children).toHaveLength(0)
  })
})



