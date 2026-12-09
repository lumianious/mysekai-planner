import { useState } from 'react'
import { Grid2X2, Plus } from 'lucide-react'
import { useEditorStore } from '../../stores/editorStore'
import { getThumbnailUrl } from '../../data/fixtures'
import { getSpriteEntrySync } from '../../data/spriteManifest'
import { getFixtureColor } from '../../utils/color'
import type { Fixture } from '../../types/editor'

interface HotbarProps {
  fixtureMap: Map<number, Fixture>
}

function HotbarThumbnail({ fixture }: { fixture: Fixture }) {
  const [imgError, setImgError] = useState(false)
  const localThumb = getSpriteEntrySync(fixture.assetbundleName)?.thumbnails?.[0]
  const src = localThumb
    ? `${import.meta.env.BASE_URL}${localThumb}`
    : getThumbnailUrl(fixture.assetbundleName)

  if (imgError) {
    return (
      <span className="workspace-hotbar-fallback" style={{
        backgroundColor: getFixtureColor(fixture.mysekaiFixtureMainGenreId, fixture.colorCode),
      }}>
        {fixture.name}
      </span>
    )
  }

  return <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImgError(true)} />
}

export function Hotbar({ fixtureMap }: HotbarProps) {
  const [expanded, setExpanded] = useState(false)
  const [feedback, setFeedback] = useState('')
  const hotbar = useEditorStore((state) => state.hotbar)
  const activeFixtureId = useEditorStore((state) => state.activeFixtureId)
  const activeSlot = activeFixtureId === null
    ? -1
    : hotbar.findIndex((slot) => slot.fixtureId === activeFixtureId)
  const activeFixture = activeFixtureId === null ? null : fixtureMap.get(activeFixtureId) ?? null
  const activateHotbar = useEditorStore((state) => state.activateHotbar)
  const assignHotbar = useEditorStore((state) => state.assignHotbar)
  const setActiveFixture = useEditorStore((state) => state.setActiveFixture)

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
      return
    }
    setExpanded(false)
  }

  return (
    <div className="workspace-hotbar" data-hotbar>
      <button
        type="button"
        className="workspace-hotbar-toggle"
        aria-expanded={expanded}
        aria-controls="workspace-hotbar-slots"
        onClick={() => setExpanded((current) => !current)}
        aria-label={activeSlot >= 0 ? `快捷栏第${activeSlot + 1}格：${activeFixture?.name ?? '家具'}，点击展开` : '展开快捷栏'}
        title={activeFixture ? `当前家具：${activeFixture.name}` : '快捷栏'}
      >
        <Grid2X2 size={17} />
        <span className="workspace-hotbar-active">{activeSlot >= 0 ? `${activeSlot + 1}` : ''}</span>
      </button>
      {activeFixture && (
        <span className="workspace-hotbar-current" title={activeFixture.name}>
          {activeFixture.name}
        </span>
      )}

      {expanded && (
        <div className="workspace-hotbar-strip" id="workspace-hotbar-slots" role="group" aria-label="快捷栏槽位">
          {hotbar.map((slot, index) => {
            const slotNumber = index + 1
            const fixture = slot.fixtureId === null ? null : fixtureMap.get(slot.fixtureId) ?? null
            const unavailable = fixtureIdIsUnusable(slot.fixtureId, fixture)
            const isActive = slot.fixtureId !== null && slot.fixtureId === activeFixtureId
            return (
              <button
                key={slotNumber}
                type="button"
                className={`workspace-hotbar-slot${isActive ? ' is-active' : ''}`}
                onClick={() => chooseSlot(slotNumber, slot.fixtureId, fixture)}
                disabled={unavailable || (slot.fixtureId === null && !(activeFixtureId !== null && activeFixture))}
                aria-label={fixture ? `第${slotNumber}格：${fixture.name}` : unavailable ? `第${slotNumber}格家具资料不可用，请从目录重新选择` : `第${slotNumber}格空槽${activeFixture ? `，分配${activeFixture.name}` : '，请先从目录选择家具'}`}
                aria-pressed={isActive}
                title={fixture?.name ?? (unavailable ? '家具资料不可用，请从目录重新选择' : activeFixture ? `点击分配${activeFixture.name}` : '请先从目录选择家具后再分配')}
              >
                {fixture ? <HotbarThumbnail fixture={fixture} /> : <Plus size={15} aria-hidden="true" />}
                <span className="workspace-hotbar-slot-number">{slotNumber}</span>
              </button>
            )
          })}
        </div>
      )}
      <span className="workspace-hotbar-live" role="status" aria-live="polite">{feedback}</span>
      {expanded && <span className="workspace-hotbar-feedback">{activeFixture ? `点击空格可分配${activeFixture.name}。` : '空格已禁用；请先从目录选择家具。'}</span>}
    </div>
  )
}

function fixtureIdIsUnusable(fixtureId: number | null, fixture: Fixture | null): boolean {
  return fixtureId !== null && fixture === null
}
