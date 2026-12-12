import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as Tooltip from '@radix-ui/react-tooltip'
import { CatalogItem } from '../CatalogItem'
import { SpatialCanvas } from '../../canvas/SpatialCanvas'
import { CatalogDragChip } from '../../chrome/CatalogDragChip'
import { useEditorStore } from '../../../stores/editorStore'
import { PINNED_FIXTURES } from '../../../data/fixtures'
import { endCatalogDrag } from '../../../utils/catalogDrag'

const renderer = vi.hoisted(() => ({
  hit: vi.fn(),
  sync: vi.fn(),
  pan: vi.fn(),
  stopOrbit: vi.fn(),
  zoomAt: vi.fn(),
  frame: vi.fn(),
  setView: vi.fn(),
  setSupportsVisible: vi.fn(),
  setHiddenIds: vi.fn(),
  setGroundStyle: vi.fn().mockResolvedValue(true),
  showScenePreview: vi.fn(),
  dispose: vi.fn(),
}))

vi.mock('../../../spatial/renderer', () => ({
  SpatialRenderer: class {
    constructor() { return renderer }
  },
}))
vi.mock('../../../spatial/gameModels', () => ({ retryFixtureModel: vi.fn().mockResolvedValue(undefined) }))

const fixtureMap = new Map(PINNED_FIXTURES.map((fixture) => [fixture.id, fixture]))
const tableFixture = fixtureMap.get(7)!

function winPointer(type: string, pointerId: number, clientX: number, clientY: number) {
  act(() => {
    const event = new Event(type, { bubbles: true })
    Object.assign(event, { pointerId, pointerType: 'mouse', clientX, clientY, button: 0 })
    fireEvent(window, event)
  })
}

function elPointerDown(target: HTMLElement, pointerId: number, clientX: number, clientY: number) {
  act(() => {
    const event = new Event('pointerdown', { bubbles: true })
    Object.assign(event, { pointerId, pointerType: 'mouse', clientX, clientY, button: 0 })
    fireEvent(target, event)
  })
}

describe('drag-from-catalog to ground placement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    endCatalogDrag(false)
    HTMLElement.prototype.setPointerCapture = vi.fn()
    HTMLElement.prototype.releasePointerCapture = vi.fn()
    HTMLElement.prototype.hasPointerCapture = vi.fn().mockReturnValue(true)
    useEditorStore.setState({
      placedItems: {},
      placedEdges: {},
      selectedItemId: null,
      activeFixtureId: null,
      areaLevel: 5,
      gridSize: { width: 100, depth: 100 },
      toolMode: 'select',
      previewRotation: 0,
      sceneError: null,
      overwriteEnabled: false,
    })
    useEditorStore.temporal.getState().clear()
    renderer.hit.mockReturnValue({ x: 14, y: 18, id: null })
  })

  afterEach(() => {
    endCatalogDrag(false)
    cleanup()
  })

  function mountEditorSlice() {
    const utils = render(
      <Tooltip.Provider>
        <div data-catalog-floating>
          <CatalogItem fixture={tableFixture} isActive={false} />
        </div>
        <SpatialCanvas fixtureMap={fixtureMap} />
        <CatalogDragChip />
      </Tooltip.Provider>,
    )
    const stage = screen.getByLabelText('规划画布')
    Object.defineProperty(stage, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 320, top: 0, right: 1280, bottom: 800, width: 960, height: 800, x: 320, y: 0, toJSON: () => ({}) }),
    })
    return { ...utils, stage }
  }

  it('previews on move and commits a single undoable placement on drop without activating stamp tool', () => {
    mountEditorSlice()
    const cardBtn = screen.getByRole('button', { name: new RegExp(tableFixture.name) })

    elPointerDown(cardBtn, 1, 50, 120)
    // Cross threshold while still over catalog
    winPointer('pointermove', 1, 100, 120)
    expect(renderer.stopOrbit).toHaveBeenCalledOnce()
    expect(document.querySelector('.workspace-drag-chip')).not.toBeNull()
    expect(useEditorStore.getState().placedItems).toEqual({})

    // Move onto stage
    winPointer('pointermove', 1, 480, 320)
    expect(document.querySelector('.workspace-drag-chip')).toBeNull()
    expect(renderer.showScenePreview).toHaveBeenCalled()
    expect(useEditorStore.getState().placedItems).toEqual({})

    // Drop on stage
    winPointer('pointerup', 1, 480, 320)
    // Simulate trailing browser click that fires right after pointerup on the card
    fireEvent.click(cardBtn)

    const items = Object.values(useEditorStore.getState().placedItems)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ fixtureId: 7, x: 14, y: 18, rotation: 0 })
    expect(useEditorStore.getState().activeFixtureId).toBeNull()
    expect(useEditorStore.getState().toolMode).toBe('select')
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(1)

    act(() => useEditorStore.temporal.getState().undo())
    expect(useEditorStore.getState().placedItems).toEqual({})
  })

  it('rotates mid-drag with R before dropping', () => {
    mountEditorSlice()
    const cardBtn = screen.getByRole('button', { name: new RegExp(tableFixture.name) })

    elPointerDown(cardBtn, 1, 50, 120)
    winPointer('pointermove', 1, 480, 320)
    fireEvent.keyDown(window, { key: 'r' })
    winPointer('pointerup', 1, 480, 320)

    const items = Object.values(useEditorStore.getState().placedItems)
    expect(items).toHaveLength(1)
    expect(items[0].rotation).toBe(90)
  })

  it('cancels cleanly on Escape mid-drag without placing or recording history', () => {
    mountEditorSlice()
    const cardBtn = screen.getByRole('button', { name: new RegExp(tableFixture.name) })

    elPointerDown(cardBtn, 1, 50, 120)
    winPointer('pointermove', 1, 480, 320)
    fireEvent.keyDown(window, { key: 'Escape' })
    winPointer('pointerup', 1, 480, 320)

    expect(useEditorStore.getState().placedItems).toEqual({})
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
  })

  it('preserves normal click-to-stamp selection when pointer does not drag', () => {
    mountEditorSlice()
    const cardBtn = screen.getByRole('button', { name: new RegExp(tableFixture.name) })

    elPointerDown(cardBtn, 1, 50, 120)
    winPointer('pointerup', 1, 51, 121)
    fireEvent.click(cardBtn)

    expect(useEditorStore.getState().activeFixtureId).toBe(7)
    expect(useEditorStore.getState().toolMode).toBe('stamp')
    expect(useEditorStore.getState().placedItems).toEqual({})
  })

  it('rotates mid-drag with R even if catalog search input had focus before dragging', () => {
    render(
      <Tooltip.Provider>
        <div data-catalog-floating>
          <input aria-label="搜索家具名称" />
          <CatalogItem fixture={tableFixture} isActive={false} />
        </div>
        <SpatialCanvas fixtureMap={fixtureMap} />
        <CatalogDragChip />
      </Tooltip.Provider>,
    )
    const stage = screen.getByLabelText('规划画布')
    Object.defineProperty(stage, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 320, top: 0, right: 1280, bottom: 800, width: 960, height: 800, x: 320, y: 0, toJSON: () => ({}) }),
    })

    const searchInput = screen.getByLabelText('搜索家具名称')
    searchInput.focus()
    expect(document.activeElement).toBe(searchInput)

    const cardBtn = screen.getByRole('button', { name: new RegExp(tableFixture.name) })
    elPointerDown(cardBtn, 1, 50, 120)
    winPointer('pointermove', 1, 480, 320)
    fireEvent.keyDown(searchInput, { key: 'r' })
    winPointer('pointerup', 1, 480, 320)

    const items = Object.values(useEditorStore.getState().placedItems)
    expect(items).toHaveLength(1)
    expect(items[0].rotation).toBe(90)
  })
})
