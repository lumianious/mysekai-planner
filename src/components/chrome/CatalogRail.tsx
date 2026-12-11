import { useMemo, useRef, useState } from 'react'
import { GripHorizontal, Menu } from 'lucide-react'
import type { Fixture, FixtureMainGenre, FixtureSubGenre } from '../../types/editor'
import { useEditorStore } from '../../stores/editorStore'
import { CatalogSidebar } from '../catalog/CatalogSidebar'
import { getCategoryDisplayName } from '../catalog/genreLabels'
import { getGenreIcon } from './genreIcons'

interface CatalogRailProps {
  fixtures: Fixture[]
  mainGenres: FixtureMainGenre[]
  subGenres: FixtureSubGenre[]
  fixtureMap: Map<number, Fixture>
  top?: number
  onDragStart?: () => void
  onDragMove?: (deltaY: number) => void
  onDragEnd?: () => void
  onFixtureChoose?: () => void
}

export function CatalogRail({
  fixtures,
  mainGenres,
  subGenres,
  fixtureMap,
  top,
  onDragStart,
  onDragMove,
  onDragEnd,
  onFixtureChoose,
}: CatalogRailProps) {
  const collapsed = useEditorStore((state) => state.catalogCollapsed)
  const setCollapsed = useEditorStore((state) => state.setCatalogCollapsed)
  const activeCategory = useEditorStore((state) => state.activeCategory)
  const setActiveCategory = useEditorStore((state) => state.setActiveCategory)

  const [dragging, setDragging] = useState(false)
  const startYRef = useRef(0)

  const railEntries = useMemo(() => {
    const presentMainGenreIds = new Set(fixtures.map((f) => f.mysekaiFixtureMainGenreId))
    const visibleGenres = mainGenres.filter((genre) => presentMainGenreIds.has(genre.id))
    return [
      { id: 'all' as const, label: '全部', bundle: 'icon_all', ariaLabel: '全部分类' },
      ...visibleGenres.map((genre) => {
        const label = getCategoryDisplayName(genre.name)
        return {
          id: genre.id,
          label,
          bundle: genre.assetbundleName,
          ariaLabel: label,
        }
      }),
    ]
  }, [fixtures, mainGenres])

  const handleGripPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!onDragMove) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    startYRef.current = e.clientY
    setDragging(true)
    onDragStart?.()
  }

  const handleGripPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragging || !onDragMove) return
    onDragMove(e.clientY - startYRef.current)
  }

  const handleGripPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragging) return
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // 已释放，忽略
    }
    setDragging(false)
    onDragEnd?.()
  }

  return (
    <aside
      className="workspace-catalog-floating"
      data-catalog-floating
      aria-label="家具目录"
      style={top !== undefined ? { top } : undefined}
    >
      <div className="workspace-genre-rail">
        {onDragMove && (
          <button
            type="button"
            className="workspace-catalog-drag-handle"
            data-dragging={dragging ? 'true' : undefined}
            aria-label="上下拖动家具目录"
            title="上下拖动目录位置"
            onPointerDown={handleGripPointerDown}
            onPointerMove={handleGripPointerMove}
            onPointerUp={handleGripPointerUp}
            onPointerCancel={handleGripPointerUp}
          >
            <GripHorizontal size={15} aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          className="workspace-genre-rail-toggle"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? '打开家具目录' : '关闭家具目录'}
          aria-expanded={!collapsed}
          title={collapsed ? '展开家具目录' : '收起家具目录'}
        >
          <Menu size={19} />
        </button>

        <span className="workspace-genre-rail-divider" aria-hidden="true" />

        <div className="workspace-genre-rail-list" role="group" aria-label="主分类导航">
          {railEntries.map((entry) => {
            const Icon = getGenreIcon(entry.bundle)
            const active = activeCategory === entry.id
            return (
              <button
                key={String(entry.id)}
                type="button"
                className={`workspace-genre-rail-btn${active ? ' is-active' : ''}`}
                onClick={() => {
                  setActiveCategory(entry.id)
                  if (collapsed) setCollapsed(false)
                }}
                aria-pressed={active}
                aria-label={entry.ariaLabel}
                title={entry.label}
              >
                {active && <span className="workspace-genre-rail-btn-indicator" aria-hidden="true" />}
                <span className="workspace-genre-rail-btn-icon" aria-hidden="true">
                  <Icon size={18} strokeWidth={active ? 2.4 : 2} />
                </span>
                <span className="workspace-genre-rail-btn-label">{entry.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {!collapsed && (
        <div className="workspace-catalog-panel">
          <CatalogSidebar
            fixtures={fixtures}
            mainGenres={mainGenres}
            subGenres={subGenres}
            fixtureMap={fixtureMap}
            onFixtureChoose={onFixtureChoose}
            onClose={() => setCollapsed(true)}
          />
        </div>
      )}
    </aside>
  )
}
