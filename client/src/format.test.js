import { TileLayer } from 'leaflet'
import { describe, expect, it } from 'vitest'
import {
  BASEMAPS,
  METRICS,
  RANGES,
  STATS,
  basemapById,
  colorFor,
  chartDomain,
  clipPlot,
  hoursFor,
  matchesQuery,
  readingFor,
  statCap,
  statReading,
  tileLayerProps,
  withDisplayCoords,
  withForecast,
} from './format'

const PROVIDERS = [
  ['topo', 'opentopomap.org', '{z}/{x}/{y}'],
  ['usgs', 'basemap.nationalmap.gov', '{z}/{y}/{x}'],
  ['streets', 'tile.openstreetmap.org', '{z}/{x}/{y}'],
  ['satellite', 'server.arcgisonline.com', '{z}/{y}/{x}'],
]

describe('basemap providers', () => {
  it('offers OpenTopoMap by default plus USGS, streets, and satellite', () => {
    expect(BASEMAPS.map((item) => item.id)).toEqual(['topo', 'usgs', 'streets', 'satellite'])
    expect(basemapById(undefined).id).toBe('topo')
    expect(basemapById('nope').id).toBe('topo')
  })

  it('gives every provider a url and a non-empty attribution', () => {
    for (const layer of BASEMAPS) {
      expect(layer.url).toMatch(/^https:\/\//)
      expect(layer.attribution.trim().length).toBeGreaterThan(0)
      expect(layer.maxZoom).toBeGreaterThanOrEqual(16)
    }
  })

  it('points each provider at its own tile template', () => {
    const urls = new Set()
    for (const [id, host, order] of PROVIDERS) {
      const layer = basemapById(id)
      expect(layer.url).toContain(host)
      expect(layer.url).toContain(order)
      urls.add(layer.url)
    }
    expect(urls.size).toBe(PROVIDERS.length)
  })

  it('does not hand Leaflet an empty subdomains option', () => {
    for (const layer of BASEMAPS) {
      const props = tileLayerProps(layer.id)
      expect(props.url).toBe(layer.url)
      expect(props.attribution).toBe(layer.attribution)
      if ('subdomains' in props) {
        expect(props.subdomains).toBe('abc')
        expect(props.url).toContain('{s}')
      } else {
        expect(props.url).not.toContain('{s}')
      }
    }
    expect(tileLayerProps('streets').referrerPolicy).toBe('origin')
    expect(tileLayerProps('topo').subdomains).toBe('abc')
  })

  it('builds a real tile URL for every provider, including ones without {s}', () => {
    for (const layer of BASEMAPS) {
      const { url, ...options } = tileLayerProps(layer.id)
      const tiles = new TileLayer(url, options)
      tiles._tileZoom = 7
      const tileUrl = tiles.getTileUrl({ x: 20, y: 45 })
      expect(tileUrl).not.toMatch(/\{/)
      expect(tileUrl).toContain('/7/')
      expect(tileUrl).toContain(layer.url.split('/')[2].replace('{s}.', ''))
    }
  })

  it('documents that an explicit undefined subdomains option crashes Leaflet', () => {
    const tiles = new TileLayer('https://example.test/{z}/{x}/{y}.png', { subdomains: undefined })
    tiles._tileZoom = 7
    expect(() => tiles.getTileUrl({ x: 20, y: 45 })).toThrow()
  })
})

describe('map stat and plot metrics', () => {
  it('colors pins by 7-day new snow, 24-hour new snow, or depth', () => {
    expect(STATS.map((item) => item.id)).toEqual(['snow7d', 'snow24', 'depth', 'fcst24', 'fcst48', 'fcst7d', 'fcst10d'])
    expect(statReading({ snow7d: 12, snow7dEst: true, depth: 40 }, 'snow7d')).toEqual({ value: 12, estimated: true })
    expect(statReading({ depth: 40 }, 'depth')).toEqual({ value: 40, estimated: false })
    expect(statReading(null, 'depth')).toEqual({ value: null, estimated: false })
    expect(readingFor('fcst24', { snow24: 3 }, { snow24: 8 })).toEqual({ value: 8, estimated: false })
    expect(readingFor('fcst7d', null, null)).toEqual({ value: null, estimated: false })
    expect(readingFor('depth', { depth: 40 }, { snow24: 8 })).toEqual({ value: 40, estimated: false })
    expect(statCap('fcst24')).toBe(16)
    expect(statCap('fcst48')).toBe(24)
    expect(statCap('fcst7d')).toBe(40)
    expect(statCap('fcst10d')).toBe(60)
    expect(colorFor(null, 'depth')).toBe('#66788a')
    expect(colorFor(0, 'snow7d')).toMatch(/^rgb/)
    expect(colorFor(0, 'fcst24')).toMatch(/^rgb/)
  })

  it('continues observed lines with forecast steps after now', () => {
    const now = Date.parse('2026-12-10T12:00:00Z')
    const points = withForecast(
      [
        { t: now - 3600000, tempF: 30, precipCumIn: 1.5, newSnowIn: 0.2 },
        { t: now + 3600000, tempF: 31, precipCumIn: 1.6, newSnowIn: 0.1 },
      ],
      [
        {
          t: now + 3 * 3600000,
          stepMs: 3 * 3600000,
          snowIn: 3,
          precipIn: 0.3,
          tempF: 28,
          windMph: 10,
          gustMph: 18,
          windDir: 270,
          freezingFt: 4000,
          cloudCoverPct: 64,
        },
      ],
      now,
    )
    expect(points.map((point) => point.t)).toEqual([now - 3600000, now + 3600000, now + 2 * 3600000, now + 3 * 3600000])
    expect(points[0].forecast).toBe(false)
    expect(points[1].forecast).toBe(true)
    expect(points[1].newSnowIn).toBe(1)
    expect(points[1].precipCumIn).toBeCloseTo(1.6)
    expect(points[3].precipCumIn).toBeCloseTo(1.8)
    expect(points[3].tempF).toBe(28)
    expect(points[3].freezingFt).toBe(4000)
    expect(points[0].cloudCoverPct).toBeUndefined()
    expect(points[1].cloudCoverPct).toBe(64)
    expect(points[3].cloudCoverPct).toBe(64)
    expect(points.filter((point) => point.t > now).every((point) => point.forecast)).toBe(true)
  })

  it('offers one plot metric per reading the networks report', () => {
    expect(METRICS.map((item) => item.id)).toEqual(['newsnow', 'depth', 'precip', 'temp', 'wind', 'dir', 'swe'])
  })

  it('each plot range is a distinct past-plus-future window and drops the forecast tail', () => {
    const now = Date.parse('2026-12-11T18:00:00Z')
    const hour = 60 * 60 * 1000
    const spans = RANGES.map((item) => {
      const domain = chartDomain(now, item.hours)
      return [item.id, (domain.t1 - domain.t0) / hour]
    })
    expect(spans).toEqual([
      ['24h', 48],
      ['3d', 144],
      ['7d', 336],
      ['10d', 480],
      ['14d', 672],
    ])
    const observed = []
    for (let index = 400; index >= 0; index -= 1) {
      observed.push({
        t: now - index * hour,
        precipHourIn: 0.1,
        precipSnowIn: index % 2 === 0 ? 0.2 : 0,
        precipCumIn: 40,
        precipSnowCumIn: 80,
        forecastAccumIn: index === 0 ? 0 : null,
      })
    }
    const forecast = []
    for (let index = 1; index <= 384; index += 1) {
      forecast.push({ t: now + index * hour, forecast: true, newSnowIn: 0.1, precipHourIn: 0.05, forecastAccumIn: index * 0.1 })
    }
    const combined = [...observed, ...forecast]
    const widths = []
    for (const item of RANGES) {
      const domain = chartDomain(now, item.hours)
      const points = clipPlot(combined, domain.t0, domain.t1)
      expect(points[0].t).toBe(domain.t0)
      expect(points.at(-1).t).toBe(domain.t1)
      expect(points[0].precipSnowCumIn).toBe(points[0].precipSnowIn)
      expect(points[0].precipSnowCumIn).toBeLessThan(1)
      expect(points.find((point) => point.t === now).forecastAccumIn).toBe(0)
      expect(points.some((point) => point.t > domain.t1)).toBe(false)
      expect(points.some((point) => point.t < domain.t0)).toBe(false)
      widths.push(points.at(-1).t - points[0].t)
    }
    expect(widths[0]).toBeLessThan(widths[1])
    expect(widths[1]).toBeLessThan(widths[2])
    expect(widths[2]).toBeLessThan(widths[3])
    expect(widths[3]).toBeLessThan(widths[4])
  })

  it('maps the plot ranges onto hour windows', () => {
    expect(RANGES.map((item) => [item.id, item.hours])).toEqual([
      ['24h', 24],
      ['3d', 72],
      ['7d', 168],
      ['10d', 240],
      ['14d', 336],
    ])
    expect(hoursFor('10d')).toBe(240)
    expect(hoursFor('14d')).toBe(336)
    expect(hoursFor('nope')).toBe(168)
  })

  it('nudges stations that share a coordinate so both pins stay visible', () => {
    const placed = withDisplayCoords([
      { id: 'a', name: 'Ridge', lat: 47, lon: -121, elevationFt: 3000 },
      { id: 'b', name: 'Base', lat: 47, lon: -121, elevationFt: 2000 },
    ])
    expect(placed).toHaveLength(2)
    expect(placed[0].displayLat).not.toBe(placed[1].displayLat)
  })

  it('restarts the upper 10:1 total at the left edge and keeps a warm base hour at zero', () => {
    const hour = 60 * 60 * 1000
    const points = clipPlot(
      [
        { t: 0, precipSnowIn: 4, precipSnowUpperIn: 4, upperTempF: 20 },
        { t: hour, precipSnowIn: 0, precipSnowUpperIn: 2, upperTempF: 28, tempF: 34 },
        { t: 2 * hour, precipSnowIn: 1, precipSnowUpperIn: null, upperTempF: null, tempF: 30 },
      ],
      hour,
      2 * hour,
    )
    expect(points.map((point) => point.precipSnowCumIn)).toEqual([0, 1])
    expect(points.map((point) => point.precipSnowUpperCumIn)).toEqual([2, 2])
  })

  it('matches a station search across name and source', () => {
    const station = { name: 'Paradise', state: 'WA', source: 'snotel', county: 'Pierce', operator: 'NRCS' }
    expect(matchesQuery(station, 'paradise snotel')).toBe(true)
    expect(matchesQuery(station, 'hood')).toBe(false)
    expect(matchesQuery(station, '  ')).toBe(true)
  })
})
