import { describe, expect, it } from 'vitest'
import { nightIntervals, pacificParts, pacificWallTime, sunriseSunset, timeAxisMarks } from './time'

const HOUR = 60 * 60 * 1000

describe('Pacific 12-hour axis', () => {
  it('lands midnight and noon on Pacific clock times, including the March clock change', () => {
    const midnight = pacificWallTime(2026, 12, 14, 0)
    const noon = pacificWallTime(2026, 12, 14, 12)
    expect(new Date(midnight).toISOString()).toBe('2026-12-14T08:00:00.000Z')
    expect(pacificParts(noon)).toMatchObject({ hour: 12, minute: 0, day: 14 })
    expect(pacificParts(pacificWallTime(2026, 3, 8, 0)).hour).toBe(0)
    expect(new Date(pacificWallTime(2026, 3, 8, 12)).toISOString()).toBe('2026-03-08T19:00:00.000Z')
  })

  it('draws a gridline every 12 hours and labels noon on a short range', () => {
    const t0 = pacificWallTime(2026, 12, 14, 0)
    const marks = timeAxisMarks(t0, t0 + 48 * HOUR, { range: '24h', plotWidth: 800 })
    expect(marks.every((mark) => mark.hour === 0 || mark.hour === 12)).toBe(true)
    expect(marks.filter((mark) => mark.hour === 12 && mark.label === '12p').length).toBeGreaterThan(0)
    expect(marks.filter((mark) => mark.hour === 0 && mark.label).length).toBeGreaterThan(0)
  })

  it('keeps midnight labels when a 3-day chart is too narrow for noon text', () => {
    const t0 = pacificWallTime(2026, 12, 13, 6)
    const marks = timeAxisMarks(t0, t0 + 6 * 24 * HOUR, { range: '3d', plotWidth: 520 })
    const labels = marks.filter((mark) => mark.label)
    expect(marks.filter((mark) => mark.hour === 12).length).toBeGreaterThan(4)
    expect(labels.some((mark) => mark.hour === 0)).toBe(true)
    expect(labels.every((mark) => mark.hour === 0)).toBe(true)
    const wide = timeAxisMarks(t0, t0 + 6 * 24 * HOUR, { range: '3d', plotWidth: 1400 })
    expect(wide.some((mark) => mark.label === '12p')).toBe(true)
    expect(wide.some((mark) => mark.hour === 0 && mark.label)).toBe(true)
  })

  it('uses 6-hour ticks once a zoomed window is a day and a half', () => {
    const t0 = pacificWallTime(2026, 12, 14, 0)
    const marks = timeAxisMarks(t0, t0 + 24 * HOUR, { range: '7d', plotWidth: 800 })
    expect(marks.some((mark) => mark.hour === 6)).toBe(true)
    expect(marks.some((mark) => mark.hour === 18)).toBe(true)
    expect(marks.some((mark) => mark.label === '6a' || mark.label === '6p')).toBe(true)
  })

  it('keeps 12-hour gridlines on a 14-day axis and labels midnights only', () => {
    const t0 = pacificWallTime(2026, 12, 1, 8)
    const marks = timeAxisMarks(t0, t0 + 28 * 24 * HOUR, { range: '14d', plotWidth: 900 })
    expect(marks.filter((mark) => mark.hour === 12).length).toBeGreaterThan(10)
    const labels = marks.filter((mark) => mark.label)
    expect(labels.length).toBeGreaterThan(0)
    expect(labels.every((mark) => mark.hour === 0)).toBe(true)
    expect(labels.length).toBeLessThan(marks.filter((mark) => mark.hour === 0).length)
  })
})

describe('station night', () => {
  it('puts a December Hood sunrise in the morning and a sunset in the afternoon', () => {
    const sun = sunriseSunset(45.331, -121.667, 2026, 12, 14)
    expect(pacificParts(sun.sunrise).hour).toBe(7)
    expect(pacificParts(sun.sunset).hour).toBe(16)
    const summer = sunriseSunset(45.331, -121.667, 2026, 6, 21)
    expect(summer.sunset - summer.sunrise).toBeGreaterThan(sun.sunset - sun.sunrise)
  })

  it('shades sunset to the next sunrise and leaves midday open', () => {
    const t0 = pacificWallTime(2026, 12, 14, 0)
    const bands = nightIntervals(45.331, -121.667, t0, t0 + 48 * HOUR)
    expect(bands.length).toBeGreaterThan(0)
    const noon = pacificWallTime(2026, 12, 14, 12)
    expect(bands.some((band) => noon > band.t0 && noon < band.t1)).toBe(false)
    const night = pacificWallTime(2026, 12, 14, 22)
    expect(bands.some((band) => night >= band.t0 && night <= band.t1)).toBe(true)
  })
})
