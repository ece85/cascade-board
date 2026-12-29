import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RadarMap, { resetRadarShare } from './RadarMap'
import { DEFAULT_RADAR, reachForStation } from './radar'

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children, dragging, touchZoom }) => (
    <div data-testid="radar-leaflet" data-dragging={String(dragging)} data-touch-zoom={String(touchZoom)}>
      {children}
    </div>
  ),
  TileLayer: (props) => <div data-testid="tile-layer" data-url={props.url} />,
  WMSTileLayer: (props) => (
    <div data-testid="wms-layer" data-url={props.url} data-layers={props.layers} data-time={props.params?.time || ''} />
  ),
  Circle: () => <div data-testid="radar-reach-ring" />,
  CircleMarker: ({ children }) => <div data-testid="radar-marker">{children}</div>,
  Tooltip: ({ children }) => <div>{children}</div>,
  ZoomControl: () => <div data-testid="radar-zoom" />,
  useMap: () => ({
    invalidateSize() {},
    fitBounds() {},
    on() {},
    off() {},
    dragging: { disable() {}, enable() {} },
    touchZoom: { disable() {}, enable() {} },
    scrollWheelZoom: { disable() {}, enable() {} },
    boxZoom: { disable() {} },
    doubleClickZoom: { disable() {}, enable() {} },
  }),
}))

const station = { id: 'nwac:43', name: 'Mt. Hood Meadows Base', lat: 45.331, lon: -121.711 }
const reach = reachForStation(station, { speedMph: 40, fromDir: 250, sourceLabel: 'Open-Meteo 700 hPa' })

beforeEach(() => {
  resetRadarShare()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ...DEFAULT_RADAR,
        observedAt: '2026-12-29T16:04:00.000Z',
        typeObservedAt: '2026-12-29T16:04:00.000Z',
        intensityObservedAt: '2026-12-29T16:03:50.000Z',
        frames: ['2026-12-29T16:02:00.000Z', '2026-12-29T16:04:00.000Z'],
        intensityFrames: ['2026-12-29T16:01:40.000Z', '2026-12-29T16:03:50.000Z'],
        fill: {
          kind: 'tms',
          url: 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/hrrr::REFP-F0120-202612291600/{z}/{x}/{y}.png',
          validAt: new Date().toISOString(),
          legend: [
            { id: 'rain', label: 'Rain', color: '#228a44' },
            { id: 'snow', label: 'Snow', color: '#0080aa' },
          ],
        },
      }),
    })),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('station radar map', () => {
  it('shows one station, the 2-hour reach, intensity, precip type, and current HRRR fill', async () => {
    render(<RadarMap station={station} reach={reach} compact active />)
    expect(screen.getByRole('heading', { name: 'Radar' })).toBeTruthy()
    expect(screen.getByTestId('radar-reach').textContent).toMatch(/2 h reach 80 mi/)
    expect(screen.getByTestId('radar-reach').textContent).toMatch(/40 mph from W/)
    expect(screen.getByTestId('radar-legend').textContent).toMatch(/Snow/)
    expect(screen.getByTestId('radar-marker').textContent).toMatch(/Mt\. Hood Meadows Base/)
    expect(screen.getByTestId('radar-reach-ring')).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByTestId('radar-time').textContent).toMatch(/Observed/)
      expect(screen.getByTestId('radar-time').textContent).toMatch(/P[DS]T/)
      expect(screen.getByTestId('radar-fill-time').textContent).toMatch(/HRRR model valid/)
      expect(screen.getByTestId('radar-fill-time').textContent).toMatch(/P[DS]T/)
    })
    const layers = screen.getAllByTestId('wms-layer').map((node) => node.getAttribute('data-layers'))
    expect(layers).not.toContain('IMERG_Precipitation_Rate')
    expect(layers).toContain('conus_bref_qcd')
    expect(layers).toContain('conus_pcpn_typ')
    const tiles = screen.getAllByTestId('tile-layer').map((node) => node.getAttribute('data-url'))
    expect(tiles.some((url) => url && url.includes('hrrr::REFP-F0120'))).toBe(true)
    expect(screen.getByTestId('radar-fill-legend').textContent).toMatch(/Snow/)
    expect(screen.getByTestId('radar-source').textContent).toMatch(/HRRR model fill/)
    expect(screen.getByTestId('radar-source').textContent).not.toMatch(/IMERG/)
  })

  it('omits stale offshore fill and says coverage ends there', async () => {
    fetch.mockImplementation(async () => ({
      ok: true,
      json: async () => ({
        ...DEFAULT_RADAR,
        observedAt: '2026-12-29T16:04:00.000Z',
        fill: {
          kind: 'tms',
          url: 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/hrrr::REFP-F0000-202612281600/{z}/{x}/{y}.png',
          validAt: '2026-12-28T16:00:00.000Z',
        },
      }),
    }))
    render(<RadarMap station={station} reach={reach} active />)
    await waitFor(() => {
      expect(screen.getByTestId('radar-time').textContent).toMatch(/Observed/)
      expect(screen.getByTestId('radar-fill-time').textContent).toMatch(/No current offshore fill/)
      const tiles = screen.getAllByTestId('tile-layer').map((node) => node.getAttribute('data-url') || '')
      expect(tiles.some((url) => url.includes('hrrr::REFP'))).toBe(false)
    })
    expect(screen.getByTestId('radar-source').textContent).toMatch(/coverage ends where echoes stop/)
  })

  it('lets a phone pan and pinch the radar map, with a reset back to the default extent', () => {
    render(<RadarMap station={station} reach={reach} compact active />)
    const map = screen.getByTestId('radar-leaflet')
    expect(map.getAttribute('data-dragging')).toBe('true')
    expect(map.getAttribute('data-touch-zoom')).toBe('true')
    expect(screen.getByTestId('radar-map').className).toMatch(/is-compact/)
    expect(screen.getByRole('button', { name: 'Reset view' })).toBeTruthy()
  })

  it('can show precip type without inventing it from intensity', async () => {
    render(<RadarMap station={station} reach={reach} active />)
    fireEvent.click(screen.getByRole('button', { name: 'Type' }))
    await waitFor(() => {
      const layers = screen.getAllByTestId('wms-layer').map((node) => node.getAttribute('data-layers'))
      expect(layers).toContain('conus_pcpn_typ')
      expect(layers).not.toContain('conus_bref_qcd')
    })
  })
})
