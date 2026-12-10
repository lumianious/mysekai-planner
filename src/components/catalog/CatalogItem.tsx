import { useCallback, useState } from 'react'
import * as Tooltip from '@radix-ui/react-tooltip'
import type { Fixture } from '../../types/editor'
import { getThumbnailUrl } from '../../data/fixtures'
import { getSpriteEntrySync } from '../../data/spriteManifest'
import { getFixtureColor } from '../../utils/color'
import { useEditorStore, setHoveredFixtureId } from '../../stores/editorStore'
import { getFixtureAppearance, useModelLoadState } from '../../spatial/modelAvailability'
import { retryFixtureModel } from '../../spatial/gameModels'
import { getPlacementRuleLabel } from '../../spatial/scene'

interface CatalogItemProps {
  fixture: Fixture
  isActive: boolean
  breadcrumbMainGenreName?: string | null
  onChoose?: () => void
}

export function CatalogItem({
  fixture,
  isActive,
  breadcrumbMainGenreName,
  onChoose,
}: CatalogItemProps) {
  const [imgError, setImgError] = useState(false)
  const setActiveFixture = useEditorStore((state) => state.setActiveFixture)
  const appearance = getFixtureAppearance(fixture.id)
  const placementRules = getPlacementRuleLabel(fixture.id)
  const loadStatus = useModelLoadState(fixture.id)

  const handleClick = useCallback(() => {
    setActiveFixture(fixture.id, fixture)
    onChoose?.()
  }, [fixture, onChoose, setActiveFixture])

  const fallbackColor = getFixtureColor(
    fixture.mysekaiFixtureMainGenreId,
    fixture.colorCode,
  )
  const manifestEntry = getSpriteEntrySync(fixture.assetbundleName)
  const localThumb = manifestEntry?.thumbnails?.[0]
  const thumbnailSrc = localThumb
    ? `${import.meta.env.BASE_URL}${localThumb}`
    : getThumbnailUrl(fixture.assetbundleName)
  const failed = appearance.geometryAvailable && loadStatus === 'error'
  const loading = appearance.geometryAvailable && loadStatus === 'loading'
  const modelStateLabel = failed ? '模型加载失败' : loading ? '模型加载中' : null
  const accessibleLabel = `${fixture.name}，${appearance.label}${modelStateLabel ? `，${modelStateLabel}` : ''}，${placementRules}`

  const retry = () => {
    void retryFixtureModel(fixture.id).catch(() => undefined)
  }

  return (
    <Tooltip.Root>
      <article className={`workspace-catalog-card${isActive ? ' is-active' : ''}`} data-model-availability={appearance.geometryAvailable ? 'game-geometry' : 'schematic'}>
        <Tooltip.Trigger asChild>
          <button
            type="button"
            className="workspace-catalog-card-select"
            onClick={handleClick}
            onMouseEnter={() => setHoveredFixtureId(fixture.id)}
            onMouseLeave={() => setHoveredFixtureId(null)}
            onFocus={() => setHoveredFixtureId(fixture.id)}
            onBlur={() => setHoveredFixtureId(null)}
            aria-label={accessibleLabel}
            aria-pressed={isActive}
          >
            <span className="workspace-catalog-thumbnail">
              {!imgError ? (
                <img
                  src={thumbnailSrc}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                />
              ) : (
                <span className="workspace-catalog-thumbnail-fallback" style={{ backgroundColor: fallbackColor }}>
                  <span>{fixture.name}</span>
                </span>
              )}
              <span className="workspace-catalog-size">
                {fixture.gridSize.width}×{fixture.gridSize.depth}
              </span>
              {breadcrumbMainGenreName && (
                <span className="workspace-catalog-breadcrumb">{breadcrumbMainGenreName}</span>
              )}
            </span>
            <span className="workspace-catalog-name" title={fixture.name}>{fixture.name}</span>
            <span className={`workspace-catalog-status${failed ? ' is-error' : ''}`} role="status">
            {appearance.label}
            </span>
          {modelStateLabel && (
            <span className={`workspace-catalog-model-state${failed ? ' is-error' : ''}`} role="status">
              {modelStateLabel}
            </span>
          )}
            <span className="workspace-catalog-rules-status">{placementRules}</span>
          </button>
        </Tooltip.Trigger>

        {failed && (
          <button
            type="button"
            className="workspace-catalog-retry"
            onClick={retry}
            aria-label={`重试加载${fixture.name}模型`}
          >
            重试
          </button>
        )}

        <Tooltip.Portal>
          <Tooltip.Content className="workspace-catalog-tooltip" sideOffset={6} side="right">
            <strong>{fixture.name}</strong>
            <span>{fixture.gridSize.width}×{fixture.gridSize.depth} 格</span>
            {breadcrumbMainGenreName && <span>分类：{breadcrumbMainGenreName}</span>}
            <span>{appearance.label}</span>
            <span>{placementRules}</span>
            {imgError && <span>缩略图不可用，模型状态单独显示。</span>}
            <Tooltip.Arrow className="fill-white" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </article>
    </Tooltip.Root>
  )
}
