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

  it('keeps the phone bar off a desktop window', () => {
    installMedia(false)
    render(<App />)
    expect(screen.queryByRole('navigation', { name: 'Mobile views' })).toBeNull()
    expect(screen.getByRole('group', { name: 'View' })).toBeTruthy()
    expect(document.querySelector('.app').getAttribute('data-compact')).toBe('false')
  })
})
