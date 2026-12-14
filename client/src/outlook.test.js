import { describe, expect, it } from 'vitest'
import { skiOutlook } from './outlook'
import { pacificWallTime, sunriseSunset } from './time'

const lat = 45.331
const lon = -121.667
const now = Date.parse('2026-12-14T18:00:00Z')
const horizonMs = 72 * 60 * 60 * 1000
const HOUR = 60 * 60 * 1000

function steps(rows) {
  return rows.map((row) => ({ stepMs: HOUR, gustMph: null, freezingFt: null, windMph: 8, precipIn: 0.05, ...row }))
}

describe('ski outlook', () => {
  it('says first chair when overnight snow ends by morning', () => {
    const sun = sunriseSunset(lat, lon, 2026, 12, 14)
    const next = sunriseSunset(lat, lon, 2026, 12, 15)
    const rows = []
    for (let t = sun.sunset + HOUR; t <= next.sunrise; t += HOUR) {
      rows.push({ t, snowIn: 0.4, tempF: 26, precipIn: 0.04, freezingFt: 4000 })
    }
    for (let t = next.sunrise + HOUR; t <= next.sunset; t += HOUR) {
      rows.push({ t, snowIn: 0, precipIn: 0, tempF: 28, freezingFt: 4500 })
    }
    const outlook = skiOutlook({ steps: steps(rows), depthIn: 47, lat, lon, elevationFt: 5380, now, horizonMs })
    expect(outlook.kind).toBe('event')
    expect(outlook.text).toMatch(/first chair Tue morning/)
    expect(outlook.text).toMatch(/in deep/)
    expect(outlook.detail).toBe('')
  })

  it('says get there early when the day warms through freezing', () => {
    const morning = pacificWallTime(2026, 12, 15, 7)
    const rows = []
    for (let i = 0; i < 12; i += 1) {
      rows.push({ t: morning + i * HOUR, snowIn: i < 4 ? 2 : 0, precipIn: i < 4 ? 0.2 : 0, tempF: i < 4 ? 28 : 36 })
    }
    const outlook = skiOutlook({ steps: steps(rows), depthIn: 30, lat, lon, elevationFt: null, now, horizonMs })
    expect(outlook.text).toMatch(/get there early, before 11 AM/)
    expect(outlook.text).toMatch(/28–36°/)
  })

  it('says the day skis well when snow continues and stays cold', () => {
    const start = pacificWallTime(2026, 12, 15, 8)
    const rows = []
    for (let i = 0; i < 10; i += 1) rows.push({ t: start + i * HOUR, snowIn: 0.8, tempF: 24, freezingFt: 3000 })
    const outlook = skiOutlook({
      steps: steps(rows),
      depthIn: null,
      lat,
      lon,
      elevationFt: 5380,
      now,
      horizonMs,
    })
    expect(outlook.text).toMatch(/skis well all day, afternoon refills/)
    expect(outlook.text).not.toMatch(/in deep/)
  })

  it('flags rain on snow and gusts, and uses sustained wind when gusts are missing', () => {
    const start = pacificWallTime(2026, 12, 15, 8)
    const rain = []
    for (let i = 0; i < 8; i += 1) {
      rain.push({
        t: start + i * HOUR,
        snowIn: i < 4 ? 2 : 0,
        precipIn: 0.2,
        tempF: i < 3 ? 30 : 38,
        windMph: 20,
        gustMph: 42,
      })
    }
    const wet = skiOutlook({ steps: steps(rain), depthIn: 20, lat, lon, elevationFt: null, now, horizonMs })
    expect(wet.text).toMatch(/get there early/)
    expect(wet.detail).toMatch(/rain on snow/)
    expect(wet.detail).toMatch(/gusts to 42 mph/)

    const wind = []
    for (let i = 0; i < 8; i += 1) wind.push({ t: start + i * HOUR, snowIn: 1, tempF: 22, windMph: 30, gustMph: null })
    const breezy = skiOutlook({ steps: steps(wind), depthIn: 12, lat, lon, elevationFt: null, now, horizonMs })
    expect(breezy.detail).toMatch(/wind to 30 mph/)
    expect(breezy.detail).not.toMatch(/gust/)
  })

  it('stays quiet below the thresholds and silent when there are no steps', () => {
    const quiet = skiOutlook({
      steps: steps([{ t: now + 2 * HOUR, snowIn: 1, tempF: 30 }]),
      lat,
      lon,
      now,
      horizonMs: 48 * HOUR,
    })
    expect(quiet.text).toBe('No big storms in the forecast')
    expect(skiOutlook({ steps: [], lat, lon, now, horizonMs }).text).toBe('')
  })

  it('changes the line when the forecast steps change', () => {
    const start = pacificWallTime(2026, 12, 15, 8)
    const cold = []
    const warm = []
    for (let i = 0; i < 8; i += 1) {
      cold.push({ t: start + i * HOUR, snowIn: 1, tempF: 22 })
      warm.push({ t: start + i * HOUR, snowIn: 1, tempF: i < 3 ? 28 : 40 })
    }
    const a = skiOutlook({ steps: steps(cold), lat, lon, elevationFt: null, now, horizonMs })
    const b = skiOutlook({ steps: steps(warm), lat, lon, elevationFt: null, now, horizonMs })
    expect(a.text).not.toBe(b.text)
    expect(b.text).toMatch(/get there early/)
  })
})
