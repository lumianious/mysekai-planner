import { useMemo } from 'react'
import { X } from 'lucide-react'
import { CostPanel } from '../costs/CostPanel'
import { useEditorStore } from '../../stores/editorStore'
import type { Fixture } from '../../types/editor'
import { computeLayoutCost, computeMaterialTotals, type CostIndex } from '../../data/cost'
import { getPutCostLimit } from '../../data/areaLevels'

interface CostPanelPopoverProps {
  fixtureMap: Map<number, Fixture>
  costIndex: CostIndex | null
}

export function CostPanelPopover({ fixtureMap, costIndex }: CostPanelPopoverProps) {
  const open = useEditorStore((state) => state.costPanelOpen)
  const setOpen = useEditorStore((state) => state.setCostPanelOpen)
  const placedItems = useEditorStore((state) => state.placedItems)
  const placedEdges = useEditorStore((state) => state.placedEdges)
  const inventory = useEditorStore((state) => state.inventory)
  const activeFixtureId = useEditorStore((state) => state.activeFixtureId)
  const areaLevel = useEditorStore((state) => state.areaLevel)

  const current = useMemo(() => computeLayoutCost(
    Object.values(placedItems), fixtureMap, Object.values(placedEdges),
  ), [placedItems, placedEdges, fixtureMap])
  const max = getPutCostLimit(areaLevel)
  const remaining = Math.max(0, max - current)
  const activeFixture = activeFixtureId === null ? null : fixtureMap.get(activeFixtureId) ?? null
  const nextCost = activeFixture?.firstPutCost ?? null
  const nextDeficit = nextCost === null ? 0 : Math.max(0, current + nextCost - max)

  const subtitle = useMemo(() => {
    if (!costIndex) return null
    const rows = computeMaterialTotals(
      Object.values(placedItems), fixtureMap, costIndex, inventory, Object.values(placedEdges),
    )
    return { total: rows.length, short: rows.filter((row) => row.remaining > 0).length }
  }, [costIndex, placedItems, placedEdges, fixtureMap, inventory])

  if (!open) return null

  return (
    <section
      id="cost-panel"
      className="workspace-cost-panel"
      role="dialog"
      aria-modal="false"
      aria-labelledby="cost-panel-title"
    >
      <header className="workspace-cost-header">
        <div>
          <h2 id="cost-panel-title">材料与库存</h2>
          {subtitle && subtitle.total > 0 && (
            <p>{subtitle.total} 种材料 · {subtitle.short} 种尚未满足</p>
          )}
        </div>
        <button type="button" onClick={() => setOpen(false)} aria-label="关闭材料需求" title="关闭材料需求">
          <X size={18} />
        </button>
      </header>
      <dl className="workspace-cost-capacity" aria-label="放置容量详情">
        <div><dt>当前使用</dt><dd>{current.toLocaleString()}</dd></div>
        <div><dt>容量上限</dt><dd>{max.toLocaleString()}</dd></div>
        <div><dt>剩余容量</dt><dd>{remaining.toLocaleString()}</dd></div>
        <div className="workspace-cost-active-fixture">
          <dt>当前物品成本</dt>
          <dd>{activeFixture
            ? `${activeFixture.name} · ${nextCost === null ? '未提供' : nextCost.toLocaleString()}`
            : activeFixtureId === null ? '未选择物品' : '物品数据未加载'}</dd>
        </div>
      </dl>
      {nextDeficit > 0 && (
        <p className="workspace-cost-capacity-warning" role="status">
          当前物品需 {nextCost?.toLocaleString()}，容量不足 {nextDeficit.toLocaleString()}。
        </p>
      )}
      <div className="workspace-cost-body">
        <CostPanel fixtureMap={fixtureMap} costIndex={costIndex} />
      </div>
    </section>
  )
}
