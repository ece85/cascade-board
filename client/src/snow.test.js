import { describe, expect, it } from 'vitest'
import { accumulateSnow, applyForecastAccum, forecastAccumSeries, forecastTempAt, FORECAST_WINDOWS, HOUR_MS } from './snow'
import { withForecast } from './format'

function hourlySteps(now, hours, snowAt) {
  const steps = []
  for (let hour = 1; hour <= hours; hour += 1) {
    steps.push({ t: now + hour * HOUR_MS, stepMs: HOUR_MS, snowIn: snowAt(hour) })
  }
  return steps
}

describe('forecast accumulated snow', () => {
  const now = Date.parse('2026-12-10T01:00:00Z')

  it('starts at 0 at now and ignores snow that has already fallen', () => {
    const steps = [
      { t: now, stepMs: HOUR_MS, snowIn: 5 },
      { t: now + HOUR_MS / 2, stepMs: HOUR_MS, snowIn: 2 },
      { t: now + 2 * HOUR_MS, stepMs: (1.5 * HOUR_MS), snowIn: 4 },
    ]
    const series = forecastAccumSeries(steps, now)
    expect(series[0]).toEqual({ t: now, forecastAccumIn: 0 })
    expect(series.some((point) => point.t < now)).toBe(false)
    expect(series.find((point) => point.t === now + HOUR_MS / 2).forecastAccumIn).toBeCloseTo(1)
    expect(series.find((point) => point.t === now + 2 * HOUR_MS).forecastAccumIn).toBeCloseTo(5)
    for (let index = 1; index < series.length; index += 1) {
      expect(series[index].forecastAccumIn).toBeGreaterThanOrEqual(series[index - 1].forecastAccumIn)
    }
  })

  it('matches accumulateSnow at 24h, 48h, 7d, and 10d', () => {
    const steps = hourlySteps(now, 384, (hour) => (hour % 5 === 0 ? 0 : 0.2 + (hour % 3) * 0.05))
    const series = forecastAccumSeries(steps, now)
    for (const [key, duration] of FORECAST_WINDOWS) {
      const point = series.find((item) => item.t === now + duration)
      const total = accumulateSnow(steps, now, duration)
      expect(point, key).toBeTruthy()
      expect(point.forecastAccumIn).toBeCloseTo(total.value)
      expect(total.partial).toBe(false)
    }
    expect(series.find((point) => point.t === now + FORECAST_WINDOWS[1][1]).forecastAccumIn).toBeGreaterThan(
      series.find((point) => point.t === now + FORECAST_WINDOWS[0][1]).forecastAccumIn,
    )
  })

  it('puts those totals on the chart points and leaves the past empty', () => {
    const steps = hourlySteps(now, 384, () => 0.25)
    const points = applyForecastAccum(
      [
        { t: now - HOUR_MS, newSnowIn: 0.4 },
        { t: now + 3 * HOUR_MS, newSnowIn: 0.25, forecast: true },
      ],
      steps,
      now,
    )
    expect(points.find((point) => point.t === now - HOUR_MS)).toMatchObject({ newSnowIn: 0.4, forecastAccumIn: null })
    expect(points.find((point) => point.t === now).forecastAccumIn).toBe(0)
    const mid = points.find((point) => point.t === now + 3 * HOUR_MS)
    expect(mid.newSnowIn).toBe(0.25)
    expect(mid.forecastAccumIn).toBeCloseTo(accumulateSnow(steps, now, 3 * HOUR_MS).value)
    for (const [, duration] of FORECAST_WINDOWS) {
      const point = points.find((item) => item.t === now + duration)
      expect(point.forecastAccumIn).toBeCloseTo(accumulateSnow(steps, now, duration).value)
    }
  })

  it('keeps each forecast hour temperature on the accumulated line, including a warm flat hour', () => {
    const steps = [
      { t: now + 3 * HOUR_MS, stepMs: 3 * HOUR_MS, snowIn: 2, tempF: 15, precipIn: 0.2 },
      { t: now + 6 * HOUR_MS, stepMs: 3 * HOUR_MS, snowIn: 0, tempF: 41, precipIn: 0 },
    ]
    expect(forecastTempAt(steps, now)).toBe(15)
    expect(forecastTempAt(steps, now + 5 * HOUR_MS)).toBe(41)
    const merged = applyForecastAccum(withForecast([{ t: now - HOUR_MS, tempF: 28, newSnowIn: 0.2 }], steps, now), steps, now)
    expect(merged.find((point) => point.t === now)).toMatchObject({ forecastAccumIn: 0, tempF: 15 })
    expect(merged.find((point) => point.t === now + 2 * HOUR_MS).tempF).toBe(15)
    const warm = merged.find((point) => point.t === now + 5 * HOUR_MS)
    expect(warm.tempF).toBe(41)
    expect(warm.forecastAccumIn).toBeCloseTo(2)
    expect(merged.find((point) => point.t === now + 6 * HOUR_MS).forecastAccumIn).toBeCloseTo(2)
  })
})
