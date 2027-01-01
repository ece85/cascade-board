import { useEffect, useMemo, useState } from 'react'
import AvalancheSection, { PlotSummary } from './Avalanche'
import { TimeChart } from './Charts'
import LiftStatus from './LiftStatus'
import RadarMap from './RadarMap'
import { METRICS, RANGES, chartDomain, clipPlot, fmtNum, fmtWhen, matchesQuery, withForecast } from './format'
import { DEFAULT_MOTION, motionFromForecast, reachForStation } from './radar'
import { skiOutlook } from './outlook.js'
import { applyForecastAccum } from './snow'
import { PRECIP_SNOW_COLORS, PRECIP_SNOW_SCALE } from './snow-color.js'
import { trailMapFor } from './trail-maps.js'

export const PRECIP_SNOW_LINE = {
  key: 'precipSnowCumIn',
  incrementKey: 'precipSnowIn',
  tempKey: 'tempF',
  color: PRECIP_SNOW_COLORS.freezing,
  scale: PRECIP_SNOW_SCALE,
  label: 'Snow from precip (10:1), cumulative',
  axis: 'right',
}

export function upperSnowLabel(sensor) {
  const name = sensor?.name || 'upper station'
  const elev = Number.isFinite(Number(sensor?.elevationFt)) ? `${Math.round(Number(sensor.elevationFt)).toLocaleString('en-US')} ft` : null
  return elev ? `Upper sensor (${name}, ${elev})` : `Upper sensor (${name})`
}

export function snowLinesFor(row) {
  if (row?.source !== 'nwac') return []
  const lines = [PRECIP_SNOW_LINE]
  const hasUpper =
    row.upperSnow?.name && (row.points || []).some((point) => Object.prototype.hasOwnProperty.call(point, 'precipSnowUpperIn'))
  if (!hasUpper) return lines
  lines.push({
    key: 'precipSnowUpperCumIn',
    incrementKey: 'precipSnowUpperIn',
    tempKey: 'upperTempF',
    color: PRECIP_SNOW_COLORS.freezing,
    label: upperSnowLabel(row.upperSnow),
    scale: 'dashed · same temperature colors',
    axis: 'right',
    dash: true,
  })
  return lines
}

export const FORECAST_ACCUM_OVERLAY = {
  key: 'forecastAccumIn',
  addKey: 'forecastAddIn',
  tempKey: 'tempF',
  forecastTemps: true,
  color: PRECIP_SNOW_COLORS.freezing,
  scale: PRECIP_SNOW_SCALE,
  label: 'Forecast accumulated',
  yLabel: 'Forecast accumulated',
  min: 0,
}

// SNOTEL snow plots keep the hourly new-snow bars. The forecast accumulation
// stays on the right-hand axis because those bars use their own inch scale.
export const NEW_SNOW_CHART = {
  kind: 'bar',
  yLabel: 'inches',
  min: 0,
  series: [{ key: 'newSnowIn', estKey: 'newSnowEst', color: '#d5e38a', estColor: '#e0a45a', label: 'New snow' }],
  lines: [],
  overlay: { ...FORECAST_ACCUM_OVERLAY, axis: 'right' },
}

// NWAC snow plots drop the instantaneous hourly bars. Observed 10:1 totals and
// the forecast accumulation share the left axis, so the forecast line can
// continue from the primary observed total.
export function snowChartFor(row) {
  if (row?.source !== 'nwac') return NEW_SNOW_CHART
  return {
    kind: 'line',
    yLabel: 'inches',
    min: 0,
    series: [],
    lines: snowLinesFor(row).map((line) => ({ ...line, axis: 'left' })),
    overlay: { ...FORECAST_ACCUM_OVERLAY, axis: 'left', yLabel: 'inches' },
  }
}

function ChartBlock({ title, children }) {
  return (
    <section className="chart-card">
      <h4>{title}</h4>
      {children}
    </section>
  )
}

function StationPlot({
  station,
  row,
  forecastRow,
  forecastLoading,
  avalanche,
  metrics,
  range,
  open,
  onToggleOpen,
  onRemove,
  reach,
  compact,
  radarActive,
  radarCollapsed,
  onToggleRadar,
  liftsCollapsed,
  onToggleLifts,
}) {
  const id = row?.id || station?.id
  const name = row?.name || station?.name || 'Loading station…'
  const place = station || row
  const ready = row && row.hours === range.hours
  const now = Date.now()
  const fullDomain = chartDomain(now, range.hours)
  const [zoom, setZoom] = useState(null)
  useEffect(() => {
    setZoom(null)
  }, [range.id])
  const domain = zoom || fullDomain
  const points =
    ready && !row.error
      ? clipPlot(
          applyForecastAccum(
            clipPlot(withForecast(row.points, forecastRow?.points, now), domain.t0, domain.t1),
            forecastRow?.points,
            now,
          ),
          domain.t0,
          domain.t1,
        )
      : []
  const snowChart = snowChartFor(row)
  const trailMap = trailMapFor(id)
  const chartZoom = {
    domain,
    fullDomain,
    onDomainChange: (next) => {
      if (!next || next.t1 - next.t0 >= fullDomain.t1 - fullDomain.t0 - 1000) setZoom(null)
      else setZoom(next)
    },
  }
  const totals = forecastRow?.totals
  const depthPoint = [...(row?.points || [])].reverse().find((point) => !point.forecast && point.depthIn != null)
  const outlook = skiOutlook({
    steps: forecastRow?.points,
    depthIn: depthPoint?.depthIn ?? null,
    lat: place?.lat,
    lon: place?.lon,
    elevationFt: place?.elevationFt ?? null,
    now,
    horizonMs: range.hours * 60 * 60 * 1000,
  })
  const chartPlace = { lat: place?.lat, lon: place?.lon }
  return (
    <article className="panel" data-testid="plot-panel" data-station={id} data-open={open ? 'true' : 'false'}>
      <header className="plot-head">
        <button type="button" className="plot-fold-toggle" aria-expanded={open ? 'true' : 'false'} onClick={() => onToggleOpen(id)}>
          <span className="chevron" aria-hidden="true">
            {open ? '▾' : '▸'}
          </span>
          <span className="plot-head-text">
            <h3>{name}</h3>
            <PlotSummary
              avalanche={avalanche}
              station={place}
              snow24={totals?.snow24}
              observedAt={row?.observedAt || row?.points?.at(-1)?.t}
            />
            {forecastLoading && !totals ? <span className="note">Loading forecast…</span> : null}
            {outlook.text ? (
              <span className={`ski-outlook ski-outlook-${outlook.kind}`} data-testid="ski-outlook">
                <span>{outlook.text}</span>
                {outlook.detail ? <span className="ski-outlook-detail">{outlook.detail}</span> : null}
              </span>
            ) : null}
          </span>
        </button>
        <div className="plot-head-actions">
          {trailMap ? (
            <a
              className="trail-map-link"
              href={trailMap.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Trail map for ${trailMap.name}`}
            >
              Trail map
            </a>
          ) : null}
          <button type="button" onClick={() => onRemove(id)}>
            Remove
          </button>
        </div>
      </header>
      {open && (
        <div className="plot-body">
          <RadarMap
            station={place}
            reach={reach}
            compact={compact}
            active={radarActive}
            collapsed={Boolean(radarCollapsed)}
            onToggleCollapsed={() => onToggleRadar?.(id)}
          />
          <LiftStatus
            station={place}
            compact={compact}
            collapsed={Boolean(liftsCollapsed)}
            onToggleCollapsed={() => onToggleLifts?.(id)}
          />
          {!ready && <p className="chart-empty">Fetching live observations.</p>}
          {ready && row.error && <p className="warn">{row.error}</p>}
          {ready && !row.error && (
            <>
              <p className="panel-meta">
                <span className={`badge ${row.source}`}>{row.source}</span>
                {row.elevationFt != null && <span>{fmtNum(row.elevationFt, 0)} ft</span>}
                {row.state && <span>{row.state}</span>}
                {row.archived && <span className="badge archive">archived</span>}
                <span>Updated {fmtWhen(row.observedAt || row.points?.at(-1)?.t)}</span>
                {row.stale && <span>cached</span>}
              </p>
              {totals && (
                <p className="note">
                  {forecastRow.modelLabel || 'Forecast'} snow {fmtNum(totals.snow24)} / {fmtNum(totals.snow48)} / {fmtNum(totals.snow7d)} / {fmtNum(totals.snow10d)} / {fmtNum(totals.snow14d)} in over the next 24h / 48h / 7d / 10d / 14d
                  {forecastRow.runTime ? ` · ${fmtWhen(forecastRow.runTime)}` : ''}
                </p>
              )}
      {row.notes?.map((note) => (
        <p key={note} className="note">
          {note}
        </p>
      ))}
      <div className="chart-grid">
        {metrics.includes('newsnow') && (
          <ChartBlock title={row?.source === 'nwac' ? 'Accumulated snow' : 'New snow per hour'}>
            <TimeChart
              points={points}
              range={range.id}
              now={now}
              domain={domain}
              fullDomain={fullDomain}
              onDomainChange={chartZoom.onDomainChange}
              lat={chartPlace.lat}
              lon={chartPlace.lon}
              kind={snowChart.kind}
              yLabel={snowChart.yLabel}
              min={snowChart.min}
              series={snowChart.series}
              lines={snowChart.lines}
              overlay={snowChart.overlay}
              cloudCover
              cloudReady={Boolean(forecastRow?.points?.length)}
              cloudSource={forecastRow?.cloudSource}
              cloudNote={forecastRow?.cloudNote}
            />
          </ChartBlock>
        )}
        {metrics.includes('depth') && (
          <ChartBlock title="Snow depth">
            <TimeChart points={points} range={range.id} now={now} domain={domain} fullDomain={fullDomain} onDomainChange={chartZoom.onDomainChange} lat={chartPlace.lat} lon={chartPlace.lon} yLabel="inches" series={[{ key: 'depthIn', color: '#8fd4ef', label: 'Depth' }]} />
          </ChartBlock>
        )}
        {metrics.includes('precip') && (
          <ChartBlock title="Precipitation, running total in this window">
            <TimeChart
              points={points}
              range={range.id}
              now={now}
              domain={domain}
              fullDomain={fullDomain}
              onDomainChange={chartZoom.onDomainChange}
              lat={chartPlace.lat}
              lon={chartPlace.lon}
              yLabel="inches"
              min={0}
              series={[{ key: 'precipCumIn', color: '#8eb0f2', label: 'Precip' }]}
            />
          </ChartBlock>
        )}
        {metrics.includes('temp') && (
          <ChartBlock title="Temperature">
            <TimeChart points={points} range={range.id} now={now} domain={domain} fullDomain={fullDomain} onDomainChange={chartZoom.onDomainChange} lat={chartPlace.lat} lon={chartPlace.lon} yLabel="°F" series={[{ key: 'tempF', color: '#f0a090', label: 'Temp' }]} />
          </ChartBlock>
        )}
        {metrics.includes('wind') && (
          <ChartBlock title="Wind speed and gust">
            <TimeChart
              points={points}
              range={range.id}
              now={now}
              domain={domain}
              fullDomain={fullDomain}
              onDomainChange={chartZoom.onDomainChange}
              lat={chartPlace.lat}
              lon={chartPlace.lon}
              yLabel="mph"
              min={0}
              series={[
                { key: 'windMph', color: '#c4b5fd', label: 'Speed' },
                { key: 'gustMph', color: '#f3b4d0', label: 'Gust', dash: true },
              ]}
            />
          </ChartBlock>
        )}
        {metrics.includes('dir') && (
          <ChartBlock title="Wind direction">
            <TimeChart
              points={points}
              range={range.id}
              now={now}
              domain={domain}
              fullDomain={fullDomain}
              onDomainChange={chartZoom.onDomainChange}
              lat={chartPlace.lat}
              lon={chartPlace.lon}
              kind="dot"
              yLabel="degrees"
              min={0}
              max={360}
              ticks={[0, 90, 180, 270, 360]}
              tickFormat={(value) => ({ 0: 'N', 90: 'E', 180: 'S', 270: 'W', 360: 'N' })[value] || String(value)}
              series={[{ key: 'windDir', color: '#f3d48a', label: 'Direction' }]}
            />
          </ChartBlock>
        )}
        {points.some((point) => point.forecast && point.freezingFt != null) && (
          <ChartBlock title="Freezing level">
            <TimeChart
              points={points}
              range={range.id}
              now={now}
              domain={domain}
              fullDomain={fullDomain}
              onDomainChange={chartZoom.onDomainChange}
              lat={chartPlace.lat}
              lon={chartPlace.lon}
              yLabel="feet"
              series={[{ key: 'freezingFt', color: '#9fd8c8', label: 'Freezing level' }]}
            />
          </ChartBlock>
        )}
        {metrics.includes('swe') && (
          <ChartBlock title="Snow water equivalent">
            {row.source === 'snotel' ? (
              <TimeChart points={points} range={range.id} now={now} domain={domain} fullDomain={fullDomain} onDomainChange={chartZoom.onDomainChange} lat={chartPlace.lat} lon={chartPlace.lon} yLabel="inches" series={[{ key: 'sweIn', color: '#8ed7b0', label: 'SWE' }]} />
            ) : (
              <p className="chart-empty">SWE is reported by SNOTEL. This NWAC station does not have it.</p>
            )}
          </ChartBlock>
        )}
              </div>
            </>
          )}
          <AvalancheSection avalanche={avalanche} station={place} />
        </div>
      )}
    </article>
  )
}

export default function PlotsView({
  stations,
  selected,
  seriesById,
  forecastById,
  forecastLoading,
  avalanche,
  open = [],
  metrics,
  range,
  onToggle,
  onMetrics,
  onOpen,
  limitMsg,
  compact = false,
  active = true,
  radarCollapsed = [],
  onRadarCollapsed,
  liftsCollapsed = [],
  onLiftsCollapsed,
}) {
  const [query, setQuery] = useState('')
  const [motionById, setMotionById] = useState({})
  const list = stations.filter((station) => matchesQuery(station, query))
  const rangeMeta = RANGES.find((item) => item.id === range) || RANGES[2]
  const byId = new Map(stations.map((station) => [station.id, station]))
  const selectedStations = selected.map((id) => byId.get(id)).filter(Boolean)
  const motionKey = selectedStations.map((station) => `${station.id}:${station.lat}:${station.lon}`).join(';')

  useEffect(() => {
    if (!active || !selectedStations.length) return undefined
    let stop = false
    const pts = selectedStations
      .filter((station) => Number.isFinite(Number(station.lat)) && Number.isFinite(Number(station.lon)))
      .map((station) => `${station.lat},${station.lon}`)
      .join(';')
    if (!pts) return undefined
    fetch(`/api/storm-motion?pts=${encodeURIComponent(pts)}`)
      .then((response) => response.json())
      .then((data) => {
        if (stop) return
        const next = {}
        selectedStations.forEach((station, index) => {
          const row = data?.stations?.[index]
          if (row?.speedMph != null && row?.fromDir != null) {
            next[station.id] = {
              speedMph: row.speedMph,
              fromDir: row.fromDir,
              source: row.source || 'open-meteo-700hPa',
              sourceLabel: row.sourceLabel || 'Open-Meteo 700 hPa',
            }
          }
        })
        setMotionById(next)
      })
      .catch(() => {
        if (!stop) setMotionById({})
      })
    return () => {
      stop = true
    }
  }, [active, motionKey])

  const reachById = useMemo(() => {
    const next = {}
    for (const station of selectedStations) {
      const motion = motionById[station.id] || motionFromForecast(forecastById?.[station.id]?.points) || DEFAULT_MOTION
      next[station.id] = reachForStation(station, motion)
    }
    return next
  }, [forecastById, motionById, selectedStations])

  return (
    <div className="plots" data-testid="plots-view">
      {!compact && <aside>
        <label className="field">
          <span>Stations</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search the catalog" />
        </label>
        <p className="aside-count">
          {selected.length}/8 on the plots. {list.length} shown.
        </p>
        {limitMsg && <p className="note">{limitMsg}</p>}
        <ul className="station-list">
          {list.map((station) => (
            <li key={station.id}>
              <label>
                <input type="checkbox" checked={selected.includes(station.id)} onChange={() => onToggle(station.id)} />
                <span>
                  <strong>{station.name}</strong>
                  <small>
                    {station.source} · {station.elevationFt == null ? '—' : `${fmtNum(station.elevationFt, 0)} ft`}
                    {station.archived ? ' · archived' : ''}
                  </small>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </aside>}
      <div className="plot-column">
        <div className="fold-bar" role="group" aria-label="Plot panels">
          <button type="button" onClick={() => onOpen?.(selected)}>
            Expand all
          </button>
          <button type="button" onClick={() => onOpen?.([])}>
            Collapse all
          </button>
        </div>
        {!compact && <div className="plot-toolbar">
          <div className="metric-row">
            {METRICS.map((metric) => (
              <button key={metric.id} type="button" aria-pressed={metrics.includes(metric.id)} onClick={() => onMetrics(metric.id)}>
                {metric.label}
              </button>
            ))}
          </div>
        </div>}
        {!selected.length && <p className="chart-empty">Select stations from the list or the map.</p>}
        {selected.map((id) => (
          <StationPlot
            key={id}
            station={byId.get(id)}
            row={seriesById[id]}
            forecastRow={forecastById?.[id]}
            forecastLoading={forecastLoading}
            avalanche={avalanche}
            metrics={metrics}
            range={rangeMeta}
            open={open.includes(id)}
            onToggleOpen={(stationId) => {
              if (!onOpen) return
              onOpen(open.includes(stationId) ? open.filter((item) => item !== stationId) : [...open, stationId].slice(0, 8))
            }}
            onRemove={onToggle}
            reach={reachById[id]}
            compact={compact}
            radarActive={active}
            radarCollapsed={radarCollapsed.includes(id)}
            onToggleRadar={(stationId) => {
              if (!onRadarCollapsed) return
              onRadarCollapsed(
                radarCollapsed.includes(stationId)
                  ? radarCollapsed.filter((item) => item !== stationId)
                  : [...radarCollapsed, stationId],
              )
            }}
            liftsCollapsed={liftsCollapsed.includes(id)}
            onToggleLifts={(stationId) => {
              if (!onLiftsCollapsed) return
              onLiftsCollapsed(
                liftsCollapsed.includes(stationId)
                  ? liftsCollapsed.filter((item) => item !== stationId)
                  : [...liftsCollapsed, stationId],
              )
            }}
          />
        ))}
      </div>
    </div>
  )
}
