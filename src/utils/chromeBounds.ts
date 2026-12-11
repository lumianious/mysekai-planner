export interface Rect {
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
}

const CONTACT_EPSILON = 1

export function isMeasured(rect: Rect | null | undefined): rect is Rect {
  return Boolean(rect && rect.width > 0 && rect.height > 0)
}

export interface ClampCatalogTopParams {
  desiredTop: number
  catalogLeft: number
  catalogWidth: number
  catalogHeight: number
  viewportHeight: number
  topRailRect?: Rect | null
  bottomDockRect?: Rect | null
  margin?: number
  gap?: number
}

/** Clamp left-catalog vertical position so it stays inside the viewport and avoids TopRail and BottomDock. */
export function clampCatalogTop({
  desiredTop,
  catalogLeft,
  catalogWidth,
  catalogHeight,
  viewportHeight,
  topRailRect,
  bottomDockRect,
  margin = 16,
  gap = 12,
}: ClampCatalogTopParams): number {
  let minTop = margin
  if (
    isMeasured(topRailRect) &&
    catalogLeft + catalogWidth + gap - CONTACT_EPSILON > topRailRect.left &&
    catalogLeft < topRailRect.right + gap - CONTACT_EPSILON
  ) {
    minTop = Math.max(minTop, topRailRect.bottom + gap)
  }

  let maxTop = viewportHeight - catalogHeight - margin
  if (
    isMeasured(bottomDockRect) &&
    catalogLeft + catalogWidth + gap - CONTACT_EPSILON > bottomDockRect.left &&
    catalogLeft < bottomDockRect.right + gap - CONTACT_EPSILON
  ) {
    maxTop = Math.min(maxTop, bottomDockRect.top - catalogHeight - gap)
  }

  const boundedMin = Math.ceil(minTop)
  const boundedMax = Math.floor(maxTop)
  if (boundedMax < boundedMin) return boundedMin
  return Math.max(boundedMin, Math.min(boundedMax, Math.round(desiredTop)))
}

export interface ClampBottomDockCenterXParams {
  desiredCenterX: number
  dockWidth: number
  dockTop: number
  dockBottom: number
  viewportWidth: number
  catalogRect?: Rect | null
  viewDockRect?: Rect | null
  margin?: number
  gap?: number
}

/** Clamp bottom-dock horizontal center so it stays inside the viewport and avoids the Left Catalog and View Dock. */
export function clampBottomDockCenterX({
  desiredCenterX,
  dockWidth,
  dockTop,
  dockBottom,
  viewportWidth,
  catalogRect,
  viewDockRect,
  margin = 16,
  gap = 12,
}: ClampBottomDockCenterXParams): number {
  let minLeft = margin
  if (
    isMeasured(catalogRect) &&
    catalogRect.bottom + gap - CONTACT_EPSILON > dockTop &&
    catalogRect.top < dockBottom + gap - CONTACT_EPSILON
  ) {
    minLeft = Math.max(minLeft, catalogRect.right + gap)
  }

  let maxRight = viewportWidth - margin
  if (
    isMeasured(viewDockRect) &&
    viewDockRect.top < dockBottom + gap - CONTACT_EPSILON &&
    viewDockRect.bottom > dockTop - gap + CONTACT_EPSILON
  ) {
    maxRight = Math.min(maxRight, viewDockRect.left - gap)
  }

  const minCenter = Math.ceil(minLeft + dockWidth / 2)
  const maxCenter = Math.floor(maxRight - dockWidth / 2)
  if (maxCenter < minCenter) return Math.round((minCenter + maxCenter) / 2)
  return Math.max(minCenter, Math.min(maxCenter, Math.round(desiredCenterX)))
}
