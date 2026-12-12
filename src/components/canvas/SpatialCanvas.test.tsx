import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as Tooltip from '@radix-ui/react-tooltip'
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SpatialCanvas } from './SpatialCanvas'
import { FloatbarToolPill } from '../chrome/FloatbarToolPill'
import { commitSceneDocument, useEditorStore } from '../../stores/editorStore'
import { PINNED_FIXTURES } from '../../data/fixtures'
import { DESIGN_STORAGE_KEY } from '../../persistence/storageKey'
import { GROUND_APPEARANCE_STORAGE_KEY } from './SpatialCanvas'
import { DEFAULT_CAMERA_AZIMUTH_DEGREES } from '../../spatial/camera'
import type { PlacedEdge, PlacedItem, SceneDocument } from '../../types/editor'

const renderer = vi.hoisted(() => ({
  hit: vi.fn(), sync: vi.fn(), pan: vi.fn(), zoomAt: vi.fn(), frame: vi.fn(),
  stepAzimuth: vi.fn(), releaseOrbit: vi.fn(), stopOrbit: vi.fn(),
  setView: vi.fn(), setAzimuth: vi.fn(), setSupportsVisible: vi.fn(), setHiddenIds: vi.fn(), setGroundStyle: vi.fn().mockResolvedValue(true), showScenePreview: vi.fn(), dispose: vi.fn(),
  cameraChange: null as ((state: { target: [number, number, number]; view: 'top' | 'angled'; pixelsPerCell: number; zoomPercent: number; azimuthDegrees: number }) => void) | null,
}))
vi.mock('../../spatial/renderer', () => ({ SpatialRenderer: class {
  constructor(_container: HTMLElement, _onAssetError: (message: string) => void, onCameraChange: (state: { target: [number, number, number]; view: 'top' | 'angled'; pixelsPerCell: number; zoomPercent: number; azimuthDegrees: number }) => void) {
    renderer.cameraChange = onCameraChange
    return renderer
  }
} }))
vi.mock('../../spatial/gameModels', () => ({ retryFixtureModel: vi.fn().mockResolvedValue(undefined) }))
const fixtureMap = new Map(PINNED_FIXTURES.map((fixture) => [fixture.id, fixture]))

function pointer(stage: HTMLElement, type: string, pointerId: number, x = 10, y = 10, pointerType = 'touch', shiftKey = false) {
  const event = new Event(type, { bubbles: true })
  Object.assign(event, { pointerId, pointerType, clientX: x, clientY: y, button: 0, shiftKey })
  fireEvent(stage, event)
}
function sceneDocument(): SceneDocument {
  const state = useEditorStore.getState()
  return { placedItems: state.placedItems, placedEdges: state.placedEdges, gridSize: state.gridSize, areaLevel: state.areaLevel }
}
function setScene(placedItems: Record<string, PlacedItem>, placedEdges: Record<string, PlacedEdge> = {}, selectedItemId: string | null = null) {
  useEditorStore.setState({ placedItems, placedEdges, selectedItemId })
  useEditorStore.temporal.getState().clear()
}
function lastScenePreview(): SceneDocument | null {
  const call = renderer.showScenePreview.mock.calls.filter((args) => args[0] && typeof args[0] === 'object').at(-1)
  return (call?.[0] as SceneDocument | undefined) ?? null
}
beforeEach(() => {
  vi.clearAllMocks()
  renderer.cameraChange = null
  HTMLElement.prototype.setPointerCapture = vi.fn()
  HTMLElement.prototype.releasePointerCapture = vi.fn()
  HTMLElement.prototype.hasPointerCapture = vi.fn().mockReturnValue(true)
  useEditorStore.setState({ placedItems: {}, placedEdges: {}, selectedItemId: null, activeFixtureId: null,
    areaLevel: 5, gridSize: { width: 100, depth: 100 }, toolMode: 'select', previewRotation: 0,
    sceneError: null, overwriteEnabled: false })
  useEditorStore.temporal.getState().clear()
  renderer.hit.mockReturnValue({ x: 10, y: 10, id: null })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Phase 2A touch navigation', () => {
  it('places on single-finger release, never on touch-down', () => {
    useEditorStore.getState().setActiveFixture(7, fixtureMap.get(7))
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')
    pointer(stage, 'pointerdown', 1)
    expect(useEditorStore.getState().placedItems).toEqual({})
    pointer(stage, 'pointerup', 1)
    expect(Object.values(useEditorStore.getState().placedItems)).toHaveLength(1)
  })

  it('second finger cancels a pending stamp and remaining finger cannot commit', () => {
    useEditorStore.getState().setActiveFixture(7, fixtureMap.get(7))
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')
    pointer(stage, 'pointerdown', 1)
    pointer(stage, 'pointerdown', 2, 30)
    pointer(stage, 'pointermove', 2, 40)
    pointer(stage, 'pointerup', 2, 40)
    pointer(stage, 'pointermove', 1, 20)
    pointer(stage, 'pointerup', 1, 20)
    expect(renderer.pan).toHaveBeenCalled()
    expect(renderer.zoomAt).toHaveBeenCalled()
    expect(useEditorStore.getState().placedItems).toEqual({})
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
  })

  it('second finger cancels a partly dragged item and preserves history', () => {
    useEditorStore.setState({ placedItems: { table: { id: 'table', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false } } })
    useEditorStore.temporal.getState().clear()
    renderer.hit.mockReturnValue({ x: 10, y: 10, id: 'table' })
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布'), before = useEditorStore.getState().placedItems
    pointer(stage, 'pointerdown', 1)
    renderer.hit.mockReturnValue({ x: 12, y: 10, id: null })
    pointer(stage, 'pointermove', 1, 20)
    pointer(stage, 'pointerdown', 2, 30)
    pointer(stage, 'pointerup', 1, 20)
    pointer(stage, 'pointerup', 2, 30)
    expect(useEditorStore.getState().placedItems).toBe(before)
    expect(useEditorStore.getState().selectedItemId).toBeNull()
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
  })

  it.each(['brush', 'remove'] as const)('second finger abandons deferred %s edits', (mode) => {
    useEditorStore.getState().setActiveFixture(111, fixtureMap.get(111))
    useEditorStore.setState({ toolMode: mode, placedItems: { road: { id: 'road', fixtureId: 111, x: 10, y: 10, rotation: 0, layer: 'ground', isSystem: false } } })
    useEditorStore.temporal.getState().clear()
    renderer.hit.mockReturnValue({ x: 10, y: 10, id: 'road' })
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布'), before = useEditorStore.getState().placedItems
    pointer(stage, 'pointerdown', 1)
    renderer.hit.mockReturnValue({ x: 14, y: 10, id: 'road' })
    pointer(stage, 'pointermove', 1, 20)
    pointer(stage, 'pointerdown', 2, 30)
    pointer(stage, 'pointerup', 2)
    pointer(stage, 'pointerup', 1)
    expect(useEditorStore.getState().placedItems).toBe(before)
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
  })

  it('touch cancellation leaves no item', () => {
    useEditorStore.getState().setActiveFixture(7, fixtureMap.get(7))
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')
    pointer(stage, 'pointerdown', 1); pointer(stage, 'pointercancel', 1)
    expect(useEditorStore.getState().placedItems).toEqual({})
  })
})

describe('Build layers', () => {
  function openLayers() {
    const item = (id: string, fixtureId: number, x: number, supportId?: string): PlacedItem => ({
      id, fixtureId, x, y: 10, layer: 'ground', rotation: 0, isSystem: false, supportId,
    })
    setScene({
      house: { ...item('house', 1016, 50), isSystem: true },
      gate: { ...item('gate', 900002, 80), isSystem: true },
      path: item('path', 741, 10),
      lamp: item('lamp', 15, 10, 'table'),
      table: item('table', 7, 10),
      chair: item('chair', 178, 20),
      chair2: item('chair2', 178, 26),
    }, { fence: { id: 'fence', fixtureId: 117, x: 4, y: 1, orientation: 'h' } })
    render(<SpatialCanvas fixtureMap={fixtureMap} />, { wrapper: Tooltip.Provider })
    fireEvent.click(screen.getByRole('button', { name: '图层' }))
  }
  function hidden() {
    return renderer.setHiddenIds.mock.lastCall?.[0] as ReadonlySet<string>
  }

  it('hides structures independently, clears hidden selections and keeps the filter after closing', () => {
    openLayers()
    act(() => useEditorStore.getState().setSelectedItem('house'))
    fireEvent.click(screen.getByRole('button', { name: '隐藏住宅' }))
    expect(useEditorStore.getState().selectedItemId).toBeNull()
    expect(hidden()).toEqual(new Set(['house']))
    fireEvent.click(screen.getByRole('button', { name: '隐藏大门' }))
    fireEvent.click(screen.getByRole('button', { name: '显示住宅' }))
    fireEvent.click(screen.getByRole('button', { name: '关闭图层' }))
    expect(hidden()).toEqual(new Set(['gate']))
    expect(screen.queryByLabelText('图层面板')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '图层' })).toHaveAttribute('aria-pressed', 'true')
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
  })

  it('never selects a hidden layer by footprint, overlap menu, Tab or parent shortcut', () => {
    openLayers()
    fireEvent.click(screen.getByRole('button', { name: '隐藏落地家具' }))
    fireEvent.click(screen.getByRole('button', { name: '隐藏地面铺装' }))
    const stage = screen.getByLabelText('规划画布')
    pointer(stage, 'pointerdown', 1)
    pointer(stage, 'pointerup', 1)
    expect(useEditorStore.getState().selectedItemId).toBe('lamp')
    expect(screen.queryByRole('button', { name: '选择承托物' })).not.toBeInTheDocument()
    expect(screen.queryByText(/同位置物品/)).not.toBeInTheDocument()
    fireEvent.keyDown(stage, { key: 'Tab' })
    expect(useEditorStore.getState().selectedItemId).toBe('lamp')
    fireEvent.click(screen.getByRole('button', { name: '图层' }))
    fireEvent.click(screen.getByRole('button', { name: /隐藏叠放家具/ }))
    pointer(stage, 'pointerdown', 2)
    pointer(stage, 'pointerup', 2)
    expect(useEditorStore.getState().selectedItemId).toBeNull()
  })

  it('builds up from paving to fences, furniture and occupied heights, with a per-layer list', () => {
    openLayers()
    const before = sceneDocument()
    fireEvent.click(screen.getByRole('button', { name: '逐层搭建' }))
    expect(hidden()).toEqual(new Set(['house', 'gate', 'fence', 'table', 'lamp', 'chair', 'chair2']))
    expect(screen.getByText('白砂の道')).toBeInTheDocument()
    const next = screen.getByRole('button', { name: '下一层' })
    fireEvent.click(next)
    expect(hidden()).not.toContain('fence')
    expect(hidden()).toContain('table')
    fireEvent.click(next)
    expect(hidden()).toEqual(new Set(['house', 'gate', 'lamp']))
    expect(screen.getByText('×2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /きらめく流星のテーブル/ }))
    expect(hidden()).toEqual(new Set(['house', 'gate', 'lamp', 'chair', 'chair2']))
    fireEvent.click(next)
    expect(next).toBeDisabled()
    expect(screen.getByText(/叠放家具.*Y2/)).toBeInTheDocument()
    expect(hidden()).toEqual(new Set(['house', 'gate']))
    fireEvent.click(screen.getByLabelText('只看本层'))
    expect(hidden()).toEqual(new Set(['house', 'gate', 'path', 'fence', 'table', 'chair', 'chair2']))
    fireEvent.click(screen.getByRole('button', { name: '上一层' }))
    expect(hidden()).toEqual(new Set(['house', 'gate', 'path', 'fence', 'lamp']))
    fireEvent.click(screen.getByRole('button', { name: '全部显示' }))
    expect(hidden().size).toBe(0)
    expect(sceneDocument()).toEqual(before)
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
  })
})

describe('Phase 2A camera controls', () => {
  it.each(['mouse', 'touch'])('pans over furniture with the hand tool and returns to Select for editing (%s)', (pointerType) => {
    setScene({ table: { id: 'table', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false } })
    useEditorStore.getState().setActiveFixture(7, fixtureMap.get(7))
    render(<Tooltip.Provider><SpatialCanvas fixtureMap={fixtureMap} /><FloatbarToolPill /></Tooltip.Provider>)
    const stage = screen.getByLabelText('规划画布')
    const hand = screen.getByRole('button', { name: '平移画布' })
    fireEvent.click(hand)
    expect(hand).toHaveAttribute('aria-pressed', 'true')
    expect(useEditorStore.getState().activeFixtureId).toBeNull()
    renderer.hit.mockReturnValue({ x: 10, y: 10, id: 'table' })
    pointer(stage, 'pointerdown', 1, 40, 40, pointerType)
    pointer(stage, 'pointermove', 1, 120, 65, pointerType)
    pointer(stage, 'pointerup', 1, 120, 65, pointerType)
    expect(renderer.pan).toHaveBeenCalledWith(80, 25)
    expect(renderer.hit).not.toHaveBeenCalled()
    expect(useEditorStore.getState().selectedItemId).toBeNull()
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
    fireEvent.keyDown(window, { key: 'v' })
    pointer(stage, 'pointerdown', 2, 40, 40, pointerType)
    pointer(stage, 'pointerup', 2, 40, 40, pointerType)
    expect(useEditorStore.getState().selectedItemId).toBe('table')
  })

  it('uses WASD to pan without nudging a selected item or interrupting an active drag', () => {
    setScene({ table: { id: 'table', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false } }, {}, 'table')
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')
    const before = useEditorStore.getState().placedItems
    fireEvent.keyDown(stage, { key: 'd' })
    fireEvent.keyUp(stage, { key: 'd' })
    expect(renderer.pan).toHaveBeenCalledWith(expect.any(Number), 0)
    expect(renderer.pan.mock.calls[0][0]).toBeLessThan(0)
    expect(useEditorStore.getState()).toMatchObject({ toolMode: 'select', selectedItemId: 'table' })

    renderer.pan.mockClear()
    renderer.hit.mockReturnValue({ x: 10, y: 10, id: 'table' })
    pointer(stage, 'pointerdown', 1, 40, 40, 'mouse')
    fireEvent.keyDown(stage, { key: 'a' })
    fireEvent.keyUp(stage, { key: 'a' })
    expect(renderer.pan).not.toHaveBeenCalled()
    pointer(stage, 'pointerup', 1, 40, 40, 'mouse')
    expect(useEditorStore.getState().placedItems).toBe(before)
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
  })

  it.each([
    ['blue background', -2],
    ['empty field', 2],
  ] as const)('pans on a plain left drag over the %s in angled view', (_, x) => {
    render(<SpatialCanvas fixtureMap={fixtureMap} />, { wrapper: Tooltip.Provider })
    const stage = screen.getByLabelText('规划画布')
    act(() => renderer.cameraChange?.({ target: [0, 0, 0], view: 'angled', pixelsPerCell: 24, zoomPercent: 100, azimuthDegrees: 30 }))
    renderer.hit.mockReturnValue({ x, y: 6, id: null })
    pointer(stage, 'pointerdown', 1, 120, 20, 'mouse')
    pointer(stage, 'pointermove', 1, 60, 35, 'mouse')
    pointer(stage, 'pointerup', 1, 60, 35, 'mouse')
    expect(renderer.setAzimuth).not.toHaveBeenCalled()
    expect(renderer.pan).toHaveBeenCalledWith(-60, 15)
  })

  it('orbits with a finger on the background or Shift over an active stamp and leaves the field editable', () => {
    render(<SpatialCanvas fixtureMap={fixtureMap} />, { wrapper: Tooltip.Provider })
    const stage = screen.getByLabelText('规划画布')
    act(() => renderer.cameraChange?.({ target: [0, 0, 0], view: 'angled', pixelsPerCell: 24, zoomPercent: 100, azimuthDegrees: 0 }))
    renderer.hit.mockReturnValueOnce({ x: -2, y: 6, id: null })
    pointer(stage, 'pointerdown', 1, 120)
    pointer(stage, 'pointermove', 1, 60)
    pointer(stage, 'pointerup', 1, 60)
    expect(renderer.setAzimuth).toHaveBeenLastCalledWith(330)
    expect(renderer.pan).not.toHaveBeenCalled()
    act(() => useEditorStore.getState().setActiveFixture(7, fixtureMap.get(7)))
    pointer(stage, 'pointerdown', 2, 100, 10, 'mouse', true)
    pointer(stage, 'pointermove', 2, 280, 10, 'mouse')
    pointer(stage, 'pointerup', 2, 280, 10, 'mouse')
    expect(renderer.setAzimuth).toHaveBeenLastCalledWith(90)
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
    pointer(stage, 'pointerdown', 3)
    pointer(stage, 'pointerup', 3)
    expect(Object.values(useEditorStore.getState().placedItems)).toHaveLength(1)
  })

  it.each([['向左环绕', 'Q'], ['向右环绕', 'E']])('shows the %s shortcut on hover', async (label, key) => {
    vi.stubGlobal('ResizeObserver', class { observe = vi.fn(); unobserve = vi.fn(); disconnect = vi.fn() })
    render(<Tooltip.Provider delayDuration={0}><SpatialCanvas fixtureMap={fixtureMap} /></Tooltip.Provider>)
    act(() => renderer.cameraChange?.({ target: [0, 0, 0], view: 'angled', pixelsPerCell: 24, zoomPercent: 100, azimuthDegrees: 0 }))
    const arrow = screen.getByRole('button', { name: label })
    pointer(arrow, 'pointermove', 1, 10, 10, 'mouse')
    expect(await screen.findByRole('tooltip')).toHaveTextContent(`${label} 15°（${key}）`)
    expect(arrow).not.toHaveAttribute('title')
    expect(arrow).toHaveAttribute('aria-keyshortcuts', key)
  })

  it.each([['向左环绕', -15, 'mouse'], ['向右环绕', 15, 'touch']] as const)('holds %s from press to release without a second click step', (label, delta, pointerType) => {
    render(<SpatialCanvas fixtureMap={fixtureMap} />, { wrapper: Tooltip.Provider })
    act(() => renderer.cameraChange?.({ target: [0, 0, 0], view: 'angled', pixelsPerCell: 24, zoomPercent: 100, azimuthDegrees: 0 }))
    const button = screen.getByRole('button', { name: label })
    pointer(button, 'pointerdown', 8, 10, 10, pointerType)
    expect(renderer.stepAzimuth).toHaveBeenCalledExactlyOnceWith(delta, true)
    expect(button.setPointerCapture).toHaveBeenCalledWith(8)
    pointer(button, 'pointerup', 8, 240, 180, pointerType)
    pointer(button, 'lostpointercapture', 8, 240, 180, pointerType)
    fireEvent.click(button, { detail: 1 })
    expect(renderer.releaseOrbit).toHaveBeenCalledOnce()
    expect(renderer.stepAzimuth).toHaveBeenCalledOnce()
    expect(renderer.stopOrbit).not.toHaveBeenCalled()

    pointer(button, 'pointerdown', 9, 10, 10, pointerType)
    pointer(button, 'pointercancel', 9, 10, 10, pointerType)
    expect(renderer.stopOrbit).toHaveBeenCalledOnce()
    expect(renderer.releaseOrbit).toHaveBeenCalledOnce()
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
  })

  it('yields a held turn to a canvas drag and ignores the later key release', () => {
    render(<SpatialCanvas fixtureMap={fixtureMap} />, { wrapper: Tooltip.Provider })
    act(() => renderer.cameraChange?.({ target: [0, 0, 0], view: 'angled', pixelsPerCell: 24, zoomPercent: 100, azimuthDegrees: 0 }))
    const stage = screen.getByLabelText('规划画布')
    fireEvent.keyDown(stage, { key: 'q' })
    pointer(stage, 'pointerdown', 2, 10, 10, 'mouse')
    expect(renderer.stopOrbit).toHaveBeenCalledOnce()
    pointer(stage, 'pointermove', 2, 50, 30, 'mouse')
    pointer(stage, 'pointerup', 2, 50, 30, 'mouse')
    fireEvent.keyUp(stage, { key: 'q' })
    expect(renderer.pan).toHaveBeenCalledWith(40, 20)
    expect(renderer.releaseOrbit).not.toHaveBeenCalled()
    expect(renderer.stepAzimuth).toHaveBeenCalledExactlyOnceWith(-15, true)
  })

  it('rotates with Q/E while panning and keeps keyboard arrows available for furniture', () => {
    setScene({ table: { id: 'table', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false } }, {}, 'table')
    render(<SpatialCanvas fixtureMap={fixtureMap} />, { wrapper: Tooltip.Provider })
    const camera = { target: [0, 0, 0] as [number, number, number], view: 'angled' as const, pixelsPerCell: 24, zoomPercent: 100, azimuthDegrees: 0 }
    act(() => renderer.cameraChange?.(camera))
    const stage = screen.getByLabelText('规划画布')
    fireEvent.keyDown(stage, { key: 'e' })
    fireEvent.keyDown(stage, { key: 'w' })
    act(() => renderer.cameraChange?.({ ...camera, azimuthDegrees: 37 }))
    fireEvent.keyUp(stage, { key: 'w' })
    expect(renderer.pan).toHaveBeenCalled()
    expect(renderer.releaseOrbit).not.toHaveBeenCalled()
    fireEvent.keyUp(stage, { key: 'e' })
    expect(renderer.stepAzimuth).toHaveBeenCalledExactlyOnceWith(15, true)
    expect(renderer.releaseOrbit).toHaveBeenCalledOnce()
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
    fireEvent.keyDown(stage, { key: 'ArrowLeft' })
    expect(useEditorStore.getState().placedItems.table.x).toBe(9)
    act(() => useEditorStore.getState().setSelectedItem(null))
    fireEvent.keyDown(stage, { key: 'ArrowRight' })
    expect(renderer.stepAzimuth).toHaveBeenCalledOnce()
    fireEvent.keyDown(stage, { key: 'q' })
    fireEvent.blur(window)
    expect(renderer.stepAzimuth).toHaveBeenLastCalledWith(-15, true)
    expect(renderer.stopOrbit).toHaveBeenCalled()
  })

  it('turns in 15° steps and drags through north from the dock without opening settings', () => {
    render(<SpatialCanvas fixtureMap={fixtureMap} />, { wrapper: Tooltip.Provider })
    const camera = { target: [0, 0, 0] as [number, number, number], view: 'angled' as const, pixelsPerCell: 24, zoomPercent: 100, azimuthDegrees: 355 }
    act(() => renderer.cameraChange?.(camera))
    expect(screen.queryByRole('region', { name: '视图与镜头设置' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '向右环绕' }))
    expect(renderer.stepAzimuth).toHaveBeenLastCalledWith(15)
    fireEvent.click(screen.getByRole('button', { name: '向左环绕' }))
    expect(renderer.stepAzimuth).toHaveBeenLastCalledWith(-15)
    const dial = screen.getByRole('slider', { name: '环绕视角' })
    pointer(dial, 'pointerdown', 7, 100)
    expect(renderer.stopOrbit).toHaveBeenCalled()
    pointer(dial, 'pointermove', 7, 120)
    pointer(dial, 'pointerup', 7, 120)
    expect(renderer.setAzimuth).toHaveBeenLastCalledWith(5)
    fireEvent.keyDown(dial, { key: 'ArrowLeft' })
    expect(renderer.setAzimuth).toHaveBeenLastCalledWith(354)
    act(() => renderer.cameraChange?.({ ...camera, view: 'top' }))
    expect(screen.queryByRole('slider', { name: '环绕视角' })).toBeNull()
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
  })

  it('camera buttons and support visibility leave scene and undo history untouched', () => {
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const before = useEditorStore.getState().placedItems
    fireEvent.click(screen.getByRole('button', { name: '斜视' }))
    fireEvent.click(screen.getByRole('button', { name: '放大' }))
    fireEvent.click(screen.getByRole('button', { name: '视图设置' }))
    fireEvent.click(screen.getByRole('button', { name: '全场' }))
    fireEvent.click(screen.getByLabelText('透明块'))
    expect(renderer.setView).toHaveBeenCalledWith('angled')
    expect(renderer.frame).toHaveBeenCalledWith('board')
    expect(useEditorStore.getState().placedItems).toBe(before)
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
    expect(screen.getByRole('button', { name: '聚焦设计' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '聚焦选中' })).toBeDisabled()
  })

  it('turns the angled camera by touch-friendly controls without changing design history', () => {
    render(<SpatialCanvas fixtureMap={fixtureMap} />, { wrapper: Tooltip.Provider })
    const stage = screen.getByLabelText('规划画布')
    const initialCamera = { target: [0, 0, 0] as [number, number, number], view: 'angled' as const, pixelsPerCell: 24, zoomPercent: 100, azimuthDegrees: DEFAULT_CAMERA_AZIMUTH_DEGREES }
    act(() => renderer.cameraChange?.(initialCamera))
    expect(stage).toHaveAttribute('data-camera-azimuth', DEFAULT_CAMERA_AZIMUTH_DEGREES.toFixed(2))
    fireEvent.click(screen.getByRole('button', { name: '视图设置' }))

    fireEvent.change(screen.getByRole('slider', { name: '水平视角' }), { target: { value: '91' } })
    expect(renderer.setAzimuth).toHaveBeenLastCalledWith(91)
    act(() => renderer.cameraChange?.({ ...initialCamera, azimuthDegrees: 91 }))
    expect(stage).toHaveAttribute('data-camera-azimuth', '91.00')

    fireEvent.click(screen.getByRole('button', { name: '正面' }))
    expect(renderer.setAzimuth).toHaveBeenLastCalledWith(0)
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))
    expect(renderer.setAzimuth).toHaveBeenLastCalledWith(DEFAULT_CAMERA_AZIMUTH_DEGREES)
    expect(useEditorStore.getState().placedItems).toEqual({})
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
  })

  it('defaults to sunny grass when no saved ground preference exists', () => {
    localStorage.removeItem(GROUND_APPEARANCE_STORAGE_KEY)
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    expect(renderer.setGroundStyle).toHaveBeenLastCalledWith('grass')
    fireEvent.click(screen.getByRole('button', { name: '视图设置' }))
    expect(screen.getByRole('combobox', { name: '地面外观' })).toHaveValue('grass')
  })

  it('remembers the ground appearance as a UI-only preference', () => {
    localStorage.setItem(GROUND_APPEARANCE_STORAGE_KEY, 'grass')
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    fireEvent.click(screen.getByRole('button', { name: '视图设置' }))
    const appearance = screen.getByRole('combobox', { name: '地面外观' })
    expect(appearance).toHaveValue('grass')

    const designBefore = localStorage.getItem(DESIGN_STORAGE_KEY)
    const itemsBefore = useEditorStore.getState().placedItems
    const historyBefore = useEditorStore.temporal.getState().pastStates.length
    fireEvent.change(appearance, { target: { value: 'neutral' } })

    expect(appearance).toHaveValue('neutral')
    expect(localStorage.getItem(GROUND_APPEARANCE_STORAGE_KEY)).toBe('neutral')
    expect(renderer.setGroundStyle).toHaveBeenLastCalledWith('neutral')
    expect(localStorage.getItem(DESIGN_STORAGE_KEY)).toBe(designBefore)
    expect(useEditorStore.getState().placedItems).toBe(itemsBefore)
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(historyBefore)
  })

  it('keeps Tab available for UI focus outside the canvas', () => {
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    screen.getByRole('button', { name: '帮助' }).dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })

  it('hide-selection sheet leaves selection intact; tool cancellation is explicit', () => {
    useEditorStore.setState({ placedItems: { table: { id: 'table', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false } }, selectedItemId: 'table' })
    const { rerender } = render(<SpatialCanvas fixtureMap={fixtureMap} />)
    expect(screen.getByLabelText('选中物品')).toBeVisible()
    rerender(<SpatialCanvas fixtureMap={fixtureMap} selectionDetailsHidden />)
    expect(screen.queryByLabelText('选中物品')).toBeNull()
    expect(useEditorStore.getState().selectedItemId).toBe('table')
    act(() => useEditorStore.getState().setActiveFixture(7, fixtureMap.get(7)))
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(useEditorStore.getState().toolMode).toBe('select')
    expect(useEditorStore.getState().activeFixtureId).toBeNull()
  })
})

describe('deferred scene gestures', () => {
  it.each(['mouse', 'touch'] as const)('brush previews a whole road stroke and commits it once for %s input', (pointerType) => {
    useEditorStore.getState().setActiveFixture(111, fixtureMap.get(111))
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')
    const before = sceneDocument()

    renderer.hit.mockReturnValue({ x: 10, y: 10, id: null })
    pointer(stage, 'pointerdown', 1, 10, 10, pointerType)
    renderer.hit.mockReturnValue({ x: 14, y: 10, id: null })
    pointer(stage, 'pointermove', 1, 20, 10, pointerType)

    expect(useEditorStore.getState().placedItems).toBe(before.placedItems)
    expect(Object.keys(lastScenePreview()?.placedItems ?? {})).toHaveLength(3)
    pointer(stage, 'pointerup', 1, 20, 10, pointerType)
    expect(Object.values(useEditorStore.getState().placedItems)).toHaveLength(3)
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(1)

    act(() => useEditorStore.temporal.getState().undo())
    expect(sceneDocument()).toEqual(before)
  })

  it.each(['mouse', 'touch'] as const)('fence corner stroke stays deferred and commits as one undo step for %s input', (pointerType) => {
    useEditorStore.getState().setActiveFixture(116, fixtureMap.get(116))
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')
    const before = sceneDocument()

    renderer.hit.mockReturnValue({ x: 10, y: 10, id: null })
    pointer(stage, 'pointerdown', 1, 10, 10, pointerType)
    renderer.hit.mockReturnValue({ x: 12, y: 10, id: null })
    pointer(stage, 'pointermove', 1, 20, 10, pointerType)
    renderer.hit.mockReturnValue({ x: 12, y: 12, id: null })
    pointer(stage, 'pointermove', 1, 22, 12, pointerType)

    expect(useEditorStore.getState().placedEdges).toBe(before.placedEdges)
    expect(Object.keys(lastScenePreview()?.placedEdges ?? {})).toHaveLength(4)
    pointer(stage, 'pointerup', 1, 22, 12, pointerType)
    expect(Object.keys(useEditorStore.getState().placedEdges)).toHaveLength(4)
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(1)

    act(() => useEditorStore.temporal.getState().undo())
    expect(sceneDocument()).toEqual(before)
  })

  it.each(['mouse', 'touch'] as const)('erase previews a subtree and edge, then removes both in one undo step for %s input', (pointerType) => {
    const beforeItems: Record<string, PlacedItem> = {
      table: { id: 'table', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false },
      lamp: { id: 'lamp', fixtureId: 15, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false, supportId: 'table' },
    }
    const beforeEdges: Record<string, PlacedEdge> = {
      fence: { id: 'fence', fixtureId: 116, x: 40, y: 40, orientation: 'h' },
    }
    setScene(beforeItems, beforeEdges)
    useEditorStore.setState({ toolMode: 'remove' })
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')
    const before = sceneDocument()

    renderer.hit.mockReturnValue({ x: 10, y: 10, id: 'table' })
    pointer(stage, 'pointerdown', 1, 10, 10, pointerType)
    renderer.hit.mockReturnValue({ x: 40, y: 40, id: 'fence' })
    pointer(stage, 'pointermove', 1, 20, 20, pointerType)

    expect(useEditorStore.getState().placedItems).toBe(before.placedItems)
    expect(useEditorStore.getState().placedEdges).toBe(before.placedEdges)
    expect(lastScenePreview()?.placedItems).toEqual({})
    expect(lastScenePreview()?.placedEdges).toEqual({})
    pointer(stage, 'pointerup', 1, 20, 20, pointerType)
    expect(useEditorStore.getState().placedItems).toEqual({})
    expect(useEditorStore.getState().placedEdges).toEqual({})
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(1)

    act(() => useEditorStore.temporal.getState().undo())
    expect(sceneDocument()).toEqual(before)
  })

  it('cancelling a pending stamp preserves redo history', () => {
    const initial = sceneDocument()
    const committed: SceneDocument = {
      ...initial,
      placedItems: { road: { id: 'road', fixtureId: 111, x: 2, y: 2, rotation: 0, layer: 'ground', isSystem: false } },
    }
    expect(commitSceneDocument(committed)).toBe(true)
    act(() => useEditorStore.temporal.getState().undo())
    const redoStates = useEditorStore.temporal.getState().futureStates
    expect(redoStates).toHaveLength(1)

    useEditorStore.getState().setActiveFixture(7, fixtureMap.get(7))
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')
    renderer.hit.mockReturnValue({ x: 10, y: 10, id: null })
    pointer(stage, 'pointerdown', 1)
    fireEvent.keyDown(stage, { key: 'Escape' })
    pointer(stage, 'pointerup', 1)

    expect(useEditorStore.getState().placedItems).toEqual({})
    expect(useEditorStore.temporal.getState().futureStates).toBe(redoStates)
    act(() => useEditorStore.temporal.getState().redo())
    expect(useEditorStore.getState().placedItems).toEqual(committed.placedItems)
  })
})

describe('selected spatial editing', () => {
  it('keeps a closed details panel closed through the drag and opens it after release', () => {
    setScene({ table: { id: 'table', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false } }, {}, 'table')
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    fireEvent.click(screen.getByRole('button', { name: '详情' }))
    expect(screen.queryByLabelText('选中物品')).toBeNull()

    const stage = screen.getByLabelText('规划画布')
    renderer.hit.mockReturnValueOnce({ x: 10, y: 10, id: 'table' })
      .mockReturnValueOnce({ x: 10, y: 10, id: 'table' })
    pointer(stage, 'pointerdown', 1, 100, 100, 'mouse')
    expect(screen.queryByLabelText('选中物品')).toBeNull()

    renderer.hit.mockReturnValue({ x: 11, y: 10, id: null })
    pointer(stage, 'pointermove', 1, 148, 100, 'mouse')
    expect(screen.queryByLabelText('选中物品')).toBeNull()
    expect(lastScenePreview()?.placedItems.table).toMatchObject({ x: 11, y: 10 })

    pointer(stage, 'pointerup', 1, 148, 100, 'mouse')
    expect(useEditorStore.getState().placedItems.table).toMatchObject({ x: 11, y: 10 })
    expect(useEditorStore.getState().selectedItemId).toBe('table')
    expect(screen.getByLabelText('选中物品')).toBeVisible()
  })

  it('applies a canvas selection only after a selection-only pointer release', () => {
    setScene({ table: { id: 'table', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false } })
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')
    renderer.hit.mockReturnValue({ x: 10, y: 10, id: 'table' })

    pointer(stage, 'pointerdown', 1, 100, 100, 'mouse')
    expect(useEditorStore.getState().selectedItemId).toBeNull()
    expect(screen.queryByLabelText('选中物品')).toBeNull()
    pointer(stage, 'pointerup', 1, 100, 100, 'mouse')

    expect(useEditorStore.getState().selectedItemId).toBe('table')
    expect(screen.getByLabelText('选中物品')).toBeVisible()
  })

  it.each(['pointer cancellation', 'tool change', 'window blur'] as const)('abandons a pending canvas selection on %s', (cause) => {
    setScene({ table: { id: 'table', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false } })
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布'), beforeItems = useEditorStore.getState().placedItems
    renderer.hit.mockReturnValue({ x: 10, y: 10, id: 'table' })
    pointer(stage, 'pointerdown', 1, 100, 100, 'mouse')

    if (cause === 'pointer cancellation') pointer(stage, 'pointercancel', 1, 100, 100, 'mouse')
    else if (cause === 'tool change') act(() => useEditorStore.getState().setToolMode('stamp'))
    else fireEvent(window, new Event('blur'))
    pointer(stage, 'pointerup', 1, 100, 100, 'mouse')

    expect(useEditorStore.getState().selectedItemId).toBeNull()
    expect(screen.queryByLabelText('选中物品')).toBeNull()
    expect(useEditorStore.getState().placedItems).toBe(beforeItems)
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
  })

  it('cycles overlaps at the moved selection rather than its old clicked cell', () => {
    setScene({
      table: { id: 'table', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false },
      lamp: { id: 'lamp', fixtureId: 15, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false, supportId: 'table' },
    })
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')
    renderer.hit.mockReturnValue({ x: 10, y: 10, id: 'table' })
    pointer(stage, 'pointerdown', 1, 10, 10, 'mouse')
    pointer(stage, 'pointerup', 1, 10, 10, 'mouse')
    act(() => useEditorStore.getState().moveItem('table', 12, 12))
    fireEvent.keyDown(stage, { key: 'Tab' })
    expect(useEditorStore.getState().selectedItemId).toBe('lamp')
  })

  it('previews and commits an exact subtree move document', () => {
    setScene({
      table: { id: 'table', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false },
      lamp: { id: 'lamp', fixtureId: 15, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false, supportId: 'table' },
    })
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')
    const beforeItems = useEditorStore.getState().placedItems

    renderer.hit.mockReturnValueOnce({ x: 10, y: 10, id: 'table' })
      .mockReturnValueOnce({ x: 10, y: 10, id: 'table' })
    pointer(stage, 'pointerdown', 1, 10, 10, 'mouse')
    renderer.hit.mockReturnValue({ x: 12, y: 12, id: null })
    pointer(stage, 'pointermove', 1, 20, 20, 'mouse')

    const preview = lastScenePreview()
    expect(preview?.placedItems).toMatchObject({
      table: { x: 12, y: 12 },
      lamp: { x: 12, y: 12, supportId: 'table' },
    })
    expect(useEditorStore.getState().placedItems).toBe(beforeItems)
    pointer(stage, 'pointerup', 1, 20, 20, 'mouse')
    expect(sceneDocument()).toEqual(preview)
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(1)
  })

  it('confirms or cancels selected-panel reparent previews to another support and ground', () => {
    setScene({
      'table-a': { id: 'table-a', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false },
      'table-b': { id: 'table-b', fixtureId: 7, x: 20, y: 20, rotation: 0, layer: 'furniture', isSystem: false },
      lamp: { id: 'lamp', fixtureId: 15, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false, supportId: 'table-a' },
    }, {}, 'lamp')
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const original = sceneDocument()
    const destination = screen.getByLabelText('移动目的地')
    fireEvent.change(destination, { target: { value: JSON.stringify({ kind: 'support', id: 'table-b' }) } })
    fireEvent.click(screen.getByRole('button', { name: '移到承托物上' }))

    expect(useEditorStore.getState().placedItems).toBe(original.placedItems)
    expect(lastScenePreview()?.placedItems.lamp).toMatchObject({ x: 20, y: 20, supportId: 'table-b' })
    fireEvent.click(screen.getByRole('button', { name: '取消移动' }))
    expect(sceneDocument()).toEqual(original)

    fireEvent.click(screen.getByRole('button', { name: '移到承托物上' }))
    fireEvent.click(screen.getByRole('button', { name: '确认移动' }))
    expect(useEditorStore.getState().placedItems.lamp).toMatchObject({ x: 20, y: 20, supportId: 'table-b' })

    fireEvent.change(screen.getByLabelText('移动目的地'), { target: { value: JSON.stringify({ kind: 'ground' }) } })
    fireEvent.click(screen.getByText('精确位置'))
    fireEvent.change(screen.getByLabelText('物品 X'), { target: { value: '25' } })
    fireEvent.change(screen.getByLabelText('物品 Z'), { target: { value: '25' } })
    fireEvent.click(screen.getByRole('button', { name: '预览移动' }))
    expect(useEditorStore.getState().placedItems.lamp.supportId).toBe('table-b')
    expect(lastScenePreview()?.placedItems.lamp).toMatchObject({ x: 25, y: 25, supportId: null })
    fireEvent.click(screen.getByRole('button', { name: '取消移动' }))
    expect(useEditorStore.getState().placedItems.lamp.supportId).toBe('table-b')

    fireEvent.click(screen.getByRole('button', { name: '预览移动' }))
    fireEvent.click(screen.getByRole('button', { name: '确认移动' }))
    expect(useEditorStore.getState().placedItems.lamp).toMatchObject({ x: 25, y: 25, supportId: null })
  })

  it('keeps hidden 595 supports in the overlap chooser', () => {
    setScene({
      block595: { id: 'block595', fixtureId: 595, x: 2, y: 2, rotation: 0, layer: 'ground', isSystem: false },
      block596: { id: 'block596', fixtureId: 596, x: 2, y: 2, rotation: 0, layer: 'ground', isSystem: false, supportId: 'block595' },
      block604: { id: 'block604', fixtureId: 604, x: 2, y: 2, rotation: 0, layer: 'ground', isSystem: false, supportId: 'block596' },
      lamp: { id: 'lamp', fixtureId: 15, x: 2, y: 2, rotation: 0, layer: 'furniture', isSystem: false, supportId: 'block604' },
    }, {}, 'lamp')
    render(<SpatialCanvas fixtureMap={fixtureMap} />)

    fireEvent.click(screen.getByRole('button', { name: '视图设置' }))
    fireEvent.click(screen.getByLabelText('透明块'))
    fireEvent.click(screen.getByRole('button', { name: '同位置物品（4）' }))
    const hiddenSupport = screen.getByRole('button', { name: /已隐藏/ })
    expect(hiddenSupport).toBeVisible()
    fireEvent.click(hiddenSupport)
    expect(useEditorStore.getState().selectedItemId).toBe('block595')
  })

  it('keeps hidden 616 supports in the overlap chooser', () => {
    setScene({
      block616: { id: 'block616', fixtureId: 616, x: 2, y: 2, rotation: 0, layer: 'ground', isSystem: false },
      block596: { id: 'block596', fixtureId: 596, x: 2, y: 2, rotation: 0, layer: 'ground', isSystem: false, supportId: 'block616' },
      block604: { id: 'block604', fixtureId: 604, x: 2, y: 2, rotation: 0, layer: 'ground', isSystem: false, supportId: 'block596' },
      lamp: { id: 'lamp', fixtureId: 15, x: 2, y: 2, rotation: 0, layer: 'furniture', isSystem: false, supportId: 'block604' },
    }, {}, 'lamp')
    render(<SpatialCanvas fixtureMap={fixtureMap} />)

    fireEvent.click(screen.getByRole('button', { name: '视图设置' }))
    fireEvent.click(screen.getByLabelText('透明块'))
    fireEvent.click(screen.getByRole('button', { name: '同位置物品（4）' }))
    const hiddenSupport = screen.getByRole('button', { name: /已隐藏/ })
    expect(hiddenSupport).toBeVisible()
    fireEvent.click(hiddenSupport)
    expect(useEditorStore.getState().selectedItemId).toBe('block616')
  })

  it('does not run editor shortcuts while a placement input has focus', () => {
    setScene({})
    const initial = sceneDocument()
    const committed: SceneDocument = {
      ...initial,
      placedItems: { table: { id: 'table', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false } },
    }
    expect(commitSceneDocument(committed)).toBe(true)
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(1)
    useEditorStore.getState().setSelectedItem('table')
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    fireEvent.click(screen.getByText('精确位置'))
    const input = screen.getByLabelText('物品 X')
    const beforeItems = useEditorStore.getState().placedItems

    fireEvent.keyDown(input, { key: 'Delete' })
    fireEvent.keyDown(input, { key: 'z', ctrlKey: true })
    fireEvent.keyDown(input, { key: 'r' })
    fireEvent.keyDown(input, { key: '1' })

    expect(useEditorStore.getState().placedItems).toBe(beforeItems)
    expect(useEditorStore.getState().selectedItemId).toBe('table')
    expect(useEditorStore.getState().previewRotation).toBe(0)
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(1)
  })

  it('rotates a dragged placed item in place without bouncing back to its origin', () => {
    setScene({
      bench: { id: 'bench', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false },
    })
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')
    const beforeItems = useEditorStore.getState().placedItems

    renderer.hit.mockReturnValueOnce({ x: 10, y: 10, id: 'bench' })
      .mockReturnValueOnce({ x: 10, y: 10, id: 'bench' })
    pointer(stage, 'pointerdown', 1, 10, 10, 'mouse')

    renderer.hit.mockReturnValue({ x: 18, y: 14, id: null })
    pointer(stage, 'pointermove', 1, 80, 60, 'mouse')
    expect(lastScenePreview()?.placedItems.bench).toMatchObject({ x: 18, y: 14, rotation: 0 })

    // Press R mid-drag: should rotate at (18, 14) instead of cancelling drag back to (10, 10)
    fireEvent.keyDown(window, { key: 'r' })
    expect(lastScenePreview()?.placedItems.bench).toMatchObject({ x: 18, y: 14, rotation: 90 })
    expect(useEditorStore.getState().placedItems).toBe(beforeItems)

    // Keep moving after midair rotation
    renderer.hit.mockReturnValue({ x: 22, y: 16, id: null })
    pointer(stage, 'pointermove', 1, 100, 70, 'mouse')
    expect(lastScenePreview()?.placedItems.bench).toMatchObject({ x: 22, y: 16, rotation: 90 })

    pointer(stage, 'pointerup', 1, 100, 70, 'mouse')
    expect(useEditorStore.getState().placedItems.bench).toMatchObject({ x: 22, y: 16, rotation: 90 })
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(1)

    act(() => useEditorStore.temporal.getState().undo())
    expect(useEditorStore.getState().placedItems.bench).toMatchObject({ x: 10, y: 10, rotation: 0 })
  })

  it('cancelling a rotated midair drag with Escape restores original position and rotation', () => {
    setScene({
      bench: { id: 'bench', fixtureId: 7, x: 10, y: 10, rotation: 0, layer: 'furniture', isSystem: false },
    }, {}, 'bench')
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')

    renderer.hit.mockReturnValueOnce({ x: 10, y: 10, id: 'bench' })
      .mockReturnValueOnce({ x: 10, y: 10, id: 'bench' })
    pointer(stage, 'pointerdown', 1, 10, 10, 'mouse')
    renderer.hit.mockReturnValue({ x: 18, y: 14, id: null })
    pointer(stage, 'pointermove', 1, 80, 60, 'mouse')
    fireEvent.keyDown(window, { key: 'r' })
    fireEvent.keyDown(window, { key: 'Escape' })
    pointer(stage, 'pointerup', 1, 80, 60, 'mouse')

    expect(useEditorStore.getState().placedItems.bench).toMatchObject({ x: 10, y: 10, rotation: 0 })
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
  })

  it('rotates stamp drag and hover previews midair with R', () => {
    useEditorStore.getState().setActiveFixture(7, fixtureMap.get(7))
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const stage = screen.getByLabelText('规划画布')

    // Hover then press R
    renderer.hit.mockReturnValue({ x: 15, y: 15, id: null })
    pointer(stage, 'pointermove', 1, 40, 40, 'mouse')
    expect(lastScenePreview()?.placedItems.__hover__).toMatchObject({ x: 15, y: 15, rotation: 0 })
    fireEvent.keyDown(window, { key: 'r' })
    expect(useEditorStore.getState().previewRotation).toBe(90)
    expect(lastScenePreview()?.placedItems.__hover__).toMatchObject({ x: 15, y: 15, rotation: 90 })

    // Stamp hold then press R before release
    pointer(stage, 'pointerdown', 1, 40, 40, 'mouse')
    fireEvent.keyDown(window, { key: 'r' })
    expect(lastScenePreview()?.placedItems).toBeDefined()
    const previewStampItem = Object.values(lastScenePreview()!.placedItems)[0]
    expect(previewStampItem).toMatchObject({ x: 15, y: 15, rotation: 180 })
    pointer(stage, 'pointerup', 1, 40, 40, 'mouse')

    const placed = Object.values(useEditorStore.getState().placedItems)
    expect(placed).toHaveLength(1)
    expect(placed[0]).toMatchObject({ x: 15, y: 15, rotation: 180 })
  })

  it('opens the house style drawer on selection, swaps styles in place, and allows moving/rotating without deleting', () => {
    setScene({
      house: { id: 'house', fixtureId: 136, x: 44, y: 40, rotation: 0, layer: 'furniture', isSystem: true },
    }, {}, 'house')
    render(<SpatialCanvas fixtureMap={fixtureMap} />)

    const drawer = screen.getByRole('region', { name: '更换住宅外观' })
    expect(drawer).toBeVisible()
    expect(screen.getByRole('button', { name: '删除' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: /きらめく流星の家/ }))
    expect(useEditorStore.getState().placedItems.house).toMatchObject({
      fixtureId: 1, x: 44, y: 40, isSystem: true,
    })
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '右转' }))
    expect(useEditorStore.getState().placedItems.house.rotation).toBe(90)

    const stage = screen.getByLabelText('规划画布')
    renderer.hit.mockReturnValueOnce({ x: 44, y: 40, id: 'house' })
      .mockReturnValueOnce({ x: 44, y: 40, id: 'house' })
    pointer(stage, 'pointerdown', 1, 50, 50, 'mouse')
    renderer.hit.mockReturnValue({ x: 48, y: 42, id: null })
    pointer(stage, 'pointermove', 1, 90, 70, 'mouse')
    fireEvent.keyDown(window, { key: 'r' })
    pointer(stage, 'pointerup', 1, 90, 70, 'mouse')

    expect(useEditorStore.getState().placedItems.house).toMatchObject({
      fixtureId: 1, x: 48, y: 42, rotation: 180, isSystem: true,
    })
  })

  it('opens the gate style drawer with all 6 unit gates, swaps gate styles in one undo step, and allows rotating while keeping delete disabled', () => {
    setScene({
      gate: { id: 'gate', fixtureId: 900002, x: 46, y: 88, rotation: 0, layer: 'furniture', isSystem: true },
    }, {}, 'gate')
    render(<SpatialCanvas fixtureMap={fixtureMap} />)

    const drawer = screen.getByRole('region', { name: '更换ゲート外观' })
    expect(drawer).toBeVisible()
    expect(screen.getByRole('button', { name: '删除' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /交わるセカイのゲート/ })).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: /ステージのセカイとのゲート/ }))
    expect(useEditorStore.getState().placedItems.gate).toMatchObject({
      fixtureId: 900003, x: 46, y: 88, isSystem: true,
    })
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '左转' }))
    expect(useEditorStore.getState().placedItems.gate.rotation).toBe(270)
  })
})
