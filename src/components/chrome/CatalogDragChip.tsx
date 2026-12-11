import { useEffect, useState } from 'react'
import { getThumbnailUrl } from '../../data/fixtures'
import { getSpriteEntrySync } from '../../data/spriteManifest'
import { getFixtureColor } from '../../utils/color'
import { subscribeCatalogDrag, type CatalogDragState } from '../../utils/catalogDrag'

export function CatalogDragChip() {
  const [drag, setDrag] = useState<CatalogDragState | null>(null)
  const [imgError, setImgError] = useState(false)

  useEffect(() => {
    return subscribeCatalogDrag((event) => {
      if (event.type === 'end') {
        setDrag(null)
        setImgError(false)
        return
      }
      if (event.type === 'start') {
        setImgError(false)
      }
      setDrag(event.state)
    })
  }, [])

  if (!drag || drag.overStage) return null

  const { fixture, clientX, clientY } = drag
  const localThumb = getSpriteEntrySync(fixture.assetbundleName)?.thumbnails?.[0]
  const src = localThumb
    ? `${import.meta.env.BASE_URL}${localThumb}`
    : getThumbnailUrl(fixture.assetbundleName)

  return (
    <div
      className="workspace-drag-chip"
      aria-hidden="true"
      style={{
        left: clientX,
        top: clientY,
      }}
    >
      <div className="workspace-drag-chip-thumb">
        {!imgError ? (
          <img
            src={src}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
          />
        ) : (
          <span
            className="workspace-drag-chip-fallback"
            style={{
              backgroundColor: getFixtureColor(fixture.mysekaiFixtureMainGenreId, fixture.colorCode),
            }}
          />
        )}
        <span className="workspace-drag-chip-size">
          {fixture.gridSize.width}×{fixture.gridSize.depth}
        </span>
      </div>
      <span className="workspace-drag-chip-name">{fixture.name}</span>
      <span className="workspace-drag-chip-hint">拖至草地 · R 旋转</span>
    </div>
  )
}
