import { describe, expect, it } from 'vitest'
import { clampBottomDockCenterX, clampCatalogTop, type Rect } from '../chromeBounds'

function rect(left: number, top: number, width: number, height: number): Rect {
  return { left, top, width, height, right: left + width, bottom: top + height }
}

describe('chromeBounds collision avoidance', () => {
  it('blocks left catalog from overlapping bottom dock when horizontally overlapping, and allows sliding lower once dock moves right', () => {
    const blocked = clampCatalogTop({
      desiredTop: 500,
      catalogLeft: 16,
      catalogWidth: 318,
      catalogHeight: 480,
      viewportHeight: 900,
      topRailRect: rect(780, 14, 480, 40),
      bottomDockRect: rect(280, 770, 520, 114),
    })
    // bottomDock.top (770) - catalogHeight (480) - gap (12) = 278
    expect(blocked).toBe(278)

    const cleared = clampCatalogTop({
      desiredTop: 500,
      catalogLeft: 16,
      catalogWidth: 318,
      catalogHeight: 480,
      viewportHeight: 900,
      topRailRect: rect(780, 14, 480, 40),
      bottomDockRect: rect(400, 770, 520, 114),
    })
    // viewportHeight (900) - catalogHeight (480) - margin (16) = 404
    expect(cleared).toBe(404)
  })

  it('blocks bottom dock on the left by catalog when vertically overlapping, and allows sliding under when catalog moves higher', () => {
    const blocked = clampBottomDockCenterX({
      desiredCenterX: 350,
      dockWidth: 500,
      dockTop: 770,
      dockBottom: 884,
      viewportWidth: 1440,
      catalogRect: rect(16, 320, 318, 480),
      viewDockRect: rect(1160, 840, 264, 44),
    })
    // catalog.right (334) + gap (12) + dockWidth/2 (250) = 596
    expect(blocked).toBe(596)

    const cleared = clampBottomDockCenterX({
      desiredCenterX: 350,
      dockWidth: 500,
      dockTop: 770,
      dockBottom: 884,
      viewportWidth: 1440,
      catalogRect: rect(16, 56, 318, 480),
      viewDockRect: rect(1160, 840, 264, 44),
    })
    expect(cleared).toBe(350)
  })

  it('blocks bottom dock on the right by the bottom-right view dock', () => {
    const clamped = clampBottomDockCenterX({
      desiredCenterX: 1100,
      dockWidth: 500,
      dockTop: 770,
      dockBottom: 884,
      viewportWidth: 1440,
      catalogRect: rect(16, 56, 318, 480),
      viewDockRect: rect(1160, 840, 264, 44),
    })
    // viewDock.left (1160) - gap (12) - dockWidth/2 (250) = 898
    expect(clamped).toBe(898)
  })

  it('falls back gracefully to viewport bounds on unmeasured zero rects', () => {
    const zero = rect(0, 0, 0, 0)
    expect(clampCatalogTop({
      desiredTop: 4,
      catalogLeft: 16,
      catalogWidth: 318,
      catalogHeight: 480,
      viewportHeight: 900,
      topRailRect: zero,
      bottomDockRect: zero,
    })).toBe(16)

    expect(clampBottomDockCenterX({
      desiredCenterX: 100,
      dockWidth: 500,
      dockTop: 770,
      dockBottom: 884,
      viewportWidth: 1440,
      catalogRect: zero,
      viewDockRect: zero,
    })).toBe(266)
  })

  it('does not push stationary hotbar sideways when catalog stops at the 12px vertical gap (even with subpixel drift)', () => {
    const clampedTop = clampCatalogTop({
      desiredTop: 500,
      catalogLeft: 16,
      catalogWidth: 318,
      catalogHeight: 480,
      viewportHeight: 900,
      bottomDockRect: rect(280, 770, 520, 114),
    })
    expect(clampedTop).toBe(278)

    // Simulate +0.4px subpixel DPR drift on catalog bottom
    const catalogAtBoundary = rect(16, clampedTop, 318, 480.4)
    expect(clampBottomDockCenterX({
      desiredCenterX: 540,
      dockWidth: 520,
      dockTop: 770,
      dockBottom: 884,
      viewportWidth: 1440,
      catalogRect: catalogAtBoundary,
      viewDockRect: rect(1160, 840, 264, 44),
    })).toBe(540)
  })

  it('does not push stationary catalog upward when hotbar stops at the 12px horizontal gap (even with subpixel drift)', () => {
    const clampedCenterX = clampBottomDockCenterX({
      desiredCenterX: 350,
      dockWidth: 500,
      dockTop: 770,
      dockBottom: 884,
      viewportWidth: 1440,
      catalogRect: rect(16, 320, 318, 480),
      viewDockRect: rect(1160, 840, 264, 44),
    })
    expect(clampedCenterX).toBe(596)

    // Simulate -0.4px subpixel DPR drift on dock left edge (596 - 250 - 0.4 = 345.6)
    const dockAtBoundary = rect(345.6, 770, 500, 114)
    expect(clampCatalogTop({
      desiredTop: 320,
      catalogLeft: 16,
      catalogWidth: 318,
      catalogHeight: 480,
      viewportHeight: 900,
      bottomDockRect: dockAtBoundary,
    })).toBe(320)
  })
})
