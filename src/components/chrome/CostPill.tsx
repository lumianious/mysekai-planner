import { ChevronDown } from 'lucide-react'
import { useEditorStore } from '../../stores/editorStore'

interface CostPillProps {
  current: number
  max: number
  nextCost?: number | null
}

export function CostPill({ current, max, nextCost = null }: CostPillProps) {
  const costPanelOpen = useEditorStore((state) => state.costPanelOpen)
  const toggleCostPanel = useEditorStore((state) => state.toggleCostPanel)
  const setCatalogCollapsed = useEditorStore((state) => state.setCatalogCollapsed)

  const toggle = () => {
    if (!costPanelOpen) setCatalogCollapsed(true)
    toggleCostPanel()
  }
  const remaining = Math.max(0, max - current)
  const nextWouldExceed = nextCost !== null && current + nextCost > max
  const deficit = nextCost === null ? 0 : Math.max(0, current + nextCost - max)
  const ratio = max > 0 ? Math.min(100, Math.round((current / max) * 100)) : 0
  const remainingText = nextWouldExceed
    ? `当前项需 ${nextCost}，容量不足 ${deficit}`
    : nextCost === null
      ? `可用 ${remaining}`
      : `当前项需 ${nextCost} · 可用 ${remaining}`

  return (
    <button
      type="button"
      className={`workspace-cost-trigger${current > max || nextWouldExceed ? ' is-capacity-warning' : ''}`}
      onClick={toggle}
      aria-expanded={costPanelOpen}
      aria-controls="cost-panel"
      aria-label={`放置成本 ${current.toLocaleString()}，上限 ${max.toLocaleString()}。${remainingText}。点击查看材料总计与制作清单`}
      title={`放置成本使用 firstPutCost 数据。${remainingText}。点击查看材料总计与制作清单。`}
    >
      <span className="workspace-cost-dot" aria-hidden="true" />
      <span className="workspace-cost-trigger-label">放置</span>
      <span className="workspace-cost-mobile-prefix" aria-hidden="true">已用</span>
      <span className="workspace-cost-current">{current.toLocaleString()}</span>
      <span className="workspace-cost-trigger-limit">/ {max.toLocaleString()}</span>
      <span className="workspace-cost-bar" aria-hidden="true">
        <span className="workspace-cost-bar-fill" style={{ width: `${ratio}%` }} />
      </span>
      <span className={`workspace-cost-next${nextWouldExceed ? ' is-capacity-warning' : ''}`} aria-hidden="true">
        {nextWouldExceed ? `不足 ${deficit}` : nextCost === null ? `余 ${remaining}` : `+${nextCost}`}
      </span>
      <ChevronDown size={14} aria-hidden="true" />
    </button>
  )
}
