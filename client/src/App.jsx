import { useEffect, useMemo, useState } from 'react'
import 'leaflet/dist/leaflet.css'
import ControlSheet from './ControlSheet'
import ModelBar from './ModelBar'
import { describeForecast, modelById } from './models'
import MapView from './MapView'
import PlotsView from './PlotsView'
import StationTable from './Table'
import { hoursFor, matchesQuery } from './format'
import { compactNow } from './layout'
import { stationMatchesSource } from './resort-logos'
import { SOURCE_FILTERS, loadState, persistState } from './state'

export default function App() {
  const [state, setState] = useState(loadState)
  const [nwac, setNwac] = useState([])
  const [snotel, setSnotel] = useState([])
  const [catalogError, setCatalogError] = useState(null)
  const [summary, setSummary] = useState(null)
  const [seriesById, setSeriesById] = useState({})
  const [forecast, setForecast] = useState(null)
  const [forecastById, setForecastById] = useState({})
  const [avalanche, setAvalanche] = useState(null)
  const [search, setSearch] = useState('')
  const [tableOpen, setTableOpen] = useState(() => !compactNow())
  const [flyTarget, setFlyTarget] = useState(null)
  const [limitMsg, setLimitMsg] = useState('')
  const [compact, setCompact] = useState(compactNow)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState('')

  useEffect(() => {
    persistState(state)
  }, [state])

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined
    const media = window.matchMedia('(max-width: 900px), (max-height: 520px) and (max-width: 1100px)')
    const apply = () => setCompact(media.matches)
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [])

  useEffect(() => {
    let stop = false
    function load(source, setter) {
      fetch(`/api/stations?source=${source}`)
        .then((response) => response.json())
        .then((data) => {
          if (stop) return
          if (data.error && !(data.stations || []).length) setCatalogError(data.error)
          else setter(data.stations || [])
        })
        .catch((error) => {
          if (!stop) setCatalogError(error.message)
        })
    }
    load('nwac', setNwac)
    load('snotel', setSnotel)
    return () => {
      stop = true
    }
  }, [])

  useEffect(() => {
    let stop = false
    let timer
    async function tick() {
      try {
        const response = await fetch('/api/summary')
        const data = await response.json()
        if (!stop) setSummary(data)
        const nwacDone = data.nwac?.total > 0 && data.nwac.done >= data.nwac.total
        const snotelDone = data.snotel?.total > 0 && data.snotel.done >= data.snotel.total
        timer = setTimeout(tick, nwacDone && snotelDone && !data.running ? 60000 : 3000)
      } catch {
        timer = setTimeout(tick, 5000)
      }
    }
    tick()
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    let stop = false
    let timer
    async function tick() {
      try {
        const response = await fetch(`/api/forecast?model=${encodeURIComponent(state.model)}`)
        const data = await response.json()
        if (!stop && data.model === state.model) setForecast(data)
        const waiting =
          data.status === 'loading' ||
          data.status === 'empty' ||
          data.partial ||
          (data.status === 'error' && !data.runTime)
        timer = setTimeout(tick, waiting ? 4000 : 5 * 60 * 1000)
      } catch {
        timer = setTimeout(tick, 8000)
      }
    }
    setForecast((current) => (current?.model === state.model ? current : null))
    tick()
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [state.model])

  const hours = hoursFor(state.range)
  const selectedKey = state.selected.join('|')
  useEffect(() => {
    const controller = new AbortController()
    let stop = false
    for (const id of state.selected) {
      fetch(`/api/series?ids=${encodeURIComponent(id)}&hours=${hours}`, { signal: controller.signal })
        .then((response) => response.json())
        .then((data) => {
          if (stop) return
          const row = data.stations?.[0]
          if (row) setSeriesById((current) => ({ ...current, [id]: row }))
        })
        .catch((error) => {
          if (error.name === 'AbortError' || stop) return
          setSeriesById((current) => ({ ...current, [id]: { id, hours, error: error.message } }))
        })
    }
    return () => {
      stop = true
      controller.abort()
    }
  }, [selectedKey, hours, state.selected])

  useEffect(() => {
    if (!state.selected.length) return undefined
    const controller = new AbortController()
    let stop = false
    setForecastById({})
    fetch(`/api/forecast?model=${encodeURIComponent(state.model)}&ids=${encodeURIComponent(state.selected.join(','))}`, { signal: controller.signal })
      .then((response) => response.json())
      .then((data) => {
        if (stop) return
        const totals = new Map((data.stations || []).map((row) => [row.id, row]))
        const next = {}
        for (const series of data.series || []) {
          next[series.id] = {
            points: series.points || [],
            totals: totals.get(series.id) || null,
            runTime: data.runTime,
            modelLabel: data.modelLabel,
            cloudSource: data.cloudSource || null,
            cloudNote: data.cloudNote || null,
          }
        }
        setForecastById(next)
      })
      .catch((error) => {
        if (error.name === 'AbortError' || stop) return
      })
    return () => {
      stop = true
      controller.abort()
    }
  }, [selectedKey, forecast?.runTime, forecast?.hoursReceived, forecast?.model, state.selected, state.model])

  useEffect(() => {
    let stop = false
    let timer
    async function tick() {
      try {
        const response = await fetch('/api/avalanche')
        const data = await response.json()
        if (!stop) setAvalanche(data)
        timer = setTimeout(tick, data?.status === 'ready' ? 5 * 60 * 1000 : 15000)
      } catch {
        timer = setTimeout(tick, 20000)
      }
    }
    tick()
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [])

  const stations = useMemo(() => {
    const all = [...nwac, ...snotel]
    return all.filter((station) => stationMatchesSource(station, state.source))
  }, [nwac, snotel, state.source])

  const visibleStations = useMemo(
    () => stations.filter((station) => matchesQuery(station, search)),
    [stations, search],
  )
  const selectedSet = useMemo(() => new Set(state.selected), [selectedKey, state.selected])

  function patch(partial) {
    setState((current) => ({ ...current, ...partial }))
  }

  function toggle(id) {
    const has = state.selected.includes(id)
    if (!has && state.selected.length >= 8) {
      setLimitMsg('Eight stations fit on the plots view. Remove one to add another.')
      return
    }
    setLimitMsg('')
    setState((current) => ({
      ...current,
      selected: has ? current.selected.filter((item) => item !== id) : [...current.selected, id],
    }))
  }

  function toggleMetric(id) {
    setState((current) => {
      const has = current.metrics.includes(id)
      const metrics = has ? current.metrics.filter((item) => item !== id) : [...current.metrics, id]
      return { ...current, metrics: metrics.length ? metrics : current.metrics }
    })
  }

  function showView(view) {
    setSheetOpen(false)
    patch({ view })
  }

  async function refreshPlots() {
    if (refreshing) return
    const ids = state.selected
    if (!ids.length) {
      setRefreshError('Select a station to refresh.')
      return
    }
    setRefreshing(true)
    setRefreshError('')
    try {
      const response = await fetch('/api/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, hours }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Refresh failed')
      const rows = data.stations || []
      const failed = rows.filter((row) => row.error).map((row) => row.name || row.id)
      setSeriesById((current) => {
        const next = { ...current }
        for (const row of rows) {
          if (!row.error) next[row.id] = row
        }
        return next
      })
      setSummary((current) => {
        if (!current) return current
        const byId = { ...current.byId }
        for (const row of data.stations || []) {
          if (row.summary) byId[row.id] = row.summary
        }
        return { ...current, byId }
      })
      if (failed.length) setRefreshError(`Could not refresh ${failed.join(', ')}`)
      fetch(`/api/forecast?model=${encodeURIComponent(state.model)}&ids=${encodeURIComponent(ids.join(','))}`)
        .then((forecastResponse) => forecastResponse.json())
        .then((forecastData) => {
          const totals = new Map((forecastData.stations || []).map((row) => [row.id, row]))
          const next = {}
          for (const series of forecastData.series || []) {
            next[series.id] = {
              points: series.points || [],
              totals: totals.get(series.id) || null,
              runTime: forecastData.runTime,
              modelLabel: forecastData.modelLabel,
              cloudSource: forecastData.cloudSource || null,
              cloudNote: forecastData.cloudNote || null,
            }
          }
          setForecastById((current) => ({ ...current, ...next }))
          if (forecastData.runTime) setForecast(forecastData)
        })
        .catch(() => {})
      fetch('/api/avalanche')
        .then((avalancheResponse) => avalancheResponse.json())
        .then((avalancheData) => setAvalanche(avalancheData))
        .catch(() => {})
    } catch (error) {
      setRefreshError(error.message || 'Refresh failed')
    } finally {
      setRefreshing(false)
    }
  }

  const forecastLoading =
    forecast?.status !== 'error' && !(forecast?.model === state.model && forecast?.runTime && !forecast?.partial)

  return (
    <div className={compact ? 'app is-compact' : 'app'} data-compact={compact ? 'true' : 'false'}>
      <header className="top">
        <div className="brand">
          <h1>Cascade Board</h1>
          <p>Live mountain weather for the Northwest</p>
        </div>
        <div className="segmented desktop-only" role="group" aria-label="View">
          <button type="button" aria-pressed={state.view === 'map'} onClick={() => patch({ view: 'map' })}>
            Map
          </button>
          <button type="button" aria-pressed={state.view === 'plots'} onClick={() => patch({ view: 'plots' })}>
            Plots ({state.selected.length})
          </button>
        </div>
        <div className="segmented desktop-only" role="group" aria-label="Source">
          {SOURCE_FILTERS.map((source) => (
            <button key={source.id} type="button" aria-pressed={state.source === source.id} onClick={() => patch({ source: source.id })}>
              {source.label}
            </button>
          ))}
        </div>
        <div className="status">
          <span className="live-line">
            {nwac.length} NWAC · {snotel.length || '…'} SNOTEL
          </span>
          <span className="live-line">{describe(summary)}</span>
          {state.view === 'map' && (
            <button type="button" className="desktop-only" onClick={() => setTableOpen((open) => !open)}>
              {tableOpen ? 'Hide table' : 'Show table'}
            </button>
          )}
          <button type="button" onClick={refreshPlots} disabled={refreshing} aria-busy={refreshing}>
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>
      <ModelBar
        model={state.model}
        models={forecast?.models}
        status={describeForecast(forecast?.model === state.model ? forecast : { model: state.model, modelLabel: modelById(state.model).label, status: 'loading' })}
        onModel={(model) => patch({ model })}
        range={state.range}
        onRange={(range) => patch({ range })}
      />
      {catalogError && <p className="banner">{catalogError}</p>}
      {summary?.lastError && <p className="banner">{summary.lastError}</p>}
      {forecast?.error && (forecast.status === 'error' || forecast.status === 'stale') && (
        <p className="banner">{forecast.modelLabel || 'Forecast'}: {forecast.error}</p>
      )}
      {forecastLoading && (
        <p className="banner" data-testid="forecast-loading">
          Loading forecast…
        </p>
      )}
      {refreshError && (
        <p className="banner" role="alert" data-testid="refresh-error">
          {refreshError}
        </p>
      )}
      <main>
        <div className={state.view === 'map' ? 'view map-layout' : 'view map-layout is-hidden'}>
          <MapView
            active={state.view === 'map'}
            stations={visibleStations}
            summary={summary}
            forecast={forecast}
            compact={compact}
            stat={state.stat}
            basemap={state.basemap}
            selected={selectedSet}
            onToggle={toggle}
            onStat={(stat) => patch({ stat })}
            onBasemap={(basemap) => patch({ basemap })}
            search={search}
            onSearch={setSearch}
            flyTarget={flyTarget}
            skiMode={state.source === 'ski'}
          />
          {tableOpen && (
            <StationTable
              stations={visibleStations}
              summary={summary}
              selected={selectedSet}
              onToggle={toggle}
              onFocus={(station) =>
                setFlyTarget({ lat: station.lat, lon: station.lon, token: `${station.id}-${Date.now()}` })
              }
            />
          )}
        </div>
        <div className={state.view === 'plots' ? 'view' : 'view is-hidden'}>
          <PlotsView
            stations={stations}
            selected={state.selected}
            seriesById={seriesById}
            forecastById={forecastById}
            forecastLoading={forecastLoading}
            avalanche={avalanche}
            open={state.open}
            metrics={state.metrics}
            range={state.range}
            onToggle={toggle}
            onMetrics={toggleMetric}
            onOpen={(open) => patch({ open })}
            radarCollapsed={state.radarCollapsed || []}
            onRadarCollapsed={(radarCollapsed) => patch({ radarCollapsed })}
            liftsCollapsed={state.liftsCollapsed || []}
            onLiftsCollapsed={(liftsCollapsed) => patch({ liftsCollapsed })}
            limitMsg={limitMsg}
            compact={compact}
            active={state.view === 'plots'}
          />
        </div>
      </main>
      {compact && (
        <nav className="tabbar" aria-label="Mobile views" data-testid="mobile-tabbar">
          <button type="button" aria-pressed={state.view === 'map'} onClick={() => showView('map')}>
            Map
          </button>
          <button type="button" aria-pressed={state.view === 'plots'} onClick={() => showView('plots')}>
            Plots ({state.selected.length})
          </button>
          <button type="button" aria-expanded={sheetOpen} onClick={() => setSheetOpen((open) => !open)}>
            Controls
          </button>
        </nav>
      )}
      {compact && (
        <ControlSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          source={state.source}
          onSource={(source) => patch({ source })}
          stat={state.stat}
          onStat={(stat) => patch({ stat })}
          basemap={state.basemap}
          onBasemap={(basemap) => patch({ basemap })}
          range={state.range}
          onRange={(range) => patch({ range })}
          model={state.model}
          onModel={(model) => patch({ model })}
          metrics={state.metrics}
          onMetrics={toggleMetric}
          stations={stations}
          search={search}
          onSearch={setSearch}
          selected={state.selected}
          onToggle={toggle}
          limitMsg={limitMsg}
          tableOpen={tableOpen}
          onTable={() => setTableOpen((open) => !open)}
        />
      )}
    </div>
  )
}

function describe(summary) {
  if (!summary) return 'Loading live data…'
  const parts = []
  if (summary.nwac?.total) parts.push(`NWAC ${summary.nwac.done}/${summary.nwac.total}`)
  if (summary.snotel?.total) parts.push(`SNOTEL ${summary.snotel.done}/${summary.snotel.total}`)
  if (!parts.length) return summary.running ? 'Starting live refresh…' : 'Waiting for stations'
  const errors = (summary.nwac?.errors || 0) + (summary.snotel?.errors || 0)
  const base = summary.running ? `Loading · ${parts.join(' · ')}` : `Live · ${parts.join(' · ')}`
  return errors ? `${base} · ${errors} failed` : base
}
