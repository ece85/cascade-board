import { useState } from 'react'
import { TimeChart } from './Charts'
import { METRICS, RANGES, fmtNum, fmtWhen, matchesQuery, withForecast } from './format'
import { applyForecastAccum } from './snow'

export const NEW_SNOW_CHART = {
  kind: 'bar',
  yLabel: 'inches',
  min: 0,
  series: [{ key: 'newSnowIn', estKey: 'newSnowEst', color: '#d5e38a', estColor: '#e0a45a', label: 'New snow' }],
  overlay: {
    key: 'forecastAccumIn',
    color: '#ff9f43',
    label: 'Forecast accumulated',
    yLabel: 'Forecast accumulated',
    min: 0,
  },
}

function ChartBlock({ title, children }) {
  return (
    <section className="chart-card">
      <h4>{title}</h4>
      {children}
    </section>
  )
}

function StationPlot({ station, row, forecastRow, metrics, range, onRemove }) {
  const ready = row && row.hours === range.hours
  if (!ready) {
    return (
      <article className="panel" data-testid="plot-panel" data-station={station?.id || row?.id}>
        <header>
          <h3>{station?.name || 'Loading station…'}</h3>
        </header>
        <p className="chart-empty">Fetching live observations.</p>
      </article>
    )
  }
  if (row.error) {
    return (
      <article className="panel" data-testid="plot-panel" data-station={row.id}>
        <header>
          <h3>{row.name || station?.name || row.id}</h3>
          <button type="button" onClick={() => onRemove(row.id)}>
            Remove
          </button>
        </header>
        <p className="warn">{row.error}</p>
      </article>
    )
  }
  const now = Date.now()
  const points = applyForecastAccum(withForecast(row.points, forecastRow?.points, now), forecastRow?.points, now)
  const totals = forecastRow?.totals
  return (
    <article className="panel" data-testid="plot-panel" data-station={row.id}>
      <header>
        <div>
          <h3>{row.name}</h3>
          <p className="panel-meta">
            <span className={`badge ${row.source}`}>{row.source}</span>
            {row.elevationFt != null && <span>{fmtNum(row.elevationFt, 0)} ft</span>}
            {row.state && <span>{row.state}</span>}
            {row.archived && <span className="badge archive">archived</span>}
            <span>as of {fmtWhen(row.points?.at(-1)?.t)}</span>
            {row.stale && <span>cached</span>}
          </p>
        </div>
        <button type="button" onClick={() => onRemove(row.id)}>
          Remove
        </button>
      </header>
      {totals && (
        <p className="note">
          GFS 0.25° snow {fmtNum(totals.snow24)} / {fmtNum(totals.snow48)} / {fmtNum(totals.snow7d)} / {fmtNum(totals.snow10d)} in over the next 24h / 48h / 7d / 10d
          {forecastRow.runTime ? ` · init ${fmtWhen(forecastRow.runTime)}` : ''}
        </p>
      )}
      {row.notes?.map((note) => (
        <p key={note} className="note">
          {note}
        </p>
      ))}
      <div className="chart-grid">
        {metrics.includes('newsnow') && (
          <ChartBlock title="New snow per hour">
            <TimeChart
              points={points}
              range={range.id}
              now={now}
              kind={NEW_SNOW_CHART.kind}
              yLabel={NEW_SNOW_CHART.yLabel}
              min={NEW_SNOW_CHART.min}
              series={NEW_SNOW_CHART.series}
              overlay={NEW_SNOW_CHART.overlay}
            />
          </ChartBlock>
        )}
        {metrics.includes('depth') && (
          <ChartBlock title="Snow depth">
            <TimeChart points={points} range={range.id} now={now} yLabel="inches" series={[{ key: 'depthIn', color: '#8fd4ef', label: 'Depth' }]} />
          </ChartBlock>
        )}
        {metrics.includes('precip') && (
          <ChartBlock title="Precipitation, running total in this window">
            <TimeChart
              points={points}
              range={range.id}
              now={now}
              yLabel="inches"
              min={0}
              series={[{ key: 'precipCumIn', color: '#8eb0f2', label: 'Precip' }]}
            />
          </ChartBlock>
        )}
        {metrics.includes('temp') && (
          <ChartBlock title="Temperature">
            <TimeChart points={points} range={range.id} now={now} yLabel="°F" series={[{ key: 'tempF', color: '#f0a090', label: 'Temp' }]} />
          </ChartBlock>
        )}
        {metrics.includes('wind') && (
          <ChartBlock title="Wind speed and gust">
            <TimeChart
              points={points}
              range={range.id}
              now={now}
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
              yLabel="feet"
              series={[{ key: 'freezingFt', color: '#9fd8c8', label: 'Freezing level' }]}
            />
          </ChartBlock>
        )}
        {metrics.includes('swe') && (
          <ChartBlock title="Snow water equivalent">
            {row.source === 'snotel' ? (
              <TimeChart points={points} range={range.id} now={now} yLabel="inches" series={[{ key: 'sweIn', color: '#8ed7b0', label: 'SWE' }]} />
            ) : (
              <p className="chart-empty">SWE is reported by SNOTEL. This NWAC station does not have it.</p>
            )}
          </ChartBlock>
        )}
      </div>
    </article>
  )
}

export default function PlotsView({ stations, selected, seriesById, forecastById, metrics, range, onToggle, onRange, onMetrics, limitMsg, compact = false }) {
  const [query, setQuery] = useState('')
  const list = stations.filter((station) => matchesQuery(station, query))
  const rangeMeta = RANGES.find((item) => item.id === range) || RANGES[2]
  const byId = new Map(stations.map((station) => [station.id, station]))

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
        {!compact && <div className="plot-toolbar">
          <div className="segmented" role="group" aria-label="Time range">
            {RANGES.map((item) => (
              <button key={item.id} type="button" aria-pressed={item.id === range} onClick={() => onRange(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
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
            metrics={metrics}
            range={rangeMeta}
            onRemove={onToggle}
          />
        ))}
      </div>
    </div>
  )
}
