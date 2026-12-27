import { describe, expect, it } from 'vitest'
import { MIN_ZOOM_MS, clampWindow, gestureAxis, isZoomed, panWindow, zoomAround } from './zoom'

const HOUR = 60 * 60 * 1000
const full = { t0: 0, t1: 48 * HOUR }

describe('plot time zoom', () => {
  it('zooms around the pinch midpoint and stays inside the range', () => {
    const next = zoomAround(full, full, 24 * HOUR, 2)
    expect(next.t1 - next.t0).toBe(24 * HOUR)
    expect(next.t0).toBe(12 * HOUR)
    expect(next.t1).toBe(36 * HOUR)
    expect(isZoomed(next, full)).toBe(true)
  })

  it('does not zoom out past the range or in past 6 hours', () => {
    const tight = zoomAround(full, full, 10 * HOUR, 100)
    expect(tight.t1 - tight.t0).toBe(MIN_ZOOM_MS)
    const wide = zoomAround(tight, full, 10 * HOUR, 0.01)
    expect(wide).toEqual(full)
    expect(isZoomed(wide, full)).toBe(false)
  })

  it('pans without leaving the range and clamps a window that starts early', () => {
    const zoomed = { t0: 12 * HOUR, t1: 24 * HOUR }
    expect(panWindow(zoomed, full, -20 * HOUR)).toEqual({ t0: 0, t1: 12 * HOUR })
    expect(panWindow(zoomed, full, 40 * HOUR)).toEqual({ t0: 36 * HOUR, t1: 48 * HOUR })
    expect(clampWindow(-5, 10, full, 6)).toEqual({ t0: 0, t1: 15 })
  })

  it('locks a drag to pan only when horizontal movement clearly dominates', () => {
    expect(gestureAxis(3, 2)).toBeNull()
    expect(gestureAxis(20, 4)).toBe('x')
    expect(gestureAxis(4, 20)).toBe('y')
    expect(gestureAxis(12, 12)).toBe('y')
  })
})
