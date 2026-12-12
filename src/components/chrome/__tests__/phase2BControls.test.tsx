import { afterEach, beforeEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AREA_LEVELS } from '../../../data/areaLevels'
import { AreaLevelDropdown } from '../AreaLevelDropdown'
import { TopRail } from '../TopRail'
import { CostPanelPopover } from '../CostPanelPopover'
import { useEditorStore } from '../../../stores/editorStore'
import type { Fixture, PlacedEdge, PlacedItem } from '../../../types/editor'
import * as Tooltip from '@radix-ui/react-tooltip'

function makeFixture(id: number, firstPutCost: number): Fixture {
  return {
    id,
    name: `fixture-${id}`,
    pronunciation: '',
    assetbundleName: `fixture-${id}`,
    gridSize: { width: 1, depth: 1 },
    colorCode: '#557766',
    mysekaiFixtureType: 'normal',
    mysekaiFixtureMainGenreId: 1,
    mysekaiFixtureSubGenreId: 1,
    mysekaiFixtureHandleType: 'none',
    mysekaiSettableSiteType: 'home',
    mysekaiSettableLayoutType: 'wall',
    mysekaiFixturePutType: 'put_base',
    firstPutCost,
  }
}

beforeEach(() => {
  useEditorStore.setState({
    areaLevel: 1,
    gridSize: AREA_LEVELS[1].gridSize,
    placedItems: {},
    placedEdges: {},
    selectedItemId: null,
    activeFixtureId: null,
    sceneError: null,
    costPanelOpen: false,
  })
})
afterEach(cleanup)

it('shows firstPutCost capacity, including placed edges and the active fixture', () => {
  const item: PlacedItem = { id: 'table', fixtureId: 1, x: 0, y: 0, rotation: 0, layer: 'furniture', isSystem: false }
  const edge: PlacedEdge = { id: 'fence', fixtureId: 116, x: 0, y: 0, orientation: 'h' }
  useEditorStore.setState({
    placedItems: { table: item },
    placedEdges: { fence: edge },
    activeFixtureId: 3,
  })
  const fixtures = new Map([
    [1, makeFixture(1, 10)],
    [116, makeFixture(116, 12)],
    [3, makeFixture(3, 10_000)],
  ])
  render(<Tooltip.Provider><TopRail fixtureMap={fixtures} /></Tooltip.Provider>)

  const cost = screen.getByRole('button', { name: /放置成本/ })
  expect(cost.getAttribute('aria-label')).toContain('22')
  expect(cost.getAttribute('aria-label')).toContain('容量不足 22')
  expect(cost.className).toContain('is-capacity-warning')
})

it('opens readable used, limit, remaining and active-fixture capacity details on click', () => {
  useEditorStore.setState({
    placedItems: { table: { id: 'table', fixtureId: 1, x: 0, y: 0, rotation: 0, layer: 'furniture', isSystem: false } },
    placedEdges: { fence: { id: 'fence', fixtureId: 116, x: 0, y: 0, orientation: 'h' } },
    activeFixtureId: 3,
  })
  const fixtures = new Map([
    [1, makeFixture(1, 10)],
    [116, makeFixture(116, 12)],
    [3, makeFixture(3, 10_000)],
  ])
  render(<Tooltip.Provider>
    <TopRail fixtureMap={fixtures} />
    <CostPanelPopover fixtureMap={fixtures} costIndex={null} />
  </Tooltip.Provider>)

  fireEvent.click(screen.getByRole('button', { name: /放置成本/ }))

  const panel = screen.getByRole('dialog', { name: '材料总计' })
  expect(panel.textContent).toContain(`22`)
  expect(panel.textContent).toContain((10_000).toLocaleString())
  expect(panel.textContent).toContain((9_978).toLocaleString())
  expect(panel.textContent).toContain('fixture-3')
  expect(panel.textContent).toContain('当前物品成本')
  expect(panel.textContent).toContain('容量不足 22')
})

it('shows a counted build sheet when recipe data is unavailable', () => {
  const table = makeFixture(1, 10)
  table.name = 'テーブル'
  const child = makeFixture(2, 5)
  child.name = '花瓶'
  const fence = makeFixture(116, 12)
  fence.name = '柵'
  useEditorStore.setState({
    placedItems: {
      tableA: { id: 'tableA', fixtureId: table.id, x: 0, y: 0, rotation: 0, layer: 'furniture', isSystem: false },
      tableB: { id: 'tableB', fixtureId: table.id, x: 1, y: 0, rotation: 0, layer: 'furniture', isSystem: false },
      vase: { id: 'vase', fixtureId: child.id, x: 0, y: 0, rotation: 0, layer: 'furniture', isSystem: false, supportId: 'tableA' },
      house: { id: 'house', fixtureId: table.id, x: 2, y: 0, rotation: 0, layer: 'furniture', isSystem: true },
    },
    placedEdges: {
      fenceA: { id: 'fenceA', fixtureId: fence.id, x: 0, y: 0, orientation: 'h' },
      fenceB: { id: 'fenceB', fixtureId: fence.id, x: 1, y: 0, orientation: 'v' },
    },
  })
  const fixtures = new Map([
    [table.id, table],
    [child.id, child],
    [fence.id, fence],
  ])
  render(<Tooltip.Provider>
    <TopRail fixtureMap={fixtures} />
    <CostPanelPopover fixtureMap={fixtures} costIndex={null} />
  </Tooltip.Provider>)

  fireEvent.click(screen.getByRole('button', { name: /放置成本/ }))
  fireEvent.keyDown(screen.getByRole('tab', { name: /材料总计/ }), { key: 'ArrowRight' })

  const dialog = screen.getByRole('dialog', { name: '制作清单' })
  expect(dialog.textContent).toContain('3 种')
  const buildSheet = screen.getByRole('tabpanel', { name: /制作清单/ })
  expect(buildSheet.textContent).toContain('テーブル')
  expect(buildSheet.textContent).toContain('花瓶')
  expect(buildSheet.textContent).toContain('柵')
  expect(buildSheet.textContent).toContain('×2')
  expect(buildSheet.textContent).toContain('配方数据未加载')
  expect(buildSheet.textContent).not.toContain('无制作配方')
  expect(screen.getByRole('button', { name: '复制制作清单' })).toBeTruthy()
})

it('keeps the current area selected and explains a rejected shrink', async () => {
  const item: PlacedItem = { id: 'outside', fixtureId: 1, x: 50, y: 0, rotation: 0, layer: 'furniture', isSystem: false }
  useEditorStore.setState({ areaLevel: 3, gridSize: AREA_LEVELS[3].gridSize, placedItems: { outside: item } })
  render(<AreaLevelDropdown />)

  fireEvent.keyDown(screen.getByRole('button', { name: '更改区域大小' }), { key: 'Enter' })
  const smallerArea = await screen.findByRole('menuitemradio', { name: /1 级区域/ })
  fireEvent.click(smallerArea)

  expect(useEditorStore.getState().areaLevel).toBe(3)
  expect(screen.getByRole('button', { name: '更改区域大小' }).textContent).toContain('Lv.3')
  expect(screen.getByRole('alert').textContent).toContain('当前布局超出所选区域范围')
  fireEvent.click(screen.getByRole('button', { name: '关闭区域提示' }))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(useEditorStore.getState().sceneError).toBeNull()
  expect(useEditorStore.getState().areaLevel).toBe(3)
})
