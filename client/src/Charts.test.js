import { describe, expect, it } from 'vitest'
import { nearestChartPoint } from './Charts'

describe('chart touch readout', () => {
  const points = [
    { t: 0, tempF: 30 },
    { t: 10, tempF: 31, forecast: true },
    { t: 20, tempF: 28, forecast: true },
  ]

  it('picks the sample nearest the finger and ignores a far tap', () => {
    const xOf = (t) => t
    expect(nearestChartPoint(points, xOf, 11).t).toBe(10)
    expect(nearestChartPoint(points, xOf, 11).forecast).toBe(true)
    expect(nearestChartPoint(points, xOf, 80)).toBeNull()
  })
})
