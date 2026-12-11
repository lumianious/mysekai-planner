import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DATA_BASE_URL, MASTER_REVISION } from '../data/baseline'
import { fetchFixtures, filterOutdoorFixtures } from '../data/fixtures'
import baseline from '../data/snapshot/baseline.json'

afterEach(() => vi.unstubAllGlobals())

describe('pinned production data', () => {
  it('ships the verified upstream fixture snapshot and accounts for outdoor scope', async () => {
    const bytes = readFileSync('src/data/snapshot/mysekaiFixtures.json')
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(baseline.files[0].sha256)
    expect(MASTER_REVISION).toBe(baseline.masterRevision)
    const fixtures = await fetchFixtures()
    expect(fixtures).toHaveLength(baseline.files[0].records)
    expect(filterOutdoorFixtures(fixtures)).toHaveLength(baseline.outdoorCatalogueCount)
    expect(fixtures.filter((fixture) => fixture.mysekaiSettableSiteType !== 'room'))
      .toHaveLength(baseline.outdoorIncludingSystemCount)
    expect(fixtures.filter((fixture) => fixture.mysekaiSettableSiteType !== 'room'
      && fixture.mysekaiFixtureType === 'system')).toHaveLength(baseline.outdoorSystemTypeCount)
    expect(baseline.fixedSystemObjectIds).toEqual([1, 136, 900002])
    expect(baseline.fixedSystemCatalogueOverlapIds).toEqual([900002])
  })

  it('pins the native model tree and authenticated fixture spatial metadata', () => {
    const nativeInventory = baseline.nativeAssetInventory
    expect(nativeInventory.nativeModelRecords).toBe(116)
    expect(nativeInventory.newCatalogueModels).toBe(79)
    expect(nativeInventory.thumbnails).toBe(170)
    expect(nativeInventory.newCatalogueThumbnails).toBe(113)

    const sourceIndex = readFileSync(nativeInventory.sourceIndex)
    const treeInventory = readFileSync(nativeInventory.treeInventory)
    const spatialMetadata = readFileSync('src/data/fixtureSpatialMetadata.json')
    expect(createHash('sha256').update(sourceIndex).digest('hex')).toBe(nativeInventory.sourceIndexSha256)
    expect(createHash('sha256').update(treeInventory).digest('hex')).toBe(nativeInventory.treeInventorySha256)
    expect(createHash('sha256').update(spatialMetadata).digest('hex')).toBe(baseline.fixtureSpatialMetadataSha256)

    const sourceSupport = JSON.parse(readFileSync('scripts/spatial-assets/source-data/support-data.json', 'utf8'))
    expect(sourceSupport.records).toHaveLength(baseline.files[0].records)
    expect(sourceSupport.records.filter((record: { supportStatus: string }) => record.supportStatus === 'authenticated'))
      .toHaveLength(baseline.supportCounts.authenticatedIds)
    expect(sourceSupport.records.filter((record: { supportStatus: string }) => record.supportStatus === 'no_fixture_metadata'))
      .toHaveLength(baseline.supportCounts.noFixtureMetadataIds)
  })

  it('loads costs and classifications from the same immutable master revision', async () => {
    vi.resetModules()
    const request = vi.fn().mockResolvedValue({ json: async () => [] })
    vi.stubGlobal('fetch', request)
    const cost = await import('../data/cost')
    const genres = await import('../data/genres')
    await Promise.all([
      cost.fetchMaterials(), cost.fetchBlueprints(), cost.fetchMaterialCosts(),
      genres.fetchMainGenres(), genres.fetchSubGenres(),
    ])
    const expected = baseline.files.slice(1).map((file) => `${DATA_BASE_URL}/${file.name}`).sort()
    expect(request.mock.calls.map(([url]) => url).sort()).toEqual(expected)
  })

  it('has catalogue footprints available before canvas or network initialization', async () => {
    vi.resetModules()
    const { getSpatialSpec } = await import('../spatial/scene')
    expect(getSpatialSpec(136).gridSize).toEqual({ width: 12, depth: 12 })
    expect(getSpatialSpec(900002).gridSize).toEqual({ width: 8, depth: 2 })
  })
})
