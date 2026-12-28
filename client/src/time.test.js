import { describe, expect, it } from 'vitest'
import { nightIntervals, pacificParts, pacificWallTime, sunriseSunset, tickStepHours, timeAxisMarks, timeGridMarks } from './time'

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

  it('draws a midnight and noon gridline and 4-hour ticks on a 24-hour window', () => {
    const t0 = pacificWallTime(2026, 12, 14, 0)
    const grid = timeGridMarks(t0, t0 + 48 * HOUR)
    expect(grid.every((mark) => mark.hour === 0 || mark.hour === 12)).toBe(true)
    expect(tickStepHours(24, 800)).toBe(4)
    expect(tickStepHours(48, 800)).toBe(4)
    const marks = timeAxisMarks(t0, t0 + 24 * HOUR, { plotWidth: 800 })
    expect(marks.stepHours).toBe(4)
    expect(marks.map((mark) => mark.hour)).toEqual([0, 4, 8, 12, 16, 20, 0])
    expect(marks.every((mark) => pacificParts(mark.t).minute === 0)).toBe(true)
    expect(marks.filter((mark) => mark.label).map((mark) => mark.label)).toEqual([
      'Mon 12a',
      '4a',
      '8a',
      '12p',
      '4p',
      '8p',
      'Tue 12a',
    ])
  })

  it('steps the tick cadence down for a close zoom and up for longer spans', () => {
    expect(tickStepHours(8, 640)).toBe(1)
    expect(tickStepHours(12, 640)).toBe(2)
    expect(tickStepHours(36, 640)).toBe(4)
    expect(tickStepHours(72, 640)).toBe(6)
    expect(tickStepHours(6 * 24, 640)).toBe(12)
    expect(tickStepHours(14 * 24, 640)).toBe(24)
    expect(tickStepHours(20 * 24, 640)).toBe(48)
    expect(tickStepHours(28 * 24, 640)).toBe(72)
    const tenDay = timeAxisMarks(pacificWallTime(2026, 12, 13, 6), pacificWallTime(2026, 12, 13, 6) + 20 * 24 * HOUR, {
      plotWidth: 700,
    })
    expect(tenDay.stepHours).toBe(48)
    expect(tenDay.every((mark) => mark.hour === 0)).toBe(true)
    const fourteenDay = timeAxisMarks(pacificWallTime(2026, 12, 1, 8), pacificWallTime(2026, 12, 1, 8) + 28 * 24 * HOUR, {
      plotWidth: 700,
    })
    expect(fourteenDay.stepHours).toBe(72)
    const t0 = pacificWallTime(2026, 12, 14, 2)
    const close = timeAxisMarks(t0, t0 + 8 * HOUR, { plotWidth: 640 })
    expect(close.stepHours).toBe(1)
    expect(close.some((mark) => mark.label === 'Mon 2a' || mark.hour === 2)).toBe(true)
    const threeDay = timeAxisMarks(t0, t0 + 72 * HOUR, { plotWidth: 640 })
    expect(threeDay.stepHours).toBe(6)
    expect(threeDay.some((mark) => mark.hour === 6)).toBe(true)
    const week = timeAxisMarks(pacificWallTime(2026, 12, 13, 6), pacificWallTime(2026, 12, 13, 6) + 14 * 24 * HOUR, { plotWidth: 700 })
    expect(week.stepHours).toBe(24)
    expect(week.every((mark) => mark.hour === 0)).toBe(true)
    expect(week.some((mark) => mark.label === 'Dec 14')).toBe(true)
  })

  it('labels the first tick of a day when the window starts after midnight', () => {
    const t0 = pacificWallTime(2026, 12, 14, 6)
    const marks = timeAxisMarks(t0, t0 + 24 * HOUR, { plotWidth: 800 })
    expect(marks[0].hour).toBe(8)
    expect(marks[0].label).toBe('Mon 8a')
    expect(marks.some((mark) => mark.label === 'Tue 12a')).toBe(true)
  })

  it('keeps midnight and noon gridlines on a 14-day axis and spaces the day labels', () => {
    const t0 = pacificWallTime(2026, 12, 1, 8)
    const grid = timeGridMarks(t0, t0 + 28 * 24 * HOUR)
    expect(grid.filter((mark) => mark.hour === 12).length).toBeGreaterThan(10)
    const marks = timeAxisMarks(t0, t0 + 28 * 24 * HOUR, { plotWidth: 900 })
    expect(marks.stepHours).toBe(72)
    const labels = marks.filter((mark) => mark.label)
    expect(labels.length).toBeGreaterThan(0)
    expect(labels.every((mark) => mark.hour === 0)).toBe(true)
    expect(labels.length).toBeLessThan(grid.filter((mark) => mark.hour === 0).length)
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
