import { useRef } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useKeyboard } from '../useKeyboard'
import { useEditorStore } from '../../stores/editorStore'
import { endCatalogDrag, startCatalogDrag } from '../../utils/catalogDrag'
import type { Fixture, PlacedItem } from '../../types/editor'

const ordinary: PlacedItem = {
  id: 'ordinary', fixtureId: 42, x: 0, y: 0, rotation: 0, layer: 'furniture', isSystem: false,
}

const system: PlacedItem = { ...ordinary, id: 'system', isSystem: true }

const fixture: Fixture = {
  id: 42,
  name: 'Table',
  pronunciation: 'てーぶる',
  assetbundleName: 'table',
  gridSize: { width: 1, depth: 1 },
  colorCode: '#557766',
  mysekaiFixtureType: 'normal',
  mysekaiFixtureMainGenreId: 1,
  mysekaiFixtureSubGenreId: 1,
  mysekaiFixtureHandleType: 'none',
  mysekaiSettableSiteType: 'home',
  mysekaiSettableLayoutType: 'wall',
  mysekaiFixturePutType: 'put_base',
  firstPutCost: 0,
}

function Harness(props: {
  onCancel?: () => void
  onRotate?: (direction: 'cw' | 'ccw') => void
  onOrbit?: (direction: 'left' | 'right') => void
  onDelete?: () => void
  fixtureMap?: Map<number, Fixture>
} = {}) {
  const ref = useRef<HTMLDivElement>(null)
  useKeyboard({ containerRef: ref, fixtureMap: props.fixtureMap ?? new Map([[fixture.id, fixture]]), ...props })
  return <div ref={ref}>
    <input aria-label="Search" />
    <textarea aria-label="Blueprint" />
    <div role="dialog" aria-label="Dialog" />
    <button type="button">保存</button>
  </div>
}

function dispatchKeyDown(
  target: EventTarget,
  init: KeyboardEventInit & { isComposing?: boolean },
): KeyboardEvent {
  const { isComposing, ...keyboardInit } = init
  const event = new KeyboardEvent('keydown', { ...keyboardInit, bubbles: true, cancelable: true })
  if (isComposing !== undefined) Object.defineProperty(event, 'isComposing', { value: isComposing })
  target.dispatchEvent(event)
  return event
}

beforeEach(() => {
  useEditorStore.setState({ toolMode: 'select', placedItems: {}, placedEdges: {}, previewRotation: 0, selectedItemId: null, activeFixtureId: null })
  useEditorStore.temporal.getState().clear()
})
afterEach(() => {
  endCatalogDrag(false)
  cleanup()
})

it('routes unmodified Q and E to orbit, including repeated keydowns', () => {
  const onOrbit = vi.fn()
  render(<Harness onOrbit={onOrbit} />)

  const left = dispatchKeyDown(window, { key: 'Q' })
  const repeatedRight = dispatchKeyDown(window, { key: 'e', repeat: true })

  expect(onOrbit).toHaveBeenNthCalledWith(1, 'left')
  expect(onOrbit).toHaveBeenNthCalledWith(2, 'right')
  expect(left.defaultPrevented).toBe(true)
  expect(repeatedRight.defaultPrevented).toBe(true)
})

it('ignores modified, composing, text-input, and dialog Q/E events', () => {
  const onOrbit = vi.fn()
  const view = render(<Harness onOrbit={onOrbit} />)
  const dialog = view.getByRole('dialog', { name: 'Dialog' })
  const search = view.getByLabelText('Search')
  const events = [
    dispatchKeyDown(window, { key: 'q', ctrlKey: true }),
    dispatchKeyDown(window, { key: 'q', metaKey: true }),
    dispatchKeyDown(window, { key: 'q', altKey: true }),
    dispatchKeyDown(window, { key: 'Q', shiftKey: true }),
    dispatchKeyDown(window, { key: 'e', isComposing: true }),
    dispatchKeyDown(search, { key: 'q' }),
    dispatchKeyDown(dialog, { key: 'e' }),
  ]

  expect(onOrbit).not.toHaveBeenCalled()
  expect(events.every((event) => !event.defaultPrevented)).toBe(true)
})

it('does not orbit during an active catalogue drag', () => {
  const onOrbit = vi.fn()
  render(<Harness onOrbit={onOrbit} />)
  startCatalogDrag(fixture, 10, 20)

  const event = dispatchKeyDown(window, { key: 'q' })

  expect(onOrbit).not.toHaveBeenCalled()
  expect(event.defaultPrevented).toBe(false)
})

it('leaves Q/E alone when no orbit callback is provided', () => {
  render(<Harness />)

  const event = dispatchKeyDown(window, { key: 'e' })

  expect(event.defaultPrevented).toBe(false)
  expect(useEditorStore.getState().toolMode).toBe('select')
})

it('keeps catalogue typing and blueprint editing from issuing scene shortcuts', () => {
  const view = render(<Harness />)
  fireEvent.keyDown(view.getByLabelText('Search'), { key: 'b' })
  fireEvent.keyDown(view.getByLabelText('Blueprint'), { key: 'r' })
  expect(useEditorStore.getState()).toMatchObject({ toolMode: 'select', previewRotation: 0 })
})

it('rotates a road brush preview through the shared keyboard command', () => {
  render(<Harness />)
  useEditorStore.setState({ toolMode: 'brush', activeFixtureId: 42 })
  fireEvent.keyDown(window, { key: 'r' })
  expect(useEditorStore.getState().previewRotation).toBe(90)
})

it('cancels before Escape clears selection and exits placement mode', () => {
  const onCancel = vi.fn(() => {
    expect(useEditorStore.getState().selectedItemId).toBe('ordinary')
    expect(useEditorStore.getState().activeFixtureId).toBe(42)
  })
  useEditorStore.setState({ toolMode: 'stamp', activeFixtureId: 42, selectedItemId: 'ordinary' })
  render(<Harness onCancel={onCancel} />)

  fireEvent.keyDown(window, { key: 'Escape' })

  expect(onCancel).toHaveBeenCalledOnce()
  expect(useEditorStore.getState()).toMatchObject({
    selectedItemId: null,
    activeFixtureId: null,
    toolMode: 'select',
  })
})

it('rotates only the active placement preview while placement mode is active', () => {
  const onRotate = vi.fn()
  useEditorStore.setState({
    toolMode: 'stamp', activeFixtureId: 42, selectedItemId: 'ordinary',
    placedItems: { ordinary }, previewRotation: 0,
  })
  render(<Harness onRotate={onRotate} />)

  fireEvent.keyDown(window, { key: 'r' })

  expect(onRotate).toHaveBeenCalledExactlyOnceWith('cw')
  expect(useEditorStore.getState().placedItems.ordinary.rotation).toBe(0)
  expect(useEditorStore.getState().previewRotation).toBe(0)
})

it('routes delete through the spatial callback and ignores system fixtures', () => {
  const onDelete = vi.fn()
  useEditorStore.setState({ selectedItemId: 'ordinary', placedItems: { ordinary } })
  render(<Harness onDelete={onDelete} />)
  fireEvent.keyDown(window, { key: 'Delete' })
  expect(onDelete).toHaveBeenCalledOnce()
  expect(useEditorStore.getState().placedItems.ordinary).toBeDefined()

  useEditorStore.setState({ selectedItemId: 'system', placedItems: { system } })
  fireEvent.keyDown(window, { key: 'Delete' })
  expect(onDelete).toHaveBeenCalledOnce()
  expect(useEditorStore.getState().placedItems.system).toBeDefined()
})

it('calls cancellation before history shortcuts', () => {
  const order: string[] = []
  const onCancel = vi.fn(() => order.push('cancel'))
  const undo = vi.spyOn(useEditorStore.temporal.getState(), 'undo').mockImplementation(() => {
    order.push('undo')
  })
  render(<Harness onCancel={onCancel} />)

  fireEvent.keyDown(window, { key: 'z', ctrlKey: true })

  expect(order).toEqual(['cancel', 'undo'])
  undo.mockRestore()
})

it('leaves native Space and Enter activation alone', () => {
  render(<Harness />)
  const button = screen.getByRole('button', { name: '保存' })
  const enter = fireEvent.keyDown(button, { key: 'Enter' })
  const space = fireEvent.keyDown(button, { key: ' ' })
  expect(enter).toBe(true)
  expect(space).toBe(true)
  expect(useEditorStore.getState().toolMode).toBe('select')
})

it('does not enter stamp or brush mode via B or P in selector mode, and clears activeFixtureId when switching back to select with V', () => {
  const onCancel = vi.fn()
  const road = { ...fixture, mysekaiFixtureHandleType: 'road' as const, mysekaiFixtureMainGenreId: 12 }
  render(<Harness onCancel={onCancel} fixtureMap={new Map([[fixture.id, fixture], [43, road]])} />)

  fireEvent.keyDown(window, { key: 'b' })
  fireEvent.keyDown(window, { key: 'p' })
  expect(useEditorStore.getState().toolMode).toBe('select')
  expect(onCancel).not.toHaveBeenCalled()

  useEditorStore.setState({ activeFixtureId: fixture.id })
  fireEvent.keyDown(window, { key: 'b' })
  fireEvent.keyDown(window, { key: 'p' })
  expect(useEditorStore.getState().toolMode).toBe('select')
  expect(onCancel).not.toHaveBeenCalled()

  useEditorStore.setState({ activeFixtureId: 43, toolMode: 'brush' })
  fireEvent.keyDown(window, { key: 'v' })
  expect(useEditorStore.getState()).toMatchObject({ toolMode: 'select', activeFixtureId: null })
  expect(onCancel).toHaveBeenCalledOnce()
})
