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
  onOrbitEnd?: (cancelled: boolean) => void
  onPan?: (dx: number, dy: number) => void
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
  vi.useRealTimers()
})

it('starts one orbit per physical Q/E press and releases only the active direction', () => {
  const onOrbit = vi.fn(), onOrbitEnd = vi.fn()
  render(<Harness onOrbit={onOrbit} onOrbitEnd={onOrbitEnd} />)

  const left = dispatchKeyDown(window, { key: 'Q' })
  dispatchKeyDown(window, { key: 'e' })
  const repeatedRight = dispatchKeyDown(window, { key: 'e', repeat: true })
  fireEvent.keyUp(window, { key: 'q' })
  expect(onOrbitEnd).not.toHaveBeenCalled()
  fireEvent.keyUp(window, { key: 'E', shiftKey: true })

  expect(onOrbit).toHaveBeenCalledTimes(2)
  expect(onOrbit).toHaveBeenNthCalledWith(1, 'left')
  expect(onOrbit).toHaveBeenNthCalledWith(2, 'right')
  expect(onOrbitEnd).toHaveBeenCalledExactlyOnceWith(false)
  expect(left.defaultPrevented).toBe(true)
  expect(repeatedRight.defaultPrevented).toBe(true)
})

it('cancels held rotation when typing or leaving the window and ignores OS repeats afterwards', () => {
  const onOrbit = vi.fn(), onOrbitEnd = vi.fn()
  const view = render(<Harness onOrbit={onOrbit} onOrbitEnd={onOrbitEnd} />)
  dispatchKeyDown(window, { key: 'e' })
  fireEvent.focusIn(view.getByLabelText('Search'))
  fireEvent.keyUp(window, { key: 'e' })
  expect(onOrbitEnd).toHaveBeenCalledExactlyOnceWith(true)
  dispatchKeyDown(window, { key: 'q' })
  fireEvent.blur(window)
  dispatchKeyDown(window, { key: 'q', repeat: true })
  expect(onOrbitEnd).toHaveBeenCalledTimes(2)
  expect(onOrbitEnd).toHaveBeenLastCalledWith(true)
  expect(onOrbit).toHaveBeenCalledTimes(2)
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

it('pans continuously while a movement key is held, normalizing diagonals and stopping on release', () => {
  vi.useFakeTimers()
  const onPan = vi.fn()
  render(<Harness onPan={onPan} />)

  dispatchKeyDown(window, { key: 'w' })
  vi.advanceTimersToNextFrame()
  const straight = onPan.mock.calls.at(-1)![1]
  dispatchKeyDown(window, { key: 'd' })
  vi.advanceTimersToNextFrame()
  const [diagonalX, diagonalY] = onPan.mock.calls.at(-1)!
  expect(diagonalX).toBeLessThan(0)
  expect(diagonalY).toBeGreaterThan(0)
  expect(Math.abs(diagonalX)).toBeCloseTo(Math.abs(diagonalY), 5)
  expect(Math.hypot(diagonalX, diagonalY)).toBeCloseTo(straight)

  fireEvent.keyUp(window, { key: 'w' })
  vi.advanceTimersToNextFrame()
  expect(onPan).toHaveBeenLastCalledWith(-straight, 0)
  fireEvent.keyUp(window, { key: 'd' })
  const callsAfterRelease = onPan.mock.calls.length
  vi.advanceTimersToNextFrame()
  expect(onPan).toHaveBeenCalledTimes(callsAfterRelease)
})

it('moves on a quick WASD tap even when no animation frame has run yet', () => {
  vi.useFakeTimers()
  const onPan = vi.fn()
  render(<Harness onPan={onPan} />)

  const down = dispatchKeyDown(window, { key: 'a' })
  fireEvent.keyUp(window, { key: 'a' })

  expect(down.defaultPrevented).toBe(true)
  expect(onPan).toHaveBeenCalledOnce()
  expect(onPan.mock.calls[0][0]).toBeGreaterThan(0)
  expect(onPan.mock.calls[0][1]).toBe(0)
})

it('continues panning with the latest callback when the camera rerenders', () => {
  vi.useFakeTimers()
  const initial = vi.fn(), next = vi.fn()
  const view = render(<Harness onPan={initial} />)
  dispatchKeyDown(window, { key: 'd' })
  view.rerender(<Harness onPan={next} />)
  vi.advanceTimersByTime(48)
  expect(initial).toHaveBeenCalledOnce()
  expect(next.mock.calls.length).toBeGreaterThan(1)
  expect(next.mock.calls[0][0]).toBeLessThan(0)
})

it('ignores modified, composing, input, dialog, and catalogue-drag pan keys', () => {
  const onPan = vi.fn()
  const view = render(<Harness onPan={onPan} />)
  const search = view.getByLabelText('Search')
  const dialog = view.getByRole('dialog', { name: 'Dialog' })
  const events = [
    dispatchKeyDown(window, { key: 'w', ctrlKey: true }),
    dispatchKeyDown(window, { key: 'a', metaKey: true }),
    dispatchKeyDown(window, { key: 's', altKey: true }),
    dispatchKeyDown(window, { key: 'd', shiftKey: true }),
    dispatchKeyDown(window, { key: 'w', isComposing: true }),
    dispatchKeyDown(window, { key: 'h', ctrlKey: true }),
    dispatchKeyDown(window, { key: 'h', isComposing: true }),
    dispatchKeyDown(search, { key: 'w' }),
    dispatchKeyDown(dialog, { key: 'a' }),
    dispatchKeyDown(search, { key: 'h' }),
    dispatchKeyDown(dialog, { key: 'h' }),
  ]

  startCatalogDrag(fixture, 10, 20)
  events.push(dispatchKeyDown(window, { key: 'w' }))
  events.push(dispatchKeyDown(window, { key: 'h' }))

  expect(onPan).not.toHaveBeenCalled()
  expect(useEditorStore.getState().toolMode).toBe('select')
  expect(events.every((event) => !event.defaultPrevented)).toBe(true)
})

it('H enters pan after cancelling, and Escape and V return to select', () => {
  const onCancel = vi.fn()
  render(<Harness onCancel={onCancel} />)
  useEditorStore.setState({ toolMode: 'brush', activeFixtureId: 42, selectedItemId: 'ordinary' })

  const enterPan = dispatchKeyDown(window, { key: 'h' })
  expect(enterPan.defaultPrevented).toBe(true)
  expect(onCancel).toHaveBeenCalledOnce()
  expect(useEditorStore.getState()).toMatchObject({
    toolMode: 'pan',
    activeFixtureId: null,
    selectedItemId: null,
  })

  dispatchKeyDown(window, { key: 'Escape' })
  expect(useEditorStore.getState().toolMode).toBe('select')
  expect(onCancel).toHaveBeenCalledTimes(2)

  dispatchKeyDown(window, { key: 'h' })
  dispatchKeyDown(window, { key: 'v', ctrlKey: true })
  dispatchKeyDown(window, { key: 'Escape', shiftKey: true })
  expect(useEditorStore.getState().toolMode).toBe('pan')
  dispatchKeyDown(window, { key: 'v' })
  expect(useEditorStore.getState().toolMode).toBe('select')
  expect(onCancel).toHaveBeenCalledTimes(4)
})

it('clears held pan on editor focus, window blur, and unmount', () => {
  vi.useFakeTimers()
  const onPan = vi.fn()
  const view = render(<Harness onPan={onPan} />)
  const search = view.getByLabelText('Search')

  dispatchKeyDown(window, { key: 'w' })
  fireEvent.focusIn(search)
  const callsAfterFocus = onPan.mock.calls.length
  vi.advanceTimersToNextFrame()
  expect(onPan).toHaveBeenCalledTimes(callsAfterFocus)

  dispatchKeyDown(window, { key: 'd' })
  fireEvent.blur(window)
  const callsAfterBlur = onPan.mock.calls.length
  vi.advanceTimersToNextFrame()
  expect(onPan).toHaveBeenCalledTimes(callsAfterBlur)

  dispatchKeyDown(window, { key: 's' })
  const callsBeforeUnmount = onPan.mock.calls.length
  view.unmount()
  vi.advanceTimersToNextFrame()
  expect(onPan).toHaveBeenCalledTimes(callsBeforeUnmount)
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
