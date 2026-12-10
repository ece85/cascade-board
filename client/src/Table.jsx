import { useMemo, useState } from 'react'
import { fmtNum, fmtStat, fmtWhen } from './format'

const COLUMNS = [
  { key: 'name', label: 'Station', numeric: false },
  { key: 'source', label: 'Source', numeric: false },
  { key: 'elev', label: 'Elev', numeric: true },
  { key: 'depth', label: 'Depth', numeric: true },
  { key: 'snow24', label: '24h', numeric: true },
  { key: 'snow7', label: '7d', numeric: true },
  { key: 'temp', label: 'Temp', numeric: true },
  { key: 'wind', label: 'Wind', numeric: true },
  { key: 'observed', label: 'As of', numeric: true },
]

function cell(station, stats, key) {
  if (key === 'name') return station.name
  if (key === 'source') return station.source
  if (key === 'elev') return station.elevationFt
  if (key === 'depth') return stats?.depth ?? null
  if (key === 'snow24') return stats?.snow24 ?? null
  if (key === 'snow7') return stats?.snow7d ?? null
  if (key === 'temp') return stats?.temp ?? null
  if (key === 'wind') return stats?.wind ?? null
  if (key === 'observed') return stats?.observedAt ?? null
  return null
}

export default function StationTable({ stations, summary, selected, onToggle, onFocus }) {
  const [sort, setSort] = useState({ key: 'name', dir: 1 })
  const rows = useMemo(() => {
    const copy = stations.slice()
    copy.sort((a, b) => {
      const av = cell(a, summary?.byId?.[a.id], sort.key)
      const bv = cell(b, summary?.byId?.[b.id], sort.key)
      const aMissing = av == null || av === ''
      const bMissing = bv == null || bv === ''
      if (aMissing && bMissing) return a.name.localeCompare(b.name)
      if (aMissing) return 1
      if (bMissing) return -1
      if (typeof av === 'string' || typeof bv === 'string') return String(av).localeCompare(String(bv)) * sort.dir
      return (av - bv) * sort.dir
    })
    return copy
  }, [stations, summary, sort])

  function toggleSort(key) {
    setSort((current) => (current.key === key ? { key, dir: -current.dir } : { key, dir: key === 'name' ? 1 : -1 }))
  }

  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th aria-label="Plot" />
            {COLUMNS.map((column) => (
              <th key={column.key}>
                <button type="button" onClick={() => toggleSort(column.key)}>
                  {column.label}
                  {sort.key === column.key ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((station) => {
            const stats = summary?.byId?.[station.id]
            const chosen = selected.has(station.id)
            return (
              <tr key={station.id} className={chosen ? 'is-selected' : undefined} onClick={() => onFocus(station)}>
                <td>
                  <input
                    type="checkbox"
                    checked={chosen}
                    aria-label={`Plot ${station.name}`}
                    onChange={() => onToggle(station.id)}
                    onClick={(event) => event.stopPropagation()}
                  />
                </td>
                <td>
                  {station.name}
                  {station.archived ? ' · archived' : ''}
                </td>
                <td className="cap">{station.source}</td>
                <td>{station.elevationFt == null ? '—' : fmtNum(station.elevationFt, 0)}</td>
                <td>{fmtStat(stats?.depth, false)}</td>
                <td>{fmtStat(stats?.snow24, stats?.snow24Est)}</td>
                <td>{fmtStat(stats?.snow7d, stats?.snow7dEst)}</td>
                <td>{stats?.temp == null ? '—' : fmtNum(stats.temp, 0)}</td>
                <td>{stats?.wind == null ? '—' : fmtNum(stats.wind, 0)}</td>
                <td className="when">{fmtWhen(stats?.observedAt)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {!rows.length && <p className="chart-empty">No stations match.</p>}
    </div>
  )
}
