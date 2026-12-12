// ======== 全局键盘快捷键 Hook ========
// INPUT: containerRef (Stage 容器 div), onNudge, onCycleSelection, isHoveringCatalog
// OUTPUT: 将键盘事件绑定到容器元素，调用 store 动作
// POS: src/hooks/useKeyboard.ts — 编辑器全局键盘事件处理

import { useEffect, useCallback } from 'react'
import { toast } from 'sonner'
import { useEditorStore, getHoveredFixtureId } from '../stores/editorStore'
import { endCatalogDrag, getActiveCatalogDrag, rotateCatalogDrag } from '../utils/catalogDrag'
import type { Fixture } from '../types/editor'

interface UseKeyboardOptions {
  containerRef: React.RefObject<HTMLDivElement | null>
  onNudge?: (itemId: string, newX: number, newY: number) => void
  onCycleSelection?: () => void
  onCancel?: () => void
  onRotate?: (direction: 'cw' | 'ccw') => void
  onOrbit?: (direction: 'left' | 'right') => void
  onDelete?: () => void
  // D-30: 用于在 1-9 激活热栏时解析 fixture，以便 activateHotbar 路由到 brush/stamp
  fixtureMap?: Map<number, Fixture>
}

export function useKeyboard({
  containerRef,
  onNudge,
  onCycleSelection,
  onCancel,
  onRotate,
  onOrbit,
  onDelete,
  fixtureMap,
}: UseKeyboardOptions) {
  // 键盘事件处理器 — 使用 getState() 避免选择器导致的频繁重渲染
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      const catalogDragActive = getActiveCatalogDrag() !== null
      if (catalogDragActive) {
        if (e.key === 'Escape') {
          e.preventDefault()
          endCatalogDrag(false)
          return
        }
        if (e.key.toLowerCase() === 'r') {
          e.preventDefault()
          rotateCatalogDrag(e.shiftKey ? 'ccw' : 'cw')
          return
        }
      }

      const target = e.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return

      if (
        onOrbit &&
        !catalogDragActive &&
        !e.isComposing &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        const key = e.key.toLowerCase()
        if (key === 'q' || key === 'e') {
          e.preventDefault()
          onOrbit(key === 'q' ? 'left' : 'right')
          return
        }
      }

      const state = useEditorStore.getState()
      const { undo, redo } = useEditorStore.temporal.getState()

      // 全局快捷键（放置/画刷仅通过目录或快捷栏 1-9 进入，不使用 B/P 切换）
      switch (e.key.toLowerCase()) {
        case 'v':
          onCancel?.()
          state.setToolMode('select')
          return
        case 'x':
          onCancel?.()
          state.setToolMode('remove')
          return
        case 'o':
          // SC-6: 覆盖切换独立于工具模式
          state.toggleOverwrite()
          return
        case 'escape':
          onCancel?.()
          state.setSelectedItem(null)
          if (state.toolMode === 'stamp' || state.toolMode === 'brush') {
            state.setActiveFixture(null)
            state.setToolMode('select')
          }
          return
        case 'z':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault()
            onCancel?.()
            if (e.shiftKey) redo()
            else undo()
          }
          return
        case 'y':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault()
            onCancel?.()
            redo()
          }
          return
      }

      // 旋转（选中项目、拖拽中或预览）
      if (e.key.toLowerCase() === 'r') {
        e.preventDefault()
        const direction = e.shiftKey ? 'ccw' : 'cw'
        if (onRotate) {
          onRotate(direction)
          return
        }
        if (state.toolMode === 'stamp' || state.toolMode === 'brush') {
          if (state.activeFixtureId !== null) state.rotatePreview(direction)
        } else if (state.selectedItemId) {
          const selected = state.placedItems[state.selectedItemId]
          if (selected) state.rotateItem(state.selectedItemId, direction)
        }
        return
      }

      // 热栏数字键 — 悬停目录项时分配到热栏，否则激活热栏槽位
      if (e.key >= '1' && e.key <= '9') {
        const hoveredId = getHoveredFixtureId()
        if (hoveredId !== null) {
          e.preventDefault()
          onCancel?.()
          const slot = parseInt(e.key)
          state.assignHotbar(slot, hoveredId)
          const hoveredFixture = fixtureMap?.get(hoveredId)
          toast.success(`已将「${hoveredFixture?.name ?? '家具'}」放入快捷栏 ${slot}`, {
            id: 'hotbar-assign',
            duration: 1800,
          })
        } else {
          // D-30: 解析 fixture 让 activateHotbar 根据 handleType 路由到 brush/stamp
          const slot = parseInt(e.key)
          const hotbarSlot = state.hotbar[slot - 1]
          if (hotbarSlot?.fixtureId == null) return
          const fixture =
            fixtureMap === undefined ? undefined : fixtureMap.get(hotbarSlot.fixtureId) ?? null
          if (fixtureMap && fixture === null) return
          onCancel?.()
          state.activateHotbar(slot, fixture)
        }
        return
      }

      // 删除选中项
      if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedItemId) {
        const selected = state.placedItems[state.selectedItemId]
        if (selected?.isSystem) return
        if (selected) {
          e.preventDefault()
          if (onDelete) onDelete()
          else state.removeItem(state.selectedItemId)
          return
        }
      }

      // Canvas may also own an edge selection, which is intentionally kept
      // outside the furniture selection state.
      if ((e.key === 'Delete' || e.key === 'Backspace') && onDelete) {
        e.preventDefault()
        onDelete()
        return
      }

      // 方向键微调（选择模式下移动选中项目）
      if (
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) &&
        state.selectedItemId
      ) {
        e.preventDefault()
        const item = state.placedItems[state.selectedItemId]
        if (!item) return
        const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
        const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
        onNudge?.(state.selectedItemId, item.x + dx, item.y + dy)
        return
      }

      // Tab 循环选择同一格子上的重叠物品
      if (e.key === 'Tab' && target === containerRef.current && state.selectedItemId) {
        e.preventDefault()
        onCycleSelection?.()
        return
      }
    },
    [onNudge, onCycleSelection, onCancel, onRotate, onOrbit, onDelete, fixtureMap, containerRef],
  )

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    container.tabIndex = -1
    container.style.outline = 'none'

    // 绑定到 window 使得悬停目录时也能接收键盘事件（1-9 热栏分配）
    window.addEventListener('keydown', handleKeyDown)

    // 点击容器时获取焦点
    const handleClick = () => container.focus()
    container.addEventListener('click', handleClick)

    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      container.removeEventListener('click', handleClick)
    }
  }, [containerRef, handleKeyDown])
}
