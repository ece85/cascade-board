import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

vi.mock('./RadarMap', () => ({
  default: () => <section data-testid="radar-map">Radar</section>,
}))

vi.mock('./LiftStatus', () => ({
  default: () => <section data-testid="lift-status">Lifts and gates</section>,
}))

function jsonResponse(body) {
  return { ok: true, json: async () => body }
}

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      const href = String(url)
      if (href.includes('/api/stations')) return jsonResponse({ stations: [] })
      if (href.includes('/api/summary')) return jsonResponse({ nwac: { done: 0, total: 0 }, snotel: { done: 0, total: 0 } })
      if (href.includes('/api/forecast')) return jsonResponse({ status: 'ready', stations: [], series: [] })
      if (href.includes('/api/series')) return jsonResponse({ stations: [] })
      return jsonResponse({})
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete window.matchMedia
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

function installMedia(matches) {
  window.matchMedia = (query) => ({
    matches,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })
}

describe('mobile view switch', () => {
  it('uses the bottom bar to move between the map and the plots', () => {
    installMedia(true)
    render(<App />)
    const nav = screen.getByRole('navigation', { name: 'Mobile views' })
    expect(screen.getByTestId('map-view').closest('.view').className).not.toContain('is-hidden')
    expect(screen.getByTestId('plots-view').closest('.view').className).toContain('is-hidden')
    fireEvent.click(within(nav).getByRole('button', { name: /Plots/ }))
    expect(within(nav).getByRole('button', { name: /Plots/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('plots-view').closest('.view').className).not.toContain('is-hidden')
    expect(screen.getByTestId('map-view').closest('.view').className).toContain('is-hidden')
    expect(window.location.search).toContain('view=plots')
    fireEvent.click(within(nav).getByRole('button', { name: 'Controls' }))
    const sheet = screen.getByRole('dialog', { name: 'Controls' })
    expect(within(sheet).getByRole('combobox', { name: 'Color pins by' })).toBeTruthy()
    expect(within(sheet).getByRole('combobox', { name: 'Basemap' })).toBeTruthy()
    const ranges = within(sheet).getByRole('group', { name: 'Time range' })
    expect([...ranges.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['24h', '3d', '7d', '10d', '14d'])
  })

  it('refreshes only the plotted stations and shows the latest observation time', async () => {
    installMedia(false)
    window.history.replaceState(null, '', '/?view=plots&s=nwac:42')
    const oldAt = Date.parse('2026-12-10T16:00:00Z')
    const newAt = Date.parse('2026-12-10T23:00:00Z')
    let release
    const pending = new Promise((resolve) => {
      release = resolve
    })
    const station = { id: 'nwac:42', name: 'Mt. Hood Meadows - Blue', source: 'nwac', lat: 45.34, lon: -121.67 }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        const href = String(url)
        if (href.includes('source=nwac')) return jsonResponse({ stations: [station] })
        if (href.includes('/api/stations')) return jsonResponse({ stations: [] })
        if (href.includes('/api/summary')) return jsonResponse({ nwac: { done: 1, total: 1 }, snotel: { done: 0, total: 0 }, byId: {} })
        if (href.includes('/api/forecast')) return jsonResponse({ status: 'ready', stations: [], series: [] })
        if (href.includes('/api/avalanche')) return jsonResponse({ status: 'ready', zones: [] })
        if (href.includes('/api/series')) {
          return jsonResponse({ stations: [{ ...station, hours: 168, observedAt: oldAt, points: [{ t: oldAt, tempF: 20 }] }] })
        }
        if (href.includes('/api/refresh')) {
          expect(options.method).toBe('POST')
          const body = JSON.parse(options.body)
          expect(body.ids).toEqual(['nwac:42'])
          expect(body.hours).toBe(168)
          await pending
          return jsonResponse({
            ok: true,
            stations: [{ ...station, hours: 168, observedAt: newAt, points: [{ t: newAt, tempF: 28 }], summary: { observedAt: newAt } }],
          })
        }
        return jsonResponse({})
      }),
    )
    render(<App />)
    const panel = await screen.findByTestId('plot-panel')
    expect(await within(panel).findByText(/8:00 AM/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(await screen.findByRole('button', { name: /Refreshing/ })).toBeTruthy()
    release()
    expect(await within(panel).findByText(/3:00 PM/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy()
  })

  it('shows an error when a plotted station fails to refresh', async () => {
    installMedia(false)
    window.history.replaceState(null, '', '/?view=plots&s=nwac:42')
    const station = { id: 'nwac:42', name: 'Mt. Hood Meadows - Blue', source: 'nwac', lat: 45.34, lon: -121.67 }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        const href = String(url)
        if (href.includes('source=nwac')) return jsonResponse({ stations: [station] })
        if (href.includes('/api/stations')) return jsonResponse({ stations: [] })
        if (href.includes('/api/summary')) return jsonResponse({ nwac: { done: 1, total: 1 }, snotel: { done: 0, total: 0 }, byId: {} })
        if (href.includes('/api/forecast')) return jsonResponse({ status: 'ready', stations: [], series: [] })
        if (href.includes('/api/avalanche')) return jsonResponse({ status: 'ready', zones: [] })
        if (href.includes('/api/series')) return jsonResponse({ stations: [] })
        if (href.includes('/api/refresh')) {
          expect(options.method).toBe('POST')
          return jsonResponse({ ok: true, stations: [{ id: 'nwac:42', name: 'Mt. Hood Meadows - Blue', error: 'upstream down' }] })
        }
        return jsonResponse({})
      }),
    )
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByTestId('refresh-error').textContent).toContain('Could not refresh Mt. Hood Meadows - Blue')
  })

  it('polls a cold start until the forecast is ready and then shows it', async () => {
    installMedia(false)
    const seen = new Map()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const href = String(url)
        if (href.includes('/api/stations')) {
          return jsonResponse({
            stations: [{ id: 'nwac:43', name: 'Mt. Hood Meadows Base', source: 'nwac', lat: 45.33, lon: -121.67 }],
          })
        }
        if (href.includes('/api/summary')) return jsonResponse({ nwac: { done: 1, total: 1 }, snotel: { done: 0, total: 0 } })
        if (href.includes('/api/series')) return jsonResponse({ stations: [] })
        if (href.includes('/api/avalanche')) return jsonResponse({ status: 'ready', zones: [] })
        if (href.includes('/api/forecast')) {
          const euro = href.includes('ecmwf_ifs025')
          const key = euro ? 'euro' : 'gfs'
          seen.set(key, (seen.get(key) || 0) + 1)
          if (seen.get(key) === 1) {
            return jsonResponse({
              status: euro ? 'loading' : 'empty',
              model: euro ? 'ecmwf_ifs025' : 'gfs_pgrb2_0p25',
              modelLabel: euro ? 'ECMWF IFS 0.25°' : 'GFS 0.25°',
              stations: [],
              series: [],
              models: [
                { id: 'gfs_pgrb2_0p25', status: euro ? 'ready' : 'empty', sourceLabel: 'NOAA NOMADS' },
                { id: 'ecmwf_ifs025', status: 'loading' },
                { id: 'ecmwf_aifs025_single', status: 'loading' },
                { id: 'graphcast025', status: 'ready', sourceLabel: 'NOAA NOMADS' },
              ],
            })
          }
          return jsonResponse({
            status: 'ready',
            model: href.includes('ecmwf_ifs025') ? 'ecmwf_ifs025' : 'gfs_pgrb2_0p25',
            modelLabel: href.includes('ecmwf_ifs025') ? 'ECMWF IFS 0.25°' : 'GFS 0.25°',
            runTime: Date.parse('2026-12-18T12:00:00Z'),
            sourceLabel: href.includes('ecmwf_ifs025') ? 'ECMWF Open Data' : 'NOAA NOMADS',
            stations: [{ id: 'nwac:43', snow24: 4.2, snow48: 8, snow7d: 12, snow10d: 14 }],
            series: [{ id: 'nwac:43', points: [] }],
            models: [
              { id: 'gfs_pgrb2_0p25', status: 'ready', sourceLabel: 'NOAA NOMADS', runTime: Date.parse('2026-12-18T12:00:00Z') },
              { id: 'ecmwf_ifs025', status: href.includes('ecmwf_ifs025') ? 'ready' : 'loading', sourceLabel: 'ECMWF Open Data' },
              { id: 'ecmwf_aifs025_single', status: 'loading' },
              { id: 'graphcast025', status: 'ready', sourceLabel: 'NOAA NOMADS' },
            ],
          })
        }
        return jsonResponse({})
      }),
    )
    vi.useFakeTimers()
    try {
      render(<App />)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(screen.getByTestId('forecast-loading')).toBeTruthy()
      expect(screen.getAllByText('Loading forecast…').length).toBeGreaterThan(0)
      expect(screen.getByRole('button', { name: 'GFS 0.25° loading' })).toBeTruthy()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000)
      })
      expect(screen.queryByTestId('forecast-loading')).toBeNull()
      expect(screen.getByText(/NOAA NOMADS/)).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'ECMWF IFS 0.25° loading' }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(screen.getByTestId('forecast-loading')).toBeTruthy()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000)
      })
      expect(screen.getByText(/ECMWF Open Data/)).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the phone bar off a desktop window', () => {
    installMedia(false)
    render(<App />)
    expect(screen.queryByRole('navigation', { name: 'Mobile views' })).toBeNull()
    expect(screen.getByRole('group', { name: 'View' })).toBeTruthy()
    expect(document.querySelector('.app').getAttribute('data-compact')).toBe('false')
  })

  it('puts 24h, 3d, 7d, 10d, and 14d in the model bar and leaves them off the plots toolbar', () => {
    installMedia(false)
    window.history.replaceState(null, '', '/?view=plots')
    render(<App />)
    const rangeSwitch = screen.getByTestId('range-switch')
    expect([...rangeSwitch.querySelectorAll('button')].map((button) => button.textContent)).toEqual([
      '24h',
      '3d',
      '7d',
      '10d',
      '14d',
    ])
    expect(within(rangeSwitch).getByRole('button', { name: '7d' }).getAttribute('aria-pressed')).toBe('true')
    const toolbar = document.querySelector('.plot-toolbar')
    expect(within(toolbar).queryByRole('button', { name: '24h' })).toBeNull()
    expect(within(toolbar).queryByRole('button', { name: '10d' })).toBeNull()
    expect(within(toolbar).queryByRole('button', { name: '14d' })).toBeNull()
    expect(screen.queryByTestId('longer-range')).toBeNull()
    fireEvent.click(within(rangeSwitch).getByRole('button', { name: '24h' }))
    expect(window.location.search).toContain('r=24h')
    expect(within(rangeSwitch).getByRole('button', { name: '24h' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(rangeSwitch).getByRole('button', { name: '3d' }))
    expect(window.location.search).toContain('r=3d')
    fireEvent.click(within(rangeSwitch).getByRole('button', { name: '10d' }))
    expect(window.location.search).toContain('r=10d')
    fireEvent.click(within(rangeSwitch).getByRole('button', { name: '14d' }))
    expect(window.location.search).toContain('r=14d')
    expect(within(rangeSwitch).getByRole('button', { name: '14d' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(rangeSwitch).getByRole('button', { name: '7d' }).getAttribute('aria-pressed')).toBe('false')
  })
})
