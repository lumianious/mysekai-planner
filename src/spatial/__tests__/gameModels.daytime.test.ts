import * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SPATIAL_ASSET_MANIFEST, type SpatialAssetRecord } from '../assetManifest'
import { loadGameModel } from '../gameModels'
import { computeBasicDaytimeColor, DAYTIME_LIGHTING, makeDaytimeMaterial } from '../daytimeMaterials'

const loadFbx = vi.hoisted(() => vi.fn())

vi.mock('three/addons/loaders/FBXLoader.js', () => ({
  FBXLoader: class {
    setResourcePath() { return this }
    loadAsync = loadFbx
  },
}))

const fixtureIds = [15, 114, 115, 136, 307, 595, 616, 1174]

function getAsset(fixtureId: number): SpatialAssetRecord {
  const asset = SPATIAL_ASSET_MANIFEST.runtimeAssets.find((record) => record.fixtureId === fixtureId)
  if (!asset?.export?.directory || !asset.export.model) throw new Error(`Missing test asset ${fixtureId}`)
  return asset
}

function createFbxRoot(url: string): THREE.Group {
  const asset = fixtureIds.map(getAsset).find((record) => url.includes(`/${record.export!.directory}/`))
  if (!asset?.export?.materials?.length) throw new Error(`No fixture asset matched ${url}`)
  const materials = asset.export.materials.map((binding) => {
    const material = new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: binding.name.endsWith('_tree') })
    material.name = binding.name
    return material
  })
  const root = new THREE.Group()
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  if ([114, 115, 136].includes(asset.fixtureId)) {
    // These FBXs carry vertex colors alongside their authored texture maps.
    const colors = new Float32Array(geometry.getAttribute('position').count * 3)
    const vertexColor = asset.fixtureId === 136 ? [1, 0, 0] : [1, 0.1, 0.05]
    for (let i = 0; i < colors.length; i += 3) {
      colors[i] = vertexColor[0]
      colors[i + 1] = vertexColor[1]
      colors[i + 2] = vertexColor[2]
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  }
  root.add(new THREE.Mesh(geometry, materials))
  return root
}

function getMaterials(model: THREE.Group): THREE.Material[] {
  const result: THREE.Material[] = []
  model.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return
    result.push(...(Array.isArray(node.material) ? node.material : [node.material]))
  })
  return result
}

function getMaterial(model: THREE.Group, name: string): THREE.MeshStandardMaterial {
  const material = getMaterials(model).find((entry) => entry.name === name)
  if (!(material instanceof THREE.MeshStandardMaterial)) throw new Error(`Missing material ${name}`)
  return material
}

beforeEach(() => {
  loadFbx.mockImplementation(async (url: string) => createFbxRoot(url))
  vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async (url) => {
    const texture = new THREE.Texture()
    texture.name = String(url).split('/').pop() ?? ''
    return texture as never
  })
})

describe('7.1.1 daytime material adaptation', () => {
  it('retains the authored .110 pass metadata across the staged catalogue fixtures', () => {
    const assets = SPATIAL_ASSET_MANIFEST.runtimeAssets.filter(
      (record) => record.source?.assetVersion === '7.1.0.110',
    )
    const materials = assets.flatMap((record) => record.export?.materials ?? [])
    const cutouts = materials.filter((binding) =>
      ['Mysekai/Fixture/Basic', 'Mysekai/Site/Tree', 'Mysekai/Fence/Basic'].includes(binding.native?.shader ?? '') &&
      binding.native?.validKeywords?.includes('_USE_ALPHA_CLIP') === true,
    )
    const blends = materials.filter((binding) =>
      binding.native?.floats?._SrcBlend === 5 && binding.native?.floats?._DstBlend === 10 &&
      binding.native?.floats?._ZWrite === 0,
    )
    const textureBindings = materials.flatMap((binding) =>
      Object.keys(binding.native?.textureBindings ?? {}).filter((name) => name === '_MainTex' || name === '_EmissionMaskTex'),
    )

    expect(assets).toHaveLength(143)
    expect(materials).toHaveLength(264)
    expect(cutouts).toHaveLength(104)
    expect(blends).toHaveLength(6)
    expect(textureBindings).toHaveLength(298)

    const houseAsset = getAsset(136)
    expect(houseAsset.export!.nativeMaterialSource).toMatchObject({
      assetVersion: '7.1.0.110',
      modelPath: 'mysekai/fixture/mdl_ext0001_house_house1/mdl_ext0001_house_house1/model.glb',
      modelSha256: 'af11ef15b8a5b016c6147ad6091d042cb27c2ff4d8245ae9d3accb271d1af087',
    })
    expect(houseAsset.export!.materials!.find((binding) => binding.name.endsWith('_base'))!.native?.floats?._UseAlphaClip).toBe(1)
  })

  it('uses source material pass, cutout, emission-mask and color-space fields', async () => {
    const models = new Map<number, THREE.Group>()
    for (const fixtureId of fixtureIds) {
      const asset = getAsset(fixtureId)
      models.set(fixtureId, await loadGameModel(asset.key))
    }

    const lampAsset = getAsset(15)
    const lamp = getMaterial(models.get(15)!, lampAsset.export!.materials![0].name)
    expect(lamp.map?.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(lamp.emissiveMap).toBeInstanceOf(THREE.Texture)
    expect(lamp.emissiveMap?.colorSpace).toBe(THREE.NoColorSpace)
    expect(lamp.emissiveMap?.channel).toBe(0)
    expect(lamp.emissiveIntensity).toBe(1.5)
    expect(lamp.emissive.r).toBe(1)
    expect(lamp.emissive.g).toBe(1)
    expect(lamp.emissive.b).toBe(1)
    const shader = {
      uniforms: {},
      vertexShader: '',
      fragmentShader: '#include <common>\n#include <opaque_fragment>',
    } as Parameters<typeof lamp.onBeforeCompile>[0]
    lamp.onBeforeCompile(shader, {} as never)
    expect(shader.fragmentShader).toContain('mysekaiDaytimeShade')
    expect(shader.fragmentShader).toContain('diffuseColor.rgb * mysekaiDirectionalTint')
    expect(shader.fragmentShader).toContain('mix(mysekaiLitBase, mysekaiLitBase * uMysekaiShadeColor')
    expect(shader.fragmentShader).toContain('outgoingLight += totalEmissiveRadiance')
    expect(shader.fragmentShader).not.toContain('totalDiffuse')
    expect(shader.fragmentShader).not.toContain('getShadowMask')

    const houseAsset = getAsset(136)
    const houseBaseBinding = houseAsset.export!.materials!.find((entry) => entry.name.endsWith('_base'))!
    const houseBase = getMaterial(models.get(136)!, houseBaseBinding.name)
    expect(houseBase).toMatchObject({ alphaTest: 0.5, transparent: false, side: THREE.FrontSide, vertexColors: false })
    expect(houseBase.map?.name).toBe('texture_1.png')
    expect(houseBase.map?.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(houseBase.emissiveMap).toBeInstanceOf(THREE.Texture)
    expect(houseBase.emissiveMap?.colorSpace).toBe(THREE.NoColorSpace)
    expect(houseBase.emissiveIntensity).toBe(0)

    const craneAsset = getAsset(307)
    const crane = models.get(307)!
    const craneFrame = getMaterial(crane, craneAsset.export!.materials!.find((entry) => entry.name.endsWith('_base'))!.name)
    const cranePane = getMaterial(crane, craneAsset.export!.materials!.find((entry) => entry.name.endsWith('_alpha'))!.name)
    expect(craneFrame).toMatchObject({ alphaTest: 0.5, transparent: false, depthWrite: true, side: THREE.FrontSide })
    expect(cranePane).toMatchObject({ alphaTest: 0, transparent: true, depthTest: true, depthWrite: false, side: THREE.FrontSide })
    expect(craneFrame.map).toBe(cranePane.map)
    expect(craneFrame.map?.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(cranePane.map?.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(craneFrame.emissiveMap).toBeInstanceOf(THREE.Texture)
    expect(cranePane.emissiveIntensity).toBe(0)

    for (const fixtureId of [595, 616]) {
      const asset = getAsset(fixtureId)
      const support = getMaterial(models.get(fixtureId)!, asset.export!.materials![0].name)
      expect(support).toMatchObject({ transparent: true, opacity: 0.35, depthTest: true, depthWrite: false, side: THREE.FrontSide })
      expect(support.userData.daytime.shader).toBe('Mysekai/Fixture/TransparentBlock')
    }

    const treeAsset = getAsset(1174)
    const tree = models.get(1174)!
    const cutouts = getMaterials(tree).filter((entry) => entry.alphaTest > 0)
    const blends = getMaterials(tree).filter((entry) => entry.transparent)
    expect(cutouts.length).toBeGreaterThanOrEqual(3)
    expect(cutouts.every((entry) => !entry.transparent && entry.depthWrite)).toBe(true)
    expect(getMaterial(tree, treeAsset.export!.materials!.find((entry) => entry.name.endsWith('_tree'))!.name).side).toBe(THREE.DoubleSide)
    const treeCanopyBinding = treeAsset.export!.materials!.find((entry) => entry.name.endsWith('_tree'))!
    expect(treeCanopyBinding.native?.floats?._UseVertexColorBlend).toBe(1)
    expect(getMaterial(tree, treeCanopyBinding.name).vertexColors).toBe(false)
    const flatBinding = treeAsset.export!.materials!.find((entry) => entry.name.endsWith('_flat'))!
    expect(flatBinding.native?.floats?._LocalShadingIntensity).toBe(0)
    expect(flatBinding.native?.floats?._OverrideShadingParameter).toBe(1)
    expect(blends).toHaveLength(1)
    expect(blends[0]).toMatchObject({ depthTest: true, depthWrite: false })
  })

  it('matches the Basic shader’s source color and exact linear shade mix', () => {
    const base = new THREE.Color(0.5, 0.4, 0.3)
    const mid = computeBasicDaytimeColor(base, 0.3, 0.65, 0.04, 1, true)
    const shadow = computeBasicDaytimeColor(base, -1, 0.65, 0.04, 1, true)
    const flat = computeBasicDaytimeColor(base, -1, 0.65, 0.04, 0, true)
    const unlit = computeBasicDaytimeColor(base, -1, 0.65, 0.04, 1, false)

    expect(DAYTIME_LIGHTING.shadeColor.r).toBeCloseTo(0.8248537, 6)
    expect(mid.r).toBeCloseTo(0.5 * (1 + (0.8248537 - 1) * 0.5), 6)
    expect(shadow.r).toBeCloseTo(0.5 * 0.8248537, 6)
    expect(flat).toEqual(base)
    expect(unlit).toEqual(base)
  })

  it.each([114, 115])('keeps fence fixture %i color from its texture when COLOR_0 is shadow-only', async (fixtureId) => {
    const asset = getAsset(fixtureId)
    const binding = asset.export!.materials![0]
    const model = await loadGameModel(asset.key)
    const material = getMaterial(model, binding.name)

    expect(binding.native?.shader).toBe('Mysekai/Fixture/Fence')
    expect(binding.native?.floats?._UseVertexColorBlend ?? 0).toBe(0)
    expect(binding.native?.floats?._UseVertexAlphaOpacity ?? 0).toBe(0)
    expect(material.map?.name).toBe('texture_0.png')
    expect(material.vertexColors).toBe(false)
  })

  it('uses authored picker color, intensity and base opacity without also applying the mask', () => {
    const source = new THREE.MeshStandardMaterial({ color: '#ffffff', opacity: 0.75 })
    const authoredMask = new THREE.Texture()
    const material = makeDaytimeMaterial(source, {
      name: 'source-picker',
      opacity: 0.8,
      native: {
        shader: 'Mysekai/Fixture/Basic',
        floats: {
          _BaseOpacity: 0.5,
          _UseEmissionColorPicker: 1,
          _EmissionIntensity: 2,
          _BrightPhenomenaEmission: 1,
        },
        colors: { _EmissionColor: [0.2, 0.4, 0.6, 1] },
      },
    }, new THREE.Texture(), authoredMask)

    expect(material.opacity).toBeCloseTo(0.4)
    expect(material.emissive.r).toBeCloseTo(0.2)
    expect(material.emissive.g).toBeCloseTo(0.4)
    expect(material.emissive.b).toBeCloseTo(0.6)
    expect(material.emissiveMap).toBeNull()
    expect(material.emissiveIntensity).toBeCloseTo(0.2)
  })

  it('applies native base-texture UV transforms on a private sRGB map', () => {
    const source = new THREE.MeshStandardMaterial()
    const sourceMap = new THREE.Texture()
    const material = makeDaytimeMaterial(source, {
      name: 'source-atlas',
      texture: 'old.png',
      native: {
        shader: 'Mysekai/Fixture/Basic',
        textureBindings: { _MainTex: { file: 'atlas.png', scale: [2, 3], offset: [0.25, 0.5], channel: 1 } },
      },
    }, sourceMap, null)

    expect(material.map).not.toBe(sourceMap)
    expect(material.map?.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(material.map?.channel).toBe(1)
    expect(material.map?.repeat.toArray()).toEqual([2, 3])
    expect(material.map?.offset.toArray()).toEqual([0.25, 0.5])
    expect(sourceMap.repeat.toArray()).toEqual([1, 1])
    expect(sourceMap.offset.toArray()).toEqual([0, 0])
  })

  it('preserves alpha-only vertex color on native shadow meshes', () => {
    const material = makeDaytimeMaterial(new THREE.MeshStandardMaterial(), {
      name: 'source-shadow',
      native: {
        shader: 'Mysekai/Fixture/ShadowMesh',
        floats: { _UseVertexAlphaOpacity: 1, _UseVertexColorBlend: 1 },
      },
    }, null, null, true)
    const shader = {
      uniforms: {},
      vertexShader: '',
      fragmentShader: '#include <color_fragment>\n#include <opaque_fragment>',
    } as Parameters<typeof material.onBeforeCompile>[0]

    expect(material.vertexColors).toBe(true)
    material.onBeforeCompile(shader, {} as never)
    expect(shader.fragmentShader).toContain('diffuseColor.a *= vColor.a')
    expect(shader.fragmentShader).not.toContain('diffuseColor.rgb *= vColor.rgb')
  })
})
