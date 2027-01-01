import { useEffect, useMemo, useState } from 'react'
import L from 'leaflet'
import { CircleMarker, MapContainer, Marker, Polyline, Popup, ScaleControl, TileLayer, Tooltip, useMap, ZoomControl } from 'react-leaflet'
import { BASEMAPS, STATS, basemapById, colorFor, fmtNum, fmtStat, fmtWhen, readingFor, statCap, tileLayerProps, withDisplayCoords } from './format'
import { RESORT_LOGO_ZOOM, anchorStation, labelPlacement, resortLogoFor, spreadBadges } from './resort-logos'
import { TRAIL_MAP_AREAS } from './trail-maps'

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

function badgeIcon(logo, label) {
  const mark = logo.src
    ? `<img src="${escapeHtml(logo.src)}" alt="">`
    : `<span class="resort-badge-fallback"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 13 L8 3 L13 13" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5 13 L11 13" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>${escapeHtml(logo.initials)}</span>`
  const snow = label && label !== '—' ? `<span class="resort-badge-snow">${escapeHtml(label)}</span>` : ''
  return L.divIcon({
    className: 'resort-badge-icon',
    html: `<div class="resort-badge" data-resort="${escapeHtml(logo.areaId)}">${mark}${snow}</div>`,
    iconSize: [78, 40],
    iconAnchor: [39, 20],
  })
}

function ResortLayer({ stations, summary, forecastById, stat }) {
  const map = useMap()
  const [zoom, setZoom] = useState(map.getZoom())
  useEffect(() => {
    const update = () => setZoom(map.getZoom())
    map.on('zoomend', update)
    return () => map.off('zoomend', update)
  }, [map])

  const badges = useMemo(() => {
    const groups = new Map()
    for (const station of stations) {
      const logo = resortLogoFor(station.id)
      if (!logo) continue
      const list = groups.get(logo.areaId) || []
      list.push(station)
      groups.set(logo.areaId, list)
    }
    const resorts = []
    for (const area of TRAIL_MAP_AREAS) {
      const members = groups.get(area.id)
      if (!members?.length) continue
      const anchor = anchorStation(area.id, members)
      const logo = resortLogoFor(anchor.id)
      const forecast = forecastById?.[anchor.id]
      const reading = readingFor(stat, summary?.byId?.[anchor.id], forecast)
      resorts.push({
        id: area.id,
        name: area.name,
        lat: anchor.displayLat ?? anchor.lat,
        lon: anchor.displayLon ?? anchor.lon,
        logo,
        label: fmtStat(reading.value, reading.estimated),
      })
    }
    return spreadBadges(resorts, zoom)
  }, [stations, summary, forecastById, stat, zoom])

  if (zoom < RESORT_LOGO_ZOOM) return null

  return badges.flatMap((badge) => {
    const nodes = []
    if (badge.shifted) {
      nodes.push(
        <Polyline
          key={`${badge.id}-leader`}
          positions={[
            [badge.lat, badge.lon],
            [badge.badgeLat, badge.badgeLon],
          ]}
          pathOptions={{ color: '#f4f7fb', weight: 1.5, opacity: 0.9 }}
        />,
      )
    }
    nodes.push(
      <Marker
        key={badge.id}
        position={[badge.badgeLat, badge.badgeLon]}
        icon={badgeIcon(badge.logo, badge.label)}
        keyboard={false}
        zIndexOffset={600}
      />,
    )
    return nodes
  })
}

function ResizeMap({ active }) {
  const map = useMap()
  useEffect(() => {
    if (!active) return undefined
    const timer = setTimeout(() => map.invalidateSize(), 60)
    return () => clearTimeout(timer)
  }, [active, map])
  return null
}

function FlyTo({ target }) {
  const map = useMap()
  useEffect(() => {
    if (!target) return
    map.flyTo([target.lat, target.lon], Math.max(map.getZoom(), 10), { duration: 0.7 })
  }, [map, target])
  return null
}

function StationLayer({ stations, summary, forecastById, stat, selected, onToggle, zoomLabels, compact, skiMode }) {
  const map = useMap()
  const [zoom, setZoom] = useState(map.getZoom())
  const [bounds, setBounds] = useState(map.getBounds())
  useEffect(() => {
    const update = () => {
      setZoom(map.getZoom())
      setBounds(map.getBounds())
    }
    map.on('moveend zoomend', update)
    return () => {
      map.off('moveend zoomend', update)
    }
  }, [map])

  const visible = stations.filter((station) => bounds.pad(0.2).contains([station.displayLat, station.displayLon]))
  const ordered = [...visible.filter((station) => !selected.has(station.id)), ...visible.filter((station) => selected.has(station.id))]

  return ordered.map((station) => {
    const forecast = forecastById?.[station.id]
    const reading = readingFor(stat, summary?.byId?.[station.id], forecast)
    const label = fmtStat(reading.value, reading.estimated)
    const chosen = selected.has(station.id)
    return (
      <CircleMarker
        key={station.id}
        center={[station.displayLat, station.displayLon]}
        radius={chosen ? 8 : zoom >= 8 ? 6.5 : 5}
        pathOptions={{
          color: chosen ? '#f4e7c5' : '#10161c',
          weight: chosen ? 2.5 : 1,
          fillColor: colorFor(reading.value, stat),
          fillOpacity: 0.94,
        }}
      >
        <Tooltip>
          <strong>{station.name}</strong>
          <div>
            {STATS.find((item) => item.id === stat)?.label}: {label}
            {reading.value != null ? ' in' : ''}
          </div>
        </Tooltip>
        {(skiMode || zoomLabels) && zoom >= (skiMode ? 8 : 9) && label !== '—' && (
          <Tooltip
            permanent
            direction={skiMode ? labelPlacement(station.id, stations, zoom).direction : 'right'}
            offset={skiMode ? labelPlacement(station.id, stations, zoom).offset : [8, 0]}
            className="pin-label"
          >
            {label}
          </Tooltip>
        )}
        <Popup maxWidth={compact ? 260 : 300} autoPanPadding={[16, 24]}>
          <div className="popup">
            <strong>{station.name}</strong>
            <div className="popup-meta">
              <span className={`badge ${station.source}`}>{station.source}</span>
              {station.elevationFt != null && <span>{fmtNum(station.elevationFt, 0)} ft</span>}
              {station.state && <span>{station.state}</span>}
              {station.archived && <span className="badge archive">archived</span>}
            </div>
            <dl>
              <div>
                <dt>Depth</dt>
                <dd>{fmtStat(summary?.byId?.[station.id]?.depth, false)} in</dd>
              </div>
              <div>
                <dt>New 24h</dt>
                <dd>{fmtStat(summary?.byId?.[station.id]?.snow24, summary?.byId?.[station.id]?.snow24Est)} in</dd>
              </div>
              <div>
                <dt>New 7d</dt>
                <dd>{fmtStat(summary?.byId?.[station.id]?.snow7d, summary?.byId?.[station.id]?.snow7dEst)} in</dd>
              </div>
              <div>
                <dt>Temp</dt>
                <dd>{summary?.byId?.[station.id]?.temp == null ? '—' : `${fmtNum(summary.byId[station.id].temp, 0)}°F`}</dd>
              </div>
              <div>
                <dt>Fcst 24h</dt>
                <dd>{fmtStat(forecast?.snow24, false)} in</dd>
              </div>
              <div>
                <dt>Fcst 48h</dt>
                <dd>{fmtStat(forecast?.snow48, false)} in</dd>
              </div>
              <div>
                <dt>Fcst 7d</dt>
                <dd>{fmtStat(forecast?.snow7d, false)} in</dd>
              </div>
              <div>
                <dt>Fcst 10d</dt>
                <dd>{fmtStat(forecast?.snow10d, false)} in</dd>
              </div>
              <div>
                <dt>Wind</dt>
                <dd>
                  {summary?.byId?.[station.id]?.wind == null
                    ? '—'
                    : `${fmtNum(summary.byId[station.id].wind, 0)} mph${
                        summary.byId[station.id].gust != null ? ` g ${fmtNum(summary.byId[station.id].gust, 0)}` : ''
                      }`}
                </dd>
              </div>
            </dl>
            <p className="popup-time">As of {fmtWhen(summary?.byId?.[station.id]?.observedAt)}</p>
            {(summary?.byId?.[station.id]?.notes || []).slice(0, 2).map((note) => (
              <p key={note} className="popup-note">
                {note}
              </p>
            ))}
            <button type="button" className="popup-action" onClick={() => onToggle(station.id)}>
              {chosen ? 'Remove from plots' : 'Add to plots'}
            </button>
          </div>
        </Popup>
      </CircleMarker>
    )
  })
}

export default function MapView({ active, stations, summary, forecast, stat, basemap, selected, onToggle, onStat, onBasemap, search, onSearch, flyTarget, compact = false, skiMode = false }) {
  const placed = useMemo(() => withDisplayCoords(stations), [stations])
  const forecastById = useMemo(() => {
    const map = {}
    for (const row of forecast?.stations || []) map[row.id] = row
    return map
  }, [forecast])
  const layer = basemapById(basemap)
  const cap = statCap(stat)
  const forecastStat = stat.startsWith('fcst')
  const [legendOpen, setLegendOpen] = useState(false)

  return (
    <div className="map-wrap" data-testid="map-view" data-stations={stations.length} data-basemap={layer.id} data-stat={stat}>
      <MapContainer center={[46.85, -121.7]} zoom={7} minZoom={5} maxZoom={16} zoomControl={false} preferCanvas={compact} className="map">
        <TileLayer key={layer.id} {...tileLayerProps(layer.id)} />
        <ZoomControl position="bottomright" />
        <ScaleControl position="bottomleft" imperial metric={false} />
        <ResizeMap active={active} />
        <FlyTo target={flyTarget} />
        <StationLayer
          stations={placed}
          summary={summary}
          forecastById={forecastById}
          stat={stat}
          selected={selected}
          onToggle={onToggle}
          zoomLabels={!compact}
          compact={compact}
          skiMode={skiMode}
        />
        {skiMode && <ResortLayer stations={placed} summary={summary} forecastById={forecastById} stat={stat} />}
      </MapContainer>
      <div className="overlay">
        <label className="field">
          <span>Color pins by</span>
          <select value={stat} onChange={(event) => onStat(event.target.value)}>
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
        <label className="field">
          <span>Find a station</span>
          <input value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Paradise, Hood, Snoqualmie…" />
        </label>
        <div className="ramp" aria-hidden="true">
          <span>0</span>
          <i />
          <span>{cap}+ in</span>
        </div>
        <p className="overlay-note">
          {forecastStat
            ? `Inches of ${forecast?.modelLabel || 'forecast'} snow at the nearest grid cell. Gray means that forecast is not in yet.`
            : skiMode
              ? 'Ski-area stations only. Each resort shows one logo, with that resort’s primary-station snowfall. Other stations keep a plain snowfall label when zoomed in. Gray pins have no reading. A tilde means new snow is estimated.'
              : 'Gray pins have no reading for this stat. A tilde means new snow is estimated. Labels appear as you zoom in.'}
        </p>
      </div>
      <div className="legend-chip">
        <button type="button" aria-expanded={legendOpen} onClick={() => setLegendOpen((open) => !open)}>
          {legendOpen ? 'Hide legend' : 'Legend'}
        </button>
        {legendOpen && (
          <div className="legend-pop">
            <div className="ramp">
              <span>0</span>
              <i />
              <span>{cap}+ in</span>
            </div>
            <p className="overlay-note">
              {forecastStat
                ? `Inches of ${forecast?.modelLabel || 'forecast'} snow. Gray means the forecast is not in yet.`
                : 'Gray has no reading. A tilde means estimated new snow.'}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
