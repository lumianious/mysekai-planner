import type { Fixture, FixtureMainGenre, FixtureSubGenre } from '../../types/editor'
import { useEditorStore } from '../../stores/editorStore'
import { CatalogSidebar } from '../catalog/CatalogSidebar'

interface CatalogRailProps {
  fixtures: Fixture[]
  mainGenres: FixtureMainGenre[]
  subGenres: FixtureSubGenre[]
  fixtureMap: Map<number, Fixture>
  onFixtureChoose?: () => void
}

export function CatalogRail({
  fixtures,
  mainGenres,
  subGenres,
  fixtureMap,
  onFixtureChoose,
}: CatalogRailProps) {
  const collapsed = useEditorStore((state) => state.catalogCollapsed)
  const setCollapsed = useEditorStore((state) => state.setCatalogCollapsed)

  if (collapsed) return null

  return (
    <aside className="workspace-catalog-column" aria-label="家具目录">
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
    </aside>
  )
}
