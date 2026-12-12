import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import * as Tooltip from '@radix-ui/react-tooltip'
import { BookOpen, X } from 'lucide-react'
import { Hotbar } from '../hotbar/Hotbar'
import { CatalogRail } from '../chrome/CatalogRail'
import { SpatialCanvas } from '../canvas/SpatialCanvas'
import { CostPanelPopover } from '../chrome/CostPanelPopover'
import { TopRail } from '../chrome/TopRail'
import { FloatbarToolPill } from '../chrome/FloatbarToolPill'
import { CatalogDragChip } from '../chrome/CatalogDragChip'
import { useFixtureData } from '../../hooks/useFixtureData'
import { useEditorStore } from '../../stores/editorStore'
import { PINNED_FIXTURES } from '../../data/fixtures'
import { clampBottomDockCenterX, clampCatalogTop, isMeasured, type Rect } from '../../utils/chromeBounds'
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

function readRect(selector: string): Rect | null {
  const el = document.querySelector(selector)
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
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
  const catalogTop = useEditorStore((state) => state.catalogTop)
  const floatbarX = useEditorStore((state) => state.floatbarX)
  const setCatalogCollapsed = useEditorStore((state) => state.setCatalogCollapsed)
  const setCostPanelOpen = useEditorStore((state) => state.setCostPanelOpen)
  const setCatalogTop = useEditorStore((state) => state.setCatalogTop)
  const setFloatbarX = useEditorStore((state) => state.setFloatbarX)
  const availableFixtureMap = fixtureMap.size ? fixtureMap : bundledFixtureMap

  const [dragCatalogTop, setDragCatalogTop] = useState<number | null>(null)
  const [dragDockCenterX, setDragDockCenterX] = useState<number | null>(null)
  const [clampedPos, setClampedPos] = useState<{ catalogTop: number; dockCenterX: number | null }>({
    catalogTop,
    dockCenterX: null,
  })

  const dragStartTopRef = useRef(catalogTop)
  const dragStartCenterXRef = useRef(0)

  const computeClampedPositions = useCallback((desiredTop: number, desiredCenterX: number | null) => {
    const vw = window.innerWidth
    const vh = window.innerHeight
    const catalogRect = readRect('[data-catalog-floating]')
    const bottomDockRect = readRect('[data-bottom-dock]')
    const topRailRect = readRect('[data-top-rail]')
    const viewDockRect = readRect('[data-view-dock]')

    const nextTop = clampCatalogTop({
      desiredTop,
      catalogLeft: isMeasured(catalogRect) ? catalogRect.left : 16,
      catalogWidth: isMeasured(catalogRect) ? catalogRect.width : (catalogCollapsed ? 54 : 318),
      catalogHeight: isMeasured(catalogRect) ? catalogRect.height : Math.min(540, Math.max(240, vh - 156)),
      viewportHeight: vh,
      topRailRect,
      bottomDockRect,
    })

    const nextCenterX = desiredCenterX === null
      ? null
      : isMeasured(bottomDockRect)
        ? clampBottomDockCenterX({
            desiredCenterX,
            dockWidth: bottomDockRect.width,
            dockTop: bottomDockRect.top,
            dockBottom: bottomDockRect.bottom,
            viewportWidth: vw,
            catalogRect,
            viewDockRect,
          })
        : null

    return { catalogTop: nextTop, dockCenterX: nextCenterX }
  }, [catalogCollapsed])

  useLayoutEffect(() => {
    if (mobile) return
    const sync = () => {
      const desiredTop = dragCatalogTop ?? catalogTop
      const desiredCenterX = dragDockCenterX ?? (floatbarX * window.innerWidth)
      const next = computeClampedPositions(desiredTop, desiredCenterX)
      setClampedPos((prev) => {
        const nextCatalogTop = dragDockCenterX !== null ? prev.catalogTop : next.catalogTop
        const nextDockCenterX = dragCatalogTop !== null ? prev.dockCenterX : next.dockCenterX
        return prev.catalogTop === nextCatalogTop && prev.dockCenterX === nextDockCenterX
          ? prev
          : { catalogTop: nextCatalogTop, dockCenterX: nextDockCenterX }
      })
    }

    sync()
    // The orbit controls change the dock width without resizing the window.
    const viewDock = document.querySelector('[data-view-dock]')
    const observer = viewDock ? new ResizeObserver(sync) : null
    if (viewDock) observer?.observe(viewDock)
    window.addEventListener('resize', sync)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', sync)
    }
  }, [mobile, catalogTop, floatbarX, dragCatalogTop, dragDockCenterX, catalogCollapsed, computeClampedPositions])

  const handleCatalogDragStart = useCallback(() => {
    dragStartTopRef.current = dragCatalogTop ?? clampedPos.catalogTop
  }, [dragCatalogTop, clampedPos.catalogTop])

  const handleCatalogDragMove = useCallback((deltaY: number) => {
    const next = computeClampedPositions(dragStartTopRef.current + deltaY, null)
    setDragCatalogTop(next.catalogTop)
  }, [computeClampedPositions])

  const handleCatalogDragEnd = useCallback(() => {
    if (dragCatalogTop !== null) {
      setCatalogTop(dragCatalogTop)
      setDragCatalogTop(null)
    }
  }, [dragCatalogTop, setCatalogTop])

  const handleDockDragStart = useCallback(() => {
    const dockRect = readRect('[data-bottom-dock]')
    dragStartCenterXRef.current =
      dragDockCenterX ??
      clampedPos.dockCenterX ??
      (isMeasured(dockRect) ? dockRect.left + dockRect.width / 2 : floatbarX * window.innerWidth)
  }, [dragDockCenterX, clampedPos.dockCenterX, floatbarX])

  const handleDockDragMove = useCallback((deltaX: number) => {
    const desiredCenterX = dragStartCenterXRef.current + deltaX
    const next = computeClampedPositions(dragCatalogTop ?? catalogTop, desiredCenterX)
    if (next.dockCenterX !== null) setDragDockCenterX(next.dockCenterX)
  }, [computeClampedPositions, dragCatalogTop, catalogTop])

  const handleDockDragEnd = useCallback(() => {
    if (dragDockCenterX !== null && window.innerWidth > 0) {
      setFloatbarX(dragDockCenterX / window.innerWidth)
      setDragDockCenterX(null)
    }
  }, [dragDockCenterX, setFloatbarX])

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

  const effectiveCatalogTop = mobile ? undefined : (dragCatalogTop ?? clampedPos.catalogTop)
  const effectiveDockLeft = mobile ? undefined : (dragDockCenterX ?? clampedPos.dockCenterX ?? undefined)

  return (
    <Tooltip.Provider delayDuration={300}>
      <div className="workspace-shell">
        <section className="workspace-canvas-slot" data-workspace-canvas-slot>
          <SpatialCanvas
            fixtureMap={availableFixtureMap}
            selectionDetailsHidden={mobile && (!catalogCollapsed || costPanelOpen)}
          />
          {error && catalogCollapsed && (
            <div className="workspace-data-error" role="alert">
              <span>目录或材料数据加载失败。当前设计仍可编辑。</span>
              <button type="button" onClick={() => window.location.reload()}>刷新重试</button>
            </div>
          )}
        </section>

        <div className="workspace-top-left-mobile">
          <button
            type="button"
            className="workspace-catalog-toggle"
            onClick={catalogCollapsed ? openCatalog : () => setCatalogCollapsed(true)}
            aria-label={catalogCollapsed ? '打开家具目录' : '关闭家具目录'}
            aria-expanded={!catalogCollapsed}
          >
            {catalogCollapsed ? <BookOpen size={17} /> : <X size={17} />}
            <span>{catalogCollapsed ? '家具目录' : '关闭'}</span>
          </button>
        </div>

        <header className="workspace-top-right-slot" data-top-rail>
          <TopRail fixtureMap={availableFixtureMap} />
        </header>

        {!loading && !error && (
          <CatalogRail
            fixtures={fixtures}
            mainGenres={mainGenres}
            subGenres={subGenres}
            fixtureMap={fixtureMap}
            top={effectiveCatalogTop}
            onDragStart={handleCatalogDragStart}
            onDragMove={handleCatalogDragMove}
            onDragEnd={handleCatalogDragEnd}
            onFixtureChoose={onFixtureChoose}
          />
        )}

        {(loading || error) && !catalogCollapsed && (
          <aside
            className="workspace-catalog-floating"
            data-catalog-floating
            aria-label="家具目录"
            style={effectiveCatalogTop !== undefined ? { top: effectiveCatalogTop } : undefined}
          >
            <div className="workspace-catalog-panel workspace-catalog-status-card">
              <div className="workspace-message" role={error ? 'alert' : 'status'}>
                {error ? (
                  <div>
                    <p>目录或材料数据加载失败。当前设计仍可编辑。</p>
                    <button type="button" onClick={() => window.location.reload()}>刷新重试</button>
                  </div>
                ) : (
                  '正在加载家具目录…'
                )}
              </div>
            </div>
          </aside>
        )}

        <div
          className="workspace-bottom-dock"
          data-bottom-dock
          style={effectiveDockLeft !== undefined ? { left: effectiveDockLeft } : undefined}
        >
          <FloatbarToolPill />
          <Hotbar
            fixtureMap={availableFixtureMap}
            onDragStart={handleDockDragStart}
            onDragMove={handleDockDragMove}
            onDragEnd={handleDockDragEnd}
          />
        </div>

        <div className="workspace-cost-popover">
          <CostPanelPopover fixtureMap={availableFixtureMap} costIndex={costIndex} />
        </div>

        <CatalogDragChip />
      </div>
    </Tooltip.Provider>
  )
}
