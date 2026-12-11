import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SpatialCanvas } from './SpatialCanvas'
import { commitSceneDocument, useEditorStore } from '../../stores/editorStore'
import { PINNED_FIXTURES } from '../../data/fixtures'
import { DESIGN_STORAGE_KEY } from '../../persistence/storageKey'
import { GROUND_APPEARANCE_STORAGE_KEY } from './SpatialCanvas'
import type { PlacedEdge, PlacedItem, SceneDocument } from '../../types/editor'

const renderer = vi.hoisted(() => ({
  hit: vi.fn(), sync: vi.fn(), pan: vi.fn(), zoomAt: vi.fn(), frame: vi.fn(),
  setView: vi.fn(), setSupportsVisible: vi.fn(), setGroundStyle: vi.fn().mockResolvedValue(true), showScenePreview: vi.fn(), dispose: vi.fn(),
}))
vi.mock('../../spatial/renderer', () => ({ SpatialRenderer: class {
  constructor() { return renderer }
} }))
vi.mock('../../spatial/gameModels', () => ({ retryFixtureModel: vi.fn().mockResolvedValue(undefined) }))
const fixtureMap = new Map(PINNED_FIXTURES.map((fixture) => [fixture.id, fixture]))

function pointer(stage: HTMLElement, type: string, pointerId: number, x = 10, y = 10, pointerType = 'touch') {
  const event = new Event(type, { bubbles: true })
  Object.assign(event, { pointerId, pointerType, clientX: x, clientY: y, button: 0 })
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
  HTMLElement.prototype.setPointerCapture = vi.fn()
  HTMLElement.prototype.releasePointerCapture = vi.fn()
  HTMLElement.prototype.hasPointerCapture = vi.fn().mockReturnValue(true)
  useEditorStore.setState({ placedItems: {}, placedEdges: {}, selectedItemId: null, activeFixtureId: null,
    areaLevel: 5, gridSize: { width: 100, depth: 100 }, toolMode: 'select', previewRotation: 0,
    sceneError: null, overwriteEnabled: false })
  useEditorStore.temporal.getState().clear()
  renderer.hit.mockReturnValue({ x: 10, y: 10, id: null })
})
afterEach(cleanup)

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

describe('Phase 2A camera controls', () => {
  it('camera buttons and support visibility leave scene and undo history untouched', () => {
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
    const before = useEditorStore.getState().placedItems
    fireEvent.click(screen.getByRole('button', { name: '斜视' }))
    fireEvent.click(screen.getByRole('button', { name: '全场' }))
    fireEvent.click(screen.getByRole('button', { name: '放大' }))
    fireEvent.click(screen.getByLabelText('透明块'))
    expect(renderer.setView).toHaveBeenCalledWith('angled')
    expect(renderer.frame).toHaveBeenCalledWith('board')
    expect(useEditorStore.getState().placedItems).toBe(before)
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
    expect(screen.getByRole('button', { name: '聚焦设计' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '聚焦选中' })).toBeDisabled()
  })

  it('remembers the ground appearance as a UI-only preference', () => {
    localStorage.setItem(GROUND_APPEARANCE_STORAGE_KEY, 'grass')
    render(<SpatialCanvas fixtureMap={fixtureMap} />)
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
})
