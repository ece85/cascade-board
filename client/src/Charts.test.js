import { createElement, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TimeChart, chartTipText, nearestChartPoint } from './Charts'
import { chartDomain } from './format'
import { NEW_SNOW_CHART, snowChartFor, snowLinesFor } from './PlotsView'
import { PRECIP_SNOW_COLORS, PRECIP_SNOW_SCALE } from './snow-color'
import { pacificWallTime } from './time'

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

  it('draws cumulative snow from precip on the shared accumulated axis and lets the legend hide it', () => {
    class Observer {
      observe() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = Observer
    const chart = snowChartFor({ source: 'nwac', points: [{ precipSnowIn: 0 }] })
    expect(chart.series).toEqual([])
    expect(chart.overlay.axis).toBe('left')
    const points = [
      { t: Date.parse('2026-12-10T20:00:00Z'), newSnowIn: 0.2, precipSnowIn: 0, precipSnowCumIn: 0, forecastAccumIn: null },
      { t: Date.parse('2026-12-10T21:00:00Z'), newSnowIn: 0.2, precipSnowIn: 1.1, precipSnowCumIn: 1.1, forecastAccumIn: null },
      { t: Date.parse('2026-12-10T22:00:00Z'), newSnowIn: 0, precipSnowIn: null, precipSnowCumIn: 1.1, forecastAccumIn: 1.1, forecastAddIn: 0 },
      { t: Date.parse('2026-12-11T00:00:00Z'), newSnowIn: 0.4, forecast: true, forecastAccumIn: 3.6, forecastAddIn: 2.5 },
    ]
    const big = points.map((point, index) => (index === points.length - 1 ? { ...point, forecastAccumIn: 13.1, forecastAddIn: 12 } : point))
    big[1] = { ...big[1], precipSnowCumIn: 12 }
    render(
      createElement(TimeChart, {
        points: big,
        now: points[2].t,
        kind: chart.kind,
        yLabel: chart.yLabel,
        min: chart.min,
        series: chart.series,
        lines: chart.lines,
        overlay: chart.overlay,
      }),
    )
    const path = document.querySelector('path[data-series="precipSnowCumIn"]')
    expect(path).toBeTruthy()
    expect(path.getAttribute('stroke')).toMatch(/^url\(#precip-snow-/)
    expect(path.getAttribute('d')).toMatch(/^M/)
    expect(document.querySelectorAll('linearGradient stop').length).toBeGreaterThan(1)
    expect(document.querySelector('rect')).toBeNull()
    expect(document.querySelector('[data-cloud="true"]')).toBeNull()
    expect(screen.queryByText('New snow')).toBeNull()
    expect(screen.queryByText('Accumulated')).toBeNull()
    expect(document.querySelector('.tick-overlay')).toBeNull()
    const ticks = [...document.querySelectorAll('svg .tick')].map((node) => Number(node.textContent)).filter((value) => Number.isFinite(value))
    expect(ticks.length).toBeGreaterThan(1)
    expect(Math.max(...ticks)).toBeGreaterThanOrEqual(10)
    const toggle = screen.getByRole('button', { name: /Snow from precip \(10:1\), cumulative/ })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(chartTipText(big[1], chart.series, [...chart.lines, chart.overlay], '24h')).toMatch(/Snow from precip \(10:1\), cumulative 12 · this hour 1\.1/)
    expect(chartTipText(big[1], chart.series, [...chart.lines, chart.overlay], '24h')).not.toMatch(/New snow/)
    expect(chartTipText(points[2], chart.series, [...chart.lines, chart.overlay], '24h')).toMatch(/this hour —/)
    expect(chartTipText(big[3], chart.series, chart.overlay, '24h')).toMatch(/Forecast accumulated 13\.1 · forecast \+12/)
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('path[data-series="precipSnowCumIn"]')).toBeNull()
    expect(screen.getAllByText('Forecast accumulated').length).toBeGreaterThan(0)
    fireEvent.click(toggle)
    expect(document.querySelector('path[data-series="precipSnowCumIn"]')).toBeTruthy()
  })

  it('keeps the accumulated snow axes unchanged when cloud cover is drawn', () => {
    class Observer {
      observe() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = Observer
    const chart = snowChartFor({ source: 'nwac', points: [{ precipSnowIn: 0 }] })
    const t0 = Date.parse('2026-12-10T20:00:00Z')
    const hour = 60 * 60 * 1000
    const base = [
      { t: t0, precipSnowCumIn: 0, forecastAccumIn: null },
      { t: t0 + hour, precipSnowCumIn: 1.1, forecastAccumIn: null },
      { t: t0 + 2 * hour, precipSnowCumIn: 1.1, forecastAccumIn: 1.1, forecastAddIn: 0 },
      { t: t0 + 4 * hour, forecast: true, forecastAccumIn: 13.1, forecastAddIn: 12 },
    ]
    const cloudy = base.map((point, index) => (index < 2 ? point : { ...point, cloudCoverPct: index === 2 ? 40 : 100 }))
    const props = {
      now: t0 + 2 * hour,
      kind: chart.kind,
      yLabel: chart.yLabel,
      min: chart.min,
      series: chart.series,
      lines: chart.lines,
      overlay: chart.overlay,
      range: '24h',
    }
    const snapshot = () => {
      const svg = document.querySelector('svg')
      return {
        height: svg.getAttribute('height'),
        viewBox: svg.getAttribute('viewBox'),
        ticks: [...svg.querySelectorAll('text.tick')]
          .filter((node) => !node.classList.contains('tick-x') && !node.classList.contains('now-label'))
          .map((node) => [node.textContent, node.getAttribute('x'), node.getAttribute('y')]),
        gridY: [...svg.querySelectorAll('line.grid-y')].map((node) => [node.getAttribute('x1'), node.getAttribute('x2'), node.getAttribute('y1')]),
        xLabels: [...svg.querySelectorAll('[data-xlabel="true"]')].map((node) => [node.textContent, node.getAttribute('x'), node.getAttribute('y')]),
        xTicks: [...svg.querySelectorAll('line.axis-tick')].map((node) => [node.getAttribute('x1'), node.getAttribute('y1'), node.getAttribute('y2')]),
        overlayTicks: svg.querySelectorAll('.tick-overlay').length,
      }
    }
    render(createElement(TimeChart, { ...props, points: base }))
    const before = snapshot()
    cleanup()
    render(createElement(TimeChart, { ...props, points: cloudy, cloudCover: true, cloudReady: true, cloudSource: 'NOAA NOMADS' }))
    expect(snapshot()).toEqual(before)
    expect(document.querySelector('.tick-overlay')).toBeNull()
    expect(screen.queryByText('100')).toBeNull()
    const bands = [...document.querySelectorAll('[data-cloud="true"]')]
    expect(bands.length).toBe(2)
    expect(Number(bands[1].getAttribute('height'))).toBeGreaterThan(Number(bands[0].getAttribute('height')))
    expect(Number(bands[1].getAttribute('height'))).toBeLessThanOrEqual(7)
    expect(screen.getByText('Cloud cover')).toBeTruthy()
    expect(screen.getByText('NOAA NOMADS')).toBeTruthy()
    expect(chartTipText(cloudy[3], chart.series, [...chart.lines, chart.overlay], '24h', true)).toMatch(/Cloud cover 100%/)
    expect(chartTipText(cloudy[0], chart.series, [...chart.lines, chart.overlay], '24h', true)).not.toMatch(/Cloud cover/)
  })

  it('colors a flat cumulative line by temperature, including hours above freezing', () => {
    class Observer {
      observe() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = Observer
    const t0 = Date.parse('2026-12-16T12:00:00Z')
    const hour = 60 * 60 * 1000
    const temps = [15, 32, 33, 41, null]
    const chart = snowChartFor({ source: 'nwac', points: [{ precipSnowIn: 0 }] })
    const points = temps.map((tempF, index) => ({
      t: t0 + index * hour,
      tempF,
      newSnowIn: 0,
      precipSnowIn: 0,
      precipSnowCumIn: 4,
    }))
    points.push({ t: t0 + 5 * hour, forecast: true, tempF: 22, newSnowIn: 0.2, forecastAccumIn: 5, forecastAddIn: 1 })
    render(
      createElement(TimeChart, {
        points,
        now: t0 + 4 * hour,
        kind: chart.kind,
        yLabel: chart.yLabel,
        min: chart.min,
        series: chart.series,
        lines: chart.lines,
        overlay: chart.overlay,
      }),
    )
    const path = document.querySelector('path[data-series="precipSnowCumIn"]')
    const ys = [...path.getAttribute('d').matchAll(/,([0-9.]+)/g)].map((match) => match[1])
    expect(new Set(ys).size).toBe(1)
    expect(path.getAttribute('d').split('L').length).toBeGreaterThan(3)
    const colors = [...document.querySelectorAll('linearGradient stop')].map((stop) => stop.getAttribute('stop-color'))
    expect(colors[0]).toBe(PRECIP_SNOW_COLORS.cold)
    expect(colors).toContain(PRECIP_SNOW_COLORS.freezing)
    expect(colors).toContain(PRECIP_SNOW_COLORS.thaw)
    expect(colors).toContain(PRECIP_SNOW_COLORS.warm)
    expect(colors.at(-1)).toBe(PRECIP_SNOW_COLORS.missing)
    expect(screen.getAllByText(/32°F dark purple/).length).toBeGreaterThan(0)
    expect(document.querySelector('.temp-scale')?.getAttribute('style') || '').toContain('#9333ea')
    const forecast = document.querySelector('path[data-series="forecastAccumIn"]')
    expect(forecast.getAttribute('stroke')).not.toBe('#ff9f43')
    expect(forecast.getAttribute('stroke-dasharray')).toBeNull()
  })

  it('colors forecast accumulated snow by the forecast temperature and shows the scale without the observed line', () => {
    class Observer {
      observe() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = Observer
    const t0 = Date.parse('2026-12-17T18:00:00Z')
    const hour = 60 * 60 * 1000
    const temps = [18, 32, 33, 45]
    let accum = 0
    const points = [{ t: t0, tempF: 18, newSnowIn: 0, forecastAccumIn: 0 }]
    for (const tempF of temps) {
      if (tempF <= 32) accum += 0.5
      points.push({
        t: t0 + points.length * hour,
        forecast: true,
        tempF,
        newSnowIn: tempF <= 32 ? 0.5 : 0,
        forecastAccumIn: accum,
      })
    }
    render(
      createElement(TimeChart, {
        points,
        now: t0,
        kind: NEW_SNOW_CHART.kind,
        yLabel: NEW_SNOW_CHART.yLabel,
        min: NEW_SNOW_CHART.min,
        series: NEW_SNOW_CHART.series,
        lines: [],
        overlay: NEW_SNOW_CHART.overlay,
      }),
    )
    const path = document.querySelector('path[data-series="forecastAccumIn"]')
    const ys = [...path.getAttribute('d').matchAll(/,([0-9.]+)/g)].map((match) => match[1])
    expect(new Set(ys.slice(-2)).size).toBe(1)
    expect(path.getAttribute('stroke')).toMatch(/^url\(#precip-snow-/)
    expect(path.getAttribute('stroke')).not.toBe('#ff9f43')
    const colors = [...document.querySelectorAll('linearGradient stop')].map((stop) => stop.getAttribute('stop-color'))
    expect(colors).toContain(PRECIP_SNOW_COLORS.cold)
    expect(colors).toContain(PRECIP_SNOW_COLORS.freezing)
    expect(colors).toContain(PRECIP_SNOW_COLORS.thaw)
    expect(colors).toContain(PRECIP_SNOW_COLORS.warm)
    expect(screen.getAllByText('Forecast accumulated').length).toBeGreaterThan(0)
    expect(screen.getByText(PRECIP_SNOW_SCALE)).toBeTruthy()
    expect(document.querySelector('path[data-series="precipSnowCumIn"]')).toBeNull()
  })

  it('draws a dashed upper-sensor line and scales the right axis to the larger total', () => {
    class Observer {
      observe() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = Observer
    const row = {
      source: 'nwac',
      upperSnow: { name: 'Mt. Hood Meadows - Blue', elevationFt: 6540, stid: '42' },
      points: [{ precipSnowUpperIn: 2 }],
    }
    const chart = snowChartFor(row)
    const lines = chart.lines
    expect(lines.map((item) => item.key)).toEqual(['precipSnowCumIn', 'precipSnowUpperCumIn'])
    expect(lines[1].dash).toBe(true)
    expect(lines[1].label).toBe('Upper sensor (Mt. Hood Meadows - Blue, 6,540 ft)')
    expect(snowLinesFor({ source: 'nwac', points: [{ precipSnowIn: 0 }] })).toHaveLength(1)
    expect(snowChartFor({ source: 'snotel', upperSnow: row.upperSnow, points: row.points }).series.map((item) => item.key)).toEqual(['newSnowIn'])
    expect(snowLinesFor({ source: 'snotel', upperSnow: row.upperSnow, points: row.points })).toEqual([])
    const t0 = Date.parse('2026-12-16T18:00:00Z')
    const hour = 60 * 60 * 1000
    const points = [0, 1, 2].map((index) => ({
      t: t0 + index * hour,
      tempF: 34,
      upperTempF: 28,
      newSnowIn: 0,
      precipSnowIn: 0,
      precipSnowCumIn: 1,
      precipSnowUpperIn: index === 0 ? 4 : 4,
      precipSnowUpperCumIn: 12,
    }))
    render(
      createElement(TimeChart, {
        points,
        now: t0 + hour,
        kind: chart.kind,
        yLabel: chart.yLabel,
        min: chart.min,
        series: chart.series,
        lines,
        overlay: chart.overlay,
      }),
    )
    const base = document.querySelector('path[data-series="precipSnowCumIn"]')
    const upper = document.querySelector('path[data-series="precipSnowUpperCumIn"]')
    expect(base.getAttribute('stroke')).toMatch(/^url\(#precip-snow-/)
    expect(base.getAttribute('stroke-dasharray')).toBeNull()
    expect(upper.getAttribute('stroke')).toMatch(/^url\(#precip-snow-/)
    expect(upper.getAttribute('stroke')).not.toBe(base.getAttribute('stroke'))
    expect(upper.getAttribute('stroke-dasharray')).toBe('7 4')
    expect(document.querySelectorAll('linearGradient').length).toBe(2)
    const ticks = [...document.querySelectorAll('.tick')].map((node) => Number(node.textContent)).filter((value) => Number.isFinite(value))
    expect(Math.max(...ticks)).toBeGreaterThanOrEqual(12)
    expect(document.querySelector('.tick-overlay')).toBeNull()
    expect(screen.getByRole('button', { name: /Upper sensor \(Mt\. Hood Meadows - Blue, 6,540 ft\)/ })).toBeTruthy()
    expect(screen.getByText('dashed · same temperature colors')).toBeTruthy()
  })

  it('uses the selected range for the x-axis instead of the longest series', () => {
    class Observer {
      observe() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = Observer
    const now = Date.parse('2026-12-11T18:00:00Z')
    const hour = 60 * 60 * 1000
    const domain = chartDomain(now, 24)
    const points = [
      { t: domain.t0, tempF: 20 },
      { t: now, tempF: 21, forecastAccumIn: 0 },
      { t: domain.t1, tempF: 22, forecast: true, forecastAccumIn: 1 },
    ]
    render(
      createElement(TimeChart, {
        points,
        now,
        domain,
        range: '24h',
        yLabel: '°F',
        series: [{ key: 'tempF', color: '#f0a090', label: 'Temp' }],
      }),
    )
    const svg = document.querySelector('svg')
    expect(Number(svg.getAttribute('data-t0'))).toBe(domain.t0)
    expect(Number(svg.getAttribute('data-t1'))).toBe(domain.t1)
    expect(Number(svg.getAttribute('data-t1')) - Number(svg.getAttribute('data-t0'))).toBe(48 * hour)
    const week = chartDomain(now, 168)
    cleanup()
    render(
      createElement(TimeChart, {
        points: [
          { t: week.t0, tempF: 20 },
          { t: now, tempF: 21 },
          { t: week.t1, tempF: 22, forecast: true },
        ],
        now,
        domain: week,
        range: '7d',
        yLabel: '°F',
        series: [{ key: 'tempF', color: '#f0a090', label: 'Temp' }],
      }),
    )
    const wider = document.querySelector('svg')
    expect(Number(wider.getAttribute('data-t1')) - Number(wider.getAttribute('data-t0'))).toBe(336 * hour)
    expect(Number(wider.getAttribute('data-t1')) - Number(wider.getAttribute('data-t0'))).toBeGreaterThan(48 * hour)
  })

  it('draws 12-hour gridlines, night bands, and a now marker', () => {
    class Observer {
      observe() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = Observer
    const t0 = pacificWallTime(2026, 12, 14, 0)
    const hour = 60 * 60 * 1000
    const now = t0 + 18 * hour
    render(
      createElement(TimeChart, {
        points: [
          { t: t0, tempF: 30 },
          { t: now, tempF: 28 },
          { t: t0 + 48 * hour, tempF: 26, forecast: true },
        ],
        now,
        domain: { t0, t1: t0 + 48 * hour },
        range: '24h',
        lat: 45.331,
        lon: -121.667,
        yLabel: '°F',
        series: [{ key: 'tempF', color: '#f0a090', label: 'Temp' }],
      }),
    )
    const grid = [...document.querySelectorAll('.grid-x')].map((node) => node.getAttribute('data-hour'))
    expect(grid.length).toBeGreaterThan(2)
    expect(grid.every((hourOfDay) => hourOfDay === '0' || hourOfDay === '12')).toBe(true)
    const ticks = [...document.querySelectorAll('.axis-tick')].map((node) => node.getAttribute('data-tick'))
    expect(ticks).toEqual(expect.arrayContaining(['0', '4', '8', '12', '16', '20']))
    expect([...document.querySelectorAll('[data-xlabel="true"]')].some((node) => node.textContent === '12p' || node.textContent === '4a')).toBe(true)
    expect(document.querySelectorAll('.night').length).toBeGreaterThan(0)
    expect(document.querySelector('.grid-y')).toBeTruthy()
    expect(document.querySelector('.now-marker')).toBeTruthy()
    const night = document.querySelector('.night')
    const nowLine = document.querySelector('.now-marker')
    expect(night.compareDocumentPosition(nowLine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('zooms with ctrl-wheel and shows Reset zoom only while zoomed', () => {
    class Observer {
      observe() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = Observer
    const t0 = Date.parse('2026-12-14T08:00:00Z')
    const hour = 60 * 60 * 1000
    const full = { t0, t1: t0 + 48 * hour }
    function Harness() {
      const [domain, setDomain] = useState(full)
      return createElement(TimeChart, {
        points: [
          { t: t0, tempF: 20 },
          { t: t0 + 24 * hour, tempF: 40 },
          { t: t0 + 48 * hour, tempF: 22 },
        ],
        domain,
        fullDomain: full,
        onDomainChange: setDomain,
        range: '24h',
        yLabel: '°F',
        series: [{ key: 'tempF', color: '#f0a090', label: 'Temp' }],
      })
    }
    render(createElement(Harness))
    expect(screen.queryByRole('button', { name: 'Reset zoom' })).toBeNull()
    const svg = document.querySelector('svg')
    svg.getBoundingClientRect = () => ({ left: 0, width: 640, top: 0, height: 176, right: 640, bottom: 176 })
    fireEvent.wheel(svg, { ctrlKey: true, deltaY: -80, clientX: 320 })
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toBeTruthy()
    expect(Number(svg.getAttribute('data-t1')) - Number(svg.getAttribute('data-t0'))).toBeLessThan(48 * hour)
    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }))
    expect(screen.queryByRole('button', { name: 'Reset zoom' })).toBeNull()
    expect(Number(document.querySelector('svg').getAttribute('data-t0'))).toBe(full.t0)
  })

  it('pinches to zoom, pans with one finger, and keeps a tap for the readout', () => {
    class Observer {
      observe() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = Observer
    const t0 = Date.parse('2026-12-14T08:00:00Z')
    const hour = 60 * 60 * 1000
    const full = { t0, t1: t0 + 48 * hour }
    function Harness() {
      const [domain, setDomain] = useState(full)
      const chart = (label) =>
        createElement(TimeChart, {
          points: Array.from({ length: 49 }, (_, index) => ({ t: t0 + index * hour, tempF: 20 + (index % 5) })),
          domain,
          fullDomain: full,
          onDomainChange: setDomain,
          range: '24h',
          yLabel: label,
          series: [{ key: 'tempF', color: '#f0a090', label: 'Temp' }],
        })
      return createElement('div', null, chart('°F'), chart('Wind'))
    }
    render(createElement(Harness))
    const svgs = [...document.querySelectorAll('svg')]
    for (const svg of svgs) {
      svg.getBoundingClientRect = () => ({ left: 0, width: 640, top: 0, height: 176, right: 640, bottom: 176 })
    }
    const span = () => Number(svgs[0].getAttribute('data-t1')) - Number(svgs[0].getAttribute('data-t0'))
    const send = (svg, type, pointerId, clientX, clientY) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        buttons: type === 'pointerup' ? 0 : 1,
      })
      Object.defineProperty(event, 'pointerId', { value: pointerId })
      Object.defineProperty(event, 'pointerType', { value: 'touch' })
      act(() => {
        svg.dispatchEvent(event)
      })
    }

    send(svgs[0], 'pointerdown', 1, 220, 80)
    send(svgs[0], 'pointerdown', 2, 420, 80)
    send(svgs[0], 'pointermove', 1, 160, 80)
    send(svgs[0], 'pointermove', 2, 480, 80)
    send(svgs[0], 'pointerup', 1, 160, 80)
    send(svgs[0], 'pointerup', 2, 480, 80)
    expect(span()).toBeLessThan(48 * hour)
    expect(svgs[1].getAttribute('data-t0')).toBe(svgs[0].getAttribute('data-t0'))
    expect(svgs[1].getAttribute('data-t1')).toBe(svgs[0].getAttribute('data-t1'))

    const zoomedT0 = Number(svgs[0].getAttribute('data-t0'))
    send(svgs[0], 'pointerdown', 3, 400, 80)
    send(svgs[0], 'pointermove', 3, 280, 84)
    send(svgs[0], 'pointerup', 3, 280, 84)
    expect(Number(svgs[0].getAttribute('data-t0'))).toBeGreaterThan(zoomedT0)
    expect(svgs[1].getAttribute('data-t0')).toBe(svgs[0].getAttribute('data-t0'))
    expect(document.querySelector('.chart-tip')).toBeNull()

    const beforeVertical = svgs[0].getAttribute('data-t0')
    send(svgs[0], 'pointerdown', 4, 320, 40)
    send(svgs[0], 'pointermove', 4, 324, 120)
    send(svgs[0], 'pointerup', 4, 324, 120)
    expect(svgs[0].getAttribute('data-t0')).toBe(beforeVertical)

    send(svgs[0], 'pointerdown', 6, 320, 80)
    send(svgs[0], 'pointerup', 6, 320, 80)
    expect(document.querySelector('.chart-tip')?.textContent?.length).toBeGreaterThan(0)

    send(svgs[0], 'pointerdown', 5, 200, 70)
    send(svgs[0], 'pointermove', 5, -400, 72)
    send(svgs[0], 'pointerup', 5, -400, 72)
    expect(Number(svgs[0].getAttribute('data-t0'))).toBeGreaterThanOrEqual(full.t0)
    expect(Number(svgs[0].getAttribute('data-t1'))).toBeLessThanOrEqual(full.t1)
    expect(Number(svgs[0].getAttribute('data-t1'))).toBe(full.t1)

    send(svgs[0], 'pointerdown', 7, 320, 80)
    send(svgs[0], 'pointerup', 7, 320, 80)
    send(svgs[0], 'pointerdown', 8, 322, 81)
    send(svgs[0], 'pointerup', 8, 322, 81)
    expect(screen.queryByRole('button', { name: 'Reset zoom' })).toBeNull()
    expect(span()).toBe(48 * hour)
  })

  it('does not pan or trap a horizontal drag while the chart shows the full range', () => {
    class Observer {
      observe() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = Observer
    const t0 = Date.parse('2026-12-14T08:00:00Z')
    const hour = 60 * 60 * 1000
    const full = { t0, t1: t0 + 48 * hour }
    function Harness() {
      const [domain, setDomain] = useState(full)
      return createElement(TimeChart, {
        points: [
          { t: t0, tempF: 20 },
          { t: t0 + 48 * hour, tempF: 22 },
        ],
        domain,
        fullDomain: full,
        onDomainChange: setDomain,
        range: '24h',
        yLabel: '°F',
        series: [{ key: 'tempF', color: '#f0a090', label: 'Temp' }],
      })
    }
    render(createElement(Harness))
    const svg = document.querySelector('svg')
    svg.getBoundingClientRect = () => ({ left: 0, width: 640, top: 0, height: 176, right: 640, bottom: 176 })
    const send = (type, clientX, clientY) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        buttons: type === 'pointerup' ? 0 : 1,
      })
      Object.defineProperty(event, 'pointerId', { value: 1 })
      Object.defineProperty(event, 'pointerType', { value: 'touch' })
      act(() => {
        svg.dispatchEvent(event)
      })
    }
    send('pointerdown', 400, 80)
    send('pointermove', 240, 82)
    send('pointerup', 240, 82)
    expect(Number(svg.getAttribute('data-t0'))).toBe(full.t0)
    expect(Number(svg.getAttribute('data-t1'))).toBe(full.t1)
    expect(screen.queryByRole('button', { name: 'Reset zoom' })).toBeNull()
  })
})
