import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Object3D } from 'three'
import * as THREE from 'three'
import type { Fixture, PlacedEdge, PlacedItem, SceneDocument } from '../../types/editor'
import { DESIGN_STORAGE_KEY } from '../../persistence/storageKey'
import { useEditorStore } from '../../stores/editorStore'
import { PINNED_FIXTURES } from '../../data/fixtures'
import { CAMERA_VIEW_STORAGE_KEY, saveCameraView } from '../cameraView'
import { SpatialRenderer, type RendererCameraState } from '../renderer'
import { planCommand, planFence } from '../interaction'
import { getFixtureAppearance } from '../modelAvailability'
import { getRuntimeAsset } from '../assetManifest'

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

function edge(id: string, x: number, y: number, orientation: PlacedEdge['orientation'] = 'h'): PlacedEdge {
  return { id, fixtureId: 116, x, y, orientation }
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

function createRenderer(host: Host, onCameraChange = vi.fn<(state: RendererCameraState) => void>()) {
  const renderer = new SpatialRenderer(host.element, vi.fn(), onCameraChange)
  const canvasRect = () => ({ left: 0, top: 0, width: host.element.clientWidth, height: host.element.clientHeight, right: host.element.clientWidth, bottom: host.element.clientHeight, x: 0, y: 0, toJSON: () => ({}) })
  Object.defineProperty(renderer.canvas, 'getBoundingClientRect', { configurable: true, value: canvasRect })
  renderers.push(renderer)
  hosts.push(host)
  return { renderer, onCameraChange }
}

interface RendererPreviewAccess {
  items: Map<string, { signature: string; group: THREE.Group }>
  preview: THREE.Group
  previewIds: Set<string>
}

function previewAccess(renderer: SpatialRenderer): RendererPreviewAccess {
  return renderer as unknown as RendererPreviewAccess
}

function previewObject(renderer: SpatialRenderer, id: string): THREE.Group {
  const group = previewAccess(renderer).preview.children.find((child) => child.userData.instanceId === id)
  if (!group) throw new Error(`Preview object ${id} was not rendered`)
  return group as THREE.Group
}

beforeEach(() => {
  loadGameModelMock.mockReset()
  loadGameModelMock.mockImplementation(async () => new THREE.Group())
  vi.stubGlobal('ResizeObserver', TestResizeObserver)
  TestResizeObserver.instances = []
  oldWindowWidth = window.innerWidth
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
  localStorage.clear()
  useEditorStore.temporal.getState().clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  renderers.forEach((renderer) => renderer.dispose())
  hosts.forEach(({ element }) => element.remove())
  renderers = []
  hosts = []
  useEditorStore.temporal.getState().clear()
  localStorage.clear()
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: oldWindowWidth })
  vi.unstubAllGlobals()
})

describe('SpatialRenderer camera integration', () => {
  it.each(['top', 'angled'] as const)('anchors pointer zoom to the same ground cell in %s view', (view) => {
    const host = makeHost(1024, 563)
    const { renderer } = createRenderer(host)
    renderer.sync(systemOnlyScene(), fixtures, null)
    renderer.setCameraState({ target: [0, 0, 0], view, pixelsPerCell: 24 })
    const before = renderer.hit(640, 430, 0)
    renderer.zoomAt(1.8, 640, 430)
    expect(renderer.hit(640, 430, 0)).toEqual(before)
    expect(renderer.getCameraState().target).not.toEqual([0, 0, 0])
    expect(renderer.getCameraState().pixelsPerCell).toBeCloseTo(43.2)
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
    const saved = { target: [-2.5, 1, 4] as [number, number, number], view: 'angled' as const, pixelsPerCell: 46 }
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
    expect(renderer.setCameraState({ target: [-1.5, 2, 3.25], view: 'top', pixelsPerCell: 37 })).toBe(true)
    const before = renderer.getCameraState()

    renderer.setView('angled')
    expect(renderer.getCameraState()).toMatchObject({ target: before.target, pixelsPerCell: before.pixelsPerCell, view: 'angled' })
    const afterView = renderer.getCameraState()
    host.resize(540, 640)
    TestResizeObserver.instances[0].trigger()
    expect(renderer.getCameraState()).toMatchObject({ target: afterView.target, pixelsPerCell: afterView.pixelsPerCell, view: 'angled' })
  })

  it('pans in the ground plane without changing target elevation and updates zoom reference on viewport resize', () => {
    const host = makeHost()
    const { renderer, onCameraChange } = createRenderer(host)
    renderer.sync(systemOnlyScene(), fixtures, null)
    renderer.setCameraState({ target: [0, 2, 0], view: 'angled', pixelsPerCell: 24 })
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
    expect((previewSkinnedMesh.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('37b883')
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
    expect(previewObject(renderer, 'old-chair').userData.previewColor).toBe('#e66969')
    expect(previewObject(renderer, 'new-chair').userData.previewColor).toBe('#37b883')
    expect(previewAccess(renderer).items.get('old-chair')!.group.visible).toBe(false)
    const edgeGhost = previewAccess(renderer).preview.children.find((child) =>
      child instanceof THREE.Mesh && child.geometry.type === 'BoxGeometry' &&
      (child.geometry as THREE.BoxGeometry).parameters.height === 0.22,
    ) as THREE.Mesh | undefined
    expect(edgeGhost).toBeDefined()
    expect((edgeGhost!.material as THREE.MeshBasicMaterial).color.getHex()).toBe(0x37b883)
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

  it.each(['h', 'v'] as const)('renders the default native fence model on a %s edge', async (orientation) => {
    const asset = getRuntimeAsset(116)
    expect(asset?.export?.model).toBeTruthy()
    expect(getFixtureAppearance(116).assetKey).toBe(asset?.key)
    const model = new THREE.Group()
    model.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()))
    loadGameModelMock.mockResolvedValue(model)
    const host = makeHost()
    const { renderer } = createRenderer(host)
    renderer.sync(scene([], [edge(`fence-${orientation}`, 5, 7, orientation)]), fixtures, null)
    const edgeGroup = (renderer as unknown as { edges: THREE.Group }).edges.children[0] as THREE.Group
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(loadGameModelMock).toHaveBeenCalledWith(asset!.key)
    expect(edgeGroup.userData.modelLoaded).toBe(true)
    expect(edgeGroup.position.x).toBeCloseTo((5 + (orientation === 'h' ? 0.5 : 0) - 50) * 0.25)
    expect(edgeGroup.position.z).toBeCloseTo((7 + (orientation === 'v' ? 0.5 : 0) - 50) * 0.25)
    const bounds = asset!.export!.bounds!
    const nativeAlongX = bounds.max[0] - bounds.min[0] >= bounds.max[2] - bounds.min[2]
    const shouldTurn = nativeAlongX ? orientation === 'v' : orientation === 'h'
    const loadedModel = edgeGroup.children[0] as THREE.Group
    expect(loadedModel.rotation.y).toBeCloseTo(shouldTurn ? Math.PI / 2 : 0)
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



