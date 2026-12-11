// ======== 浮动快捷栏横向拖拽柄 ========
// INPUT: onDragStart / onDragMove(deltaX) / onDragEnd 回调
// OUTPUT: 拖拽柄；按下后捕获指针、仅横向跟随光标平移
// POS: src/components/chrome/FloatbarDragHandle.tsx — 底部快捷栏横向拖拽柄

import { useRef, useState } from 'react'
import { GripVertical } from 'lucide-react'

interface FloatbarDragHandleProps {
  onDragStart?: () => void
  onDragMove: (deltaX: number) => void
  onDragEnd: () => void
  className?: string
}

export function FloatbarDragHandle({
  onDragStart,
  onDragMove,
  onDragEnd,
  className = 'workspace-hotbar-drag-handle',
}: FloatbarDragHandleProps) {
  const [dragging, setDragging] = useState(false)
  const startXRef = useRef(0)

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    startXRef.current = e.clientX
    setDragging(true)
    onDragStart?.()
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragging) return
    onDragMove(e.clientX - startXRef.current)
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragging) return
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // 已释放，忽略
    }
    setDragging(false)
    onDragEnd()
  }

  return (
    <button
      type="button"
      className={className}
      data-dragging={dragging ? 'true' : undefined}
      aria-label="左右拖动快捷栏"
      title="左右拖动快捷栏位置"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <GripVertical size={15} aria-hidden="true" />
    </button>
  )
}
