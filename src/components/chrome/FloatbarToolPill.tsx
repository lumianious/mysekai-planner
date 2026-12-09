import { useSyncExternalStore } from 'react'
import {
  MousePointer2,
  Stamp,
  Paintbrush,
  Eraser,
  Replace,
  Undo2,
  Redo2,
  RotateCw,
  RotateCcw,
} from 'lucide-react'
import * as Tooltip from '@radix-ui/react-tooltip'
import { useEditorStore, undoWithFlash, redoWithFlash } from '../../stores/editorStore'
import { getBrushInteraction, PINNED_FIXTURES } from '../../data/fixtures'
import type { ToolMode } from '../../types/editor'

const pinnedFixtureMap = new Map(PINNED_FIXTURES.map((fixture) => [fixture.id, fixture]))

function subscribeHistory(onChange: () => void) {
  return useEditorStore.temporal.subscribe(() => onChange())
}

function canUndoSnapshot() {
  return useEditorStore.temporal.getState().pastStates.length > 0
}

function canRedoSnapshot() {
  return useEditorStore.temporal.getState().futureStates.length > 0
}

interface ToolbarButtonProps {
  label: string
  shortcut?: string
  hint?: string
  active?: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}

function ToolbarButton({ label, shortcut, hint, active = false, disabled = false, onClick, children }: ToolbarButtonProps) {
  const title = hint ?? (shortcut ? `${label}（${shortcut}）` : label)
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          className={`workspace-tool-button${active ? ' is-active' : ''}`}
          aria-label={hint ? `${label}：${hint}` : label}
          aria-pressed={active}
          title={title}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="workspace-tool-tooltip" sideOffset={7}>
          {title}
          <Tooltip.Arrow className="fill-white" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

function ToolbarDivider() {
  return <span className="workspace-toolbar-divider" aria-hidden="true" />
}

export function FloatbarToolPill() {
  const toolMode = useEditorStore((state) => state.toolMode)
  const setToolMode = useEditorStore((state) => state.setToolMode)
  const overwriteEnabled = useEditorStore((state) => state.overwriteEnabled)
  const toggleOverwrite = useEditorStore((state) => state.toggleOverwrite)
  const selectedItemId = useEditorStore((state) => state.selectedItemId)
  const selectedItem = useEditorStore((state) =>
    state.selectedItemId ? state.placedItems[state.selectedItemId] ?? null : null,
  )
  const activeFixtureId = useEditorStore((state) => state.activeFixtureId)
  const activeFixture = activeFixtureId === null ? null : pinnedFixtureMap.get(activeFixtureId) ?? null
  const rotateItem = useEditorStore((state) => state.rotateItem)
  const rotatePreview = useEditorStore((state) => state.rotatePreview)
  const canUndo = useSyncExternalStore(subscribeHistory, canUndoSnapshot, () => false)
  const canRedo = useSyncExternalStore(subscribeHistory, canRedoSnapshot, () => false)
  const brushInteraction = activeFixture ? getBrushInteraction(activeFixture) : null
  const canStamp = activeFixture !== null && brushInteraction === null
  const canBrush = brushInteraction !== null
  const placing = toolMode === 'stamp' || toolMode === 'brush'
  const canRotate = placing
    ? activeFixture !== null
    : selectedItem !== null && !selectedItem.isSystem

  const rotate = (direction: 'cw' | 'ccw') => {
    if (placing && activeFixture !== null) rotatePreview(direction)
    else if (!placing && selectedItemId !== null && selectedItem && !selectedItem.isSystem) {
      rotateItem(selectedItemId, direction)
    }
  }

  const tools: { mode: ToolMode; label: string; shortcut: string; icon: typeof MousePointer2 }[] = [
    { mode: 'select', label: '选择', shortcut: 'V', icon: MousePointer2 },
    { mode: 'stamp', label: '放置', shortcut: 'B', icon: Stamp },
    { mode: 'brush', label: '画刷', shortcut: 'P', icon: Paintbrush },
    { mode: 'remove', label: '擦除', shortcut: 'X', icon: Eraser },
  ]

  return (
    <div className="workspace-toolbar-scroll" aria-label="编辑工具">
      <div className="workspace-toolbar-content" role="toolbar" aria-label="编辑工具">
        {tools.map(({ mode, label, shortcut, icon: Icon }) => (
          <ToolbarButton
            key={mode}
            label={label}
            shortcut={shortcut}
            active={toolMode === mode}
            disabled={mode === 'stamp' ? !canStamp : mode === 'brush' ? !canBrush : false}
            onClick={() => setToolMode(mode)}
            hint={mode === 'stamp' && !canStamp
              ? activeFixture ? '当前家具使用画刷工具' : '请先从目录选择家具'
              : mode === 'brush' && !canBrush
                ? activeFixture ? '当前家具不能使用画刷' : '请先选择道路或围栏'
                : undefined}
          >
            <Icon size={19} />
          </ToolbarButton>
        ))}
        <ToolbarDivider />
        <ToolbarButton label="覆盖放置" shortcut="O" active={overwriteEnabled} onClick={toggleOverwrite}>
          <Replace size={18} />
        </ToolbarButton>
        <ToolbarDivider />
        <ToolbarButton label="逆时针旋转" shortcut="Shift+R" hint={!canRotate && selectedItem?.isSystem ? '系统物件不可旋转' : undefined} disabled={!canRotate} onClick={() => rotate('ccw')}>
          <RotateCcw size={18} />
        </ToolbarButton>
        <ToolbarButton label="顺时针旋转" shortcut="R" hint={!canRotate && selectedItem?.isSystem ? '系统物件不可旋转' : undefined} disabled={!canRotate} onClick={() => rotate('cw')}>
          <RotateCw size={18} />
        </ToolbarButton>
        <ToolbarDivider />
        <ToolbarButton label="撤销" shortcut="Ctrl+Z" disabled={!canUndo} onClick={() => undoWithFlash()}>
          <Undo2 size={18} />
        </ToolbarButton>
        <ToolbarButton label="重做" shortcut="Ctrl+Shift+Z / Ctrl+Y" disabled={!canRedo} onClick={() => redoWithFlash()}>
          <Redo2 size={18} />
        </ToolbarButton>
      </div>
    </div>
  )
}
