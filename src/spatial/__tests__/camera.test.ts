import { describe, expect, it } from 'vitest'
import {
  fitCameraBounds,
  findNearestEmptyGridAnchor,
  getBoardMinimumPixelsPerCell,
  getZoomPercent,
  projectBounds,
  type CameraBounds,
} from '../camera'

const largeBounds: CameraBounds = {
  minX: -10,
  maxX: 10,
  minY: 0,
  maxY: 0.25,
  minZ: -5,
  maxZ: 5,
}

function fitsViewport(bounds: CameraBounds, viewport: { width: number; height: number }, view: 'top' | 'angled') {
  const fit = fitCameraBounds(bounds, viewport, view)
  expect(fit).not.toBeNull()
  const projected = projectBounds(bounds, view)
  const widthPixels = (projected.maxX - projected.minX) / 0.25 * fit!.pixelsPerCell
  const heightPixels = (projected.maxY - projected.minY) / 0.25 * fit!.pixelsPerCell
  expect(widthPixels).toBeLessThanOrEqual(viewport.width * 0.84 + 0.01)
  expect(heightPixels).toBeLessThanOrEqual(viewport.height * 0.84 + 0.01)
  return fit!
}

describe('spatial camera projection and scale', () => {
  it('fits overhead bounds to a wide viewport using both projected axes', () => {
    const fit = fitsViewport(largeBounds, { width: 1280, height: 720 }, 'top')
    expect(fit.target).toEqual([0, 0.125, 0])
    expect(fit.pixelsPerCell).toBeCloseTo(13.44)
  })

  it('fits the same bounds to a tall viewport without cropping', () => {
    const fit = fitsViewport(largeBounds, { width: 390, height: 844 }, 'top')
    expect(fit.pixelsPerCell).toBeCloseTo(4.095)
  })

  it('accounts for high support bounds in angled projection', () => {
    const ground = { ...largeBounds, maxY: 0 }
    const high = { ...largeBounds, maxY: 3 }
    const groundFit = fitsViewport(ground, { width: 1280, height: 720 }, 'angled')
    const highFit = fitsViewport(high, { width: 1280, height: 720 }, 'angled')
    expect(highFit.pixelsPerCell).toBeLessThan(groundFit.pixelsPerCell)
    expect(highFit.target[1]).toBe(1.5)
  })

  it('keeps the full 100-by-100 board visible at the minimum camera scale', () => {
    for (const view of ['top', 'angled'] as const) {
      const minScale = getBoardMinimumPixelsPerCell(100, 100, { width: 390, height: 844 }, view)
      const projected = projectBounds({ minX: -12.5, maxX: 12.5, minY: -0.04, maxY: 0, minZ: -12.5, maxZ: 12.5 }, view)
      expect((projected.maxX - projected.minX) / 0.25 * minScale).toBeLessThanOrEqual(390 * 0.88 + 0.01)
      expect((projected.maxY - projected.minY) / 0.25 * minScale).toBeLessThanOrEqual(844 * 0.88 + 0.01)
    }
  })

  it('defines 100 percent as the stable desktop and narrow-screen editing scales', () => {
    expect(getZoomPercent(24, 1280)).toBe(100)
    expect(getZoomPercent(20, 390)).toBe(100)
  })

  it('opens a fresh largest field near its centre without targeting the fixed house or gate', () => {
    const anchor = findNearestEmptyGridAnchor(100, 100, 2, 2, [
      { x: 44, y: 40, width: 12, depth: 12 },
      { x: 46, y: 98, width: 8, depth: 2 },
    ])
    expect(anchor).not.toBeNull()
    const [x, y] = anchor!
    expect(x < 44 || x >= 56 || y + 2 <= 40 || y >= 52).toBe(true)
    expect(y + 2).toBeLessThan(98)
    expect(Math.hypot(x + 1 - 50, y + 1 - 50)).toBeLessThan(12)
  })
})
