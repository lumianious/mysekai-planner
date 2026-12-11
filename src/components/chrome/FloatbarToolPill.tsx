import { useSyncExternalStore } from 'react'
import {
  MousePointer2,
  Eraser,
  Replace,
  Undo2,
  Redo2,
  RotateCw,
  RotateCcw,
} from 'lucide-react'
import * as Tooltip from '@radix-ui/react-tooltip'
import { useEditorStore, undoWithFlash, redoWithFlash } from '../../stores/editorStore'
import { PINNED_FIXTURES } from '../../data/fixtures'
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
  danger?: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}

function ToolbarButton({ label, shortcut, hint, active = false, danger = false, disabled = false, onClick, children }: ToolbarButtonProps) {
  const title = hint ?? (shortcut ? `${label}（${shortcut}）` : label)
  const activeClass = active ? (danger ? ' is-active-danger' : ' is-active') : ''
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          className={`workspace-tool-button${activeClass}`}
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
        <Tooltip.Content className="workspace-tool-tooltip" sideOffset={8}>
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
  const placing = toolMode === 'stamp' || toolMode === 'brush'
  const canRotate = placing
    ? activeFixture !== null
    : selectedItem !== null

  const rotate = (direction: 'cw' | 'ccw') => {
    if (placing && activeFixture !== null) rotatePreview(direction)
    else if (!placing && selectedItemId !== null && selectedItem) {
      rotateItem(selectedItemId, direction)
    }
  }

  const tools: { mode: ToolMode; label: string; shortcut: string; icon: typeof MousePointer2 }[] = [
    { mode: 'select', label: '选择', shortcut: 'V', icon: MousePointer2 },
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
            danger={mode === 'remove'}
            onClick={() => setToolMode(mode)}
          >
            <Icon size={17} />
          </ToolbarButton>
        ))}
        <ToolbarDivider />
        <ToolbarButton label="覆盖放置" shortcut="O" active={overwriteEnabled} onClick={toggleOverwrite}>
          <Replace size={17} />
        </ToolbarButton>
        <ToolbarDivider />
        <ToolbarButton label="逆时针旋转" shortcut="Shift+R" disabled={!canRotate} onClick={() => rotate('ccw')}>
          <RotateCcw size={17} />
        </ToolbarButton>
        <ToolbarButton label="顺时针旋转" shortcut="R" disabled={!canRotate} onClick={() => rotate('cw')}>
          <RotateCw size={17} />
        </ToolbarButton>
        <ToolbarDivider />
        <ToolbarButton label="撤销" shortcut="Ctrl+Z" disabled={!canUndo} onClick={() => undoWithFlash()}>
          <Undo2 size={17} />
        </ToolbarButton>
        <ToolbarButton label="重做" shortcut="Ctrl+Shift+Z / Ctrl+Y" disabled={!canRedo} onClick={() => redoWithFlash()}>
          <Redo2 size={17} />
        </ToolbarButton>
      </div>
    </div>
  )
}
