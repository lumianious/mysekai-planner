import * as THREE from 'three'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { clone as cloneWithSkeletons } from 'three/addons/utils/SkeletonUtils.js'
import { getFixtureAppearance, requestModelRetry, setModelLoadStatus } from './modelAvailability'
import { getRuntimeAssetByKey, type ModelKey, type SpatialAssetMaterial, type SpatialAssetRecord, type SpatialAssetTexture } from './assetManifest'
import { makeDaytimeMaterial } from './daytimeMaterials'

export type { ModelKey } from './assetManifest'

const templates = new Map<ModelKey, Promise<THREE.Group>>()
const sharedResources = new WeakSet<object>()

function assetFolder(asset: SpatialAssetRecord): string {
  const directory = asset.export!.directory
  return `${import.meta.env.BASE_URL}spatial-assets/${directory}/`
}

type TextureRole = 'color' | 'data'

function textureKey(file: string, role: TextureRole): string {
  return `${role}:${file}`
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
  const textureFiles = new Map<string, { entry: SpatialAssetTexture; roles: Set<TextureRole> }>()
  const request = (file: string | undefined, role: TextureRole) => {
    if (!file) return
    const entry = exported.textures?.find((texture) => texture.file === file) ?? { file }
    const existing = textureFiles.get(file)
    if (existing) existing.roles.add(role)
    else textureFiles.set(file, { entry, roles: new Set([role]) })
  }
  for (const binding of exported.materials ?? []) {
    const mainFile = binding.native?.textureBindings?._MainTex?.file ?? binding.texture
    request(mainFile, 'color')
    request(binding.native?.textureBindings?._EmissionMaskTex?.file, 'data')
  }
  const loaded = new Map<string, THREE.Texture>()
  await Promise.all([...textureFiles.entries()].map(async ([file, { entry, roles }]) => {
    const texture = matchingImportedTexture(root, file)
      ?? await new THREE.TextureLoader().loadAsync(`${assetFolder(asset)}${entry.file}`)
    if (roles.has('color')) {
      texture.colorSpace = THREE.SRGBColorSpace
      loaded.set(textureKey(file, 'color'), texture)
    }
    if (roles.has('data')) {
      const dataTexture = roles.has('color') ? texture.clone() : texture
      dataTexture.colorSpace = THREE.NoColorSpace
      loaded.set(textureKey(file, 'data'), dataTexture)
      sharedResources.add(dataTexture)
    }
    sharedResources.add(texture)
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

function applyMaterials(root: THREE.Group, asset: SpatialAssetRecord, textures: Map<string, THREE.Texture>): void {
  const exported = asset.export!
  const bindings = new Map((exported.materials ?? []).map((binding) => [binding.name, binding]))

  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return
    const current = Array.isArray(node.material) ? node.material : [node.material]
    const next = current.map((source) => {
      const binding: SpatialAssetMaterial = bindings.get(source.name) ?? { name: source.name }
      const mainFile = binding.native?.textureBindings?._MainTex?.file ?? binding.texture
      const emissionFile = binding.native?.textureBindings?._EmissionMaskTex?.file
      const material = makeDaytimeMaterial(
        source,
        binding,
        mainFile ? textures.get(textureKey(mainFile, 'color')) ?? null : null,
        emissionFile ? textures.get(textureKey(emissionFile, 'data')) ?? null : null,
        node.geometry.getAttribute('color') !== undefined,
      )
      if (material.emissiveMap) sharedResources.add(material.emissiveMap)
      if (material.map) sharedResources.add(material.map)
      return material
    })
    current.forEach((material) => material.dispose())
    node.material = Array.isArray(node.material) ? next : next[0]
    sharedResources.add(node.geometry)
    next.forEach((material) => sharedResources.add(material))
    node.castShadow = !next.some((material) => material.userData.daytime?.transparentBlock)
    node.receiveShadow = next.some((material) => material.userData.daytime?.receivesShadows !== false)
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
