export const TYPE_LEGEND = [
  { id: 'WS', label: 'Wet snow', color: '#6effff' },
  { id: 'S', label: 'Snow', color: '#0450a4' },
  { id: 'C', label: 'Convective', color: '#ff3232' },
  { id: 'H', label: 'Hail', color: '#960096' },
  { id: 'CS', label: 'Convective snow', color: '#c8c8c8' },
  { id: 'ST', label: 'Stratiform', color: '#00f900' },
  { id: 'CT', label: 'Tropical', color: '#009700' },
]

export const INTENSITY_STOPS = [
  { dbz: 5, color: '#04e9e7' },
  { dbz: 20, color: '#00d800' },
  { dbz: 35, color: '#ffff00' },
  { dbz: 50, color: '#ff0000' },
  { dbz: 65, color: '#ff00ff' },
]

export const DEFAULT_RADAR = {
  status: 'ready',
  host: 'opengeo',
  sourceLabel: 'NOAA MRMS',
  observedAt: null,
  frames: [],
  intensityFrames: [],
  type: {
    kind: 'wms',
    url: 'https://opengeo.ncep.noaa.gov/geoserver/conus/conus_pcpn_typ/ows',
    layer: 'conus_pcpn_typ',
  },
  intensity: {
    kind: 'wms',
    url: 'https://opengeo.ncep.noaa.gov/geoserver/conus/conus_bref_qcd/ows',
    layer: 'conus_bref_qcd',
  },
  fallback: {
    host: 'preview',
    sourceLabel: 'NOAA MRMS preview',
    type: {
      kind: 'wms',
      url: 'https://preview-opengeo.ncep.noaa.gov/geoserver/conus/conus_pcpn_typ/ows',
      layer: 'conus_pcpn_typ',
    },
    intensity: {
      kind: 'wms',
      url: 'https://preview-opengeo.ncep.noaa.gov/geoserver/conus/conus_bref_qcd/ows',
      layer: 'conus_bref_qcd',
    },
  },
  intensityFallback: {
    kind: 'tms',
    url: 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/{z}/{x}/{y}.png',
    label: 'Iowa Environmental Mesonet NEXRAD mosaic',
  },
  typeLegend: TYPE_LEGEND,
  attribution: 'NOAA MRMS via NCEP OpenGeo. Intensity fallback: Iowa Environmental Mesonet NEXRAD mosaic.',
}

export const PNW_BOUNDS = [
  [41.8, -125.2],
  [49.4, -116.4],
]

export function stationsWithCoords(stations) {
  return (stations || []).filter((station) => Number.isFinite(Number(station?.lat)) && Number.isFinite(Number(station?.lon)))
}

export function boundsForStations(stations) {
  const placed = stationsWithCoords(stations)
  if (!placed.length) return PNW_BOUNDS
  let south = 90
  let north = -90
  let west = 180
  let east = -180
  for (const station of placed) {
    south = Math.min(south, station.lat)
    north = Math.max(north, station.lat)
    west = Math.min(west, station.lon)
    east = Math.max(east, station.lon)
  }
  const latPad = Math.max(0.35, (north - south) * 0.18)
  const lonPad = Math.max(0.35, (east - west) * 0.18)
  return [
    [south - latPad, west - lonPad],
    [north + latPad, east + lonPad],
  ]
}

export function radarTimeMs(value) {
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

export function frameAt(radar, index) {
  const frames = radar?.frames || []
  if (!frames.length) {
    return {
      typeTime: radar?.typeObservedAt || radar?.type?.latest || null,
      intensityTime: radar?.intensityObservedAt || radar?.intensity?.latest || null,
    }
  }
  const clamped = Math.max(0, Math.min(frames.length - 1, index))
  return {
    typeTime: frames[clamped],
    intensityTime: radar.intensityFrames?.[clamped] || radar.intensityObservedAt || radar.intensity?.latest || null,
  }
}
