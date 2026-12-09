import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import type { Fixture, FixtureMainGenre, FixtureSubGenre } from '../../types/editor'
import { searchFixtures, filterByGenre } from '../../data/fixtures'
import { CatalogSearch } from './CatalogSearch'
import { CatalogGrid } from './CatalogGrid'
import { CategoryFilter } from './CategoryFilter'
import { useEditorStore } from '../../stores/editorStore'
import { getFixtureAppearance } from '../../spatial/modelAvailability'
import { getSpatialAssetCoverage } from '../../spatial/assetManifest'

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
  const [geometryOnly, setGeometryOnly] = useState(false)
  const isSearching = searchQuery.length > 0
  const mainId = activeCategory === 'all' ? null : activeCategory

  const genreFixtures = useMemo(() => {
    if (isSearching) return searchFixtures(fixtures, searchQuery)
    return filterByGenre(fixtures, mainId, activeSubGenreId)
  }, [fixtures, isSearching, searchQuery, mainId, activeSubGenreId])

  const visibleFixtures = useMemo(() => {
    if (!geometryOnly) return genreFixtures
    return genreFixtures.filter((fixture) => getFixtureAppearance(fixture.id).geometryAvailable)
  }, [genreFixtures, geometryOnly])
  const assetCoverage = getSpatialAssetCoverage()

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
        <h2 className="workspace-catalog-heading">家具目录</h2>
        <span className="workspace-catalog-count">{visibleFixtures.length} 件</span>
        {onClose && (
          <button
            type="button"
            className="workspace-catalog-close"
            onClick={onClose}
            aria-label="关闭家具目录"
          >
            <X size={18} />
          </button>
        )}
      </div>

      <div className="workspace-catalog-search">
        <CatalogSearch value={searchQuery} onChange={onSearchChange} />
      </div>

      {!isSearching && (
        <div className="workspace-category-strip" aria-label="家具分类">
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

      <div className="workspace-availability-filter">
        <button
          type="button"
          aria-pressed={geometryOnly}
          onClick={() => setGeometryOnly((current) => !current)}
          title="只显示具有游戏模型几何的家具；外观仍可能未经核验"
        >
          <span className={`workspace-filter-check${geometryOnly ? ' is-on' : ''}`} aria-hidden="true" />
          仅显示可用游戏模型
        </button>
        <small>可用模型 {assetCoverage.runtimeGeometry}/{assetCoverage.total} 件 · 来源已捕获 {assetCoverage.capturedSources} 件</small>
      </div>

      <div className="workspace-catalog-results">
        {visibleFixtures.length === 0 ? (
          <div className="workspace-catalog-empty">
            <p>{geometryOnly && genreFixtures.length > 0 ? '当前分类没有可用游戏模型' : '没有找到家具'}</p>
            <span>{geometryOnly ? '请关闭模型筛选，或更换搜索词和分类。' : '请更换搜索词或分类。'}</span>
          </div>
        ) : (
          <CatalogGrid
            fixtures={visibleFixtures}
            activeFixtureId={activeFixtureId}
            mainGenres={isSearching ? mainGenres : undefined}
            onFixtureChoose={onFixtureChoose}
          />
        )}
      </div>
    </div>
  )
}
