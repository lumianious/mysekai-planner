import { useEffect, useSyncExternalStore } from 'react'
import * as Tooltip from '@radix-ui/react-tooltip'
import { BookOpen, X } from 'lucide-react'
import { Hotbar } from '../hotbar/Hotbar'
import { CatalogRail } from '../chrome/CatalogRail'
import { SpatialCanvas } from '../canvas/SpatialCanvas'
import { CostPanelPopover } from '../chrome/CostPanelPopover'
import { TopRail } from '../chrome/TopRail'
import { FloatbarToolPill } from '../chrome/FloatbarToolPill'
import { useFixtureData } from '../../hooks/useFixtureData'
import { useEditorStore } from '../../stores/editorStore'
import { PINNED_FIXTURES } from '../../data/fixtures'
import './workspace.css'

const MOBILE_QUERY = '(max-width: 760px)'
const bundledFixtureMap = new Map(PINNED_FIXTURES.map((fixture) => [fixture.id, fixture]))

function subscribeToViewport(onChange: () => void) {
  const query = window.matchMedia(MOBILE_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

function isMobileViewport() {
  return window.matchMedia(MOBILE_QUERY).matches
}

export function EditorLayout() {
  const { fixtures, mainGenres, subGenres, fixtureMap, costIndex, loading, error } =
    useFixtureData()
  const mobile = useSyncExternalStore(
    subscribeToViewport,
    isMobileViewport,
    () => false,
  )
  const catalogCollapsed = useEditorStore((state) => state.catalogCollapsed)
  const costPanelOpen = useEditorStore((state) => state.costPanelOpen)
  const setCatalogCollapsed = useEditorStore((state) => state.setCatalogCollapsed)
  const setCostPanelOpen = useEditorStore((state) => state.setCostPanelOpen)
  const availableFixtureMap = fixtureMap.size ? fixtureMap : bundledFixtureMap

  useEffect(() => {
    if (mobile) {
      setCatalogCollapsed(true)
      setCostPanelOpen(false)
    }
  }, [mobile, setCatalogCollapsed, setCostPanelOpen])

  const openCatalog = () => {
    setCostPanelOpen(false)
    setCatalogCollapsed(false)
  }

  const onFixtureChoose = () => {
    if (mobile) setCatalogCollapsed(true)
  }

  return (
    <Tooltip.Provider delayDuration={300}>
      <div className="workspace-shell">
        <header className="workspace-header">
          <div className="workspace-brand">
            <span className="workspace-brand-name">MySEKAI 空间规划</span>
            <button
              type="button"
              className="workspace-catalog-toggle"
              onClick={catalogCollapsed ? openCatalog : () => setCatalogCollapsed(true)}
              aria-label={catalogCollapsed ? '打开家具目录' : '关闭家具目录'}
              aria-expanded={!catalogCollapsed}
            >
              {catalogCollapsed ? <BookOpen size={17} /> : <X size={17} />}
              <span>{catalogCollapsed ? '家具目录' : '关闭目录'}</span>
            </button>
          </div>
          <TopRail fixtureMap={availableFixtureMap} />
        </header>

        <main className="workspace-main">
          {!loading && !error && (
            <CatalogRail
              fixtures={fixtures}
              mainGenres={mainGenres}
              subGenres={subGenres}
              fixtureMap={fixtureMap}
              onFixtureChoose={onFixtureChoose}
            />
          )}

          {(loading || error) && !catalogCollapsed && <aside className="workspace-catalog-column">
            <div className="workspace-message" role={error ? 'alert' : 'status'}>
              {error ? <div>目录或材料数据加载失败。当前设计仍可编辑。<button type="button" onClick={() => window.location.reload()}>刷新重试</button></div> : '正在加载家具目录…'}
            </div>
          </aside>}

          <section className="workspace-canvas-slot" data-workspace-canvas-slot>
            <SpatialCanvas
              fixtureMap={availableFixtureMap}
              selectionDetailsHidden={mobile && (!catalogCollapsed || costPanelOpen)}
            />
            {error && catalogCollapsed && <div className="workspace-data-error" role="alert">目录或材料数据加载失败。当前设计仍可编辑。<button onClick={() => window.location.reload()}>刷新重试</button></div>}
          </section>
        </main>

          <footer className="workspace-footer">
            <Hotbar fixtureMap={availableFixtureMap} />
            <FloatbarToolPill />
          </footer>

          <div className="workspace-cost-popover">
            <CostPanelPopover fixtureMap={availableFixtureMap} costIndex={costIndex} />
          </div>
      </div>
    </Tooltip.Provider>
  )
}
