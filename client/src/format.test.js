import { TileLayer } from 'leaflet'
import { describe, expect, it } from 'vitest'
import {
  BASEMAPS,
  METRICS,
  RANGES,
  STATS,
  basemapById,
  colorFor,
  hoursFor,
  matchesQuery,
  statReading,
  tileLayerProps,
  withDisplayCoords,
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
    expect(STATS.map((item) => item.id)).toEqual(['snow7d', 'snow24', 'depth'])
    expect(statReading({ snow7d: 12, snow7dEst: true, depth: 40 }, 'snow7d')).toEqual({ value: 12, estimated: true })
    expect(statReading({ depth: 40 }, 'depth')).toEqual({ value: 40, estimated: false })
    expect(statReading(null, 'depth')).toEqual({ value: null, estimated: false })
    expect(colorFor(null, 'depth')).toBe('#66788a')
    expect(colorFor(0, 'snow7d')).toMatch(/^rgb/)
  })

  it('offers one plot metric per reading the networks report', () => {
    expect(METRICS.map((item) => item.id)).toEqual(['newsnow', 'depth', 'precip', 'temp', 'wind', 'dir', 'swe'])
  })

  it('maps the plot ranges onto hour windows', () => {
    expect(RANGES.map((item) => [item.id, item.hours])).toEqual([
      ['24h', 24],
      ['3d', 72],
      ['7d', 168],
      ['14d', 336],
    ])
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

  it('matches a station search across name and source', () => {
    const station = { name: 'Paradise', state: 'WA', source: 'snotel', county: 'Pierce', operator: 'NRCS' }
    expect(matchesQuery(station, 'paradise snotel')).toBe(true)
    expect(matchesQuery(station, 'hood')).toBe(false)
    expect(matchesQuery(station, '  ')).toBe(true)
  })
})
