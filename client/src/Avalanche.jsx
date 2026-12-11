import { dangerInfo, locationForecast } from './avy'
import { fmtNum, fmtWhen } from './format'

const BANDS = [
  ['below', 'Below treeline'],
  ['near', 'Near treeline'],
  ['above', 'Above treeline'],
]

function bandLabel(bands) {
  return BANDS.map(([key]) => dangerInfo(bands?.[key]).label).join(' / ')
}

export function PlotSummary({ avalanche, station, snow24, observedAt }) {
  const place = locationForecast(avalanche, station)
  const snow = snow24 == null || Number.isNaN(Number(snow24)) ? null : `${fmtNum(snow24)} in`
  const when = observedAt ? `Updated ${fmtWhen(observedAt)}` : ''
  if (place.kind === 'loading') {
    return <span className="plot-summary">Avalanche forecast loading{snow ? ` · 24h ${snow}` : ''}{when ? ` · ${when}` : ''}</span>
  }
  if (place.kind === 'error') {
    return <span className="plot-summary">Avalanche forecast unavailable{snow ? ` · 24h ${snow}` : ''}{when ? ` · ${when}` : ''}</span>
  }
  if (place.kind === 'outside') {
    return <span className="plot-summary">No NWAC forecast{snow ? ` · 24h ${snow}` : ''}{when ? ` · ${when}` : ''}</span>
  }
  const zone = place.zone
  const info = zone.offSeason ? dangerInfo(null) : dangerInfo(zone.overall)
  const word = zone.offSeason ? 'Off season' : info.label
  return (
    <span className="plot-summary">
      <span className="band-dots" aria-hidden="true">
        {BANDS.map(([key]) => (
          <i key={key} style={{ background: dangerInfo(zone.current?.[key]).color }} />
        ))}
      </span>
      <span className="danger-pill" style={{ background: info.color, color: info.ink }}>
        {word}
      </span>
      {snow && <span>24h {snow}</span>}
      {when && <span>{when}</span>}
    </span>
  )
}

export default function AvalancheSection({ avalanche, station }) {
  const place = locationForecast(avalanche, station)
  return (
    <section className="avy" data-testid="avy-section">
      <h4>Avalanche forecast</h4>
      {place.kind === 'loading' && <p className="chart-empty">Fetching the NWAC forecast.</p>}
      {place.kind === 'error' && <p className="warn">{place.message}</p>}
      {place.kind === 'outside' && <p className="note">No NWAC forecast for this location.</p>}
      {place.kind === 'zone' && <ZoneForecast zone={place.zone} />}
    </section>
  )
}

function ZoneForecast({ zone }) {
  const expires = Date.parse(zone.expires || '')
  const expired = Number.isFinite(expires) && expires < Date.now()
  return (
    <div>
      <p className="avy-meta">
        <strong>{zone.name}</strong>
        {zone.issued && <span>Issued {fmtWhen(Date.parse(zone.issued))}</span>}
        {zone.expires && <span>{expired ? 'Expired' : 'Until'} {fmtWhen(expires)}</span>}
      </p>
      {zone.offSeason && <p className="note">NWAC is not issuing a danger rating for this zone right now.</p>}
      <div className="avy-bands" aria-label="Danger by elevation">
        {BANDS.map(([key, label]) => {
          const info = dangerInfo(zone.current?.[key])
          return (
            <span key={key} className="avy-band" style={{ background: info.color, color: info.ink }}>
              <small>{label}</small>
              <strong>{info.label}</strong>
            </span>
          )
        })}
      </div>
      {BANDS.some(([key]) => zone.tomorrow?.[key] != null) && (
        <p className="avy-tomorrow">Tomorrow: {bandLabel(zone.tomorrow)}</p>
      )}
      {zone.bottomLine && <p className="avy-bottom">{zone.bottomLine}</p>}
      {zone.problems?.length > 0 && (
        <ul className="avy-problems">
          {zone.problems.map((problem, index) => (
            <li key={`${problem.name}-${index}`}>
              <strong>{problem.name}</strong>
              {problem.likelihood && <span> · {problem.likelihood}</span>}
              {problem.size?.length > 0 && <span> · D{problem.size.join('–D')}</span>}
              {problem.elevations?.length > 0 && <span> · {problem.elevations.join(', ')} treeline</span>}
            </li>
          ))}
        </ul>
      )}
      {zone.url && (
        <a className="avy-link" href={zone.url} target="_blank" rel="noreferrer">
          Full forecast on nwac.us
        </a>
      )}
    </div>
  )
}
