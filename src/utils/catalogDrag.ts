import type { Fixture, Rotation } from '../types/editor'

export interface CatalogDragState {
  fixture: Fixture
  instanceId: string
  clientX: number
  clientY: number
  rotation: Rotation
  overStage: boolean
}

export type CatalogDragEvent =
  | { type: 'start'; state: CatalogDragState }
  | { type: 'move'; state: CatalogDragState }
  | { type: 'rotate'; state: CatalogDragState }
  | { type: 'stage'; state: CatalogDragState }
  | { type: 'end'; state: CatalogDragState; commit: boolean }

const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270]

let activeDrag: CatalogDragState | null = null
const listeners = new Set<(event: CatalogDragEvent) => void>()

function emit(event: CatalogDragEvent): void {
  for (const listener of [...listeners]) {
    if (event.type === 'end') {
      listener(event)
    } else if (activeDrag) {
      listener({ ...event, state: activeDrag })
    }
  }
}

export function getActiveCatalogDrag(): CatalogDragState | null {
  return activeDrag
}

export function subscribeCatalogDrag(listener: (event: CatalogDragEvent) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function startCatalogDrag(
  fixture: Fixture,
  clientX: number,
  clientY: number,
  initialRotation: Rotation = 0,
): CatalogDragState {
  if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
    document.activeElement.blur()
  }
  const next: CatalogDragState = {
    fixture,
    instanceId: crypto.randomUUID(),
    clientX,
    clientY,
    rotation: initialRotation,
    overStage: false,
  }
  activeDrag = next
  emit({ type: 'start', state: next })
  return next
}

export function moveCatalogDrag(clientX: number, clientY: number): void {
  if (!activeDrag) return
  activeDrag = { ...activeDrag, clientX, clientY }
  emit({ type: 'move', state: activeDrag })
}

export function setCatalogDragOverStage(overStage: boolean): void {
  if (!activeDrag || activeDrag.overStage === overStage) return
  activeDrag = { ...activeDrag, overStage }
  emit({ type: 'stage', state: activeDrag })
}

export function rotateCatalogDrag(direction: 'cw' | 'ccw'): void {
  if (!activeDrag) return
  const index = ROTATIONS.indexOf(activeDrag.rotation)
  const nextRotation = ROTATIONS[(index + (direction === 'cw' ? 1 : 3)) % ROTATIONS.length]
  activeDrag = { ...activeDrag, rotation: nextRotation }
  emit({ type: 'rotate', state: activeDrag })
}

export function endCatalogDrag(commit: boolean): void {
  if (!activeDrag) return
  const finished = activeDrag
  activeDrag = null
  emit({ type: 'end', state: finished, commit })
}

export interface BeginCatalogDragOptions {
  initialRotation?: Rotation
  onDragStarted?: () => void
}

/** Tracks pointer movement from a catalog card and activates a live 3D drag once pulled past the threshold. */
export function beginCatalogPointerDrag(
  event: React.PointerEvent,
  fixture: Fixture,
  options: BeginCatalogDragOptions = {},
): void {
  if (event.pointerType === 'mouse' && event.button !== 0) return

  const startX = event.clientX
  const startY = event.clientY
  const pointerId = event.pointerId
  const isTouch = event.pointerType === 'touch'
  let started = false
  let cancelledByScroll = false

  const cleanup = () => {
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerCancel)
  }

  const onPointerMove = (moveEvent: PointerEvent) => {
    if (moveEvent.pointerId !== pointerId || cancelledByScroll) return
    const dx = moveEvent.clientX - startX
    const dy = moveEvent.clientY - startY

    if (!started) {
      if (isTouch) {
        if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
          cancelledByScroll = true
          cleanup()
          return
        }
        if (!(dx > 10 && Math.abs(dx) > Math.abs(dy) * 1.2)) return
      } else if (Math.hypot(dx, dy) < 6) {
        return
      }
      started = true
      options.onDragStarted?.()
      startCatalogDrag(fixture, moveEvent.clientX, moveEvent.clientY, options.initialRotation ?? 0)
      return
    }

    moveCatalogDrag(moveEvent.clientX, moveEvent.clientY)
  }

  const onPointerUp = (upEvent: PointerEvent) => {
    if (upEvent.pointerId !== pointerId) return
    cleanup()
    if (started) endCatalogDrag(true)
  }

  const onPointerCancel = (cancelEvent: PointerEvent) => {
    if (cancelEvent.pointerId !== pointerId) return
    cleanup()
    if (started) endCatalogDrag(false)
  }

  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerCancel)
}
