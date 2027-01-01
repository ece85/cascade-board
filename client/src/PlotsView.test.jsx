import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import PlotsView from './PlotsView'
import { skiOutlook } from './outlook'

vi.mock('./LiftStatus', () => ({
  default: ({ station, collapsed, onToggleCollapsed }) => (
    <section data-testid="lift-status" data-station={station?.id || ''} data-collapsed={collapsed ? 'true' : 'false'}>
      <button type="button" onClick={onToggleCollapsed}>
        {collapsed ? 'Expand lifts and gates' : 'Collapse lifts and gates'}
      </button>
    </section>
  ),
}))

vi.mock('./RadarMap', () => ({
  default: ({ station, collapsed, onToggleCollapsed }) => (
    <section data-testid="radar-map" data-station={station?.id || ''} data-collapsed={collapsed ? 'true' : 'false'}>
      <button type="button" onClick={onToggleCollapsed}>
        {collapsed ? 'Expand radar' : 'Collapse radar'}
      </button>
    </section>
  ),
}))

const HOOD = {
  id: 'nwac:42',
  name: 'Mt. Hood Meadows - Blue',
  lat: 45.3436,
  lon: -121.6723,
  source: 'nwac',
  elevationFt: 6540,
}

const SOUTH = {
  id: 'snotel:999:OR:SNTL',
  name: 'Crater Lake',
  lat: 42.91,
  lon: -122.14,
  source: 'snotel',
  elevationFt: 6800,
}

const AVALANCHE = {
  status: 'ready',
  zones: [
    {
      id: 3032,
      name: 'Mt Hood',
      url: 'https://nwac.us/forecasts/avalanche/mt-hood',
      polygon: [
        [-121.919994, 45.264624],
        [-121.952013, 45.325994],
        [-121.931484, 45.36595],
        [-121.880512, 45.444522],
        [-121.847304, 45.464642],
        [-121.803184, 45.479416],
        [-121.721572, 45.492104],
        [-121.64348, 45.483903],
        [-121.521913, 45.457804],
        [-121.431044, 45.347543],
        [-121.477011, 45.22791],
        [-121.556543, 45.205463],
        [-121.623027, 45.19393],
        [-121.70355, 45.191587],
        [-121.857856, 45.229247],
        [-121.919994, 45.264624],
      ],
      offSeason: false,
      issued: '2026-12-10T02:00:00+00:00',
      expires: '2026-12-11T02:00:00+00:00',
      bottomLine: 'Stay off large avalanche paths.',
      current: { above: 3, near: 2, below: null },
      tomorrow: { above: 3, near: 3, below: 2 },
      overall: 3,
      noRating: false,
      problems: [{ name: 'Wind Slab', likelihood: 'possible', size: ['1.5', '2.5'], elevations: ['above', 'near'] }],
    },
  ],
}

function Harness({ initial = [], radarInitial = [], liftsInitial = [] }) {
  const [open, setOpen] = useState(initial)
  const [radarCollapsed, setRadarCollapsed] = useState(radarInitial)
  const [liftsCollapsed, setLiftsCollapsed] = useState(liftsInitial)
  return (
    <PlotsView
      stations={[HOOD, SOUTH]}
      selected={[HOOD.id, SOUTH.id]}
      seriesById={{
        [HOOD.id]: { ...HOOD, hours: 168, points: [], notes: [] },
        [SOUTH.id]: { ...SOUTH, hours: 168, points: [], notes: [] },
      }}
      forecastById={{
        [HOOD.id]: { totals: { snow24: 6 }, points: [] },
      }}
      avalanche={AVALANCHE}
      open={open}
      radarCollapsed={radarCollapsed}
      onRadarCollapsed={setRadarCollapsed}
      liftsCollapsed={liftsCollapsed}
      onLiftsCollapsed={setLiftsCollapsed}
      metrics={[]}
      range="7d"
      onToggle={() => {}}
      onMetrics={() => {}}
      onOpen={setOpen}
      compact
    />
  )
}

describe('collapsible plot panels', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ status: 'ready', stations: [] }),
      })),
    )
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('puts a radar map in each expanded station, before that station plots', () => {
    render(<Harness />)
    expect(screen.queryByTestId('radar-map')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Mt\. Hood Meadows/ }))
    const radar = screen.getByTestId('radar-map')
    const avalanche = screen.getByRole('heading', { name: 'Avalanche forecast' })
    expect(radar.getAttribute('data-station')).toBe('nwac:42')
    expect(radar.compareDocumentPosition(avalanche) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Crater Lake/ }))
    expect(screen.getAllByTestId('radar-map').map((node) => node.getAttribute('data-station'))).toEqual([
      'nwac:42',
      'snotel:999:OR:SNTL',
    ])
  })

  it('shows a trail map link on a ski-area station without expanding the panel', () => {
    const blue = { ...HOOD, id: 'nwac:42', name: 'Mt. Hood Meadows - Blue' }
    const crater = { ...SOUTH }
    render(
      <PlotsView
        stations={[blue, crater]}
        selected={[blue.id, crater.id]}
        seriesById={{}}
        avalanche={AVALANCHE}
        open={[]}
        metrics={[]}
        range="7d"
        onToggle={() => {}}
        onMetrics={() => {}}
      />,
    )
    const link = screen.getByRole('link', { name: 'Trail map for Mt. Hood Meadows' })
    expect(link.getAttribute('href')).toBe('https://www.skihood.com/explore/trail-maps')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toMatch(/noopener/)
    expect(screen.getByRole('button', { name: /Mt\. Hood Meadows - Blue/ }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('link', { name: /Trail map for Crater Lake/ })).toBeNull()
    expect(screen.getAllByRole('link', { name: /Trail map/ })).toHaveLength(1)
  })

  it('puts the lift section after radar on a mapped station and remembers its collapse', () => {
    const meadows = { ...HOOD, id: 'nwac:43', name: 'Mt. Hood Meadows Base' }
    render(
      <PlotsView
        stations={[meadows]}
        selected={[meadows.id]}
        seriesById={{ [meadows.id]: { ...meadows, hours: 168, points: [], notes: [] } }}
        avalanche={AVALANCHE}
        open={[meadows.id]}
        metrics={[]}
        range="7d"
        onToggle={() => {}}
        onMetrics={() => {}}
        compact
      />,
    )
    const radar = screen.getByTestId('radar-map')
    const lifts = screen.getByTestId('lift-status')
    expect(lifts.getAttribute('data-station')).toBe('nwac:43')
    expect(radar.compareDocumentPosition(lifts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('collapses one station radar without collapsing the other station map', () => {
    render(<Harness initial={[HOOD.id, SOUTH.id]} />)
    const maps = screen.getAllByTestId('radar-map')
    expect(maps.map((node) => node.getAttribute('data-collapsed'))).toEqual(['false', 'false'])
    fireEvent.click(screen.getAllByRole('button', { name: 'Collapse radar' })[0])
    expect(screen.getAllByTestId('radar-map').map((node) => node.getAttribute('data-collapsed'))).toEqual(['true', 'false'])
    expect(screen.getAllByRole('heading', { name: 'Avalanche forecast' })).toHaveLength(2)
  })

  it('starts collapsed and expands one location to its avalanche forecast', () => {
    render(<Harness />)
    expect(screen.queryByTestId('avy-section')).toBeNull()
    const hood = screen.getByRole('button', { name: /Mt\. Hood Meadows/ })
    expect(hood.getAttribute('aria-expanded')).toBe('false')
    expect(hood.textContent).toMatch(/Considerable/)
    expect(hood.textContent).toMatch(/24h 6 in/)
    fireEvent.click(hood)
    expect(hood.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('heading', { name: 'Avalanche forecast' })).toBeTruthy()
    expect(screen.getByText('Stay off large avalanche paths.')).toBeTruthy()
    expect(screen.getByText('Wind Slab')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Full forecast on nwac.us' }).getAttribute('href')).toBe(
      'https://nwac.us/forecasts/avalanche/mt-hood',
    )
    const crater = screen.getByRole('button', { name: /Crater Lake/ })
    expect(crater.textContent).toMatch(/No NWAC forecast/)
    fireEvent.click(crater)
    expect(screen.getByText('No NWAC forecast for this location.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(screen.queryByTestId('avy-section')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(screen.getAllByTestId('avy-section')).toHaveLength(2)
  })

  it('shows the ski outlook in a collapsed header and replaces it when the forecast changes', () => {
    const now = Date.now()
    const hour = 60 * 60 * 1000
    const cold = []
    const light = []
    for (let i = 1; i <= 10; i += 1) {
      cold.push({ t: now + i * hour, stepMs: hour, snowIn: 1, precipIn: 0.1, tempF: 24, windMph: 8, gustMph: null })
      light.push({ t: now + i * hour, stepMs: hour, snowIn: 0.1, precipIn: 0.01, tempF: 30, windMph: 4, gustMph: null })
    }
    const station = { ...HOOD, id: 'nwac:43', name: 'Mt Hood Meadows Base' }
    const expected = skiOutlook({
      steps: cold,
      depthIn: 40,
      lat: station.lat,
      lon: station.lon,
      elevationFt: station.elevationFt,
      now,
      horizonMs: 168 * hour,
    })
    const view = (points) => (
      <PlotsView
        stations={[station]}
        selected={[station.id]}
        seriesById={{ [station.id]: { ...station, hours: 168, points: [{ t: now - hour, depthIn: 40 }] } }}
        forecastById={{ [station.id]: { totals: { snow24: 8 }, points, modelLabel: 'Google AI (AIGFS)' } }}
        avalanche={AVALANCHE}
        open={[]}
        metrics={[]}
        range="7d"
        onToggle={() => {}}
        onMetrics={() => {}}
        onOpen={() => {}}
        compact
      />
    )
    const { unmount } = render(view(cold))
    const header = screen.getByRole('button', { name: /Mt Hood Meadows Base/ })
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(header.textContent).toContain(expected.text)
    unmount()
    render(view(light))
    expect(screen.getByTestId('ski-outlook').textContent).toMatch(/No big storms/)
  })

  it('omits NWAC hourly snow bars and keeps SNOTEL hourly snow', () => {
    class Observer {
      observe() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = Observer
    const now = Date.now()
    const hour = 60 * 60 * 1000
    const nwac = { ...HOOD, id: 'nwac:43', name: 'Mt Hood Meadows Base', source: 'nwac' }
    const snotel = { ...SOUTH, source: 'snotel' }
    render(
      <PlotsView
        stations={[nwac, snotel]}
        selected={[nwac.id, snotel.id]}
        seriesById={{
          [nwac.id]: {
            ...nwac,
            hours: 168,
            points: [
              { t: now - hour, newSnowIn: 1.4, precipSnowIn: 0.6, tempF: 28 },
              { t: now, newSnowIn: 0.8, precipSnowIn: 0.4, tempF: 27 },
            ],
          },
          [snotel.id]: {
            ...snotel,
            hours: 168,
            points: [{ t: now - hour, newSnowIn: 0.5, newSnowEst: true, tempF: 26 }],
          },
        }}
        forecastById={{
          [nwac.id]: { totals: { snow24: 2 }, points: [{ t: now + hour, stepMs: hour, snowIn: 1, tempF: 24, cloudCoverPct: 80 }], cloudSource: 'NOAA NOMADS' },
          [snotel.id]: { totals: { snow24: 2 }, points: [{ t: now + hour, stepMs: hour, snowIn: 1, tempF: 24, cloudCoverPct: 55 }], cloudSource: 'NOAA NOMADS' },
        }}
        avalanche={AVALANCHE}
        open={[nwac.id, snotel.id]}
        metrics={['newsnow']}
        range="7d"
        onToggle={() => {}}
        onMetrics={() => {}}
        onOpen={() => {}}
      />,
    )
    const panels = screen.getAllByTestId('plot-panel')
    const nwacPanel = panels.find((panel) => panel.getAttribute('data-station') === nwac.id)
    const snotelPanel = panels.find((panel) => panel.getAttribute('data-station') === snotel.id)
    expect(nwacPanel.textContent).toMatch(/Accumulated snow/)
    expect(nwacPanel.textContent).not.toMatch(/New snow per hour/)
    expect(nwacPanel.querySelectorAll('rect').length).toBeGreaterThan(0)
    expect([...nwacPanel.querySelectorAll('rect')].every((node) => node.getAttribute('data-night') === 'true' || node.classList.contains('night') || node.getAttribute('data-cloud') === 'true')).toBe(true)
    expect(nwacPanel.querySelector('[data-cloud="true"]')).toBeTruthy()
    expect(nwacPanel.textContent).toMatch(/Cloud cover/)
    expect(snotelPanel.querySelector('[data-cloud="true"]')).toBeTruthy()
    expect(nwacPanel.querySelector('path[data-series="precipSnowCumIn"]')).toBeTruthy()
    expect(nwacPanel.textContent).not.toMatch(/New snow/)
    expect(snotelPanel.textContent).toMatch(/New snow per hour/)
    expect(snotelPanel.textContent).toMatch(/New snow/)
    expect(snotelPanel.querySelector('path[data-series="precipSnowCumIn"]')).toBeNull()
    expect(snotelPanel.querySelector('path[data-series="forecastAccumIn"]')).toBeTruthy()
  })

  it('leaves the range buttons off the desktop plots toolbar', () => {
    render(
      <PlotsView
        stations={[HOOD]}
        selected={[HOOD.id]}
        seriesById={{ [HOOD.id]: { ...HOOD, hours: 168, points: [], notes: [] } }}
        forecastById={{}}
        avalanche={AVALANCHE}
        open={[]}
        metrics={['newsnow']}
        range="7d"
        onToggle={() => {}}
        onMetrics={() => {}}
        onOpen={() => {}}
      />,
    )
    const toolbar = document.querySelector('.plot-toolbar')
    expect(toolbar.querySelector('[aria-label="Time range"]')).toBeNull()
    expect(toolbar.querySelector('[data-testid="longer-range"]')).toBeNull()
    expect(screen.queryByRole('button', { name: '24h' })).toBeNull()
    expect(screen.queryByRole('button', { name: '3d' })).toBeNull()
    expect(screen.queryByRole('button', { name: '7d' })).toBeNull()
    expect(screen.queryByRole('button', { name: '10d' })).toBeNull()
    expect(screen.queryByRole('button', { name: '14d' })).toBeNull()
  })

  it('lists 24h through 14d snow totals on the station forecast line', () => {
    render(
      <PlotsView
        stations={[HOOD]}
        selected={[HOOD.id]}
        seriesById={{ [HOOD.id]: { ...HOOD, hours: 336, points: [{ t: Date.now(), tempF: 20 }], notes: [] } }}
        forecastById={{
          [HOOD.id]: {
            modelLabel: 'GFS 0.25°',
            totals: { snow24: 1, snow48: 2, snow7d: 3, snow10d: 4, snow14d: 5 },
            points: [],
          },
        }}
        avalanche={AVALANCHE}
        open={[HOOD.id]}
        metrics={['newsnow']}
        range="14d"
        onToggle={() => {}}
        onMetrics={() => {}}
        onOpen={() => {}}
      />,
    )
    expect(screen.getByText(/1 \/ 2 \/ 3 \/ 4 \/ 5 in over the next 24h \/ 48h \/ 7d \/ 10d \/ 14d/)).toBeTruthy()
  })
})
