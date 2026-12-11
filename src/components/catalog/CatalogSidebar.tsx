import { useMemo, useState } from 'react'
import { LayoutGrid, X } from 'lucide-react'
import type { Fixture, FixtureMainGenre, FixtureSubGenre } from '../../types/editor'
import { searchFixtures, filterByGenre } from '../../data/fixtures'
import { CatalogSearch } from './CatalogSearch'
import { CatalogGrid } from './CatalogGrid'
import { CategoryFilter } from './CategoryFilter'
import { useEditorStore } from '../../stores/editorStore'

interface CatalogSidebarProps {
  fixtures: Fixture[]
  mainGenres: FixtureMainGenre[]
  subGenres: FixtureSubGenre[]
  fixtureMap: Map<number, Fixture>
  onFixtureChoose?: () => void
  onClose?: () => void
}

export function CatalogSidebar({
  fixtures,
  mainGenres,
  subGenres,
  onFixtureChoose,
  onClose,
}: CatalogSidebarProps) {
  const activeFixtureId = useEditorStore((state) => state.activeFixtureId)
  const activeCategory = useEditorStore((state) => state.activeCategory)
  const activeSubGenreId = useEditorStore((state) => state.activeSubGenreId)
  const searchActiveBeforeQuery = useEditorStore((state) => state.searchActiveBeforeQuery)
  const setActiveCategory = useEditorStore((state) => state.setActiveCategory)
  const setActiveSubGenreId = useEditorStore((state) => state.setActiveSubGenreId)
  const setSearchActiveBeforeQuery = useEditorStore((state) => state.setSearchActiveBeforeQuery)
  const [searchQuery, setSearchQuery] = useState('')
  const [columns, setColumns] = useState<2 | 3>(3)
  const isSearching = searchQuery.length > 0
  const mainId = activeCategory === 'all' ? null : activeCategory

  const visibleFixtures = useMemo(() => {
    if (isSearching) return searchFixtures(fixtures, searchQuery)
    return filterByGenre(fixtures, mainId, activeSubGenreId)
  }, [fixtures, isSearching, searchQuery, mainId, activeSubGenreId])

  const visibleSubGenres = useMemo(() => {
    if (mainId === null) return []
    const present = new Set<number>()
    for (const fixture of fixtures) {
      if (
        fixture.mysekaiFixtureMainGenreId === mainId &&
        fixture.mysekaiFixtureSubGenreId != null
      ) {
        present.add(fixture.mysekaiFixtureSubGenreId)
      }
    }
    return subGenres.filter((subGenre) => present.has(subGenre.id))
  }, [fixtures, mainId, subGenres])

  const showChipStrip = !isSearching && visibleSubGenres.length >= 2
  const onSearchChange = (next: string) => {
    const wasSearching = searchQuery.length > 0
    const willSearch = next.length > 0
    if (!wasSearching && willSearch) {
      setSearchActiveBeforeQuery({ mainId: activeCategory, subId: activeSubGenreId })
    } else if (wasSearching && !willSearch && searchActiveBeforeQuery) {
      setActiveCategory(searchActiveBeforeQuery.mainId)
      setActiveSubGenreId(searchActiveBeforeQuery.subId)
      setSearchActiveBeforeQuery(null)
    }
    setSearchQuery(next)
  }

  return (
    <div className="workspace-catalog-content">
      <div className="workspace-catalog-header">
        <div className="workspace-catalog-title-group">
          <h2 className="workspace-catalog-heading">家具目录</h2>
          <span className="workspace-catalog-count">{visibleFixtures.length} 件</span>
        </div>

        <div className="workspace-catalog-header-actions">
          <button
            type="button"
            className="workspace-catalog-icon-btn"
            onClick={() => setColumns((current) => (current === 3 ? 2 : 3))}
            aria-label={columns === 3 ? '切换为 2 列带名称视图' : '切换为 3 列紧凑视图'}
            title={columns === 3 ? '当前 3 列紧凑视图，点击切换 2 列' : '当前 2 列带名称视图，点击切换 3 列'}
          >
            <LayoutGrid size={14} aria-hidden="true" />
            <span>{columns}列</span>
          </button>

          {onClose && (
            <button
              type="button"
              className="workspace-catalog-close"
              onClick={onClose}
              aria-label="关闭家具目录"
            >
              <X size={17} />
            </button>
          )}
        </div>
      </div>

      <div className="workspace-catalog-search">
        <CatalogSearch value={searchQuery} onChange={onSearchChange} />
      </div>

      {!isSearching && (
        <div className="workspace-category-strip workspace-main-strip-mobile" aria-label="家具分类">
          <CategoryFilter
            items={mainGenres}
            activeId={activeCategory === 'all' ? null : activeCategory}
            onSelect={(id) => setActiveCategory(id === null ? 'all' : id)}
            allLabel="全部"
            allAriaLabel="全部分类"
          />
        </div>
      )}

      {showChipStrip && (
        <div className="workspace-category-strip workspace-subcategory-strip" aria-label="子分类">
          <CategoryFilter
            items={visibleSubGenres}
            activeId={activeSubGenreId}
            onSelect={setActiveSubGenreId}
            allLabel="全部"
            allAriaLabel="该分类下的全部家具"
          />
        </div>
      )}

      <div className="workspace-catalog-results">
        {visibleFixtures.length === 0 ? (
          <div className="workspace-catalog-empty">
            <p>没有找到家具</p>
            <span>请更换搜索词或分类。</span>
          </div>
        ) : (
          <CatalogGrid
            fixtures={visibleFixtures}
            activeFixtureId={activeFixtureId}
            mainGenres={isSearching ? mainGenres : undefined}
            columns={columns}
            onFixtureChoose={onFixtureChoose}
          />
        )}
      </div>
    </div>
  )
}
