import { useEffect, useState } from 'react'
import { fmtWhen } from './format'
import { hasLiftStatus } from './lifts'

const REFRESH_MS = 5 * 60 * 1000
const share = new Map()

export function resetLiftShare() {
  share.clear()
}

function loadStationLifts(stationId) {
  const hit = share.get(stationId)
  if (hit && Date.now() - hit.at < 60 * 1000) return hit.promise
  const promise = fetch(`/api/lifts?ids=${encodeURIComponent(stationId)}`)
    .then((response) => response.json())
    .then((data) => data?.stations?.[stationId] || { status: 'unavailable', error: 'Lift and gate status is unavailable', lifts: [], gates: [] })
    .catch(() => ({ status: 'unavailable', error: 'Lift and gate status is unavailable', lifts: [], gates: [] }))
  share.set(stationId, { at: Date.now(), promise })
  return promise
}

function statusClass(status) {
  const value = String(status || '').toLowerCase()
  if (value === 'open') return 'is-open'
  if (value === 'closed' || value === 'out of period') return 'is-closed'
  return 'is-other'
}

function Rows({ title, rows }) {
  if (!rows?.length) return null
  return (
    <div className="lift-group">
      <h3>{title}</h3>
      <ul>
        {rows.map((row) => (
          <li key={`${row.kind}-${row.area}-${row.name}`}>
            <span className="lift-name">
              {row.name}
              {row.area && title === 'Gates' ? <small>{row.area}</small> : null}
            </span>
            <span className={`lift-status ${statusClass(row.status)}`}>{row.status}</span>
            {row.detail ? <span className="lift-detail">{row.detail}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function LiftStatus({ station, collapsed = false, onToggleCollapsed, compact = false }) {
  const id = station?.id
  const mapped = hasLiftStatus(id)
  const [payload, setPayload] = useState(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!mapped || collapsed) return undefined
    let stop = false
    const load = () => {
      setLoading(true)
      loadStationLifts(id).then((data) => {
        if (stop) return
        setPayload(data)
        setLoading(false)
      })
    }
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => {
      stop = true
      clearInterval(timer)
    }
  }, [mapped, collapsed, id])

  if (!mapped) return null

  if (collapsed) {
    return (
      <section
        className={`lift-panel is-collapsed${compact ? ' is-compact' : ''}`}
        data-testid="lift-status"
        data-station={id}
        data-collapsed="true"
      >
        <button
          type="button"
          className="lift-fold-toggle"
          aria-expanded="false"
          aria-label="Expand lifts and gates"
          onClick={() => onToggleCollapsed?.()}
        >
          <span className="chevron" aria-hidden="true">
            ▸
          </span>
          <h2>Lifts and gates</h2>
        </button>
      </section>
    )
  }

  const unavailable = !payload || payload.status === 'unavailable' || payload.stale
  const updated = payload?.updatedAt ? fmtWhen(payload.updatedAt) : null
  const fetched = payload?.fetchedAt ? fmtWhen(payload.fetchedAt) : null

  return (
    <section
      className={`lift-panel${compact ? ' is-compact' : ''}`}
      data-testid="lift-status"
      data-station={id}
      data-collapsed="false"
    >
      <header className="lift-head">
        <button
          type="button"
          className="lift-fold-toggle"
          aria-expanded="true"
          aria-label="Collapse lifts and gates"
          onClick={() => onToggleCollapsed?.()}
        >
          <span className="chevron" aria-hidden="true">
            ▾
          </span>
          <h2>Lifts and gates</h2>
        </button>
      </header>
      {loading && !payload ? <p className="note">Loading lift and gate status.</p> : null}
      {unavailable ? (
        <p className="warn" data-testid="lift-unavailable">
          Lift and gate status is unavailable
          {updated ? `. Last good update ${updated}` : fetched ? `. Last good fetch ${fetched}` : ''}
        </p>
      ) : null}
      {payload && payload.status !== 'unavailable' ? (
        <>
          <p className="lift-meta">
            {updated ? `Updated ${updated}` : 'The source did not publish an update time'}
            {payload.source === 'fallback' ? ' · fallback page' : ''}
            {payload.sourceUrl ? (
              <>
                {' · '}
                <a href={payload.sourceUrl} target="_blank" rel="noreferrer">
                  {payload.sourceLabel || 'Source'}
                </a>
              </>
            ) : null}
          </p>
          {payload.note ? <p className="note">{payload.note}</p> : null}
          <Rows title="Lifts" rows={payload.lifts} />
          <Rows title="Gates" rows={payload.gates} />
          {payload.gatesNote ? <p className="note">{payload.gatesNote}</p> : null}
        </>
      ) : null}
    </section>
  )
}
