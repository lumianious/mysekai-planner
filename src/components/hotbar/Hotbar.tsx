import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { useEditorStore } from '../../stores/editorStore'
import { getThumbnailUrl } from '../../data/fixtures'
import { getSpriteEntrySync } from '../../data/spriteManifest'
import { getFixtureColor } from '../../utils/color'
import { FloatbarDragHandle } from '../chrome/FloatbarDragHandle'
import type { Fixture } from '../../types/editor'

interface HotbarProps {
  fixtureMap: Map<number, Fixture>
  onDragStart?: () => void
  onDragMove?: (deltaX: number) => void
  onDragEnd?: () => void
}

function HotbarThumbnail({ fixture }: { fixture: Fixture }) {
  const [imgError, setImgError] = useState(false)
  const localThumb = getSpriteEntrySync(fixture.assetbundleName)?.thumbnails?.[0]
  const src = localThumb
    ? `${import.meta.env.BASE_URL}${localThumb}`
    : getThumbnailUrl(fixture.assetbundleName)

  if (imgError) {
    return (
      <span
        className="workspace-hotbar-fallback"
        style={{
          backgroundColor: getFixtureColor(fixture.mysekaiFixtureMainGenreId, fixture.colorCode),
        }}
      >
        {fixture.name}
      </span>
    )
  }

  return <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImgError(true)} />
}

export function Hotbar({ fixtureMap, onDragStart, onDragMove, onDragEnd }: HotbarProps) {
  const [feedback, setFeedback] = useState('')
  const [poppingSlot, setPoppingSlot] = useState<number | null>(null)
  const hotbar = useEditorStore((state) => state.hotbar)
  const activeFixtureId = useEditorStore((state) => state.activeFixtureId)
  const activeFixture = activeFixtureId === null ? null : fixtureMap.get(activeFixtureId) ?? null
  const activateHotbar = useEditorStore((state) => state.activateHotbar)
  const assignHotbar = useEditorStore((state) => state.assignHotbar)
  const setActiveFixture = useEditorStore((state) => state.setActiveFixture)

  const prevIdsRef = useRef<(number | null)[]>(hotbar.map((slot) => slot.fixtureId))

  useEffect(() => {
    const prev = prevIdsRef.current
    const changedIdx = hotbar.findIndex((slot, index) => slot.fixtureId !== null && slot.fixtureId !== prev[index])
    prevIdsRef.current = hotbar.map((slot) => slot.fixtureId)
    if (changedIdx < 0) return
    const changedFixtureId = hotbar[changedIdx]?.fixtureId
    const changedFixture = changedFixtureId != null ? fixtureMap.get(changedFixtureId) : null
    setPoppingSlot(changedIdx)
    if (changedFixture) {
      setFeedback(`已将「${changedFixture.name}」分配到第 ${changedIdx + 1} 格。`)
    }
    const timer = window.setTimeout(() => {
      setPoppingSlot((current) => (current === changedIdx ? null : current))
    }, 340)
    return () => window.clearTimeout(timer)
  }, [hotbar, fixtureMap])

  const chooseSlot = (slotNumber: number, fixtureId: number | null, fixture: Fixture | null) => {
    if (fixtureId !== null) {
      if (!fixture) {
        setFeedback('这格家具资料暂不可用；请从目录重新选择。')
        return
      }
      activateHotbar(slotNumber, fixture)
      setFeedback(`已激活第 ${slotNumber} 格：${fixture.name}`)
    } else if (activeFixtureId !== null && activeFixture) {
      assignHotbar(slotNumber, activeFixtureId)
      setActiveFixture(activeFixtureId, activeFixture)
      setFeedback(`已将「${activeFixture.name}」分配到第 ${slotNumber} 格。`)
    } else {
      setFeedback('请先从家具目录选择家具，再分配到空格。')
    }
  }

  return (
    <div className="workspace-hotbar" data-hotbar>
      <div className="workspace-hotbar-strip" id="workspace-hotbar-slots" role="group" aria-label="快捷栏槽位">
        {onDragMove && onDragEnd && (
          <FloatbarDragHandle
            onDragStart={onDragStart}
            onDragMove={onDragMove}
            onDragEnd={onDragEnd}
          />
        )}
        {hotbar.map((slot, index) => {
          const slotNumber = index + 1
          const fixture = slot.fixtureId === null ? null : fixtureMap.get(slot.fixtureId) ?? null
          const unavailable = fixtureIdIsUnusable(slot.fixtureId, fixture)
          const isActive = slot.fixtureId !== null && slot.fixtureId === activeFixtureId
          const isEmpty = slot.fixtureId === null
          const isPopping = poppingSlot === index
          return (
            <button
              key={slotNumber}
              type="button"
              className={`workspace-hotbar-slot${isEmpty ? ' is-empty' : ''}${isActive ? ' is-active' : ''}${isPopping ? ' is-popping' : ''}`}
              onClick={() => chooseSlot(slotNumber, slot.fixtureId, fixture)}
              disabled={unavailable || (isEmpty && !(activeFixtureId !== null && activeFixture))}
              aria-label={fixture
                ? `第${slotNumber}格：${fixture.name}`
                : unavailable
                  ? `第${slotNumber}格家具资料不可用，请从目录重新选择`
                  : `第${slotNumber}格空槽${activeFixture ? `，分配${activeFixture.name}` : '，请先从目录选择家具'}`}
              aria-pressed={isActive}
              title={fixture
                ? `${slotNumber}: ${fixture.name}`
                : unavailable
                  ? '家具资料不可用，请从目录重新选择'
                  : activeFixture
                    ? `点击分配「${activeFixture.name}」`
                    : `槽位 ${slotNumber}（悬停目录家具按 ${slotNumber} 分配）`}
            >
              {fixture ? <HotbarThumbnail fixture={fixture} /> : <Plus size={14} aria-hidden="true" />}
              <span className="workspace-hotbar-slot-number">{slotNumber}</span>
            </button>
          )
        })}
      </div>
      <span className="workspace-hotbar-live" role="status" aria-live="polite">{feedback}</span>
    </div>
  )
}

function fixtureIdIsUnusable(fixtureId: number | null, fixture: Fixture | null): boolean {
  return fixtureId !== null && fixture === null
}
