import * as THREE from 'three'
import { clone as cloneWithSkeletons } from 'three/addons/utils/SkeletonUtils.js'
import type { Fixture, PlacedItem, SceneDocument } from '../types/editor'
import { getEffectiveSize } from '../utils/grid'
import { getFixtureColor } from '../utils/color'
import { deriveElevations, getSpatialSpec, WORLD_UNIT } from './scene'
import { disposeObject, loadGameModel } from './gameModels'
import { getFixtureAppearance, getModelRetryVersion } from './modelAvailability'
import { getRuntimeAsset } from './assetManifest'
import {
  fitCameraBounds,
  findNearestEmptyGridAnchor,
  getBoardMinimumPixelsPerCell,
  getEditingReferencePixelsPerCell,
  getZoomPercent,
  isValidCameraState,
  type CameraBounds,
  type CameraTarget,
  type ViewMode,
} from './camera'
import {
  getCameraDesignIdentity,
  getCameraSystemIdentity,
  loadCameraView,
  saveCameraView,
  type CameraViewState,
} from './cameraView'

const GRASS_TEXTURE_URL = new URL('../assets/grass-texture.png', import.meta.url).href
const GRASS_TEXTURE_CELLS = 16

export interface SpatialHit { x: number; y: number; id: string | null }
export type { ViewMode } from './camera'
export type GroundStyle = 'neutral' | 'grass'

export interface RendererCameraState extends CameraViewState {
  zoomPercent: number
}

/** Rendering is a projection of the store's document; it never owns editable state. */
export class SpatialRenderer {
  readonly canvas: HTMLCanvasElement
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 200)
  private items = new Map<string, { signature: string; group: THREE.Group }>()
  private edges = new THREE.Group()
  private board = new THREE.Group()
  private selection = new THREE.Group()
  private preview = new THREE.Group()
  private previewIds = new Set<string>()
  private document: SceneDocument | null = null
  private fixtures = new Map<number, Fixture>()
  private raycaster = new THREE.Raycaster()
  private observer: ResizeObserver
  private alive = true
  private boardKey = ''
  private groundStyle: GroundStyle = 'neutral'
  private grassTexture: THREE.Texture | null = null
  private grassTexturePromise: Promise<THREE.Texture> | null = null
  private grassSurface: THREE.Mesh | null = null
  private edgeRecord: SceneDocument['placedEdges'] | null = null
  private edgeRetrySignature = ''
  private view: ViewMode = 'top'
  private pixelsPerCell = 24
  private target = new THREE.Vector3()
  private supportsVisible = true
  private selectedId: string | null = null
  private cameraInitialized = false
  private cameraDesignIdentity: string | null = null
  private cameraSystemIdentity: string | null = null
  private referenceViewportWidth: number

  private container: HTMLElement
  private onAssetError: (message: string) => void
  private onCameraChange?: (state: RendererCameraState) => void
  private handleWindowResize = (): void => this.resize()

  constructor(container: HTMLElement, onAssetError: (message: string) => void, onCameraChange?: (state: RendererCameraState) => void) {
    this.container = container
    this.onAssetError = onAssetError
    this.onCameraChange = onCameraChange
    this.referenceViewportWidth = window.innerWidth
    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.shadowMap.enabled = true
    this.canvas = this.renderer.domElement
    this.canvas.setAttribute('aria-label', '空间画布')
    this.canvas.style.touchAction = 'none'
    this.canvas.style.display = 'block'
    container.appendChild(this.canvas)
    this.scene.background = new THREE.Color('#e8ebe8')
    this.scene.add(this.board, this.edges, this.selection, this.preview)
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#9eb7c1', 2))
    const sun = new THREE.DirectionalLight('#fff9ed', 2.2)
    sun.position.set(8, 15, 10)
    sun.castShadow = true
    sun.shadow.camera.left = sun.shadow.camera.bottom = -16
    sun.shadow.camera.right = sun.shadow.camera.top = 16
    sun.shadow.mapSize.set(1024, 1024)
    this.scene.add(sun)
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(container)
    window.addEventListener('resize', this.handleWindowResize)
    this.resize()
  }

  sync(document: SceneDocument, fixtures: Map<number, Fixture>, selectedId: string | null): void {
    const firstDocument = this.document === null
    const designIdentity = getCameraDesignIdentity(document)
    const systemIdentity = getCameraSystemIdentity(document)
    const systemDesignChanged = !firstDocument && systemIdentity !== null && systemIdentity !== this.cameraSystemIdentity
    const cameraNeedsInitialization = firstDocument && !this.cameraInitialized
    this.document = document
    this.fixtures = fixtures
    this.selectedId = selectedId
    const key = `${document.gridSize.width}:${document.gridSize.depth}`
    if (key !== this.boardKey) {
      this.boardKey = key
      this.rebuildBoard()
    }
    const heights = deriveElevations(document.placedItems)
    for (const [id, entry] of this.items) {
      const item = document.placedItems[id]
      if (!item || this.itemSignature(item) !== entry.signature) {
        disposeObject(entry.group)
        this.items.delete(id)
      }
    }
    for (const item of Object.values(document.placedItems)) {
      let entry = this.items.get(item.id)
      if (!entry) {
        const group = this.makeItem(item)
        entry = { signature: this.itemSignature(item), group }
        this.items.set(item.id, entry)
        this.scene.add(group)
      }
      const spec = getSpatialSpec(item.fixtureId)
      const [w, d] = getEffectiveSize(spec.gridSize, item.rotation)
      entry.group.position.set(
        (item.x + w / 2 - document.gridSize.width / 2) * WORLD_UNIT,
        heights[item.id] ?? 0,
        (item.y + d / 2 - document.gridSize.depth / 2) * WORLD_UNIT,
      )
      entry.group.rotation.y = -item.rotation * Math.PI / 180
      entry.group.visible = !this.previewIds.has(item.id) && (this.supportsVisible || item.fixtureId !== 595)
    }
    const edgeRetrySignature = Object.values(document.placedEdges)
      .map((edge) => `${edge.id}:${getModelRetryVersion(edge.fixtureId)}`)
      .join('|')
    if (this.edgeRecord !== document.placedEdges || this.edgeRetrySignature !== edgeRetrySignature) {
      this.edgeRecord = document.placedEdges
      this.edgeRetrySignature = edgeRetrySignature
      this.rebuildEdges()
    }
    this.clearGroup(this.selection)
    const selected = selectedId ? document.placedItems[selectedId] : null
    if (selected) this.addFootprint(this.selection, selected, heights[selected.id] ?? 0, '#309deb')
    else if (selectedId && document.placedEdges[selectedId]) this.addPreviewEdge(this.selection, document.placedEdges[selectedId], '#309deb')
    const shouldRestoreOrInitialize = cameraNeedsInitialization || systemDesignChanged
    if (shouldRestoreOrInitialize) {
      const savedCamera = loadCameraView(document)
      if (savedCamera && this.applyCameraState(savedCamera)) this.cameraInitialized = true
      else this.initializeCamera(document)
    }
    const identityChanged = designIdentity !== this.cameraDesignIdentity
    this.cameraDesignIdentity = designIdentity
    this.cameraSystemIdentity = systemIdentity
    this.render()
    if (shouldRestoreOrInitialize) this.notifyCameraChange()
    else if (identityChanged && this.cameraInitialized) saveCameraView(document, this.getCameraState())
  }

  setView(view: ViewMode, supportsVisible?: boolean): void {
    const viewChanged = this.view !== view
    this.view = view
    if (supportsVisible !== undefined) this.supportsVisible = supportsVisible
    this.updateSupportVisibility()
    if (viewChanged) this.resize()
    if (viewChanged) this.notifyCameraChange()
  }

  setSupportsVisible(visible: boolean): void {
    if (this.supportsVisible === visible) return
    this.supportsVisible = visible
    this.updateSupportVisibility()
  }

  async setGroundStyle(style: GroundStyle): Promise<boolean> {
    if (!this.alive) return false
    this.groundStyle = style
    if (style === 'neutral') {
      this.removeGrassSurface()
      this.render()
      return true
    }
    try {
      await this.loadGrassTexture()
    } catch {
      if (this.alive && this.groundStyle === 'grass') {
        this.groundStyle = 'neutral'
        this.removeGrassSurface()
        this.render()
      }
      return false
    }
    if (this.alive && this.groundStyle === 'grass') {
      this.addGrassSurface()
      this.render()
    }
    return true
  }

  /** Focus a selection/subtree, user design, or full field. Returns false when unavailable. */
  frame(mode: 'selection' | 'design' | 'board'): boolean {
    if (!this.document) return false
    const bounds = this.getFrameBounds(mode)
    if (!bounds) return false
    const fit = fitCameraBounds(bounds, this.getViewport(), this.view, {
      padding: 0.84,
      maxPixelsPerCell: mode === 'design' ? 48 : 160,
    })
    if (!fit) return false
    this.target.fromArray(fit.target)
    this.pixelsPerCell = this.clampPixelsPerCell(fit.pixelsPerCell)
    this.cameraInitialized = true
    this.resize()
    this.notifyCameraChange()
    return true
  }

  getCameraState(): RendererCameraState {
    return {
      target: this.target.toArray() as CameraTarget,
      view: this.view,
      pixelsPerCell: this.pixelsPerCell,
      zoomPercent: getZoomPercent(this.pixelsPerCell, this.referenceViewportWidth),
    }
  }

  /** Restore UI-only camera state. Invalid state is ignored without touching the scene. */
  setCameraState(state: CameraViewState): boolean {
    if (!isValidCameraState(state)) return false
    if (!this.applyCameraState(state)) return false
    this.notifyCameraChange()
    return true
  }

  private applyCameraState(state: CameraViewState): boolean {
    if (!isValidCameraState(state)) return false
    this.target.fromArray(state.target)
    this.view = state.view
    this.pixelsPerCell = state.pixelsPerCell
    this.cameraInitialized = true
    this.resize()
    return true
  }

  /** Zoom while keeping the ground point under the pointer/touch centre stationary. */
  zoomAt(factor: number, clientX?: number, clientY?: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return
    const rect = this.canvas.getBoundingClientRect()
    const x = clientX ?? rect.left + rect.width / 2
    const y = clientY ?? rect.top + rect.height / 2
    const groundBefore = this.groundPointAt(x, y)
    const next = this.clampPixelsPerCell(this.pixelsPerCell * factor)
    if (Math.abs(next - this.pixelsPerCell) < 1e-6) return
    this.pixelsPerCell = next
    this.resize()
    const groundAfter = this.groundPointAt(x, y)
    if (groundBefore && groundAfter) {
      this.target.add(groundBefore.sub(groundAfter))
      this.resize()
    }
    this.cameraInitialized = true
    this.notifyCameraChange()
  }

  pan(dx: number, dy: number): void {
    const rect = this.canvas.getBoundingClientRect()
    const centerX = rect.left + rect.width / 2
    const centerY = rect.top + rect.height / 2
    const center = this.groundPointAt(centerX, centerY)
    const offset = this.groundPointAt(centerX + dx, centerY + dy)
    if (center && offset) {
      const translation = center.sub(offset)
      this.target.x += translation.x
      this.target.z += translation.z
    } else {
      const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0)
      const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1)
      const worldPerPixel = WORLD_UNIT / this.pixelsPerCell
      this.target.x += (-right.x * dx + up.x * dy) * worldPerPixel
      this.target.z += (-right.z * dx + up.z * dy) * worldPerPixel
    }
    this.cameraInitialized = true
    this.resize()
    this.notifyCameraChange()
  }

  hit(clientX: number, clientY: number, planeHeight?: number): SpatialHit | null {
    if (!this.document) return null
    const rect = this.canvas.getBoundingClientRect()
    this.raycaster.setFromCamera(new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1), this.camera)
    const point = new THREE.Vector3()
    let id: string | null = null
    if (planeHeight === undefined) {
      const roots = [...this.items.values()].filter(({ group }) => group.visible).map(({ group }) => group)
      const hits = this.raycaster.intersectObjects([...roots, this.edges], true)
      const hit = hits.find((entry) => {
        let node: THREE.Object3D | null = entry.object
        while (node) { if (!node.visible) return false; node = node.parent }
        return true
      })
      if (hit) {
        point.copy(hit.point)
        let node: THREE.Object3D | null = hit.object
        while (node && !node.userData.instanceId) node = node.parent
        id = node?.userData.instanceId ?? null
      } else if (!this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), point)) return null
    } else if (!this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeHeight), point)) return null
    return {
      x: Math.floor(point.x / WORLD_UNIT + this.document.gridSize.width / 2),
      y: Math.floor(point.z / WORLD_UNIT + this.document.gridSize.depth / 2), id,
    }
  }

  showPreview(item: PlacedItem | null, elevation = 0, valid = true): void {
    this.previewIds.clear()
    this.clearGroup(this.preview)
    this.updateSupportVisibility()
    if (item) this.addFootprint(this.preview, item, elevation, valid ? '#37b883' : '#e66969')
    this.render()
  }

  /** Render the exact proposed document, including carried children and overwritten removals. */
  showScenePreview(document: SceneDocument | null, affectedIds: string[] = [], valid = true): void {
    this.clearGroup(this.preview)
    this.previewIds = new Set(document ? affectedIds : [])
    this.updateSupportVisibility()
    if (!document || !this.document) { this.render(); return }
    let heights: Record<string, number>
    try { heights = deriveElevations(document.placedItems) } catch { heights = deriveElevations(this.document.placedItems) }
    const oldHeights = deriveElevations(this.document.placedItems)
    for (const id of affectedIds) {
      const proposed = document.placedItems[id]
      const item = proposed ?? this.document.placedItems[id]
      const color = proposed ? (valid ? '#37b883' : '#e66969') : '#e66969'
      if (item) {
        const original = this.items.get(id)?.group
        const group = original ? cloneWithSkeletons(original) as THREE.Group : this.makeItem(item)
        group.visible = true
        // Cloned native meshes share resources; isolate the preview before tinting/disposal.
        if (original) group.traverse((node) => {
          if (node instanceof THREE.Mesh) {
            node.geometry = node.geometry.clone()
            node.material = Array.isArray(node.material) ? node.material.map((material) => material.clone()) : node.material.clone()
          }
        })
        this.tintPreview(group, color)
        group.userData.previewColor = color
        const [w, d] = getEffectiveSize(getSpatialSpec(item.fixtureId).gridSize, item.rotation)
        const height = proposed ? heights[id] ?? 0 : oldHeights[id] ?? 0
        group.position.set((item.x + w / 2 - document.gridSize.width / 2) * WORLD_UNIT, height, (item.y + d / 2 - document.gridSize.depth / 2) * WORLD_UNIT)
        group.rotation.y = -item.rotation * Math.PI / 180
        this.preview.add(group)
        this.addFootprint(this.preview, item, height, color)
      }
      const edge = document.placedEdges[id] ?? this.document.placedEdges[id]
      if (edge) this.addPreviewEdge(this.preview, edge, document.placedEdges[id] && valid ? '#37b883' : '#e66969')
    }
    this.render()
  }

  private tintPreview(group: THREE.Object3D, color: string): void {
    group.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return
      const materials = Array.isArray(node.material) ? node.material : [node.material]
      for (const material of materials) {
        if ('color' in material && material.color instanceof THREE.Color) material.color.set(color)
        material.transparent = true
        material.opacity = 0.6
        material.depthWrite = false
      }
    })
  }

  private addPreviewEdge(group: THREE.Group, edge: SceneDocument['placedEdges'][string], color: string): void {
    if (!this.document) return
    const horizontal = edge.orientation === 'h'
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(horizontal ? WORLD_UNIT : 0.025, 0.22, horizontal ? 0.025 : WORLD_UNIT), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, depthTest: false }))
    mesh.position.set((edge.x + (horizontal ? 0.5 : 0) - this.document.gridSize.width / 2) * WORLD_UNIT, 0.11, (edge.y + (horizontal ? 0 : 0.5) - this.document.gridSize.depth / 2) * WORLD_UNIT)
    group.add(mesh)
  }

  private makeItem(item: PlacedItem): THREE.Group {
    const spec = getSpatialSpec(item.fixtureId)
    const modelKey = getFixtureAppearance(item.fixtureId).assetKey
    const fixture = this.fixtures.get(item.fixtureId)
    const group = new THREE.Group()
    group.userData.instanceId = item.id
    const colors: Record<number, string> = { 595: '#d6fbff', 596: '#e66b6b', 604: '#6395dc', 612: '#f4f2e9', 111: '#a97952', 544: '#d95d62', 560: '#f0efe9' }
    const color = colors[item.fixtureId] ?? getFixtureColor(fixture?.mysekaiFixtureMainGenreId ?? 0, fixture?.colorCode)
    const height = spec.underlay ? 0.008 : spec.height
    const placeholder = new THREE.Mesh(
      new THREE.BoxGeometry(spec.gridSize.width * WORLD_UNIT * 0.94, height, spec.gridSize.depth * WORLD_UNIT * 0.94),
      new THREE.MeshStandardMaterial({ color: modelKey ? '#b6c5ce' : color, transparent: item.fixtureId === 595, opacity: item.fixtureId === 595 ? 0.35 : 1, roughness: 1 }),
    )
    placeholder.position.y = height / 2
    placeholder.castShadow = !spec.underlay && item.fixtureId !== 595
    placeholder.receiveShadow = true
    group.add(placeholder)
    if (modelKey) {
      void loadGameModel(modelKey).then((model) => {
        if (!this.alive || (this.items.get(item.id)?.group !== group && group.parent !== this.preview)) return
        disposeObject(placeholder)
        const preview = group.parent === this.preview
        const clearSupport = item.fixtureId === 595
        model.traverse((node) => {
          if (!(node instanceof THREE.Mesh)) return
          if (preview) node.geometry = node.geometry.clone()
          if (preview || clearSupport) {
            const materials = Array.isArray(node.material) ? node.material : [node.material]
            const instances = materials.map((material) => material.clone())
            node.material = Array.isArray(node.material) ? instances : instances[0]
            if (clearSupport) {
              // Preserve the editor's established translucent clear-support treatment; native shader alpha is not a verified glass opacity.
              instances.forEach((material) => {
                material.transparent = true
                material.opacity = 0.35
                material.needsUpdate = true
              })
              node.castShadow = false
            }
          }
        })
        if (preview) {
          this.tintPreview(model, group.userData.previewColor)
        }
        group.add(model)
        group.userData.modelLoaded = true
        this.render()
      }).catch(() => {
        if (this.alive && this.items.get(item.id)?.group === group) this.onAssetError('模型加载失败：当前显示占位体，请刷新重试。')
      })
    }
    return group
  }

  private itemSignature(item: PlacedItem): string {
    const spec = getSpatialSpec(item.fixtureId)
    const fixture = this.fixtures.get(item.fixtureId)
    return `${item.fixtureId}:${spec.gridSize.width}:${spec.gridSize.depth}:${spec.height}:${fixture?.colorCode ?? ''}:${getModelRetryVersion(item.fixtureId)}`
  }

  private initializeCamera(document: SceneDocument): void {
    this.view = 'top'
    this.pixelsPerCell = getEditingReferencePixelsPerCell(this.referenceViewportWidth)
    const contentBounds = this.getFrameBounds('design', document)
    if (contentBounds) {
      const fit = fitCameraBounds(contentBounds, this.getViewport(), this.view, { padding: 0.84, maxPixelsPerCell: 48 })
      if (fit) {
        this.target.fromArray(fit.target)
        this.pixelsPerCell = this.clampPixelsPerCell(fit.pixelsPerCell)
      }
    } else {
      const [x, z] = this.findEmptyEditingTarget(document)
      this.target.set(x, 0, z)
      this.pixelsPerCell = getEditingReferencePixelsPerCell(this.referenceViewportWidth)
    }
    this.cameraInitialized = true
    this.resize()
  }

  private findEmptyEditingTarget(document: SceneDocument): [number, number] {
    const { width, depth } = document.gridSize
    const occupied = Object.values(document.placedItems).filter((item) => item.isSystem).map((item) => {
      const [itemWidth, itemDepth] = getEffectiveSize(getSpatialSpec(item.fixtureId).gridSize, item.rotation)
      return { x: item.x, y: item.y, width: itemWidth, depth: itemDepth }
    })
    const target = findNearestEmptyGridAnchor(width, depth, 2, 2, occupied)
    const cellX = target?.[0] ?? Math.max(0, Math.floor((width - 2) / 2))
    const cellY = target?.[1] ?? Math.max(0, Math.floor((depth - 2) / 2))
    return [(cellX + 1 - width / 2) * WORLD_UNIT, (cellY + 1 - depth / 2) * WORLD_UNIT]
  }

  private getFrameBounds(mode: 'selection' | 'design' | 'board', document = this.document): CameraBounds | null {
    if (!document) return null
    if (mode === 'board') {
      return {
        minX: -document.gridSize.width * WORLD_UNIT / 2,
        maxX: document.gridSize.width * WORLD_UNIT / 2,
        minY: -0.04,
        maxY: 0,
        minZ: -document.gridSize.depth * WORLD_UNIT / 2,
        maxZ: document.gridSize.depth * WORLD_UNIT / 2,
      }
    }

    const heights = deriveElevations(document.placedItems)
    let selectedItems: PlacedItem[] = []
    let edgeIds: string[] = []
    if (mode === 'selection') {
      const selected = this.selectedId ? document.placedItems[this.selectedId] : undefined
      if (selected) {
        const included = new Set([selected.id])
        let changed = true
        while (changed) {
          changed = false
          for (const item of Object.values(document.placedItems)) {
            if (item.supportId && included.has(item.supportId) && !included.has(item.id)) {
              included.add(item.id)
              changed = true
            }
          }
        }
        selectedItems = Object.values(document.placedItems).filter((item) => included.has(item.id))
      } else if (this.selectedId && document.placedEdges[this.selectedId]) {
        edgeIds = [this.selectedId]
      } else return null
    } else {
      selectedItems = Object.values(document.placedItems).filter((item) => !item.isSystem)
      edgeIds = Object.keys(document.placedEdges)
    }

    const bounds: CameraBounds[] = selectedItems.map((item) => this.getItemBounds(item, heights[item.id] ?? 0, document))
    for (const id of edgeIds) {
      const edge = document.placedEdges[id]
      if (edge) bounds.push(this.getEdgeBounds(edge, document))
    }
    return this.unionBounds(bounds)
  }

  private getItemBounds(item: PlacedItem, elevation: number, document: SceneDocument): CameraBounds {
    const [width, depth] = getEffectiveSize(getSpatialSpec(item.fixtureId).gridSize, item.rotation)
    const spec = getSpatialSpec(item.fixtureId)
    return {
      minX: (item.x - document.gridSize.width / 2) * WORLD_UNIT,
      maxX: (item.x + width - document.gridSize.width / 2) * WORLD_UNIT,
      minY: elevation,
      maxY: elevation + spec.height,
      minZ: (item.y - document.gridSize.depth / 2) * WORLD_UNIT,
      maxZ: (item.y + depth - document.gridSize.depth / 2) * WORLD_UNIT,
    }
  }

  private getEdgeBounds(edge: SceneDocument['placedEdges'][string], document: SceneDocument): CameraBounds {
    const x = edge.x - document.gridSize.width / 2
    const y = edge.y - document.gridSize.depth / 2
    const halfThickness = 0.0125
    return edge.orientation === 'h'
      ? { minX: x * WORLD_UNIT, maxX: (x + 1) * WORLD_UNIT, minY: 0, maxY: 0.2, minZ: y * WORLD_UNIT - halfThickness, maxZ: y * WORLD_UNIT + halfThickness }
      : { minX: x * WORLD_UNIT - halfThickness, maxX: x * WORLD_UNIT + halfThickness, minY: 0, maxY: 0.2, minZ: y * WORLD_UNIT, maxZ: (y + 1) * WORLD_UNIT }
  }

  private unionBounds(bounds: CameraBounds[]): CameraBounds | null {
    if (!bounds.length) return null
    return bounds.reduce((all, item) => ({
      minX: Math.min(all.minX, item.minX), maxX: Math.max(all.maxX, item.maxX),
      minY: Math.min(all.minY, item.minY), maxY: Math.max(all.maxY, item.maxY),
      minZ: Math.min(all.minZ, item.minZ), maxZ: Math.max(all.maxZ, item.maxZ),
    }))
  }

  private getViewport(): { width: number; height: number } {
    return { width: Math.max(1, this.container.clientWidth), height: Math.max(1, this.container.clientHeight) }
  }

  private clampPixelsPerCell(pixelsPerCell: number): number {
    const viewport = this.getViewport()
    const board = this.document?.gridSize ?? { width: 100, depth: 100 }
    const min = getBoardMinimumPixelsPerCell(board.width, board.depth, viewport, this.view)
    const max = Math.min(160, Math.max(48, Math.min(viewport.width, viewport.height) * 0.45))
    return Math.max(Math.min(min, max), Math.min(max, pixelsPerCell))
  }

  private groundPointAt(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    this.raycaster.setFromCamera(new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1), this.camera)
    return this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3()) ?? null
  }

  private updateSupportVisibility(): void {
    for (const [id, { group }] of this.items) {
      const item = this.document?.placedItems[id]
      group.visible = !this.previewIds.has(id) && (this.supportsVisible || item?.fixtureId !== 595)
    }
    for (const edge of this.edges.children) edge.visible = !this.previewIds.has(edge.userData.instanceId)
    this.render()
  }

  private notifyCameraChange(): void {
    const state = this.getCameraState()
    if (this.document) saveCameraView(this.document, state)
    this.onCameraChange?.(state)
  }

  private addFootprint(group: THREE.Group, item: PlacedItem, elevation: number, color: string): void {
    if (!this.document) return
    const [w, d] = getEffectiveSize(getSpatialSpec(item.fixtureId).gridSize, item.rotation)
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w * WORLD_UNIT, 0.012, d * WORLD_UNIT), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.4, depthTest: false }))
    mesh.position.set((item.x + w / 2 - this.document.gridSize.width / 2) * WORLD_UNIT, elevation + 0.014, (item.y + d / 2 - this.document.gridSize.depth / 2) * WORLD_UNIT)
    mesh.renderOrder = 3
    group.add(mesh)
  }

  private rebuildBoard(): void {
    if (!this.document) return
    this.grassSurface = null
    this.clearGroup(this.board)
    const { width, depth } = this.document.gridSize
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width * WORLD_UNIT, 0.04, depth * WORLD_UNIT), new THREE.MeshStandardMaterial({ color: '#d9ddd8', roughness: 1 }))
    mesh.position.y = -0.024
    mesh.receiveShadow = true
    this.board.add(mesh)
    const points: number[] = []
    for (let x = 0; x <= width; x++) points.push((x - width / 2) * WORLD_UNIT, 0.002, -depth * WORLD_UNIT / 2, (x - width / 2) * WORLD_UNIT, 0.002, depth * WORLD_UNIT / 2)
    for (let z = 0; z <= depth; z++) points.push(-width * WORLD_UNIT / 2, 0.002, (z - depth / 2) * WORLD_UNIT, width * WORLD_UNIT / 2, 0.002, (z - depth / 2) * WORLD_UNIT)
    this.board.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)), new THREE.LineBasicMaterial({ color: '#aeb8b1', transparent: true, opacity: 0.5 })))
    if (this.groundStyle === 'grass' && this.grassTexture) this.addGrassSurface()
    this.edgeRecord = null
  }

  private loadGrassTexture(): Promise<THREE.Texture> {
    if (this.grassTexture) return Promise.resolve(this.grassTexture)
    if (!this.grassTexturePromise) {
      const loading = new THREE.TextureLoader().loadAsync(GRASS_TEXTURE_URL).then((texture) => {
        if (!this.alive) {
          texture.dispose()
          throw new Error('Renderer disposed while loading grass texture')
        }
        texture.colorSpace = THREE.SRGBColorSpace
        texture.wrapS = THREE.RepeatWrapping
        texture.wrapT = THREE.RepeatWrapping
        texture.needsUpdate = true
        this.grassTexture = texture
        return texture
      }).catch((error: unknown) => {
        if (this.grassTexturePromise === loading) this.grassTexturePromise = null
        throw error
      })
      this.grassTexturePromise = loading
    }
    return this.grassTexturePromise
  }

  private addGrassSurface(): void {
    if (!this.document || !this.grassTexture || this.grassSurface || this.groundStyle !== 'grass') return
    const { width, depth } = this.document.gridSize
    const texture = this.grassTexture
    texture.repeat.set(width / GRASS_TEXTURE_CELLS, depth / GRASS_TEXTURE_CELLS)
    const material = new THREE.MeshStandardMaterial({ map: texture, roughness: 1 })
    const surface = new THREE.Mesh(new THREE.PlaneGeometry(width * WORLD_UNIT, depth * WORLD_UNIT), material)
    surface.rotation.x = -Math.PI / 2
    surface.position.y = -0.0025
    surface.receiveShadow = true
    surface.userData.groundStyle = 'grass'
    this.grassSurface = surface
    this.board.add(surface)
  }

  private removeGrassSurface(): void {
    if (!this.grassSurface) return
    disposeObject(this.grassSurface)
    this.grassSurface = null
  }

  private rebuildEdges(): void {
    if (!this.document) return
    this.clearGroup(this.edges)
    for (const edge of Object.values(this.document.placedEdges)) {
      const group = new THREE.Group()
      const placeholder = new THREE.Mesh(new THREE.BoxGeometry(edge.orientation === 'h' ? WORLD_UNIT : 0.025, 0.2, edge.orientation === 'v' ? WORLD_UNIT : 0.025), new THREE.MeshStandardMaterial({ color: '#53626f' }))
      placeholder.position.y = 0.1
      group.add(placeholder)
      group.position.set((edge.x + (edge.orientation === 'h' ? 0.5 : 0) - this.document.gridSize.width / 2) * WORLD_UNIT, 0, (edge.y + (edge.orientation === 'v' ? 0.5 : 0) - this.document.gridSize.depth / 2) * WORLD_UNIT)
      group.userData.instanceId = edge.id
      this.edges.add(group)

      const modelKey = getFixtureAppearance(edge.fixtureId).assetKey
      if (!modelKey) continue
      void loadGameModel(modelKey).then((model) => {
        if (!this.alive || group.parent !== this.edges || this.edges.children.find((child) => child.userData.instanceId === edge.id) !== group) {
          disposeObject(model)
          return
        }
        disposeObject(placeholder)
        const bounds = getRuntimeAsset(edge.fixtureId)?.export?.bounds
        const extentX = bounds ? bounds.max[0] - bounds.min[0] : 0
        const extentZ = bounds ? bounds.max[2] - bounds.min[2] : 0
        const nativeAlongX = extentX >= extentZ
        const nativeLength = Math.max(extentX, extentZ)
        // Fence rendering is an approximate fit to one world-grid edge using captured native bounds.
        if (nativeLength > 0) model.scale.setScalar(WORLD_UNIT / nativeLength)
        const needsQuarterTurn = nativeAlongX ? edge.orientation === 'v' : edge.orientation === 'h'
        model.rotation.y = needsQuarterTurn ? Math.PI / 2 : 0
        group.add(model)
        group.userData.modelLoaded = true
        this.render()
      }).catch(() => {
        // Keep the schematic edge visible when the approximate asset cannot load.
      })
    }
  }

  private resize(): void {
    if (!this.alive) return
    const referenceChanged = (this.referenceViewportWidth <= 760) !== (window.innerWidth <= 760)
    if (referenceChanged) this.referenceViewportWidth = window.innerWidth
    const { width, height } = this.getViewport()
    this.renderer.setSize(width, height)
    const worldPerPixel = WORLD_UNIT / this.pixelsPerCell
    const halfWidth = width * worldPerPixel / 2
    const halfHeight = height * worldPerPixel / 2
    this.camera.left = -halfWidth
    this.camera.right = halfWidth
    this.camera.top = halfHeight
    this.camera.bottom = -halfHeight
    const cameraDistance = Math.max(30, Math.hypot(halfWidth, halfHeight) * 2 + Math.abs(this.target.y))
    if (this.view === 'top') {
      this.camera.position.copy(this.target).add(new THREE.Vector3(0, cameraDistance, 0.001))
      this.camera.up.set(0, 0, -1)
    } else {
      this.camera.position.copy(this.target).add(new THREE.Vector3(18, 22, 24).normalize().multiplyScalar(cameraDistance))
      this.camera.up.set(0, 1, 0)
    }
    this.camera.lookAt(this.target)
    this.camera.far = Math.max(200, cameraDistance * 5)
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()
    this.render()
    if (referenceChanged) this.notifyCameraChange()
  }

  private clearGroup(group: THREE.Group): void { [...group.children].forEach(disposeObject) }
  private render(): void { if (this.alive) this.renderer.render(this.scene, this.camera) }
  dispose(): void {
    if (!this.alive) return
    this.alive = false
    this.observer.disconnect()
    window.removeEventListener('resize', this.handleWindowResize)
    disposeObject(this.scene)
    this.grassTexture?.dispose()
    this.grassTexture = null
    this.renderer.dispose()
    this.canvas.remove()
  }
}
