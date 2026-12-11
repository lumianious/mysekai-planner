import { useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { ChevronDown } from 'lucide-react'
import { useEditorStore } from '../../stores/editorStore'
import { AREA_LEVELS } from '../../data/areaLevels'
import type { AreaLevel } from '../../types/editor'

export function AreaLevelDropdown() {
  const [notice, setNotice] = useState<string | null>(null)
  const areaLevel = useEditorStore((state) => state.areaLevel)
  const gridSize = useEditorStore((state) => state.gridSize)
  const setAreaLevel = useEditorStore((state) => state.setAreaLevel)

  const chooseLevel = (level: AreaLevel) => {
    setNotice(null)
    setAreaLevel(level)
    if (useEditorStore.getState().areaLevel !== level) {
      const error = useEditorStore.getState().sceneError ?? ''
      const capacity = error.match(/Placement capacity exceeded \(([^)]+)\)/i)
      setNotice(capacity
        ? `区域未更改：当前放置成本为 ${capacity[1]}，超过该区域上限。`
        : '区域未更改：当前布局超出所选区域范围。')
    }
  }

  return (
    <div className="workspace-area-control">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="workspace-area-trigger" aria-label="更改区域大小">
            <span className="workspace-area-level">Lv.{areaLevel}</span>
            <span className="workspace-area-size">{gridSize.width}×{gridSize.depth}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="workspace-area-menu" sideOffset={6} align="end" aria-label="选择区域等级">
            <DropdownMenu.RadioGroup value={String(areaLevel)} onValueChange={(value) => chooseLevel(Number(value) as AreaLevel)}>
              {(Object.entries(AREA_LEVELS) as [string, (typeof AREA_LEVELS)[AreaLevel]][]).map(([key, config]) => {
                const level = Number(key) as AreaLevel
                const active = areaLevel === level
                return (
                  <DropdownMenu.RadioItem
                    key={level}
                    value={String(level)}
                    className={`workspace-area-menu-item${active ? ' is-active' : ''}`}
                  >
                    <span>{level} 级区域</span>
                    <span>{config.gridSize.width}×{config.gridSize.depth}</span>
                  </DropdownMenu.RadioItem>
                )
              })}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {notice && (
        <div className="workspace-area-feedback" role="alert">
          <span>{notice}</span>
          <button type="button" aria-label="关闭区域提示" onClick={() => { setNotice(null); useEditorStore.setState({ sceneError: null }) }}>×</button>
        </div>
      )}
    </div>
  )
}
