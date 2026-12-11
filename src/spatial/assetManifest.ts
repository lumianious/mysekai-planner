import spatialAssetData from '../data/spatialAssets.json'
import { filterOutdoorFixtures, PINNED_FIXTURES } from '../data/fixtures'

export type ModelKey = string

export interface SpatialAssetTexture {
  file: string
  role?: string
  sha256?: string
}

export interface SpatialAssetNativeMaterial {
  shader?: string
  renderQueue?: number
  validKeywords?: string[]
  textureBindings?: Record<string, {
    file: string
    scale?: [number, number]
    offset?: [number, number]
    channel?: number
  }>
  floats?: Record<string, number>
  colors?: Record<string, number[]>
  source?: {
    assetVersion?: string
    modelSha256?: string
    manifestSha256?: string
  }
}

export interface SpatialAssetMaterial {
  name: string
  texture?: string
  opacity?: number
  alphaTest?: number
  transparent?: boolean
  color?: string
  side?: 'double'
  native?: SpatialAssetNativeMaterial
}

export interface SpatialAssetExport {
  directory: string
  model?: string
  mesh?: string
  textures?: SpatialAssetTexture[]
  modelSha256?: string
  materials?: SpatialAssetMaterial[]
  nativeMaterialSource?: {
    assetVersion: string
    modelPath: string
    modelSha256: string
    manifestFingerprint?: string
    treeInventorySha256: string
  }
  hiddenNodes?: string[]
  bounds?: { min: [number, number, number]; max: [number, number, number] }
}

export interface SpatialAssetRecord {
  key: ModelKey
  fixtureId: number
  source?: { bundleName?: string; sha256?: string; [key: string]: unknown }
  export?: SpatialAssetExport
  validation: {
    geometry: string
    appearance: string
    spatialRules: string
  }
}

interface SpatialAssetManifest {
  catalogue: { masterRevision: string; scope?: string; assetCompatibility?: string }
  runtimeAssets: SpatialAssetRecord[]
  sourceOnly?: Array<{
    fixtureId: number
    source?: { bundleName?: string; sha256?: string }
    validation?: { geometry?: string; appearance?: string; spatialRules?: string }
  }>
}

export const SPATIAL_ASSET_MANIFEST = spatialAssetData as unknown as SpatialAssetManifest

const runtimeByFixture = new Map<number, SpatialAssetRecord>()
const runtimeByKey = new Map<ModelKey, SpatialAssetRecord>()
for (const asset of SPATIAL_ASSET_MANIFEST.runtimeAssets) {
  if (!runtimeByFixture.has(asset.fixtureId)) runtimeByFixture.set(asset.fixtureId, asset)
  if (!runtimeByKey.has(asset.key) && hasModelExport(asset)) runtimeByKey.set(asset.key, asset)
}

function hasModelExport(asset: SpatialAssetRecord | undefined): asset is SpatialAssetRecord & { export: SpatialAssetExport } {
  return Boolean(asset?.export?.directory && asset.export.model)
}

export function getRuntimeAsset(fixtureId: number): SpatialAssetRecord | undefined {
  return runtimeByFixture.get(fixtureId)
}

export function getRuntimeAssetByKey(key: ModelKey): SpatialAssetRecord | undefined {
  return runtimeByKey.get(key)
}

export function hasRuntimeGeometry(asset: SpatialAssetRecord | undefined): asset is SpatialAssetRecord & { export: SpatialAssetExport } {
  return hasModelExport(asset)
}

export const SPATIAL_ASSET_MODEL_KEYS = [...new Set(
  SPATIAL_ASSET_MANIFEST.runtimeAssets.filter(hasRuntimeGeometry).map((asset) => asset.key),
)]

export function getSpatialAssetCoverage() {
  const outdoorIds = new Set(filterOutdoorFixtures(PINNED_FIXTURES).map((fixture) => fixture.id))
  const outdoorRuntime = SPATIAL_ASSET_MANIFEST.runtimeAssets.filter((asset) => outdoorIds.has(asset.fixtureId))
  const runtimeIds = new Set(outdoorRuntime.filter(hasRuntimeGeometry).map((asset) => asset.fixtureId))
  const capturedIds = new Set([
    ...outdoorRuntime.filter((asset) => Boolean(asset.source?.bundleName && asset.source?.sha256)).map((asset) => asset.fixtureId),
    ...(SPATIAL_ASSET_MANIFEST.sourceOnly ?? [])
      .filter((asset) => outdoorIds.has(asset.fixtureId) && Boolean(asset.source?.bundleName && asset.source?.sha256))
      .map((asset) => asset.fixtureId),
  ])
  const renderableAssets = outdoorRuntime.filter((asset) => runtimeIds.has(asset.fixtureId))

  return {
    catalogueRevision: SPATIAL_ASSET_MANIFEST.catalogue.masterRevision,
    total: outdoorIds.size,
    runtimeGeometry: runtimeIds.size,
    schematic: outdoorIds.size - runtimeIds.size,
    capturedSources: capturedIds.size,
    uncaptured: outdoorIds.size - capturedIds.size,
    appearanceVerified: renderableAssets.filter((asset) => asset.validation.appearance === 'verified').length,
    completeRulesVerified: renderableAssets.filter((asset) => asset.validation.spatialRules === 'complete-verified').length,
  }
}
