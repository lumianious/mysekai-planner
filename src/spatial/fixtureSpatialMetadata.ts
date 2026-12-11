import { isGateVariantFixtureId } from '../data/gateStyles'

export type FixturePutType = 'none' | 'put_base' | 'put_either' | 'put_target'
export type FixtureType =
  | 'canvas'
  | 'custom'
  | 'gate'
  | 'house_plant'
  | 'normal'
  | 'plant'
  | 'surface_appearance'
  | 'system'
export type FixtureSiteType = 'any' | 'home' | 'room'
export type FixtureLayoutType =
  | 'floor'
  | 'floor_appearance'
  | 'road'
  | 'rug'
  | 'wall'
  | 'wall_appearance'
export type FixtureHandleType =
  | 'block'
  | 'block_transparent'
  | 'clock'
  | 'fence'
  | 'idle_timeline'
  | 'light'
  | 'none'
  | 'road'
  | 'windowpane'

export interface FixtureSpatialGridSize {
  width: number
  depth: number
  height: number
}

interface FixtureSpatialMetadataBase {
  id: number
  assetbundleName: string
  gridSize: FixtureSpatialGridSize
  mysekaiFixturePutType: FixturePutType
  mysekaiFixtureType: FixtureType
  mysekaiFixtureHandleType: FixtureHandleType
  mysekaiSettableSiteType: FixtureSiteType
  mysekaiSettableLayoutType: FixtureLayoutType
  fixtureDirectoryPresent: boolean
}

export type FixtureSpatialMetadata =
  | (FixtureSpatialMetadataBase & {
      supportStatus: 'authenticated'
      stackEnables: boolean[] | boolean[][]
      stackHeight: number
      stackHeightFloat32: number
    })
  | (FixtureSpatialMetadataBase & {
      supportStatus: 'no_fixture_metadata'
      stackEnables?: never
      stackHeight?: never
      stackHeightFloat32?: never
    })

interface FixtureSpatialMetadataManifest {
  records: Record<string, FixtureSpatialMetadata>
}

let recordsById: Map<number, FixtureSpatialMetadata> | null = null
let loadPromise: Promise<void> | null = null

export function loadFixtureSpatialMetadata(): Promise<void> {
  if (recordsById) return Promise.resolve()
  if (loadPromise) return loadPromise

  loadPromise = import('../data/fixtureSpatialMetadata.json')
    .then(({ default: data }) => {
      const manifest = data as unknown as FixtureSpatialMetadataManifest
      recordsById = new Map(
        Object.values(manifest.records).map((record) => [record.id, record]),
      )
    })
    .catch((error: unknown) => {
      loadPromise = null
      throw error
    })

  return loadPromise
}

export function isFixtureSpatialMetadataLoaded(): boolean {
  return recordsById !== null
}

export function getFixtureSpatialMetadata(id: number): FixtureSpatialMetadata | undefined {
  if (isGateVariantFixtureId(id)) return recordsById?.get(900002)
  return recordsById?.get(id)
}
