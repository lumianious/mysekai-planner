import { useMemo, useState } from 'react'
import { useEditorStore } from '../../stores/editorStore'
import { computeLayoutCost } from '../../data/cost'
import { getPutCostLimit } from '../../data/areaLevels'
import { CostPill } from './CostPill'
import { AutosavePill } from './AutosavePill'
import { AreaLevelDropdown } from './AreaLevelDropdown'
import { ImportButton } from '../toolbar/ImportButton'
import { ExportButton } from '../toolbar/ExportButton'
import { ResetButton } from '../toolbar/ResetButton'
import type { Fixture } from '../../types/editor'

interface TopRailProps {
  fixtureMap: Map<number, Fixture>
}

export function TopRail({ fixtureMap }: TopRailProps) {
  const [fileMenuOpen, setFileMenuOpen] = useState(false)
  const placedItems = useEditorStore((state) => state.placedItems)
  const placedEdges = useEditorStore((state) => state.placedEdges)
  const activeFixtureId = useEditorStore((state) => state.activeFixtureId)
  const areaLevel = useEditorStore((state) => state.areaLevel)
  const nextCost = activeFixtureId === null ? null : fixtureMap.get(activeFixtureId)?.firstPutCost ?? null
  const costSummary = useMemo(() => ({
    current: computeLayoutCost(Object.values(placedItems), fixtureMap, Object.values(placedEdges)),
    max: getPutCostLimit(areaLevel),
  }), [placedItems, placedEdges, fixtureMap, areaLevel])

  return (
    <div className="workspace-toprail">
      <CostPill current={costSummary.current} max={costSummary.max} nextCost={nextCost} />
      <AutosavePill />
      <AreaLevelDropdown />
      <div className="workspace-io-actions" data-open={fileMenuOpen}>
        <button
          type="button"
          className="workspace-io-toggle"
          aria-expanded={fileMenuOpen}
          onClick={() => setFileMenuOpen((open) => !open)}
        >
          更多
        </button>
        <div className="workspace-io-menu" role="group" aria-label="设计文件操作">
          <ImportButton />
          <ExportButton />
          <ResetButton />
        </div>
      </div>
    </div>
  )
}
