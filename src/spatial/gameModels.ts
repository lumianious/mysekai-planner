import * as THREE from 'three'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { clone as cloneWithSkeletons } from 'three/addons/utils/SkeletonUtils.js'
import { getFixtureAppearance, requestModelRetry, setModelLoadStatus } from './modelAvailability'
import { getRuntimeAssetByKey, type ModelKey, type SpatialAssetMaterial, type SpatialAssetRecord, type SpatialAssetTexture } from './assetManifest'

export type { ModelKey } from './assetManifest'

const templates = new Map<ModelKey, Promise<THREE.Group>>()
const sharedResources = new WeakSet<object>()

function assetFolder(asset: SpatialAssetRecord): string {
  const directory = asset.export!.directory
  return `${import.meta.env.BASE_URL}spatial-assets/${directory}/`
}

function textureRoleIsColor(role: string | undefined): boolean {
  return role === 'base-color' || role === 'albedo' || role === 'color'
}

function matchingImportedTexture(root: THREE.Group, file: string): THREE.Texture | undefined {
  const basename = file.split('/').pop()?.toLowerCase()
  if (!basename) return undefined
  let match: THREE.Texture | undefined
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || match) return
    const materials = Array.isArray(node.material) ? node.material : [node.material]
    for (const material of materials) {
      const map = 'map' in material ? material.map : null
      if (!map) continue
      const names = [map.name, map.image?.src, map.image?.currentSrc]
        .filter((value): value is string => typeof value === 'string')
      if (names.some((name) => name.split(/[\\/]/).pop()?.toLowerCase() === basename)) {
        match = map
        return
      }
    }
  })
  return match
}

async function loadTextures(
  root: THREE.Group,
  asset: SpatialAssetRecord,
): Promise<Map<string, THREE.Texture>> {
  const exported = asset.export!
  const textureFiles = new Map<string, SpatialAssetTexture>()
  for (const binding of exported.materials ?? []) {
    if (binding.texture) {
      const texture = exported.textures?.find((entry) => entry.file === binding.texture)
      textureFiles.set(binding.texture, texture ?? { file: binding.texture })
    }
  }
  const loaded = new Map<string, THREE.Texture>()
  await Promise.all([...textureFiles.values()].map(async (entry) => {
    const texture = matchingImportedTexture(root, entry.file)
      ?? await new THREE.TextureLoader().loadAsync(`${assetFolder(asset)}${entry.file}`)
    if (textureRoleIsColor(entry.role)) texture.colorSpace = THREE.SRGBColorSpace
    sharedResources.add(texture)
    loaded.set(entry.file, texture)
  }))
  return loaded
}

function hideDeclaredNodes(root: THREE.Group, paths: string[] | undefined): void {
  const hidden = new Set(paths ?? [])
  function visit(node: THREE.Object3D, parents: string[]) {
    const path = [...parents, node.name].filter(Boolean).join('/')
    if (hidden.has(path) || node.name.toLowerCase().includes('mdl_shadow')) node.visible = false
    for (const child of node.children) visit(child, [...parents, node.name].filter(Boolean))
  }
  visit(root, [])
}

function makeStandardMaterial(source: THREE.Material, binding?: SpatialAssetMaterial, map?: THREE.Texture): THREE.MeshStandardMaterial {
  const sourceMaterial = source as THREE.Material & { color?: THREE.Color; map?: THREE.Texture | null; opacity?: number; alphaTest?: number; roughness?: number; metalness?: number; transparent?: boolean; side?: THREE.Side }
  const color = binding?.color ?? sourceMaterial.color
  const material = new THREE.MeshStandardMaterial({
    color: color instanceof THREE.Color ? color.clone() : color,
    map: map ?? sourceMaterial.map ?? null,
    opacity: binding?.opacity ?? sourceMaterial.opacity ?? 1,
    alphaTest: binding?.alphaTest ?? sourceMaterial.alphaTest ?? 0,
    transparent: binding?.transparent ?? sourceMaterial.transparent ?? ((binding?.opacity ?? sourceMaterial.opacity ?? 1) < 1),
    side: binding?.side === 'double' ? THREE.DoubleSide : sourceMaterial.side,
    roughness: sourceMaterial.roughness ?? 1,
    metalness: sourceMaterial.metalness ?? 0,
  })
  material.name = source.name
  return material
}

function applyMaterials(root: THREE.Group, asset: SpatialAssetRecord, textures: Map<string, THREE.Texture>): void {
  const exported = asset.export!
  const bindings = new Map((exported.materials ?? []).map((binding) => [binding.name, binding]))

  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return
    const current = Array.isArray(node.material) ? node.material : [node.material]
    const next = current.map((source) => {
      const binding = bindings.get(source.name)
      const textureFile = binding?.texture
      const texture = textureFile ? textures.get(textureFile) : undefined
      return makeStandardMaterial(source, binding, texture)
    })
    current.forEach((material) => material.dispose())
    node.material = Array.isArray(node.material) ? next : next[0]
    sharedResources.add(node.geometry)
    next.forEach((material) => sharedResources.add(material))
    node.castShadow = true
    node.receiveShadow = true
  })
}

export function loadGameModel(key: ModelKey): Promise<THREE.Group> {
  let promise = templates.get(key)
  if (!promise) {
    setModelLoadStatus(key, 'loading')
    promise = load(key)
    templates.set(key, promise)
    // Allow a later placement to retry a failed local asset request.
    void promise.then(() => setModelLoadStatus(key, 'ready'), () => {
      if (templates.get(key) === promise) templates.delete(key)
      setModelLoadStatus(key, 'error')
    })
  }
  return promise.then((root) => cloneWithSkeletons(root) as THREE.Group)
}

export async function retryFixtureModel(fixtureId: number): Promise<void> {
  const key = getFixtureAppearance(fixtureId).assetKey
  if (!key) return
  requestModelRetry(key)
  await loadGameModel(key)
}

async function load(key: ModelKey): Promise<THREE.Group> {
  const asset = getRuntimeAssetByKey(key)
  if (!asset?.export?.model) throw new Error(`No exported spatial model for asset key: ${key}`)

  const folder = assetFolder(asset)
  const loader = new FBXLoader().setResourcePath(folder)
  const root = await loader.loadAsync(`${folder}${asset.export.model}`)
  hideDeclaredNodes(root, asset.export.hiddenNodes)
  const textures = await loadTextures(root, asset)
  applyMaterials(root, asset, textures)
  return root
}

export function disposeObject(root: THREE.Object3D): void {
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh || node instanceof THREE.LineSegments || node instanceof THREE.Line)) return
    if (!sharedResources.has(node.geometry)) node.geometry.dispose()
    const materials = Array.isArray(node.material) ? node.material : [node.material]
    materials.forEach((material) => {
      if (!sharedResources.has(material)) material.dispose()
    })
  })
  root.removeFromParent()
}
