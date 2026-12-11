import { afterEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { getFixtureAppearance, useModelAvailability } from '../modelAvailability'
import { loadGameModel, retryFixtureModel } from '../gameModels'
import { getRuntimeAsset, getSpatialAssetCoverage, SPATIAL_ASSET_MANIFEST } from '../assetManifest'
import { getSpatialSpec } from '../scene'

const fbxLoad = vi.hoisted(() => vi.fn())
const fbxResourcePaths = vi.hoisted(() => [] as string[])
const fbxUrls = vi.hoisted(() => [] as string[])
vi.mock('three/addons/loaders/FBXLoader.js', () => ({ FBXLoader: class {
  setResourcePath(path: string) { fbxResourcePaths.push(path); return this }
  loadAsync(url: string) { fbxUrls.push(url); return fbxLoad(url) }
} }))
afterEach(() => {
  vi.restoreAllMocks()
  fbxLoad.mockReset()
  fbxResourcePaths.length = 0
  fbxUrls.length = 0
})

describe('catalogue model availability', () => {
  it('distinguishes extracted geometry from a schematic table before loading', () => {
    expect(getFixtureAppearance(7)).toMatchObject({ assetKey: 'table', geometryAvailable: true, label: '游戏模型 · 近似外观', rulesLabel: '规则待核验' })
    expect(getFixtureAppearance(15)).toMatchObject({ assetKey: 'lamp', geometryAvailable: true, label: '游戏模型 · 近似外观', rulesLabel: '规则待核验' })
    expect(getFixtureAppearance(445)).toMatchObject({
      assetKey: 'mysekai/fixture/mdl_cst0006_photo_type1stand1',
      geometryAvailable: true,
    })
    expect(getFixtureAppearance(-1)).toMatchObject({ geometryAvailable: false, label: '示意模型', rulesLabel: '规则待核验' })
    expect(useModelAvailability.getState().models.table?.status ?? 'idle').toBe('idle')
  })

  it('derives per-fixture geometry availability and pinned catalogue coverage from the manifest', () => {
    for (const asset of SPATIAL_ASSET_MANIFEST.runtimeAssets) {
      const available = Boolean(asset.export?.directory && asset.export.model)
      expect(getFixtureAppearance(asset.fixtureId).assetKey).toBe(available ? asset.key : undefined)
    }
    for (const asset of SPATIAL_ASSET_MANIFEST.sourceOnly ?? []) {
      expect(getFixtureAppearance(asset.fixtureId).geometryAvailable).toBe(false)
    }
    const coverage = getSpatialAssetCoverage()
    expect(coverage.catalogueRevision).toBe('100ea878981049c0666a165abd4400df36c5d664')
    expect(coverage.total).toBe(1493)
    expect(coverage.runtimeGeometry).toBe(1489)
    expect(coverage.schematic).toBe(4)
    expect(coverage.capturedSources).toBe(1489)
    expect(coverage.uncaptured).toBe(4)
    expect(coverage.runtimeGeometry + coverage.schematic).toBe(coverage.total)
    expect(coverage.capturedSources + coverage.uncaptured).toBe(coverage.total)
    expect(coverage.appearanceVerified).toBe(0)
    expect(coverage.completeRulesVerified).toBe(0)
    expect(getSpatialSpec(7)).toMatchObject({ gridHeight: 2, putType: 'put_base' })
    expect(getSpatialSpec(15)).toMatchObject({ gridHeight: 2, putType: 'put_target' })
    expect(SPATIAL_ASSET_MANIFEST.runtimeAssets).toHaveLength(1522)
    for (const houseId of [1, 16, 31, 46, 61, 76, 136, 198, 469, 472, 473, 494, 522, 655, 742, 979, 1016, 1086, 1127, 1146, 1304, 1440, 1470, 1636]) {
      expect(getRuntimeAsset(houseId)?.export?.model).toBe('model.fbx')
    }
    for (const gateId of [900002, 900003, 900004, 900005, 900006, 900007]) {
      expect(getRuntimeAsset(gateId)?.export?.model).toBe('model.fbx')
    }
    for (const fixtureId of [432, 433, 434, 437]) {
      expect(getFixtureAppearance(fixtureId).geometryAvailable).toBe(false)
    }
  })

  it('retries a failed request, applies manifest material bindings, and shares the cached template', async () => {
    const tableAsset = getRuntimeAsset(7)!
    const group = new THREE.Group()
    for (const binding of tableAsset.export!.materials!) {
      const sourceMaterial = new THREE.MeshStandardMaterial()
      sourceMaterial.name = binding.name
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), sourceMaterial)
      mesh.name = `mesh-${binding.name}`
      group.add(mesh)
    }
    fbxLoad.mockRejectedValueOnce(new Error('asset unavailable')).mockResolvedValue(group)
    const loadedTextures = new Map<string, THREE.Texture>()
    const textureLoad = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async (url) => {
      const texture = new THREE.Texture() as THREE.Texture<HTMLImageElement>
      loadedTextures.set(url, texture)
      return texture
    })
    await expect(loadGameModel('table')).rejects.toThrow('asset unavailable')
    expect(useModelAvailability.getState().models.table?.status).toBe('error')
    await retryFixtureModel(7)
    expect(useModelAvailability.getState().models.table).toEqual({ status: 'ready', retryVersion: 1 })
    const a = await loadGameModel('table'), b = await loadGameModel('table')
    expect(a).not.toBe(b)
    expect(fbxLoad).toHaveBeenCalledTimes(2)
    const exportData = tableAsset.export!
    const folder = `${import.meta.env.BASE_URL}spatial-assets/${exportData.directory}/`
    expect(fbxUrls[1]).toBe(`${folder}${exportData.model}`)
    expect(fbxResourcePaths[1]).toBe(folder)
    expect(textureLoad).toHaveBeenCalledTimes(1)
    for (const binding of exportData.materials!) {
      const mesh = a.children.find((node) => node.name === `mesh-${binding.name}`) as THREE.Mesh
      const material = mesh.material as THREE.MeshStandardMaterial
      expect(material).toBeInstanceOf(THREE.MeshStandardMaterial)
      expect(material.name).toBe(binding.name)
      expect(material.opacity).toBe(binding.opacity)
      expect(material.transparent).toBe(binding.transparent)
      expect(material.map).toBe(binding.texture ? loadedTextures.get(`${folder}${binding.texture}`) : null)
    }
    const colorTextureBinding = exportData.materials!.find((binding) => binding.texture)
    const colorTexture = loadedTextures.get(`${folder}${colorTextureBinding!.texture}`)!
    expect(colorTexture.colorSpace).toBe(THREE.SRGBColorSpace)
    const firstMeshA = a.children[0] as THREE.Mesh
    const firstMeshB = b.children[0] as THREE.Mesh
    expect(firstMeshA.material).toBe(firstMeshB.material)
  })

  it('hides manifest-declared inactive fence branches while keeping the active hierarchy', async () => {
    const fenceAsset = getRuntimeAsset(116)!
    const hiddenPath = fenceAsset.export!.hiddenNodes![0].split('/')
    const group = new THREE.Group()
    group.name = hiddenPath[0]
    let hiddenNode: THREE.Object3D = group
    for (const name of hiddenPath.slice(1)) {
      const child = new THREE.Group()
      child.name = name
      hiddenNode.add(child)
      hiddenNode = child
    }
    const binding = fenceAsset.export!.materials![0]
    const sourceMaterial = new THREE.MeshStandardMaterial()
    sourceMaterial.name = binding.name
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), sourceMaterial)
    mesh.name = 'mesh'
    group.add(mesh)
    fbxLoad.mockResolvedValue(group)
    vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockResolvedValue(new THREE.Texture() as THREE.Texture<HTMLImageElement>)

    const loaded = await loadGameModel(fenceAsset.key)
    let resolved: THREE.Object3D = loaded
    for (const name of hiddenPath.slice(1)) {
      resolved = resolved.children.find((child) => child.name === name)!
    }
    expect(resolved.visible).toBe(false)
    expect(loaded.children.some((child) => child.name === 'mesh')).toBe(true)
  })

  it('binds the road material variants to their shared color texture and alpha cutout', async () => {
    const roadAsset = getRuntimeAsset(111)!
    const group = new THREE.Group()
    for (const binding of roadAsset.export!.materials!) {
      const material = new THREE.MeshStandardMaterial()
      material.name = binding.name
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material)
      mesh.name = binding.name
      group.add(mesh)
    }
    fbxLoad.mockResolvedValue(group)
    const texture = new THREE.Texture() as THREE.Texture<HTMLImageElement>
    const textureLoad = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockResolvedValue(texture)

    const loaded = await loadGameModel(roadAsset.key)
    expect(textureLoad).toHaveBeenCalledTimes(1)
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace)
    for (const binding of roadAsset.export!.materials!) {
      const mesh = loaded.children.find((node) => node.name === binding.name) as THREE.Mesh
      const material = mesh.material as THREE.MeshStandardMaterial
      expect(material.map).toBe(texture)
      expect(material.alphaTest).toBe(binding.alphaTest ?? 0)
      expect(material.transparent).toBe(binding.transparent ?? false)
    }
  })

  it('clones skinned models with each skeleton remapped into its own hierarchy', async () => {
    const lampAsset = getRuntimeAsset(15)!
    const root = new THREE.Group()
    const bone = new THREE.Bone()
    bone.name = 'fixture-bone'
    root.add(bone)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0], 4))
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0], 4))
    const material = new THREE.MeshStandardMaterial()
    material.name = lampAsset.export!.materials![0].name
    const skinnedMesh = new THREE.SkinnedMesh(geometry, material)
    skinnedMesh.name = 'fixture-skin'
    skinnedMesh.bind(new THREE.Skeleton([bone]))
    root.add(skinnedMesh)
    fbxLoad.mockResolvedValue(root)
    vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockResolvedValue(new THREE.Texture() as THREE.Texture<HTMLImageElement>)

    const first = await loadGameModel('lamp')
    const second = await loadGameModel('lamp')
    let firstMesh: THREE.SkinnedMesh | undefined
    let secondMesh: THREE.SkinnedMesh | undefined
    first.traverse((node) => { if (node instanceof THREE.SkinnedMesh) firstMesh = node })
    second.traverse((node) => { if (node instanceof THREE.SkinnedMesh) secondMesh = node })

    expect(firstMesh).toBeDefined()
    expect(secondMesh).toBeDefined()
    expect(firstMesh!.skeleton).not.toBe(secondMesh!.skeleton)
    expect(firstMesh!.skeleton.bones[0]).toBe(first.getObjectByName('fixture-bone'))
    expect(secondMesh!.skeleton.bones[0]).toBe(second.getObjectByName('fixture-bone'))
    expect(firstMesh!.skeleton.bones[0]).not.toBe(secondMesh!.skeleton.bones[0])
    expect(firstMesh!.skeleton.bones[0]).not.toBe(bone)
  })
})
