import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Fixture, SceneDocument } from '../../types/editor'
import { PINNED_FIXTURES } from '../../data/fixtures'
import { DAYTIME_LIGHTING } from '../daytimeMaterials'
import { SpatialRenderer } from '../renderer'

const loadGameModelMock = vi.hoisted(() => vi.fn())

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>()
  class MockWebGLRenderer {
    domElement = document.createElement('canvas')
    shadowMap = { enabled: false }
    outputColorSpace = actual.SRGBColorSpace
    setPixelRatio = vi.fn()
    setSize = vi.fn()
    render = vi.fn()
    dispose = vi.fn()
  }
  return { ...actual, WebGLRenderer: MockWebGLRenderer }
})

vi.mock('../gameModels', () => ({
  loadGameModel: loadGameModelMock,
  disposeObject: (root: THREE.Object3D) => root.removeFromParent(),
}))

class TestResizeObserver {
  private callback: ResizeObserverCallback
  disconnect = vi.fn()
  observe = vi.fn()
  constructor(callback: ResizeObserverCallback) { this.callback = callback }
  trigger() { this.callback([], this as unknown as ResizeObserver) }
}

interface RendererAccess {
  scene: THREE.Scene
  board: THREE.Group
  renderer: THREE.WebGLRenderer
  items: Map<string, { group: THREE.Group }>
}

function getAccess(renderer: SpatialRenderer): RendererAccess {
  return renderer as unknown as RendererAccess
}

const emptyScene: SceneDocument = { placedItems: {}, placedEdges: {}, gridSize: { width: 64, depth: 64 }, areaLevel: 5 }
const fixtures = new Map<number, Fixture>(PINNED_FIXTURES.map((fixture) => [fixture.id, fixture]))
let host: HTMLDivElement
let renderer: SpatialRenderer

beforeEach(() => {
  loadGameModelMock.mockReset()
  loadGameModelMock.mockImplementation(async () => {
    const model = new THREE.Group()
    model.add(new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.25, 0.25), new THREE.MeshStandardMaterial({ color: '#ffffff' })))
    return model
  })
  vi.stubGlobal('ResizeObserver', TestResizeObserver)
  host = document.createElement('div')
  Object.defineProperties(host, {
    clientWidth: { configurable: true, value: 1024 },
    clientHeight: { configurable: true, value: 640 },
  })
  document.body.appendChild(host)
  renderer = new SpatialRenderer(host, vi.fn())
  Object.defineProperty(renderer.canvas, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ left: 0, top: 0, width: 1024, height: 640, right: 1024, bottom: 640, x: 0, y: 0, toJSON: () => ({}) }),
  })
  renderer.sync(emptyScene, fixtures, null)
})

afterEach(() => {
  renderer.dispose()
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('daytime renderer setup', () => {
  it.each(['top', 'angled'] as const)('keeps the sunny light and ground layers stable in %s view', async (view) => {
    const access = getAccess(renderer)
    const sun = access.scene.children.find((node) => node instanceof THREE.DirectionalLight) as THREE.DirectionalLight
    const hemisphere = access.scene.children.find((node) => node instanceof THREE.HemisphereLight) as THREE.HemisphereLight
    const board = access.board
    const base = board.children.find((node) => node instanceof THREE.Mesh && node.geometry instanceof THREE.BoxGeometry) as THREE.Mesh
    const grid = board.children.find((node) => node instanceof THREE.LineSegments) as THREE.LineSegments

    expect(access.scene.background).toBeInstanceOf(THREE.Color)
    expect(sun.position.toArray()).toEqual(DAYTIME_LIGHTING.direction.toArray())
    expect(sun.color).toEqual(DAYTIME_LIGHTING.directionalColor)
    expect(sun.castShadow).toBe(true)
    expect(sun.shadow.intensity).toBe(DAYTIME_LIGHTING.shadowIntensity)
    expect(hemisphere.intensity).toBe(DAYTIME_LIGHTING.hemisphereIntensity)
    expect((base.material as THREE.MeshStandardMaterial).roughness).toBe(1)
    expect(base.receiveShadow).toBe(true)
    expect((grid.geometry.getAttribute('position') as THREE.BufferAttribute).getY(0)).toBeCloseTo(0.002, 5)

    renderer.setView(view)
    expect(renderer.getCameraState().view).toBe(view)
    expect(sun.position.toArray()).toEqual(DAYTIME_LIGHTING.direction.toArray())

    const texture = new THREE.Texture()
    vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockResolvedValue(texture as never)
    await expect(renderer.setGroundStyle('grass')).resolves.toBe(true)
    const grass = board.children.find((node) => node.userData.groundStyle === 'grass') as THREE.Mesh
    const grassMaterial = grass.material as THREE.MeshStandardMaterial
    const boardTop = base.position.y + (base.geometry as THREE.BoxGeometry).parameters.height / 2
    const gridY = (grid.geometry.getAttribute('position') as THREE.BufferAttribute).getY(0)
    expect(boardTop).toBeCloseTo(-0.004, 5)
    expect(grass.position.y).toBe(-0.0025)
    expect(grass.position.y).toBeGreaterThan(boardTop)
    expect(grass.position.y).toBeLessThan(gridY)
    expect(grass.receiveShadow).toBe(true)
    expect(grassMaterial.map).toBe(texture)
    expect(grassMaterial.customProgramCacheKey()).toBe('mysekai-sunny-grass-v1')
    expect((access.scene.background as THREE.Color).getHexString()).toBe('ccebff')
    expect((grid.material as THREE.LineBasicMaterial).color.getHexString()).toBe('ffffff')
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(grassMaterial.roughness).toBe(1)
    expect(grassMaterial.metalness).toBe(0)
    await expect(renderer.setGroundStyle('neutral')).resolves.toBe(true)
    expect(board.children.some((node) => node.userData.groundStyle === 'grass')).toBe(false)
    expect((access.scene.background as THREE.Color).getHexString()).toBe('dbe8ee')
    expect((grid.material as THREE.LineBasicMaterial).color.getHexString()).toBe('aeb8b1')
  })

  it.each([595, 616])('keeps transparent block %i toggleable and pickable in both views', async (fixtureId) => {
    const support = { id: `clear-${fixtureId}`, fixtureId, x: 31, y: 31, rotation: 0 as const, supportId: null, layer: 'ground' as const, isSystem: false }
    renderer.sync({ ...emptyScene, placedItems: { [support.id]: support } }, fixtures, null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const group = getAccess(renderer).items.get(support.id)?.group
    expect(group).toBeDefined()
    const material = (group!.children[0] as THREE.Group).children[0]
    expect(material).toBeInstanceOf(THREE.Mesh)
    const supportMaterial = (material as THREE.Mesh).material as THREE.MeshStandardMaterial
    expect(supportMaterial).toMatchObject({ transparent: true, opacity: 0.35, depthWrite: false })

    for (const view of ['top', 'angled'] as const) {
      expect(renderer.setCameraState({ target: [0, 0, 0], view, pixelsPerCell: 24 })).toBe(true)
      expect(renderer.hit(512, 320)?.id).toBe(support.id)
      renderer.setSupportsVisible(false)
      expect(group!.visible).toBe(false)
      expect(renderer.hit(512, 320)?.id).toBeNull()
      renderer.setSupportsVisible(true)
      expect(group!.visible).toBe(true)
      expect(renderer.hit(512, 320)?.id).toBe(support.id)
    }
  })
})
