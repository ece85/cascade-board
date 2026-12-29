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

export const IMERG_LAYER = {
  kind: 'wms',
  url: 'https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi',
  layer: 'IMERG_Precipitation_Rate',
  label: 'GPM IMERG satellite precip rate',
  attribution: 'NASA GIBS / GPM IMERG',
}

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
  satellite: IMERG_LAYER,
  attribution:
    'NOAA MRMS via NCEP OpenGeo. Offshore precip rate: NASA GPM IMERG. Intensity fallback: Iowa Environmental Mesonet NEXRAD mosaic.',
}

export const PNW_BOUNDS = [
  [41.8, -125.2],
  [49.4, -116.4],
]

export const DEFAULT_MOTION = {
  speedMph: 30,
  fromDir: 250,
  source: 'default',
  sourceLabel: 'Default PNW storm motion, 30 mph from WSW',
}

export const REACH_HOURS = 12
export const MIN_STEER_MPH = 10
export const MAX_STEER_MPH = 60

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

export function clampSteerSpeed(speedMph) {
  const speed = Number(speedMph)
  if (!Number.isFinite(speed)) return DEFAULT_MOTION.speedMph
  return Math.min(MAX_STEER_MPH, Math.max(MIN_STEER_MPH, speed))
}

export function destinationPoint(lat, lon, bearingDeg, miles) {
  const radius = 3958.8
  const dist = Number(miles) / radius
  const bearing = (Number(bearingDeg) * Math.PI) / 180
  const lat1 = (Number(lat) * Math.PI) / 180
  const lon1 = (Number(lon) * Math.PI) / 180
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(dist) + Math.cos(lat1) * Math.sin(dist) * Math.cos(bearing))
  const lon2 =
    lon1 +
    Math.atan2(Math.sin(bearing) * Math.sin(dist) * Math.cos(lat1), Math.cos(dist) - Math.sin(lat1) * Math.sin(lat2))
  return { lat: (lat2 * 180) / Math.PI, lon: (((lon2 * 180) / Math.PI + 540) % 360) - 180 }
}

export function compassLabel(fromDir) {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']
  const index = Math.round((((Number(fromDir) % 360) + 360) % 360) / 22.5) % 16
  return dirs[index]
}

export function reachForStation(station, motion = DEFAULT_MOTION) {
  const speedMph = clampSteerSpeed(motion?.speedMph)
  const fromDir = Number.isFinite(Number(motion?.fromDir)) ? ((Number(motion.fromDir) % 360) + 360) % 360 : DEFAULT_MOTION.fromDir
  const miles = speedMph * REACH_HOURS
  const lat = Number(station?.lat)
  const lon = Number(station?.lon)
  const upstream = Number.isFinite(lat) && Number.isFinite(lon) ? destinationPoint(lat, lon, fromDir, miles) : null
  return {
    hours: REACH_HOURS,
    speedMph,
    rawSpeedMph: Number.isFinite(Number(motion?.speedMph)) ? Number(motion.speedMph) : speedMph,
    fromDir,
    miles,
    upstream,
    source: motion?.source || DEFAULT_MOTION.source,
    sourceLabel: motion?.sourceLabel || DEFAULT_MOTION.sourceLabel,
    clamped: Number.isFinite(Number(motion?.speedMph)) && Number(motion.speedMph) !== speedMph,
  }
}

export function boundsForReach(station, reach) {
  const lat = Number(station?.lat)
  const lon = Number(station?.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !reach?.miles) return PNW_BOUNDS
  const fromDir = reach.fromDir
  const miles = reach.miles
  const points = [
    { lat, lon },
    destinationPoint(lat, lon, fromDir, miles),
    destinationPoint(lat, lon, fromDir - 70, miles * 0.55),
    destinationPoint(lat, lon, fromDir + 70, miles * 0.55),
    destinationPoint(lat, lon, fromDir + 180, miles * 0.22),
  ]
  let south = 90
  let north = -90
  let west = 180
  let east = -180
  for (const point of points) {
    south = Math.min(south, point.lat)
    north = Math.max(north, point.lat)
    west = Math.min(west, point.lon)
    east = Math.max(east, point.lon)
  }
  return [
    [south, west],
    [north, east],
  ]
}

export function motionFromForecast(points, now = Date.now()) {
  const horizon = now + 6 * 60 * 60 * 1000
  const samples = (points || [])
    .filter((point) => point && point.t >= now - 60 * 60 * 1000 && point.t <= horizon)
    .map((point) => ({ speedMph: point.windMph, fromDir: point.windDir }))
  const motion = vectorMeanClient(samples)
  if (!motion) return null
  return {
    ...motion,
    source: 'forecast-10m',
    sourceLabel: 'Selected model 10 m wind',
  }
}

function vectorMeanClient(samples) {
  let u = 0
  let v = 0
  let n = 0
  for (const sample of samples || []) {
    const speed = Number(sample?.speedMph)
    const fromDir = Number(sample?.fromDir)
    if (!Number.isFinite(speed) || !Number.isFinite(fromDir)) continue
    const rad = (fromDir * Math.PI) / 180
    u += -speed * Math.sin(rad)
    v += -speed * Math.cos(rad)
    n += 1
  }
  if (!n) return null
  u /= n
  v /= n
  return {
    speedMph: Math.hypot(u, v),
    fromDir: ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360,
  }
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
