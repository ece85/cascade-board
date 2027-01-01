import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tileLayerProps } from './format'
import MapView from './MapView'

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }) => <div data-testid="leaflet-map">{children}</div>,
  TileLayer: (props) => (
    <div
      data-testid="tile-layer"
      data-url={props.url}
      data-attribution={props.attribution}
      data-subdomains={'subdomains' in props ? props.subdomains : ''}
      data-has-subdomains={String('subdomains' in props)}
      data-referrer-policy={props.referrerPolicy || ''}
    />
  ),
  CircleMarker: ({ children }) => (
    <div data-testid="station-marker" data-pane="overlay">
      {children}
    </div>
  ),
  Popup: ({ children }) => <div>{children}</div>,
  Tooltip: ({ children, className }) => <div className={className}>{children}</div>,
  ScaleControl: () => <div data-testid="scale" />,
  ZoomControl: () => <div data-testid="zoom" />,
  useMap: () => ({
    getZoom: () => 9,
    getBounds: () => ({ pad: () => ({ contains: () => true }) }),
    on() {},
    off() {},
    invalidateSize() {},
    flyTo() {},
  }),
}))

const stations = [
  { id: 'nwac:1', name: 'Alpental Base', lat: 47.44, lon: -121.42, source: 'nwac', elevationFt: 3100 },
  { id: 'snotel:1', name: 'Paradise', lat: 46.79, lon: -121.74, source: 'snotel', elevationFt: 5130 },
]

function renderMap(basemap, onBasemap = () => {}) {
  return render(
    <MapView
      active
      stations={stations}
      summary={{ byId: { 'nwac:1': { snow7d: 20, depth: 60 } } }}
      stat="snow7d"
      basemap={basemap}
      selected={new Set(['nwac:1'])}
      onToggle={() => {}}
      onStat={() => {}}
      onBasemap={onBasemap}
      search=""
      onSearch={() => {}}
      flyTarget={null}
    />,
  )
}

afterEach(() => cleanup())

describe('MapView basemap switching', () => {
  it('shows exactly one base layer and keeps station markers mounted', () => {
    const { rerender } = renderMap('topo')
    expect(screen.getAllByTestId('tile-layer')).toHaveLength(1)
    expect(screen.getAllByTestId('station-marker').length).toBe(stations.length)
    expect(screen.getByTestId('tile-layer').getAttribute('data-url')).toBe(tileLayerProps('topo').url)
    expect(screen.getByTestId('tile-layer').getAttribute('data-has-subdomains')).toBe('true')

    for (const id of ['usgs', 'streets', 'satellite', 'topo', 'usgs']) {
      rerender(
        <MapView
          active
          stations={stations}
          summary={{ byId: {} }}
          stat="depth"
          basemap={id}
          selected={new Set()}
          onToggle={() => {}}
          onStat={() => {}}
          onBasemap={() => {}}
          search=""
          onSearch={() => {}}
          flyTarget={null}
        />,
      )
      const tiles = screen.getAllByTestId('tile-layer')
      expect(tiles).toHaveLength(1)
      expect(tiles[0].getAttribute('data-url')).toBe(tileLayerProps(id).url)
      expect(tiles[0].getAttribute('data-attribution')).toBe(tileLayerProps(id).attribution)
      expect(tiles[0].getAttribute('data-has-subdomains')).toBe(id === 'topo' ? 'true' : 'false')
      expect(screen.getByTestId('map-view').getAttribute('data-basemap')).toBe(id)
      expect(screen.getAllByTestId('station-marker')).toHaveLength(stations.length)
      expect(screen.getByTestId('scale')).toBeTruthy()
      expect(screen.getByTestId('zoom')).toBeTruthy()
    }
  })

  it('reports the chosen provider from the basemap menu', () => {
    const onBasemap = vi.fn()
    renderMap('topo', onBasemap)
    const menu = screen.getByRole('combobox', { name: 'Basemap' })
    fireEvent.change(menu, { target: { value: 'satellite' } })
    expect(onBasemap).toHaveBeenCalledWith('satellite')
    expect(menu.value).toBe('topo')
  })

  it('adds a resort logo beside the snowfall label only in ski mode', () => {
    const { rerender } = renderMap('topo')
    expect(document.querySelector('.pin-label-logo')).toBe(null)
    expect(document.querySelector('.pin-label-fallback')).toBe(null)

    rerender(
      <MapView
        active
        stations={stations}
        summary={{ byId: { 'nwac:1': { snow7d: 20, depth: 60 } } }}
        stat="snow7d"
        basemap="topo"
        selected={new Set(['nwac:1'])}
        onToggle={() => {}}
        onStat={() => {}}
        onBasemap={() => {}}
        search=""
        onSearch={() => {}}
        flyTarget={null}
        skiMode
      />,
    )
    const logo = document.querySelector('.pin-label-logo')
    expect(logo).toBeTruthy()
    expect(logo.getAttribute('src')).toBe('/resort-logos/alpental.png')
    expect(logo.closest('.pin-label')?.textContent).toContain('20')
  })

  it('uses the neutral initials mark when a resort icon could not be saved', () => {
    render(
      <MapView
        active
        stations={[{ id: 'nwac:28', name: 'Crystal Mountain Base', lat: 46.93, lon: -121.47, source: 'nwac', elevationFt: 4400 }]}
        summary={{ byId: { 'nwac:28': { snow7d: 12 } } }}
        stat="snow7d"
        basemap="topo"
        selected={new Set()}
        onToggle={() => {}}
        onStat={() => {}}
        onBasemap={() => {}}
        search=""
        onSearch={() => {}}
        flyTarget={null}
        skiMode
      />,
    )
    expect(document.querySelector('.pin-label-logo')).toBe(null)
    expect(document.querySelector('.pin-label-fallback')?.textContent).toContain('CM')
    expect(screen.getByText('12')).toBeTruthy()
  })
})
