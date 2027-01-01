import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_STATE, loadState, persistState } from './state'

function setSearch(search) {
  const url = new URL(window.location.href)
  url.search = search
  window.history.replaceState(null, '', `${url.pathname}${url.search}`)
}

beforeEach(() => {
  localStorage.clear()
  setSearch('')
})

describe('basemap and view state', () => {
  it('defaults to the OpenTopoMap and the 7-day new-snow stat', () => {
    expect(loadState()).toMatchObject({
      view: 'map',
      source: 'all',
      range: '7d',
      stat: 'snow7d',
      basemap: 'topo',
      metrics: ['newsnow', 'depth', 'temp', 'wind'],
    })
    expect(loadState().selected.length).toBeGreaterThan(0)
    expect(loadState().selected.length).toBeLessThanOrEqual(8)
  })

  it('restores a basemap from the shared URL and ignores a conflicting local copy', () => {
    localStorage.setItem('cascade-board-v1', JSON.stringify({ ...DEFAULT_STATE, basemap: 'satellite', stat: 'depth' }))
    setSearch('?view=map&b=usgs&stat=snow24')
    const state = loadState()
    expect(state.basemap).toBe('usgs')
    expect(state.stat).toBe('snow24')
    expect(state.view).toBe('map')
  })

  it('falls back when the URL names an unknown basemap or stat', () => {
    setSearch('?b=mars&stat=rain&view=sideways&src=all')
    expect(loadState()).toMatchObject({
      basemap: 'topo',
      stat: 'snow7d',
      view: 'map',
      source: 'all',
    })
  })

  it('restores the ski resorts source from the URL and from localStorage', () => {
    setSearch('?src=ski')
    expect(loadState().source).toBe('ski')
    setSearch('')
    localStorage.setItem('cascade-board-v1', JSON.stringify({ ...DEFAULT_STATE, source: 'ski' }))
    expect(loadState().source).toBe('ski')
    persistState({ ...DEFAULT_STATE, source: 'ski' })
    expect(new URL(window.location.href).searchParams.get('src')).toBe('ski')
  })

  it('restores a saved basemap from localStorage when the URL has no state', () => {
    localStorage.setItem(
      'cascade-board-v1',
      JSON.stringify({
        ...DEFAULT_STATE,
        basemap: 'satellite',
        view: 'plots',
        source: 'nwac',
        range: '24h',
        metrics: ['precip', 'bogus'],
        selected: ['nwac:1', '', 'snotel:1'],
      }),
    )
    const state = loadState()
    expect(state.basemap).toBe('satellite')
    expect(state.view).toBe('plots')
    expect(state.source).toBe('nwac')
    expect(state.range).toBe('24h')
    expect(state.metrics).toEqual(['precip'])
    expect(state.selected).toEqual(['nwac:1', 'snotel:1'])
  })

  it('writes the basemap into the URL and localStorage, and reads it back', () => {
    const next = { ...DEFAULT_STATE, basemap: 'streets', stat: 'depth', view: 'plots', selected: ['nwac:43'] }
    persistState(next)
    expect(window.location.search).toContain('b=streets')
    expect(window.location.search).toContain('stat=depth')
    expect(window.location.search).toContain('view=plots')
    expect(JSON.parse(localStorage.getItem('cascade-board-v1')).basemap).toBe('streets')
    expect(loadState().basemap).toBe('streets')
    expect(loadState().stat).toBe('depth')
    expect(loadState().selected).toEqual(['nwac:43'])
    expect(loadState().open).toEqual([])
    expect(window.location.search).toContain('open=')
  })

  it('defaults radar maps to expanded and remembers a collapsed radar across a URL reload', () => {
    expect(loadState().radarCollapsed).toEqual([])
    persistState({ ...DEFAULT_STATE, view: 'plots', open: ['nwac:43'], radarCollapsed: ['nwac:43'] })
    expect(JSON.parse(localStorage.getItem('cascade-board-v1')).radarCollapsed).toEqual(['nwac:43'])
    expect(window.location.search).toContain('view=plots')
    expect(loadState().radarCollapsed).toEqual(['nwac:43'])
    expect(loadState().open).toEqual(['nwac:43'])
  })

  it('defaults lift sections to expanded and remembers a collapsed lift section across a URL reload', () => {
    expect(loadState().liftsCollapsed).toEqual([])
    persistState({ ...DEFAULT_STATE, view: 'plots', open: ['nwac:43'], liftsCollapsed: ['nwac:43'] })
    expect(JSON.parse(localStorage.getItem('cascade-board-v1')).liftsCollapsed).toEqual(['nwac:43'])
    expect(window.location.search).toContain('view=plots')
    expect(loadState().liftsCollapsed).toEqual(['nwac:43'])
    expect(loadState().open).toEqual(['nwac:43'])
  })

  it('remembers which plot panels are expanded', () => {
    setSearch('?view=plots&open=nwac:42,snotel:1')
    expect(loadState().open).toEqual(['nwac:42', 'snotel:1'])
    const next = { ...DEFAULT_STATE, view: 'plots', open: ['nwac:42'] }
    persistState(next)
    expect(loadState().open).toEqual(['nwac:42'])
    expect(JSON.parse(localStorage.getItem('cascade-board-v1')).open).toEqual(['nwac:42'])
  })

  it('keeps a 10-day plot range in the URL and localStorage', () => {
    persistState({ ...DEFAULT_STATE, range: '10d' })
    expect(loadState().range).toBe('10d')
    expect(new URLSearchParams(window.location.search).get('r')).toBe('10d')
    localStorage.clear()
    setSearch('?r=10d')
    expect(loadState().range).toBe('10d')
  })

  it('keeps a forecast map stat in the URL and localStorage', () => {
    for (const stat of ['fcst24', 'fcst48', 'fcst7d', 'fcst10d']) {
      persistState({ ...DEFAULT_STATE, stat, basemap: 'usgs' })
      expect(loadState().stat).toBe(stat)
      expect(new URLSearchParams(window.location.search).get('stat')).toBe(stat)
      expect(JSON.parse(localStorage.getItem('cascade-board-v1')).stat).toBe(stat)
      localStorage.clear()
      setSearch('')
    }
    localStorage.setItem('cascade-board-v1', JSON.stringify({ ...DEFAULT_STATE, stat: 'fcst48', basemap: 'satellite' }))
    setSearch('?stat=fcst10d&b=streets')
    expect(loadState().stat).toBe('fcst10d')
    expect(loadState().basemap).toBe('streets')
  })

  it('persists the forecast model and falls back when the name is unknown', () => {
    persistState({ ...DEFAULT_STATE, model: 'ecmwf_ifs025' })
    expect(loadState().model).toBe('ecmwf_ifs025')
    expect(new URLSearchParams(window.location.search).get('model')).toBe('ecmwf_ifs025')
    localStorage.clear()
    setSearch('?model=ecmwf_aifs025')
    expect(loadState().model).toBe('ecmwf_aifs025_single')
    setSearch('?model=aigfs025')
    expect(loadState().model).toBe('graphcast025')
    persistState({ ...DEFAULT_STATE, model: 'graphcast025' })
    expect(loadState().model).toBe('graphcast025')
    expect(new URLSearchParams(window.location.search).get('model')).toBe('graphcast025')
    setSearch('?view=plots&model=nam')
    expect(loadState().model).toBe('gfs_pgrb2_0p25')
    localStorage.setItem('cascade-board-v1', JSON.stringify({ ...DEFAULT_STATE, model: 'ecmwf_aifs025_single' }))
    setSearch('')
    expect(loadState().model).toBe('ecmwf_aifs025_single')
  })

  it('keeps switching back and forth between every basemap', () => {
    for (const basemap of ['usgs', 'streets', 'satellite', 'topo', 'satellite', 'topo']) {
      persistState({ ...DEFAULT_STATE, basemap })
      expect(loadState().basemap).toBe(basemap)
      expect(new URLSearchParams(window.location.search).get('b')).toBe(basemap)
    }
  })
})
