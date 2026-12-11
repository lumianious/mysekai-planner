import * as THREE from 'three'
import { getRuntimeAsset, type SpatialAssetMaterial } from './assetManifest'

const GLOBAL_SUNNY = {
  emissionType: 1,
  directionalLightColor: [1, 1, 1, 1] as const,
  shadeColor: [0.8248537, 0.8232467, 0.9433962] as const,
  angleXZ: 80,
  angleY: 57.9,
  homeSiteLightAngle: { active: true, angleXZ: 240, angleY: 70 },
  dropShadowColor: [0.51063544, 0.5548976, 0.7075472, 0.33333334] as const,
}

function colorFromSrgb(rgb: readonly number[]): THREE.Color {
  return new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace)
}

function colorFromShaderValue(rgb: readonly number[]): THREE.Color {
  // Unity sends these serialized Color values to the fragment shader as-is;
  // base-color textures are decoded from sRGB separately by Three.js.
  return new THREE.Color(rgb[0], rgb[1], rgb[2])
}

function directionFromAngles(angleXZ: number, angleY: number): THREE.Vector3 {
  const azimuth = THREE.MathUtils.degToRad(angleXZ)
  const elevation = THREE.MathUtils.degToRad(angleY)
  return new THREE.Vector3(
    Math.sin(azimuth) * Math.cos(elevation),
    Math.sin(elevation),
    Math.cos(azimuth) * Math.cos(elevation),
  ).normalize()
}

const activeHomeAngle = GLOBAL_SUNNY.homeSiteLightAngle.active
  ? GLOBAL_SUNNY.homeSiteLightAngle
  : GLOBAL_SUNNY

/** Static global SUNNY settings from the .110 bucket snapshot, with its authored home-site angle override. */
export const DAYTIME_LIGHTING = {
  preset: 'global-sunny-7.1.0.110' as const,
  historicalGpuStateVerified: false,
  backgroundColor: '#dbe8ee',
  sunnySkyBackgroundColor: '#ccebff',
  sunnyGrassLift: [1.16, 1.18, 1.06] as const,
  sunnyGrassBaseEdgeColor: '#8cc65c',
  neutralBaseColor: '#d9ddd8',
  sunnyGrassGridColor: '#ffffff',
  sunnyGrassGridOpacity: 0.30,
  neutralGridColor: '#aeb8b1',
  neutralGridOpacity: 0.50,
  direction: directionFromAngles(activeHomeAngle.angleXZ, activeHomeAngle.angleY),
  directionalColor: colorFromSrgb(GLOBAL_SUNNY.directionalLightColor),
  directionalColorAlpha: GLOBAL_SUNNY.directionalLightColor[3],
  shadeColor: colorFromShaderValue(GLOBAL_SUNNY.shadeColor),
  emissionType: GLOBAL_SUNNY.emissionType,
  shadowColor: colorFromShaderValue(GLOBAL_SUNNY.dropShadowColor),
  shadowIntensity: GLOBAL_SUNNY.dropShadowColor[3],
  hemisphereSkyColor: new THREE.Color('#f4f8fa'),
  hemisphereGroundColor: new THREE.Color('#b1bcaa'),
  hemisphereIntensity: 0.55,
  sunIntensity: 1.1,
  // Preview choices for the editor; the historical global edge and emission composite are not captured.
  previewEdgeThreshold: 0.65,
  previewEdgeSmoothness: 0.04,
  emissionPreviewGain: 0.12,
}

const EMISSION_ON = 1
const EMISSION_OFF = 2

function getNumber(native: SpatialAssetMaterial['native'], name: string): number | undefined {
  const value = native?.floats?.[name]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function getMaterialSide(native: SpatialAssetMaterial['native'], fallback: THREE.Side): THREE.Side {
  switch (getNumber(native, '_Cull')) {
    case 0: return THREE.DoubleSide
    case 1: return THREE.BackSide
    case 2: return THREE.FrontSide
    default: return fallback
  }
}

function getDepthFunction(native: SpatialAssetMaterial['native'], fallback: THREE.DepthModes): THREE.DepthModes {
  switch (getNumber(native, '_ZTest')) {
    case 0: return THREE.NeverDepth
    case 1: return THREE.NeverDepth
    case 2: return THREE.LessDepth
    case 3: return THREE.EqualDepth
    case 4: return THREE.LessEqualDepth
    case 5: return THREE.GreaterDepth
    case 6: return THREE.NotEqualDepth
    case 7: return THREE.GreaterEqualDepth
    case 8: return THREE.AlwaysDepth
    default: return fallback
  }
}

function usesCutout(native: SpatialAssetMaterial['native']): boolean {
  if (native?.shader === 'Mysekai/Fixture/Road') return false
  return getNumber(native, '_UseAlphaClip') === 1 || native?.validKeywords?.includes('_USE_ALPHA_CLIP') === true
}

function usesBlendPass(native: SpatialAssetMaterial['native']): boolean {
  if (native?.shader === 'Mysekai/Fixture/Road') return false
  if (usesCutout(native)) return false
  return getNumber(native, '_SrcBlend') === 5 && getNumber(native, '_DstBlend') === 10
}

function emissionIsEnabled(native: SpatialAssetMaterial['native']): boolean {
  const override = getNumber(native, '_PhenomenaEmissionOverrideMode')
  if (override === EMISSION_ON) return true
  if (override === EMISSION_OFF) return false
  if (DAYTIME_LIGHTING.emissionType === 1) return getNumber(native, '_BrightPhenomenaEmission') === 1
  if (DAYTIME_LIGHTING.emissionType === 2) return getNumber(native, '_DarkPhenomenaEmission') === 1
  return false
}

export function computeBasicDaytimeColor(
  base: THREE.Color,
  lightDot: number,
  edgeThreshold: number,
  edgeSmoothness: number,
  shadingIntensity: number,
  usePhenomenaLighting: boolean,
): THREE.Color {
  if (!usePhenomenaLighting) return base.clone()
  const d = THREE.MathUtils.clamp((lightDot + 1) * 0.5, 0, 1)
  const shade = edgeSmoothness !== 0
    ? THREE.MathUtils.clamp((edgeThreshold + edgeSmoothness - d) / (2 * edgeSmoothness), 0, 1)
    : d < edgeThreshold ? 1 : 0
  const directionAlpha = DAYTIME_LIGHTING.directionalColorAlpha
  const result = base.clone()
  const directional = DAYTIME_LIGHTING.directionalColor
  const shadeTint = DAYTIME_LIGHTING.shadeColor
  const shadeAmount = shade * shadingIntensity
  result.r *= (1 + (directional.r - 1) * directionAlpha) * (1 + (shadeTint.r - 1) * shadeAmount)
  result.g *= (1 + (directional.g - 1) * directionAlpha) * (1 + (shadeTint.g - 1) * shadeAmount)
  result.b *= (1 + (directional.b - 1) * directionAlpha) * (1 + (shadeTint.b - 1) * shadeAmount)
  return result
}

function installAlphaOnlyVertexColor(shader: { fragmentShader: string }): void {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <color_fragment>',
    `#ifdef USE_COLOR_ALPHA
      diffuseColor.a *= vColor.a;
    #endif`,
  )
}

function installDaytimeToon(
  material: THREE.MeshStandardMaterial,
  native: SpatialAssetMaterial['native'],
  alphaOnlyVertexColor: boolean,
): void {
  const nativeShader = native?.shader ?? 'catalogue-fallback'
  const override = getNumber(native, '_OverrideShadingParameter') === 1
  // Active global edge values are unknown. These preview values borrow the authored
  // Basic material's local values; they are not presented as the historical global preset.
  const edgeThreshold = override
    ? getNumber(native, '_LocalEdgeThreshold') ?? DAYTIME_LIGHTING.previewEdgeThreshold
    : DAYTIME_LIGHTING.previewEdgeThreshold
  const edgeSmoothness = override
    ? getNumber(native, '_LocalEdgeSmoothness') ?? DAYTIME_LIGHTING.previewEdgeSmoothness
    : DAYTIME_LIGHTING.previewEdgeSmoothness
  const shadingIntensity = override
    ? getNumber(native, '_LocalShadingIntensity') ?? 1
    : 1
  const usePhenomenaLighting = getNumber(native, '_UsePhenomenaLighting') !== 0
  const cacheKey = [nativeShader, edgeThreshold, edgeSmoothness, shadingIntensity, usePhenomenaLighting].join(':')

  material.onBeforeCompile = (shader) => {
    if (alphaOnlyVertexColor) installAlphaOnlyVertexColor(shader)
    shader.uniforms.uMysekaiLightDirection = { value: DAYTIME_LIGHTING.direction.clone() }
    shader.uniforms.uMysekaiDirectionalColor = {
      value: new THREE.Vector4(
        DAYTIME_LIGHTING.directionalColor.r,
        DAYTIME_LIGHTING.directionalColor.g,
        DAYTIME_LIGHTING.directionalColor.b,
        DAYTIME_LIGHTING.directionalColorAlpha,
      ),
    }
    shader.uniforms.uMysekaiShadeColor = { value: DAYTIME_LIGHTING.shadeColor.clone() }
    shader.uniforms.uMysekaiEdgeThreshold = { value: edgeThreshold }
    shader.uniforms.uMysekaiEdgeSmoothness = { value: edgeSmoothness }
    shader.uniforms.uMysekaiShadingIntensity = { value: shadingIntensity }
    shader.uniforms.uMysekaiUsePhenomenaLighting = { value: usePhenomenaLighting ? 1 : 0 }
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      uniform vec3 uMysekaiLightDirection;
      uniform vec4 uMysekaiDirectionalColor;
      uniform vec3 uMysekaiShadeColor;
      uniform float uMysekaiEdgeThreshold;
      uniform float uMysekaiEdgeSmoothness;
      uniform float uMysekaiShadingIntensity;
      uniform float uMysekaiUsePhenomenaLighting;`,
    )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      float mysekaiDaytimeDot = clamp((dot(normal, normalize(mat3(viewMatrix) * uMysekaiLightDirection)) + 1.0) * 0.5, 0.0, 1.0);
      float mysekaiDaytimeShade = uMysekaiEdgeSmoothness > 0.0
        ? clamp((uMysekaiEdgeThreshold + uMysekaiEdgeSmoothness - mysekaiDaytimeDot) / (2.0 * uMysekaiEdgeSmoothness), 0.0, 1.0)
        : (mysekaiDaytimeDot < uMysekaiEdgeThreshold ? 1.0 : 0.0);
      vec3 mysekaiDirectionalTint = mix(vec3(1.0), uMysekaiDirectionalColor.rgb, uMysekaiDirectionalColor.a);
      vec3 mysekaiLitBase = diffuseColor.rgb * mysekaiDirectionalTint;
      vec3 mysekaiDaytimeShadedBase = mix(mysekaiLitBase, mysekaiLitBase * uMysekaiShadeColor, mysekaiDaytimeShade * uMysekaiShadingIntensity);
      outgoingLight = uMysekaiUsePhenomenaLighting > 0.5 ? mysekaiDaytimeShadedBase : diffuseColor.rgb;
      outgoingLight += totalEmissiveRadiance;
      #include <opaque_fragment>`,
    )
  }
  material.customProgramCacheKey = () => `mysekai-daytime-v1:${cacheKey}`
}

function installDaytimeDirectionalTint(
  material: THREE.MeshStandardMaterial,
  native: SpatialAssetMaterial['native'],
  alphaOnlyVertexColor: boolean,
): void {
  const enabled = getNumber(native, '_UsePhenomenaLighting') !== 0
  material.onBeforeCompile = (shader) => {
    if (alphaOnlyVertexColor) installAlphaOnlyVertexColor(shader)
    shader.uniforms.uMysekaiDirectionalColor = {
      value: new THREE.Vector4(
        DAYTIME_LIGHTING.directionalColor.r,
        DAYTIME_LIGHTING.directionalColor.g,
        DAYTIME_LIGHTING.directionalColor.b,
        DAYTIME_LIGHTING.directionalColorAlpha,
      ),
    }
    shader.uniforms.uMysekaiUsePhenomenaLighting = { value: enabled ? 1 : 0 }
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      uniform vec4 uMysekaiDirectionalColor;
      uniform float uMysekaiUsePhenomenaLighting;`,
    )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      vec3 mysekaiDirectionalTint = mix(vec3(1.0), uMysekaiDirectionalColor.rgb, uMysekaiDirectionalColor.a);
      outgoingLight = uMysekaiUsePhenomenaLighting > 0.5 ? diffuseColor.rgb * mysekaiDirectionalTint : diffuseColor.rgb;
      outgoingLight += totalEmissiveRadiance;
      #include <opaque_fragment>`,
    )
  }
  material.customProgramCacheKey = () => `mysekai-daytime-tint-v1:${native?.shader ?? ''}:${enabled}`
}

export function makeDaytimeMaterial(
  source: THREE.Material,
  binding: SpatialAssetMaterial,
  map: THREE.Texture | null,
  emissionMask: THREE.Texture | null,
  hasVertexColorAttribute?: boolean,
): THREE.MeshStandardMaterial {
  const sourceMaterial = source as THREE.Material & {
    color?: THREE.Color
    opacity?: number
    alphaTest?: number
    roughness?: number
    metalness?: number
    transparent?: boolean
    depthWrite?: boolean
    depthTest?: boolean
    side?: THREE.Side
    vertexColors?: boolean
  }
  const native = binding.native
  const shader = native?.shader ?? ''
  const roadShader = shader === 'Mysekai/Fixture/Road'
  const materialNative = roadShader ? undefined : native
  const transparentBlock = shader === 'Mysekai/Fixture/TransparentBlock'
  const receivesShadows = native?.validKeywords?.includes('_RECEIVE_SHADOWS_OFF') !== true &&
    (getNumber(native, '_ReceiveShadow') ?? (native ? 0 : 1)) !== 0
  const cutout = usesCutout(materialNative)
  const blend = usesBlendPass(materialNative)
  const nativeVertexColorBlend = getNumber(native, '_UseVertexColorBlend')
  const useVertexAlpha = getNumber(native, '_UseVertexAlphaOpacity') === 1
  // Basic and Fence read RGB from _MainTex. Fence's native vertex shader only
  // forwards COLOR_0.x, so treating that FBX attribute as an RGB tint is wrong.
  const ignoresMeshColorRgb = shader === 'Mysekai/Fixture/Basic' || shader === 'Mysekai/Fixture/Fence'
  const useMeshColors = !ignoresMeshColorRgb && (hasVertexColorAttribute ?? sourceMaterial.vertexColors ?? false)
  const alphaOnlyVertexColor = nativeVertexColorBlend === 1 && useVertexAlpha && useMeshColors
  const vertexColors = nativeVertexColorBlend === 1
    ? alphaOnlyVertexColor
    : native ? useMeshColors : sourceMaterial.vertexColors ?? false
  const nativeBaseColor = native?.colors?._Color
  const hasNativeBaseColor = Array.isArray(nativeBaseColor) && nativeBaseColor.length >= 3
  const sourceColor = hasNativeBaseColor
    ? new THREE.Color(nativeBaseColor[0], nativeBaseColor[1], nativeBaseColor[2])
    : binding.color ?? sourceMaterial.color
  const nativeBaseOpacity = getNumber(native, '_BaseOpacity') ?? 1
  const nativeBaseAlpha = hasNativeBaseColor ? nativeBaseColor[3] ?? 1 : 1
  const sourceMap = map ?? (sourceMaterial as THREE.Material & { map?: THREE.Texture | null }).map ?? null
  const nativeMainTexture = materialNative?.textureBindings?._MainTex
  let materialMap = sourceMap
  if (sourceMap) {
    const [scaleX, scaleY] = nativeMainTexture?.scale ?? [1, 1]
    const [offsetX, offsetY] = nativeMainTexture?.offset ?? [0, 0]
    const channel = nativeMainTexture?.channel ?? 0
    const needsTransform = sourceMap.repeat.x !== scaleX || sourceMap.repeat.y !== scaleY ||
      sourceMap.offset.x !== offsetX || sourceMap.offset.y !== offsetY || sourceMap.channel !== channel
    materialMap = needsTransform ? sourceMap.clone() : sourceMap
    materialMap.colorSpace = THREE.SRGBColorSpace
    if (needsTransform) {
      materialMap.repeat.set(scaleX, scaleY)
      materialMap.offset.set(offsetX, offsetY)
      materialMap.channel = channel
      materialMap.needsUpdate = true
    }
  }
  const material = new THREE.MeshStandardMaterial({
    color: sourceColor instanceof THREE.Color ? sourceColor.clone() : sourceColor,
    map: materialMap,
    opacity: transparentBlock ? 0.35 : (binding.opacity ?? sourceMaterial.opacity ?? 1) * nativeBaseOpacity * nativeBaseAlpha,
    alphaTest: cutout ? getNumber(native, '_AlphaClip') ?? 0.5 : binding.alphaTest ?? sourceMaterial.alphaTest ?? 0,
    transparent: transparentBlock || blend
      ? true
      : cutout ? false : binding.transparent ?? sourceMaterial.transparent ?? false,
    depthTest: sourceMaterial.depthTest ?? true,
    depthWrite: transparentBlock || blend
      ? false
      : getNumber(materialNative, '_ZWrite') === undefined
        ? sourceMaterial.depthWrite ?? true
        : getNumber(materialNative, '_ZWrite') !== 0,
    depthFunc: getDepthFunction(materialNative, sourceMaterial.depthFunc ?? THREE.LessEqualDepth),
    side: getMaterialSide(materialNative, binding.side === 'double' ? THREE.DoubleSide : sourceMaterial.side ?? THREE.FrontSide),
    roughness: sourceMaterial.roughness ?? 1,
    metalness: sourceMaterial.metalness ?? 0,
    vertexColors,
  })
  material.name = source.name
  material.userData.daytime = { shader: shader || 'catalogue-fallback', transparentBlock, cutout, blend, receivesShadows }

  const sourceEmission = materialNative?.textureBindings?._EmissionMaskTex
  const useEmissionColorPicker = getNumber(materialNative, '_UseEmissionColorPicker') === 1
  const emissionEnabled = emissionIsEnabled(materialNative)
  if (useEmissionColorPicker) {
    const emissionColor = materialNative?.colors?._EmissionColor
    if (Array.isArray(emissionColor) && emissionColor.length >= 3) {
      material.emissive.setRGB(emissionColor[0], emissionColor[1], emissionColor[2], THREE.LinearSRGBColorSpace)
      material.emissiveIntensity = emissionEnabled
        ? Math.min(0.2, (getNumber(materialNative, '_EmissionIntensity') ?? 1) * DAYTIME_LIGHTING.emissionPreviewGain)
        : 0
    }
  } else if (sourceEmission && emissionMask) {
    const mask = emissionMask.clone()
    mask.colorSpace = THREE.NoColorSpace
    mask.channel = Math.max(0, Math.min(3, Math.round(getNumber(materialNative, '_EmissionUVSelection') ?? 0)))
    const [scaleX, scaleY] = sourceEmission.scale ?? [1, 1]
    const [offsetX, offsetY] = sourceEmission.offset ?? [0, 0]
    mask.repeat.set(scaleX, scaleY)
    mask.offset.set(offsetX, offsetY)
    mask.needsUpdate = true
    material.emissiveMap = mask
    material.emissive.setRGB(1, 1, 1)
    // Lamp 15's mask fades down the outside of its shade. The daytime reference
    // shows a white crown and a lavender lower shade at this composite gain.
    const maskGain = binding.name === 'mat_mis0001_fixture_lamp1_base' ? 1.5 : DAYTIME_LIGHTING.emissionPreviewGain
    material.emissiveIntensity = emissionEnabled ? maskGain : 0
  }

  if (shader === 'Mysekai/Fixture/Basic' || shader === 'Mysekai/Site/Tree' || shader === 'Mysekai/Fixture/Fence') {
    installDaytimeToon(material, native, alphaOnlyVertexColor)
  } else if (shader === 'Mysekai/Fixture/Rug' || shader === 'Mysekai/Fixture/Road') {
    installDaytimeDirectionalTint(material, native, alphaOnlyVertexColor)
  } else if (alphaOnlyVertexColor) {
    material.onBeforeCompile = installAlphaOnlyVertexColor
    material.customProgramCacheKey = () => `mysekai-daytime-alpha-v1:${native?.shader ?? ''}`
  }
  return material
}

export function installSunnyGrassShader(material: THREE.MeshStandardMaterial): void {
  const [liftR, liftG, liftB] = DAYTIME_LIGHTING.sunnyGrassLift
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSunnyGrassLift = { value: new THREE.Vector3(liftR, liftG, liftB) }
    shader.uniforms.uSunnyShadowTint = { value: DAYTIME_LIGHTING.shadowColor.clone() }
    shader.uniforms.uSunnyShadowIntensity = { value: DAYTIME_LIGHTING.shadowIntensity }
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      uniform vec3 uSunnyGrassLift;
      uniform vec3 uSunnyShadowTint;
      uniform float uSunnyShadowIntensity;`,
    )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      float sunnyShadow = 1.0;
      #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
      DirectionalLightShadow sunnyDirShadow = directionalLightShadows[ 0 ];
      sunnyShadow = receiveShadow
        ? getShadow(
            directionalShadowMap[ 0 ],
            sunnyDirShadow.shadowMapSize,
            sunnyDirShadow.shadowIntensity,
            sunnyDirShadow.shadowBias,
            sunnyDirShadow.shadowRadius,
            vDirectionalShadowCoord[ 0 ]
          )
        : 1.0;
      #endif
      vec3 sunnyBase = diffuseColor.rgb * uSunnyGrassLift;
      vec3 sunnyShadowTint = mix(vec3(1.0), uSunnyShadowTint, clamp(uSunnyShadowIntensity * 1.15, 0.0, 0.75));
      float shadowFactor = clamp((1.0 - sunnyShadow) / max(uSunnyShadowIntensity, 0.001), 0.0, 1.0);
      outgoingLight = mix(sunnyBase, sunnyBase * sunnyShadowTint, shadowFactor);
      #include <opaque_fragment>`,
    )
  }
  material.customProgramCacheKey = () => 'mysekai-sunny-grass-v1'
}

export function isClearSupportFixture(fixtureId: number): boolean {
  return getRuntimeAsset(fixtureId)?.export?.materials?.some(
    (material) => material.native?.shader === 'Mysekai/Fixture/TransparentBlock',
  ) ?? false
}
