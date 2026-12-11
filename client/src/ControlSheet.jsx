import { BASEMAPS, METRICS, RANGES, STATS, fmtNum, matchesQuery } from './format'
import { FORECAST_MODELS } from './models'

export default function ControlSheet({
  open,
  onClose,
  source,
  onSource,
  stat,
  onStat,
  basemap,
  onBasemap,
  range,
  onRange,
  metrics,
  onMetrics,
  stations,
  search,
  onSearch,
  selected,
  onToggle,
  limitMsg,
  tableOpen,
  onTable,
  model,
  onModel,
}) {
  if (!open) return null
  const list = stations.filter((station) => matchesQuery(station, search))
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-label="Controls"
        aria-modal="true"
        data-testid="controls-sheet"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sheet-bar">
          <strong>Controls</strong>
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
        <div className="segmented" role="group" aria-label="Forecast model">
          {FORECAST_MODELS.map((item) => (
            <button key={item.id} type="button" aria-pressed={model === item.id} onClick={() => onModel(item.id)}>
              {item.short}
            </button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label="Source">
          {['all', 'nwac', 'snotel'].map((item) => (
            <button key={item} type="button" aria-pressed={source === item} onClick={() => onSource(item)}>
              {item === 'all' ? 'All' : item === 'nwac' ? 'NWAC' : 'SNOTEL'}
            </button>
          ))}
        </div>
        <label className="field">
          <span>Color pins by</span>
          <select aria-label="Color pins by" value={stat} onChange={(event) => onStat(event.target.value)}>
            {STATS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Basemap</span>
          <select aria-label="Basemap" value={basemap} onChange={(event) => onBasemap(event.target.value)}>
            {BASEMAPS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <div className="segmented" role="group" aria-label="Time range">
          {RANGES.map((item) => (
            <button key={item.id} type="button" aria-pressed={item.id === range} onClick={() => onRange(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
        <div className="metric-row" role="group" aria-label="Plot metrics">
          {METRICS.map((metric) => (
            <button key={metric.id} type="button" aria-pressed={metrics.includes(metric.id)} onClick={() => onMetrics(metric.id)}>
              {metric.label}
            </button>
          ))}
        </div>
        <label className="field">
          <span>Stations</span>
          <input value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Paradise, Hood, Snoqualmie…" />
        </label>
        <p className="aside-count">
          {selected.length}/8 on the plots. {list.length} shown.
        </p>
        {limitMsg && <p className="note">{limitMsg}</p>}
        <ul className="station-list sheet-stations">
          {list.map((station) => (
            <li key={station.id}>
              <label>
                <input type="checkbox" checked={selected.includes(station.id)} onChange={() => onToggle(station.id)} />
                <span>
                  <strong>{station.name}</strong>
                  <small>
                    {station.source} · {station.elevationFt == null ? '—' : `${fmtNum(station.elevationFt, 0)} ft`}
                  </small>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <button type="button" onClick={onTable}>
          {tableOpen ? 'Hide table' : 'Show table'}
        </button>
      </div>
    </div>
  )
}
