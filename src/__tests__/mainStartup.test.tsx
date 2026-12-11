import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { waitFor } from '@testing-library/react'
import { DESIGN_STORAGE_KEY } from '../persistence/storageKey'

const renderApp = vi.fn()
const createRoot = vi.fn(() => ({ render: renderApp }))

function savedState(placedItems: Record<string, unknown>) {
  return {
    placedItems,
    placedEdges: {},
    areaLevel: 1,
    gridSize: { width: 36, depth: 36 },
    isEditorReady: false,
    inventory: {},
    catalogCollapsed: false,
    catalogTop: 76,
    costPanelOpen: false,
    floatbarX: 0.5,
    activeCategory: 'all',
  }
}

function saveEnvelope(placedItems: Record<string, unknown>) {
  return JSON.stringify({ state: savedState(placedItems), version: 5 })
}

beforeEach(() => {
  vi.resetModules()
  vi.doUnmock('../App')
  vi.doUnmock('../data/fixtures')
  vi.doUnmock('../spatial/fixtureSpatialMetadata')
  vi.doUnmock('../stores/editorStore')
  vi.doUnmock('react-dom/client')
  vi.doMock('../App', () => ({ default: () => null }))
  vi.doMock('react-dom/client', () => ({ createRoot }))
  document.body.innerHTML = '<div id="root"></div>'
  localStorage.clear()
  renderApp.mockClear()
  createRoot.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.doUnmock('../App')
  vi.doUnmock('../data/fixtures')
  vi.doUnmock('../spatial/fixtureSpatialMetadata')
  vi.doUnmock('../stores/editorStore')
  vi.doUnmock('react-dom/client')
})

describe('production startup placement-data gate', () => {
  it('does not read a saved design when metadata loading fails and exposes the reload retry', async () => {
    const raw = saveEnvelope({})
    localStorage.setItem(DESIGN_STORAGE_KEY, raw)
    const loadFixtureSpatialMetadata = vi.fn().mockRejectedValue(new Error('offline'))
    vi.doMock('../spatial/fixtureSpatialMetadata', () => ({
      loadFixtureSpatialMetadata,
      getFixtureSpatialMetadata: () => undefined,
      isFixtureSpatialMetadataLoaded: () => false,
    }))
    const store = await import('../stores/editorStore')
    const rehydrate = vi.spyOn(store.useEditorStore.persist, 'rehydrate')

    await import('../main')

    const alert = await waitFor(() => {
      const element = document.querySelector('[role="alert"]')
      expect(element).not.toBeNull()
      return element!
    })
    expect(alert.textContent).toContain('启动数据尚未加载')
    expect(alert.textContent).toContain('本地保存数据尚未打开')
    expect(localStorage.getItem(DESIGN_STORAGE_KEY)).toBe(raw)
    expect(rehydrate).not.toHaveBeenCalled()
    expect(createRoot).not.toHaveBeenCalled()

    const retry = alert.querySelector('button') as HTMLButtonElement
    expect(retry.textContent).toBe('重新加载')
    expect(retry.onclick).toBeTypeOf('function')
    const reload = vi.fn()
    vi.stubGlobal('window', { location: { reload } })
    retry.click()
    expect(reload).toHaveBeenCalledOnce()
  })

  it('preserves saved bytes if the pinned catalogue chunk cannot load before hydration', async () => {
    const raw = saveEnvelope({})
    localStorage.setItem(DESIGN_STORAGE_KEY, raw)
    const rehydrate = vi.fn()
    vi.doMock('../data/fixtures', () => { throw new Error('offline') })
    vi.doMock('../stores/editorStore', () => ({
      useEditorStore: { persist: { rehydrate } },
    }))

    await import('../main')

    const alert = await waitFor(() => {
      const element = document.querySelector('[role="alert"]')
      expect(element).not.toBeNull()
      return element!
    })
    expect(alert.textContent).toContain('启动数据尚未加载')
    expect(localStorage.getItem(DESIGN_STORAGE_KEY)).toBe(raw)
    expect(rehydrate).not.toHaveBeenCalled()
    expect(createRoot).not.toHaveBeenCalled()
  })

  it('loads rules before hydrating and opens a valid saved scene', async () => {
    localStorage.setItem(DESIGN_STORAGE_KEY, saveEnvelope({
      table: {
        id: 'table', fixtureId: 7, x: 4, y: 5, rotation: 0,
        supportId: null, layer: 'furniture', isSystem: false,
      },
    }))
    const events: string[] = []
    const spatial = await import('../spatial/fixtureSpatialMetadata')
    const originalLoad = spatial.loadFixtureSpatialMetadata
    vi.spyOn(spatial, 'loadFixtureSpatialMetadata').mockImplementation(async () => {
      events.push('rules:start')
      await originalLoad()
      events.push('rules:ready')
    })
    const store = await import('../stores/editorStore')
    const originalRehydrate = store.useEditorStore.persist.rehydrate
    vi.spyOn(store.useEditorStore.persist, 'rehydrate').mockImplementation(async () => {
      events.push('saved-design:read')
      return originalRehydrate()
    })

    await import('../main')
    await waitFor(() => expect(renderApp).toHaveBeenCalledOnce())

    expect(events).toEqual(['rules:start', 'rules:ready', 'saved-design:read'])
    expect(store.useEditorStore.getState().placedItems.table).toMatchObject({ fixtureId: 7, x: 4, y: 5 })
    expect(store.useEditorStore.getState().isEditorReady).toBe(true)
    expect((await import('../persistence/saveStatus')).useSaveStatus.getState().state).toBe('saved')
    expect(localStorage.getItem(DESIGN_STORAGE_KEY)).not.toBeNull()
  })

  it('quarantines a saved scene with no pinned fixture metadata and preserves its original bytes', async () => {
    const raw = saveEnvelope({
      unknown: {
        id: 'unknown', fixtureId: 2_000_000, x: 4, y: 5, rotation: 0,
        supportId: null, layer: 'furniture', isSystem: false,
      },
    })
    localStorage.setItem(DESIGN_STORAGE_KEY, raw)

    await import('../main')
    await waitFor(() => expect(renderApp).toHaveBeenCalledOnce())

    const store = await import('../stores/editorStore')
    const status = await import('../persistence/saveStatus')
    expect(store.useEditorStore.getState().placedItems).toEqual({})
    expect(status.useSaveStatus.getState().state).toBe('recovery')
    expect(status.useSaveStatus.getState().recovery?.raw).toBe(raw)
    expect(status.useSaveStatus.getState().recovery?.reason).toContain('缺少该物品的 7.1.1 空间规则数据')
    expect(localStorage.getItem(DESIGN_STORAGE_KEY)).toBe(raw)
  })
})
