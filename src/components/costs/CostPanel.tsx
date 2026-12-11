// ======== 成本面板（精简材料总计网格） ========
// INPUT:  placedItems (store), placedEdges (store), fixtureMap (props), costIndex (props)
// OUTPUT: 4 列紧凑材料图标网格，底部直接显示总需求数量
// POS:    src/components/costs/CostPanel.tsx — 成本明细 body

import { useMemo } from 'react'
import * as Tooltip from '@radix-ui/react-tooltip'
import { useEditorStore } from '../../stores/editorStore'
import { computeMaterialTotals, type CostIndex } from '../../data/cost'
import type { Fixture } from '../../types/editor'

interface CostPanelProps {
  fixtureMap: Map<number, Fixture>
  costIndex: CostIndex | null
}

const MATERIAL_TYPE_LABEL: Record<string, string> = {
  wood: '木材',
  iron: '金属',
  stone: '石材',
  wool: '毛线',
  plant: '植物',
  tone: '音色',
  jewel: '宝石',
}

function MaterialIcon({ assetbundleName }: { assetbundleName: string }) {
  const url = `https://storage.sekai.best/sekai-jp-assets/mysekai/thumbnail/material/${assetbundleName}.webp`
  return (
    <img
      src={url}
      alt=""
      referrerPolicy="no-referrer"
      className="workspace-cost-tile-icon"
    />
  )
}

export function CostPanel({ fixtureMap, costIndex }: CostPanelProps) {
  const placedItems = useEditorStore((s) => s.placedItems)
  const placedEdges = useEditorStore((s) => s.placedEdges)

  const rows = useMemo(() => {
    if (!costIndex) return []
    return computeMaterialTotals(
      Object.values(placedItems),
      fixtureMap,
      costIndex,
      {},
      Object.values(placedEdges),
    )
  }, [costIndex, placedItems, placedEdges, fixtureMap])

  if (!costIndex || rows.length === 0) {
    return (
      <p className="workspace-cost-empty">
        {!costIndex ? '材料数据尚未加载。设计仍可继续编辑。' : '当前设计暂无材料需求。'}
      </p>
    )
  }

  return (
    <div className="workspace-cost-grid" role="list" aria-label="所需材料总计">
      {rows.map((row) => {
        const typeLabel = MATERIAL_TYPE_LABEL[row.material.mysekaiMaterialType as string]
        return (
          <Tooltip.Root key={row.material.id}>
            <Tooltip.Trigger asChild>
              <div
                className="workspace-cost-tile"
                role="listitem"
                tabIndex={0}
                aria-label={`${row.material.name}：需要 ${row.needed.toLocaleString()}`}
                title={`${row.material.name}${typeLabel ? `（${typeLabel}）` : ''} · 共需 ${row.needed.toLocaleString()}`}
              >
                <div className="workspace-cost-tile-thumb">
                  <MaterialIcon assetbundleName={row.material.iconAssetbundleName} />
                </div>
                <span className="workspace-cost-tile-count">{row.needed.toLocaleString()}</span>
              </div>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content className="workspace-catalog-tooltip" sideOffset={6} side="left">
                <strong>{row.material.name}</strong>
                {typeLabel && <span>类别：{typeLabel}</span>}
                <span>共需 {row.needed.toLocaleString()}</span>
                <Tooltip.Arrow className="fill-white" />
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
        )
      })}
    </div>
  )
}
