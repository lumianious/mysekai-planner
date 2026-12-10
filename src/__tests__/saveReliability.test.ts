import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DESIGN_STORAGE_KEY } from '../persistence/storageKey'

const currentSaveState = () => ({
  placedItems: {},
  placedEdges: {},
  areaLevel: 1,
  gridSize: { width: 36, depth: 36 },
  isEditorReady: false,
  inventory: { 7: 4 },
  catalogCollapsed: false,
  catalogTop: 76,
  costPanelOpen: false,
  floatbarX: 0.5,
  activeCategory: 'all',
})

async function loadStore(raw?: string) {
  localStorage.clear()
  if (raw !== undefined) localStorage.setItem(DESIGN_STORAGE_KEY, raw)
  vi.resetModules()
  const spatialMetadata = await import('../spatial/fixtureSpatialMetadata')
  await spatialMetadata.loadFixtureSpatialMetadata()
  const store = await import('../stores/editorStore')
  await store.useEditorStore.persist.rehydrate()
  const status = await import('../persistence/saveStatus')
  return { store, status }
}

function envelope(state: unknown, version = 5): string {
  return JSON.stringify({ state, version })
}

describe('autosave reliability', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('performs one bounded write for an edit and no writes for unchanged transient actions', async () => {
    const { store } = await loadStore()
    const writes = vi.spyOn(localStorage, 'setItem')

    store.useEditorStore.getState().setAreaLevel(3)
    expect(writes).toHaveBeenCalledTimes(1)
    const savedAt = (await import('../persistence/saveStatus')).useSaveStatus.getState().lastSaveAt

    store.useEditorStore.getState().setToolMode('stamp')
    store.useEditorStore.getState().setSelectedItem('temporary')
    store.useEditorStore.getState().setStageScale(1.4)
    expect(writes).toHaveBeenCalledTimes(1)
    expect((await import('../persistence/saveStatus')).useSaveStatus.getState().lastSaveAt).toBe(savedAt)
  })

  it('retains the last successful timestamp after quota failure and saves on retry', async () => {
    const { store, status } = await loadStore()
    store.useEditorStore.getState().setAreaLevel(3)
    const savedAt = status.useSaveStatus.getState().lastSaveAt
    expect(status.useSaveStatus.getState().state).toBe('saved')

    const writes = vi.spyOn(localStorage, 'setItem')
    writes.mockImplementationOnce(() => { throw new DOMException('quota', 'QuotaExceededError') })
    store.useEditorStore.getState().setAreaLevel(4)
    expect(status.useSaveStatus.getState().state).toBe('error')
    expect(status.useSaveStatus.getState().lastSaveAt).toBe(savedAt)

    expect(store.retrySaveCurrentMemory()).toBe(true)
    expect(status.useSaveStatus.getState().state).toBe('saved')
    expect(JSON.parse(localStorage.getItem(DESIGN_STORAGE_KEY)!).state.areaLevel).toBe(4)
  })

  it('blocks writes after an unavailable storage read until a retry checks the key', async () => {
    const originalGet = localStorage.getItem.bind(localStorage)
    vi.spyOn(localStorage, 'getItem').mockImplementation((key) => {
      if (key === DESIGN_STORAGE_KEY) throw new DOMException('blocked', 'SecurityError')
      return originalGet(key)
    })
    const { store, status } = await loadStore()
    expect(status.useSaveStatus.getState().state).toBe('error')
    expect(status.useSaveStatus.getState().retryMode).toBe('check-storage')

    store.useEditorStore.getState().setAreaLevel(3)
    expect(originalGet(DESIGN_STORAGE_KEY)).toBeNull()

    vi.restoreAllMocks()
    expect(store.retrySaveCurrentMemory()).toBe(true)
    expect(JSON.parse(localStorage.getItem(DESIGN_STORAGE_KEY)!).state.areaLevel).toBe(3)
  })

  it('recovers when the storage getter itself is unavailable and a later check succeeds', async () => {
    const status = await import('../persistence/saveStatus')
    const { createDesignStorage } = await import('../persistence/designStorage')
    let available = false
    const controller = createDesignStorage(() => {
      if (!available) throw new DOMException('blocked', 'SecurityError')
      return localStorage
    })

    expect(controller.storage.getItem(DESIGN_STORAGE_KEY)).toBeNull()
    expect(status.useSaveStatus.getState().state).toBe('error')
    available = true
    expect(controller.retryStorageCheck()).toBe('empty')
    expect(status.useSaveStatus.getState().state).toBe('ready')
  })

  it.each([
    ['malformed JSON', '{not-json'],
    ['future version', envelope(currentSaveState(), 6)],
    ['null state', envelope(null)],
    ['missing required fields', envelope({ placedItems: {} })],
    ['invalid current fields', envelope({ ...currentSaveState(), activeCategory: false })],
    ['cyclic support graph', envelope({
      ...currentSaveState(),
      placedItems: {
        table: { id: 'table', fixtureId: 7, x: 4, y: 4, rotation: 0, supportId: 'table', layer: 'furniture', isSystem: false },
      },
    })],
    ['missing support', envelope({
      ...currentSaveState(),
      placedItems: {
        lamp: { id: 'lamp', fixtureId: 15, x: 4, y: 4, rotation: 0, supportId: 'missing', layer: 'furniture', isSystem: false },
      },
    })],
    ['overlapping legacy layout', envelope({
      ...currentSaveState(),
      placedItems: {
        a: { id: 'a', fixtureId: 6, x: 4, y: 4, rotation: 0, layer: 'furniture', isSystem: false },
        b: { id: 'b', fixtureId: 6, x: 4, y: 4, rotation: 0, layer: 'furniture', isSystem: false },
      },
    }, 4)],
  ])('preserves %s across edits and reloads', async (_label, raw) => {
    const original = raw
    const first = await loadStore(original)
    expect(first.status.useSaveStatus.getState().state).toBe('recovery')
    expect(first.status.useSaveStatus.getState().recovery?.raw).toBe(original)

    first.store.useEditorStore.getState().setAreaLevel(3)
    expect(localStorage.getItem(DESIGN_STORAGE_KEY)).toBe(original)

    vi.resetModules()
    const spatialMetadata = await import('../spatial/fixtureSpatialMetadata')
    await spatialMetadata.loadFixtureSpatialMetadata()
    const reloadedStore = await import('../stores/editorStore')
    await reloadedStore.useEditorStore.persist.rehydrate()
    const reloadedStatus = await import('../persistence/saveStatus')
    expect(reloadedStatus.useSaveStatus.getState().state).toBe('recovery')
    expect(reloadedStatus.useSaveStatus.getState().recovery?.raw).toBe(original)
    expect(localStorage.getItem(DESIGN_STORAGE_KEY)).toBe(original)
    expect(reloadedStore.useEditorStore.getState().placedItems).toEqual({})
  })

  it('migrates a valid legacy design with inventory and grounded support intact', async () => {
    const legacy = {
      ...currentSaveState(),
      placedItems: {
        legacy: { id: 'legacy', fixtureId: 6, x: 5, y: 6, rotation: 0, layer: 'furniture', isSystem: false },
      },
      inventory: { 7: 9, 8: 3 },
      activeCategory: 'shelf',
    }
    const { store, status } = await loadStore(envelope(legacy, 3))
    const saved = store.useEditorStore.getState()
    expect(status.useSaveStatus.getState().state).toBe('saved')
    expect(saved.placedItems.legacy.supportId).toBeNull()
    expect(saved.inventory).toEqual({ 7: 9, 8: 3 })
    const persisted = JSON.parse(localStorage.getItem(DESIGN_STORAGE_KEY)!)
    expect(persisted.state.inventory).toEqual({ 7: 9, 8: 3 })
    expect(persisted.state.placedItems.legacy.supportId).toBeNull()
    expect(persisted.state.activeCategory).toBe('all')
  })

  it('marks a current save as loaded without inventing its original write time', async () => {
    const { status } = await loadStore(envelope(currentSaveState()))
    expect(status.useSaveStatus.getState().state).toBe('saved')
    expect(status.useSaveStatus.getState().lastSaveAt).toBeNull()
  })
})
