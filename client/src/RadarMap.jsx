import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleMarker, MapContainer, TileLayer, Tooltip, WMSTileLayer, ZoomControl, useMap } from 'react-leaflet'
import { fmtWhen, tileLayerProps } from './format'
import {
  DEFAULT_RADAR,
  INTENSITY_STOPS,
  TYPE_LEGEND,
  boundsForStations,
  frameAt,
  radarTimeMs,
  stationsWithCoords,
} from './radar'

const REFRESH_MS = 2 * 60 * 1000
const LOOP_MS = 700
const TILE_FAIL_LIMIT = 4

function ResizeRadar({ active }) {
  const map = useMap()
  useEffect(() => {
    if (!active) return undefined
    const timer = setTimeout(() => map.invalidateSize(), 80)
    return () => clearTimeout(timer)
  }, [active, map])
  return null
}

function FitStations({ stations }) {
  const map = useMap()
  const bounds = useMemo(() => boundsForStations(stations), [stations])
  useEffect(() => {
    map.fitBounds(bounds, { padding: [18, 18], maxZoom: 8, animate: false })
  }, [bounds, map])
  return null
}

function ScrollFriendly({ compact }) {
  const map = useMap()
  useEffect(() => {
    if (compact) {
      map.dragging.disable()
      map.touchZoom.disable()
      map.scrollWheelZoom.disable()
      map.boxZoom.disable()
      map.doubleClickZoom.disable()
    } else {
      map.dragging.enable()
      map.touchZoom.enable()
      map.scrollWheelZoom.enable()
      map.doubleClickZoom.enable()
    }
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
  }
}

export default function RadarMap({ stations = [], compact = false, active = true }) {
  const [radar, setRadar] = useState(DEFAULT_RADAR)
  const [mode, setMode] = useState('both')
  const [frame, setFrame] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [host, setHost] = useState('primary')
  const [typeFailed, setTypeFailed] = useState(false)
  const [intensityFailed, setIntensityFailed] = useState(false)
  const typeErrors = useRef(0)
  const intensityErrors = useRef(0)
  const placed = useMemo(() => stationsWithCoords(stations), [stations])
  const frames = radar.frames || []
  const frameIndex = frame < 0 ? Math.max(0, frames.length - 1) : frame
  const times = frameAt(radar, frames.length ? frameIndex : -1)
  const observedMs = radarTimeMs(times.typeTime || times.intensityTime || radar.observedAt)

  useEffect(() => {
    if (!active) return undefined
    let stop = false
    async function load() {
      try {
        const response = await fetch('/api/radar')
        const data = await response.json()
        if (!stop) {
          setRadar(mergeRadar(data))
          setHost('primary')
          setTypeFailed(false)
          setIntensityFailed(false)
          typeErrors.current = 0
          intensityErrors.current = 0
          setFrame(-1)
        }
      } catch {
        if (!stop) setRadar((current) => current || DEFAULT_RADAR)
      }
    }
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => {
      stop = true
      clearInterval(timer)
    }
  }, [active])

  useEffect(() => {
    if (!playing || frames.length < 2) return undefined
    const timer = setInterval(() => {
      setFrame((current) => {
        const next = (current < 0 ? frames.length - 1 : current) + 1
        return next >= frames.length ? 0 : next
      })
    }, LOOP_MS)
    return () => clearInterval(timer)
  }, [playing, frames.length])

  const usingFallbackHost = host === 'fallback' && radar.fallback
  const typeLayer = typeFailed ? null : usingFallbackHost ? radar.fallback.type : radar.type
  const intensityLayer = intensityFailed
    ? radar.intensityFallback
    : usingFallbackHost
      ? radar.fallback.intensity || radar.intensity
      : radar.intensity
  const showType = Boolean(typeLayer) && (mode === 'both' || mode === 'type')
  const showIntensity = Boolean(intensityLayer) && (mode === 'both' || mode === 'intensity' || !showType)
  const sourceLabel = intensityFailed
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

  if (!active) {
    return <section className="radar-panel" data-testid="radar-map" data-active="false" />
  }

  return (
    <section className={`radar-panel${compact ? ' is-compact' : ''}`} data-testid="radar-map" data-host={host} data-mode={mode}>
      <header className="radar-head">
        <div>
          <h2>Radar</h2>
          <p className="radar-time" data-testid="radar-time">
            {observedMs ? `Observed ${fmtWhen(observedMs)}` : 'Waiting for the latest radar scan'}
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
        </div>
      </header>
      <div className="radar-map">
        <MapContainer
          bounds={boundsForStations(placed)}
          minZoom={5}
          maxZoom={10}
          zoomControl={false}
          dragging={!compact}
          touchZoom={!compact}
          scrollWheelZoom={!compact}
          doubleClickZoom={!compact}
          attributionControl
          className="radar-leaflet"
        >
          <TileLayer {...tileLayerProps('usgs')} />
          {showIntensity && intensityLayer?.kind === 'wms' && (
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
          {showIntensity && intensityLayer?.kind === 'tms' && (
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
          {placed.map((station) => (
            <CircleMarker
              key={station.id}
              center={[station.lat, station.lon]}
              radius={7}
              pathOptions={{ color: '#f4e7c5', weight: 2.5, fillColor: '#1d4ed8', fillOpacity: 0.95 }}
            >
              <Tooltip>{station.name}</Tooltip>
            </CircleMarker>
          ))}
          <ZoomControl position="bottomright" />
          <ResizeRadar active={active} />
          <FitStations stations={placed} />
          <ScrollFriendly compact={compact} />
        </MapContainer>
      </div>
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
      </div>
      <div className="radar-foot">
        <p data-testid="radar-source">
          {sourceLabel}
          {typeFailed || !typeLayer ? ' · precip type unavailable' : ''}
          {intensityFailed ? ' · intensity fallback' : ''}
        </p>
        {frames.length > 1 && (
          <button
            type="button"
            className="radar-loop"
            aria-pressed={playing}
            onClick={() => {
              setPlaying((value) => !value)
              if (playing) setFrame(-1)
            }}
          >
            {playing ? 'Pause loop' : 'Play recent loop'}
          </button>
        )}
      </div>
      <p className="radar-attr">{radar.attribution || DEFAULT_RADAR.attribution}</p>
    </section>
  )
}

export { TILE_FAIL_LIMIT }
