import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EditorLayout } from './EditorLayout'
import { useEditorStore } from '../../stores/editorStore'

const data = vi.hoisted(() => vi.fn())
vi.mock('../../hooks/useFixtureData', () => ({ useFixtureData: data }))
vi.mock('../canvas/SpatialCanvas', () => ({ SpatialCanvas: ({ fixtureMap }: { fixtureMap: Map<number, unknown> }) => <div aria-label="规划画布">{fixtureMap.has(7) ? '内置家具可用' : '缺少家具'}</div> }))
beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
  data.mockReturnValue({ fixtures: [], mainGenres: [], subGenres: [], fixtureMap: new Map(), costIndex: null, loading: true, error: null })
  useEditorStore.setState({ catalogCollapsed: false, costPanelOpen: false, placedItems: {}, placedEdges: {} })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('keeps the canvas, save status and editing controls mounted while external data loads or fails', () => {
  const { rerender } = render(<EditorLayout />)
  const canvas = screen.getByLabelText('规划画布')
  expect(canvas.textContent).toBe('内置家具可用')
  expect(screen.getByRole('button', { name: '选择' })).toBeTruthy()
  data.mockReturnValue({ ...data.mock.results[0].value, loading: false, error: 'network failure' })
  rerender(<EditorLayout />)
  expect(screen.getByLabelText('规划画布')).toBe(canvas)
  expect(screen.getByRole('alert').textContent).toContain('当前设计仍可编辑')
  expect(screen.getByRole('button', { name: '刷新重试' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '导出代码' })).toBeTruthy()
})
