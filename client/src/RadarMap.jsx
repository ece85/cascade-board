import { useEffect, useMemo, useRef, useState } from 'react'
import { Circle, CircleMarker, MapContainer, TileLayer, Tooltip, WMSTileLayer, ZoomControl, useMap } from 'react-leaflet'
import { fmtWhen, tileLayerProps } from './format'
import {
  DEFAULT_RADAR,
  HRRR_FILL_LEGEND,
  INTENSITY_STOPS,
  TYPE_LEGEND,
  boundsForReach,
  compassLabel,
  fillIsCurrent,
  frameAt,
  lapseTileUrl,
  loadClientHrrrFill,
  radarTimeMs,
  reachDisplay,
  reachForStation,
} from './radar'

const REFRESH_MS = 2 * 60 * 1000
const TILE_FAIL_LIMIT = 4
const DEFAULT_LAPSE_MS = 500
const LAPSE_PRELOAD = 2
const LAPSE_WAIT_MS = 4000

let radarShare = { at: 0, promise: null }
let lapseShare = { at: 0, promise: null }

export function resetRadarShare() {
  radarShare = { at: 0, promise: null }
  lapseShare = { at: 0, promise: null }
}

function loadSharedRadar() {
  if (radarShare.promise && Date.now() - radarShare.at < 60 * 1000) return radarShare.promise
  radarShare = {
    at: Date.now(),
    promise: fetch('/api/radar')
      .then((response) => response.json())
      .catch(() => DEFAULT_RADAR),
  }
  return radarShare.promise
}

function loadSharedLapse() {
  if (lapseShare.promise && Date.now() - lapseShare.at < 60 * 1000) return lapseShare.promise
  lapseShare = {
    at: Date.now(),
    promise: fetch('/api/radar-lapse').then((response) => response.json()),
  }
  return lapseShare.promise
}

function ResizeRadar({ active }) {
  const map = useMap()
  useEffect(() => {
    if (!active) return undefined
    const timer = setTimeout(() => map.invalidateSize(), 80)
    return () => clearTimeout(timer)
  }, [active, map])
  return null
}

function FitReach({ station, reach, resetNonce, onUserMove }) {
  const map = useMap()
  const moved = useRef(false)
  const fitUntil = useRef(0)
  const bounds = useMemo(
    () => boundsForReach(station, reach),
    [station?.lat, station?.lon, reach?.miles, reach?.fromDir, reach?.hours],
  )
  useEffect(() => {
    const markMoved = () => {
      if (Date.now() < fitUntil.current) return
      moved.current = true
      onUserMove?.()
    }
    map.on('dragstart', markMoved)
    map.on('zoomstart', markMoved)
    return () => {
      map.off('dragstart', markMoved)
      map.off('zoomstart', markMoved)
    }
  }, [map, onUserMove])
  useEffect(() => {
    moved.current = false
    const fit = () => {
      if (moved.current) return
      fitUntil.current = Date.now() + 700
      map.invalidateSize()
      map.fitBounds(bounds, {
        paddingTopLeft: [20, 16],
        paddingBottomRight: [20, 24],
        maxZoom: 10,
        animate: false,
      })
    }
    fit()
    const early = setTimeout(fit, 160)
    const late = setTimeout(fit, 480)
    return () => {
      clearTimeout(early)
      clearTimeout(late)
    }
  }, [bounds, map, resetNonce])
  return null
}

function MapGestures({ compact }) {
  const map = useMap()
  useEffect(() => {
    map.dragging.enable()
    map.touchZoom.enable()
    map.doubleClickZoom.enable()
    map.boxZoom.disable()
    if (compact) map.scrollWheelZoom.disable()
    else map.scrollWheelZoom.enable()
  }, [compact, map])
  return null
}

function mergeRadar(data) {
  if (!data || typeof data !== 'object') return DEFAULT_RADAR
  return {
    ...DEFAULT_RADAR,
    ...data,
    type: data.type === null ? null : data.type || DEFAULT_RADAR.type,
    intensity: data.intensity || DEFAULT_RADAR.intensity,
    fallback: data.fallback === undefined ? DEFAULT_RADAR.fallback : data.fallback,
    intensityFallback: data.intensityFallback || DEFAULT_RADAR.intensityFallback,
    typeLegend: data.typeLegend?.length ? data.typeLegend : TYPE_LEGEND,
    fill: data.fill?.url ? data.fill : null,
    fillLegend: data.fill?.legend?.length ? data.fill.legend : data.fillLegend?.length ? data.fillLegend : HRRR_FILL_LEGEND,
  }
}

export default function RadarMap({
  station,
  reach,
  compact = false,
  active = true,
  collapsed = false,
  onToggleCollapsed,
}) {
  const [radar, setRadar] = useState(DEFAULT_RADAR)
  const [mode, setMode] = useState('both')
  const [frame, setFrame] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [lapse, setLapse] = useState(null)
  const [lapseIndex, setLapseIndex] = useState(0)
  const [lapseOn, setLapseOn] = useState(false)
  const [lapseError, setLapseError] = useState('')
  const [host, setHost] = useState('primary')
  const [typeFailed, setTypeFailed] = useState(false)
  const [intensityFailed, setIntensityFailed] = useState(false)
  const [fillFailed, setFillFailed] = useState(false)
  const [lapseFillFailed, setLapseFillFailed] = useState(false)
  const [lapseReady, setLapseReady] = useState({})
  const [resetNonce, setResetNonce] = useState(0)
  const typeErrors = useRef(0)
  const intensityErrors = useRef(0)
  const fillErrors = useRef(0)
  const lapseOnRef = useRef(false)
  const frames = radar.frames || []
  const frameIndex = frame < 0 ? Math.max(0, frames.length - 1) : frame
  const times = frameAt(radar, frames.length ? frameIndex : -1)
  const lapseFrames = lapse?.frames || []
  const lapseFrame = lapseOn && lapseFrames.length ? lapseFrames[Math.max(0, Math.min(lapseFrames.length - 1, lapseIndex))] : null
  const observedMs = lapseFrame
    ? radarTimeMs(lapseFrame.time)
    : radarTimeMs(times.typeTime || times.intensityTime || radar.observedAt)
  const place = station && Number.isFinite(Number(station.lat)) && Number.isFinite(Number(station.lon)) ? station : null
  const view = reach || (place ? reachForStation(place) : null)
  const mapLive = active && !collapsed

  useEffect(() => {
    if (!mapLive) return undefined
    let stop = false
    async function load() {
      const data = await loadSharedRadar()
      const merged = mergeRadar(data)
      if (!fillIsCurrent(merged.fill)) {
        merged.fill = await loadClientHrrrFill().catch(() => null)
      }
      if (!stop) {
        setRadar(merged)
        setHost('primary')
        setTypeFailed(false)
        setIntensityFailed(false)
        setFillFailed(false)
        typeErrors.current = 0
        intensityErrors.current = 0
        fillErrors.current = 0
        if (!lapseOnRef.current) setFrame(-1)
      }
    }
    load()
    const timer = setInterval(() => {
      radarShare = { at: 0, promise: null }
      load()
    }, REFRESH_MS)
    return () => {
      stop = true
      clearInterval(timer)
    }
  }, [mapLive])

  useEffect(() => {
    lapseOnRef.current = lapseOn
  }, [lapseOn])

  useEffect(() => {
    if (!collapsed) return
    setPlaying(false)
    setLapseOn(false)
    setLapseIndex(0)
    setLapseFillFailed(false)
    setLapseReady({})
    setLapseError('')
  }, [collapsed])

  useEffect(() => {
    setLapseFillFailed(false)
  }, [lapseIndex, lapseOn])

  useEffect(() => {
    if (!lapseOn) setLapseReady({})
  }, [lapseOn])

  useEffect(() => {
    if (!playing || !lapseOn || (lapse?.frames || []).length < 2) return undefined
    const delay = lapse?.frameMs || DEFAULT_LAPSE_MS
    const frames = lapse?.frames || []
    const current = frames[lapseIndex]
    const currentReady = Boolean(current && lapseReady[current.stamp])
    if (lapseIndex >= frames.length - 1) {
      const timer = setTimeout(() => {
        setPlaying(false)
        setLapseOn(false)
      }, currentReady ? delay : LAPSE_WAIT_MS)
      return () => clearTimeout(timer)
    }
    const next = frames[lapseIndex + 1]
    const nextReady = Boolean(next && lapseReady[next.stamp])
    const wait = currentReady && nextReady ? delay : LAPSE_WAIT_MS
    const timer = setTimeout(() => setLapseIndex((value) => value + 1), wait)
    return () => clearTimeout(timer)
  }, [playing, lapseOn, lapseIndex, lapse, lapseReady])

  async function startLapse() {
    setLapseError('')
    try {
      const payload = lapse?.frames?.length ? lapse : await loadSharedLapse()
      if (!payload?.frames?.length) throw new Error('No archived radar frames')
      setLapse(payload)
      setLapseIndex(0)
      setLapseFillFailed(false)
      setLapseReady({})
      setLapseOn(true)
      setPlaying(true)
    } catch {
      setLapseError('The 12-hour radar archive did not load')
      setPlaying(false)
      setLapseOn(false)
    }
  }

  function stopLapse() {
    setPlaying(false)
    setLapseOn(false)
    setLapseIndex(0)
    setLapseFillFailed(false)
    setLapseReady({})
  }

  const usingFallbackHost = host === 'fallback' && radar.fallback
  const typeLayer = typeFailed ? null : usingFallbackHost ? radar.fallback.type : radar.type
  const intensityLayer = intensityFailed
    ? radar.intensityFallback
    : usingFallbackHost
      ? radar.fallback.intensity || radar.intensity
      : radar.intensity
  const showType = !lapseOn && Boolean(typeLayer) && (mode === 'both' || mode === 'type')
  const showIntensity = lapseOn
    ? Boolean(lapseFrame)
    : Boolean(intensityLayer) && (mode === 'both' || mode === 'intensity' || !showType)
  const liveFill = !fillFailed && fillIsCurrent(radar.fill) ? radar.fill : null
  const lapseFill = lapseOn && !lapseFillFailed && lapseFrame?.fill?.url ? lapseFrame.fill : null
  const fill = lapseOn ? lapseFill : liveFill
  const fillMs = radarTimeMs(fill?.validAt)
  const lapseWindow = lapseOn ? lapseFrames.slice(lapseIndex, lapseIndex + 1 + LAPSE_PRELOAD) : []
  const sourceLabel = lapseOn
    ? lapse?.sourceLabel || 'Iowa Environmental Mesonet MRMS composite reflectivity archive'
    : intensityFailed
      ? radar.intensityFallback?.label || 'NEXRAD mosaic'
      : usingFallbackHost
        ? radar.fallback.sourceLabel
        : radar.sourceLabel

  function onTypeError() {
    typeErrors.current += 1
    if (typeErrors.current < TILE_FAIL_LIMIT) return
    if (host === 'primary' && radar.fallback?.type) {
      typeErrors.current = 0
      setHost('fallback')
      return
    }
    setTypeFailed(true)
  }

  function onIntensityError() {
    intensityErrors.current += 1
    if (intensityErrors.current < TILE_FAIL_LIMIT) return
    if (host === 'primary' && radar.fallback?.intensity) {
      intensityErrors.current = 0
      setHost('fallback')
      return
    }
    setIntensityFailed(true)
  }

  function markLapseReady(stamp) {
    setLapseReady((current) => (current[stamp] ? current : { ...current, [stamp]: true }))
  }

  function onFillError() {
    if (lapseOn) {
      setLapseFillFailed(true)
      return
    }
    fillErrors.current += 1
    if (fillErrors.current < TILE_FAIL_LIMIT) return
    setFillFailed(true)
  }

  if (!active || !place || !view) {
    return <section className="radar-panel" data-testid="radar-map" data-active="false" data-station={station?.id || ''} />
  }

  if (collapsed) {
    return (
      <section
        className={`radar-panel is-collapsed${compact ? ' is-compact' : ''}`}
        data-testid="radar-map"
        data-station={place.id || ''}
        data-active="false"
        data-collapsed="true"
      >
        <button
          type="button"
          className="radar-fold-toggle"
          aria-expanded="false"
          aria-label="Expand radar"
          onClick={() => onToggleCollapsed?.()}
        >
          <span className="chevron" aria-hidden="true">
            ▸
          </span>
          <h2>Radar</h2>
        </button>
      </section>
    )
  }

  const shown = reachDisplay(view)
  const reachMiles = shown.miles
  const reachSpeed = Number.isInteger(shown.speedMph) ? String(shown.speedMph) : shown.speedMph.toFixed(1)
  const fromLabel = compassLabel(view.fromDir)
  const ringMiles = shown.miles

  return (
    <section
      className={`radar-panel${compact ? ' is-compact' : ''}`}
      data-testid="radar-map"
      data-station={place.id || ''}
      data-host={host}
      data-mode={mode}
      data-reach-mi={reachMiles}
      data-collapsed="false"
    >
      <header className="radar-head">
        <div>
          <button
            type="button"
            className="radar-fold-toggle"
            aria-expanded="true"
            aria-label="Collapse radar"
            onClick={() => onToggleCollapsed?.()}
          >
            <span className="chevron" aria-hidden="true">
              ▾
            </span>
            <h2>Radar</h2>
          </button>
          <p className="radar-time" data-testid="radar-time">
            {lapseOn && observedMs
              ? `Frame ${fmtWhen(observedMs)}`
              : observedMs
                ? `Observed ${fmtWhen(observedMs)}`
                : 'Waiting for the latest radar scan'}
          </p>
          <p className="radar-fill-time" data-testid="radar-fill-time">
            {lapseOn
              ? fillMs
                ? `HRRR model valid ${fmtWhen(fillMs)}`
                : 'Offshore model fill is hidden for this archive frame'
              : fillMs
                ? `HRRR model valid ${fmtWhen(fillMs)}`
                : 'No current offshore fill · coverage ends where radar echoes stop'}
          </p>
          {lapseOn && (
            <p className="radar-lapse-note" data-testid="radar-lapse-note">
              12-hour intensity loop · precip type is not in the archive
            </p>
          )}
          {lapseError && <p className="radar-lapse-note">{lapseError}</p>}
          <p className="radar-reach" data-testid="radar-reach">
            {shown.hours} h reach {reachMiles} mi · {reachSpeed} mph from {fromLabel}
            {view.clamped ? ' · speed limited to 10–60 mph' : ''}
            {` · ${view.sourceLabel}`}
          </p>
        </div>
        <div className="radar-modes" role="group" aria-label="Radar overlay">
          {[
            ['both', 'Both'],
            ['intensity', 'Intensity'],
            ['type', 'Type'],
          ].map(([id, label]) => (
            <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)}>
              {label}
            </button>
          ))}
          <button type="button" className="radar-reset" onClick={() => setResetNonce((value) => value + 1)}>
            Reset view
          </button>
        </div>
      </header>
      <div className="radar-map">
        <MapContainer
          bounds={boundsForReach(place, view)}
          minZoom={4}
          maxZoom={11}
          zoomControl={false}
          dragging
          touchZoom
          scrollWheelZoom={!compact}
          doubleClickZoom
          attributionControl
          className="radar-leaflet"
        >
          <TileLayer {...tileLayerProps('usgs')} />
          {!lapseOn && fill && (
            <TileLayer
              key={`hrrr-${fill.url}`}
              url={fill.url}
              opacity={0.62}
              attribution={fill.attribution || 'NOAA HRRR simulated reflectivity with precip type, Iowa Environmental Mesonet'}
              eventHandlers={{ tileerror: onFillError }}
            />
          )}
          {lapseOn &&
            !lapseFillFailed &&
            lapseWindow.map((frame, offset) =>
              frame.fill?.url ? (
                <TileLayer
                  key={`hrrr-lapse-${frame.stamp}`}
                  url={frame.fill.url}
                  opacity={offset === 0 ? 0.62 : 0}
                  attribution={
                    offset === 0
                      ? 'NOAA HRRR simulated reflectivity with precip type, Iowa Environmental Mesonet'
                      : undefined
                  }
                  eventHandlers={{
                    tileerror: () => {
                      if (offset === 0) setLapseFillFailed(true)
                    },
                  }}
                />
              ) : null,
            )}
          {lapseWindow.map((frame, offset) => {
            const url = lapseTileUrl(lapse?.intensityUrl, frame.stamp)
            if (!url) return null
            return (
              <TileLayer
                key={`lapse-${frame.stamp}`}
                url={url}
                opacity={offset === 0 ? 0.82 : 0}
                attribution={offset === 0 ? lapse?.sourceLabel : undefined}
                eventHandlers={{ load: () => markLapseReady(frame.stamp) }}
              />
            )
          })}
          {!lapseOn && showIntensity && intensityLayer?.kind === 'wms' && (
            <WMSTileLayer
              key={`intensity-${intensityLayer.url}-${times.intensityTime || 'latest'}`}
              url={intensityLayer.url}
              layers={intensityLayer.layer}
              format="image/png"
              transparent
              version="1.1.1"
              opacity={showType ? 0.72 : 0.86}
              params={times.intensityTime ? { time: times.intensityTime } : undefined}
              eventHandlers={{ tileerror: onIntensityError }}
            />
          )}
          {!lapseOn && showIntensity && intensityLayer?.kind === 'tms' && (
            <TileLayer
              key={`iem-${intensityLayer.url}`}
              url={intensityLayer.url}
              opacity={0.8}
              attribution={intensityLayer.label}
              eventHandlers={{ tileerror: onIntensityError }}
            />
          )}
          {showType && typeLayer?.kind === 'wms' && (
            <WMSTileLayer
              key={`type-${typeLayer.url}-${times.typeTime || 'latest'}`}
              url={typeLayer.url}
              layers={typeLayer.layer}
              format="image/png"
              transparent
              version="1.1.1"
              opacity={showIntensity ? 0.58 : 0.82}
              params={times.typeTime ? { time: times.typeTime } : undefined}
              eventHandlers={{ tileerror: onTypeError }}
            />
          )}
          <Circle
            center={[place.lat, place.lon]}
            radius={ringMiles * 1609.34}
            pathOptions={{ color: '#fff4cc', weight: 2.5, opacity: 0.95, fillOpacity: 0.03, dashArray: '7 5' }}
          />
          <CircleMarker
            center={[place.lat, place.lon]}
            radius={7}
            pathOptions={{ color: '#f4e7c5', weight: 2.5, fillColor: '#1d4ed8', fillOpacity: 0.95 }}
          >
            <Tooltip>{place.name}</Tooltip>
          </CircleMarker>
          <ZoomControl position="bottomright" />
          <ResizeRadar active={mapLive} />
          <FitReach station={place} reach={view} resetNonce={resetNonce} />
          <MapGestures compact={compact} />
        </MapContainer>
        <div className="radar-play-overlay">
          <button
            type="button"
            className="radar-loop"
            aria-pressed={playing}
            onClick={() => {
              if (!lapseOn) {
                startLapse()
                return
              }
              setPlaying((value) => !value)
            }}
          >
            {playing ? 'Pause' : lapseOn ? 'Play' : 'Play 12 hours'}
          </button>
          {lapseOn && (
            <button type="button" className="radar-loop" onClick={stopLapse}>
              Stop
            </button>
          )}
        </div>
      </div>
      {lapseOn && lapseFrames.length > 1 && (
        <div className="radar-lapse-bar">
          <label>
            Frame time
            <input
              type="range"
              min="0"
              max={lapseFrames.length - 1}
              value={lapseIndex}
              aria-label="Radar frame"
              onChange={(event) => {
                setPlaying(false)
                setLapseIndex(Number(event.target.value))
              }}
            />
          </label>
          <span data-testid="radar-lapse-time">{observedMs ? fmtWhen(observedMs) : ''}</span>
        </div>
      )}
      <div className="radar-legend" data-testid="radar-legend">
        <div className="radar-legend-block">
          <strong>Intensity</strong>
          <div className="radar-ramp" aria-hidden="true">
            {INTENSITY_STOPS.map((stop) => (
              <i key={stop.dbz} style={{ background: stop.color }} />
            ))}
          </div>
          <span>dBZ · light to heavy</span>
        </div>
        <div className="radar-legend-block">
          <strong>Precip type</strong>
          <ul>
            {(radar.typeLegend || TYPE_LEGEND).map((item) => (
              <li key={item.id}>
                <i style={{ background: item.color }} />
                {item.label}
              </li>
            ))}
          </ul>
        </div>
        {fill && (
          <div className="radar-legend-block" data-testid="radar-fill-legend">
            <strong>HRRR model fill</strong>
            <ul>
              {(radar.fillLegend || HRRR_FILL_LEGEND).map((item) => (
                <li key={item.id}>
                  <i style={{ background: item.color }} />
                  {item.label}
                </li>
              ))}
            </ul>
            <span>Model reflectivity colors, not the observed radar scale</span>
          </div>
        )}
      </div>
      <div className="radar-foot">
        <p data-testid="radar-source">
          {sourceLabel}
          {typeFailed || !typeLayer ? ' · precip type unavailable' : ''}
          {intensityFailed ? ' · intensity fallback' : ''}
          {lapseOn
            ? ' · 12-hour archive is intensity only · precip type is not included'
            : fill
              ? ' · HRRR model fill offshore, not observed radar · model coverage ends near 126°W'
              : ' · radar coverage ends where echoes stop'}
        </p>
      </div>
      <p className="radar-attr">
        {fill
          ? `${radar.sourceLabel || DEFAULT_RADAR.sourceLabel} via NCEP OpenGeo. Offshore fill: NOAA HRRR simulated reflectivity with precip type, Iowa Environmental Mesonet. The HRRR colors are a current model forecast of precip type, not an observation.`
          : `${radar.attribution || DEFAULT_RADAR.attribution} No sufficiently current offshore fill is drawn.`}{' '}
        The dashed ring is the 2-hour travel distance. The view keeps that upstream reach in frame. Reset view returns to that extent. Play 12 hours animates archived intensity and then Stop returns to the live view.
      </p>
    </section>
  )
}

export { TILE_FAIL_LIMIT }
