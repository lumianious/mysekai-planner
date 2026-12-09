import { afterEach, beforeEach, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Fixture } from '../../../types/editor'
import { Hotbar } from '../Hotbar'
import { useEditorStore } from '../../../stores/editorStore'

const fixture: Fixture = {
  id: 42,
  name: '测试家具',
  pronunciation: 'てすと',
  assetbundleName: 'test',
  gridSize: { width: 2, depth: 2 },
  colorCode: '#557766',
  mysekaiFixtureType: 'normal',
  mysekaiFixtureMainGenreId: 1,
  mysekaiFixtureSubGenreId: 1,
  mysekaiFixtureHandleType: 'none',
  mysekaiSettableSiteType: 'home',
  mysekaiSettableLayoutType: 'wall',
  mysekaiFixturePutType: 'put_base',
  firstPutCost: 1,
}

beforeEach(() => {
  useEditorStore.setState({
    hotbar: Array.from({ length: 9 }, () => ({ fixtureId: null })),
    activeFixtureId: null,
    toolMode: 'select',
  })
})
afterEach(cleanup)

it('disables empty slots without an active fixture and enables assignment after selection', () => {
  render(<Hotbar fixtureMap={new Map([[fixture.id, fixture]])} />)
  fireEvent.click(screen.getByRole('button', { name: '展开快捷栏' }))
  const emptySlot = screen.getByRole('button', { name: /第1格空槽/ })
  expect((emptySlot as HTMLButtonElement).disabled).toBe(true)

  act(() => useEditorStore.setState({ activeFixtureId: fixture.id }))
  expect((screen.getByRole('button', { name: /第1格空槽，分配测试家具/ }) as HTMLButtonElement).disabled).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: /第1格空槽，分配测试家具/ }))
  expect(useEditorStore.getState().hotbar[0].fixtureId).toBe(fixture.id)
  expect(screen.getByRole('status').textContent).toContain('已将「测试家具」分配到第 1 格')
})
