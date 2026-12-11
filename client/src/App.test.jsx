import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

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
    expect(within(sheet).getByRole('group', { name: 'Time range' })).toBeTruthy()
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

  it('keeps the phone bar off a desktop window', () => {
    installMedia(false)
    render(<App />)
    expect(screen.queryByRole('navigation', { name: 'Mobile views' })).toBeNull()
    expect(screen.getByRole('group', { name: 'View' })).toBeTruthy()
    expect(document.querySelector('.app').getAttribute('data-compact')).toBe('false')
  })
})
