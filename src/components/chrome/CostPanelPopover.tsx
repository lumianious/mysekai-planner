import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { CostPanel, type CostPanelView } from '../costs/CostPanel'
import { useEditorStore } from '../../stores/editorStore'
import type { Fixture } from '../../types/editor'
import { computeBuildSheet, computeLayoutCost, computeMaterialTotals, getHouseRecipe, type CostIndex } from '../../data/cost'
import { getPutCostLimit } from '../../data/areaLevels'
import { getSpriteEntrySync } from '../../data/spriteManifest'

interface CostPanelPopoverProps {
  fixtureMap: Map<number, Fixture>
  costIndex: CostIndex | null
}

export function CostPanelPopover({ fixtureMap, costIndex }: CostPanelPopoverProps) {
  const [view, setView] = useState<CostPanelView>('materials')
  const open = useEditorStore((state) => state.costPanelOpen)
  const setOpen = useEditorStore((state) => state.setCostPanelOpen)
  const placedItems = useEditorStore((state) => state.placedItems)
  const placedEdges = useEditorStore((state) => state.placedEdges)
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

  const sheet = useMemo(() => {
    if (!open) return null
    const items = Object.values(placedItems)
    const edges = Object.values(placedEdges)
    return {
      rows: costIndex && computeMaterialTotals(items, fixtureMap, costIndex, {}, edges),
      houseRecipe: getHouseRecipe(items, fixtureMap, costIndex),
      buildRows: computeBuildSheet(items, fixtureMap, costIndex, edges).map(row => {
        const fixture = fixtureMap.get(row.fixtureId)
        const thumbnail = fixture && getSpriteEntrySync(fixture.assetbundleName)?.thumbnails?.[0]
        return { ...row, thumbnail }
      }),
    }
  }, [open, costIndex, placedItems, placedEdges, fixtureMap])
  if (!sheet) return null
  const title = view === 'materials' ? '材料总计' : '制作清单'
  const count = view === 'materials' ? sheet.rows?.length ?? 0 : sheet.buildRows.length

  return (
    <section
      id="cost-panel"
      className="workspace-cost-panel"
      role="dialog"
      aria-modal="false"
      aria-labelledby="cost-panel-title"
    >
      <header className="workspace-cost-header">
        <div className="workspace-cost-title-group">
          <h2 id="cost-panel-title">{title}</h2>
          {count > 0 && (
            <span className="workspace-cost-count-badge">{count} 种</span>
          )}
        </div>
        <button type="button" onClick={() => setOpen(false)} aria-label={`关闭${title}`} title={`关闭${title}`}>
          <X size={16} />
        </button>
      </header>

      <dl className="workspace-cost-capacity" aria-label="放置容量详情">
        <div><dt>已用</dt><dd>{current.toLocaleString()}</dd></div>
        <div><dt>上限</dt><dd>{max.toLocaleString()}</dd></div>
        <div><dt>剩余</dt><dd>{remaining.toLocaleString()}</dd></div>
        {activeFixtureId !== null && (
          <div className="workspace-cost-active-fixture">
            <dt>当前物品成本</dt>
            <dd>
              {activeFixture
                ? `${activeFixture.name} · ${nextCost === null ? '未提供' : nextCost.toLocaleString()}`
                : '物品数据未加载'}
            </dd>
          </div>
        )}
      </dl>

      {nextDeficit > 0 && (
        <p className="workspace-cost-capacity-warning" role="status">
          当前物品需 {nextCost?.toLocaleString()}，容量不足 {nextDeficit.toLocaleString()}。
        </p>
      )}

      <div className="workspace-cost-body">
        <CostPanel {...sheet} view={view} onViewChange={setView} />
      </div>
    </section>
  )
}
