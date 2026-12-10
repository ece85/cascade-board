import { createElement } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TimeChart, chartTipText, nearestChartPoint } from './Charts'
import { NEW_SNOW_CHART } from './PlotsView'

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

describe('new snow chart', () => {
  afterEach(() => cleanup())

  it('includes the forecast accumulated series in the chart config', () => {
    expect(NEW_SNOW_CHART.kind).toBe('bar')
    expect(NEW_SNOW_CHART.series.map((item) => item.key)).toEqual(['newSnowIn'])
    expect(NEW_SNOW_CHART.overlay).toMatchObject({
      key: 'forecastAccumIn',
      label: 'Forecast accumulated',
      yLabel: 'Forecast accumulated',
      min: 0,
    })

    class Observer {
      observe() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = Observer
    const points = [
      { t: Date.parse('2026-12-09T00:00:00Z'), newSnowIn: 0.4, forecastAccumIn: null },
      { t: Date.parse('2026-12-10T00:00:00Z'), newSnowIn: null, forecastAccumIn: 0 },
      { t: Date.parse('2026-12-11T00:00:00Z'), newSnowIn: 1, forecast: true, forecastAccumIn: 2.5 },
    ]
    render(
      createElement(TimeChart, {
        points,
        now: points[1].t,
        kind: NEW_SNOW_CHART.kind,
        yLabel: NEW_SNOW_CHART.yLabel,
        min: NEW_SNOW_CHART.min,
        series: NEW_SNOW_CHART.series,
        overlay: NEW_SNOW_CHART.overlay,
      }),
    )
    expect(screen.getAllByText('Forecast accumulated').length).toBeGreaterThan(0)
    const path = document.querySelector('path[data-series="forecastAccumIn"]')
    expect(path).toBeTruthy()
    expect(path.getAttribute('d')).toMatch(/^M/)
    expect(chartTipText(points[2], NEW_SNOW_CHART.series, NEW_SNOW_CHART.overlay, '7d')).toMatch(/Forecast accumulated 2\.5/)
    expect(chartTipText(points[0], NEW_SNOW_CHART.series, NEW_SNOW_CHART.overlay, '7d')).not.toMatch(/Forecast accumulated/)
  })
})
