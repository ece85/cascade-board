export const RANGES = [
  { id: '24h', label: '24h', hours: 24 },
  { id: '3d', label: '3d', hours: 72 },
  { id: '7d', label: '7d', hours: 168 },
  { id: '10d', label: '10d', hours: 240 },
  { id: '14d', label: '14d', hours: 336 },
]

export const METRICS = [
  { id: 'newsnow', label: 'New snow' },
  { id: 'depth', label: 'Snow depth' },
  { id: 'precip', label: 'Precip' },
  { id: 'temp', label: 'Temp' },
  { id: 'wind', label: 'Wind' },
  { id: 'dir', label: 'Wind dir' },
  { id: 'swe', label: 'SWE' },
]

export const STATS = [
  { id: 'snow7d', label: 'New snow, past 7 days' },
  { id: 'snow24', label: 'New snow, past 24 hours' },
  { id: 'depth', label: 'Snow depth' },
  { id: 'fcst24', label: 'Forecast snow, next 24 hours' },
  { id: 'fcst48', label: 'Forecast snow, next 48 hours' },
  { id: 'fcst7d', label: 'Forecast snow, next 7 days' },
  { id: 'fcst10d', label: 'Forecast snow, next 10 days' },
]

const FORECAST_KEYS = { fcst24: 'snow24', fcst48: 'snow48', fcst7d: 'snow7d', fcst10d: 'snow10d' }

export function statCap(stat) {
  if (stat === 'snow24' || stat === 'fcst24') return 16
  if (stat === 'fcst48') return 24
  if (stat === 'snow7d' || stat === 'fcst7d') return 40
  if (stat === 'fcst10d') return 60
  return 90
}

export const BASEMAPS = [
  {
    id: 'topo',
    label: 'OpenTopoMap',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    subdomains: 'abc',
    maxZoom: 17,
    attribution: 'Map data © OpenStreetMap contributors, SRTM · Map style © OpenTopoMap (CC-BY-SA)',
  },
  {
    id: 'usgs',
    label: 'USGS topo',
    url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 16,
    attribution: 'USGS The National Map',
  },
  {
    id: 'streets',
    label: 'Streets',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxZoom: 18,
    attribution: '© OpenStreetMap contributors',
    // OSM's tile policy serves a blocked image when the request has no Referer.
    referrerPolicy: 'origin',
  },
  {
    id: 'satellite',
    label: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 18,
    attribution: 'Tiles © Esri',
  },
]

export function basemapById(id) {
  return BASEMAPS.find((item) => item.id === id) || BASEMAPS[0]
}

// Leaflet copies an explicit `subdomains: undefined` over the default `'abc'`,
// then getTileUrl crashes reading `.length`. Only pass subdomains when the
// template actually uses `{s}`.
export function tileLayerProps(id) {
  const layer = basemapById(id)
  const props = {
    url: layer.url,
    attribution: layer.attribution,
    maxZoom: layer.maxZoom,
  }
  if (typeof layer.subdomains === 'string' && layer.subdomains.length > 0) props.subdomains = layer.subdomains
  if (typeof layer.referrerPolicy === 'string' && layer.referrerPolicy) props.referrerPolicy = layer.referrerPolicy
  return props
}

export function withForecast(observed, forecastPoints, now = Date.now()) {
  const past = (observed || [])
    .filter((point) => point.t <= now)
    .map((point) => ({ ...point, forecast: false }))
  let cumulative = 0
  for (let index = past.length - 1; index >= 0; index -= 1) {
    if (past[index].precipCumIn != null) {
      cumulative = past[index].precipCumIn
      break
    }
  }
  const future = []
  for (const point of forecastPoints || []) {
    if (point?.t == null || !(point.stepMs > 0)) continue
    const slots = Math.max(1, Math.round(point.stepMs / 3600000))
    const snowEach = point.snowIn == null ? null : point.snowIn / slots
    const precipEach = point.precipIn == null ? null : point.precipIn / slots
    for (let slot = 0; slot < slots; slot += 1) {
      const t = point.t - point.stepMs + (slot + 1) * 3600000
      if (t <= now) continue
      if (precipEach != null) cumulative += precipEach
      future.push({
        t,
        newSnowIn: snowEach,
        precipHourIn: precipEach,
        precipCumIn: point.precipIn == null ? null : cumulative,
        tempF: point.tempF ?? null,
        windMph: point.windMph ?? null,
        gustMph: point.gustMph ?? null,
        windDir: point.windDir ?? null,
        freezingFt: point.freezingFt ?? null,
        cloudCoverPct: point.cloudCoverPct ?? null,
        forecast: true,
      })
    }
  }
  future.sort((a, b) => a.t - b.t)
  return [...past, ...future]
}

export function hoursFor(range) {
  return RANGES.find((item) => item.id === range)?.hours || 168
}

// The selected range is the past side and the future side. A 24-hour plot
// runs from 24 hours ago to 24 hours ahead, not from 24 hours ago to the end
// of a 14-day forecast.
export function chartDomain(now, hours) {
  const span = hours * 60 * 60 * 1000
  return { t0: now - span, t1: now + span }
}

function carryForward(values) {
  let total = 0
  return values.map((value) => {
    if (value == null || value === '' || !Number.isFinite(Number(value))) return total
    total += Number(value)
    return total
  })
}

// Keep samples inside [t0, t1] and restart the observed running totals at the
// left edge, so a longer cached series still reads 0 at the start of this range.
export function clipPlot(points, t0, t1) {
  const slice = (points || [])
    .filter((point) => point?.t >= t0 && point.t <= t1)
    .sort((a, b) => a.t - b.t)
  const hasSnow = slice.some((point) => !point.forecast && Object.prototype.hasOwnProperty.call(point, 'precipSnowIn'))
  const hasUpper = slice.some((point) => !point.forecast && Object.prototype.hasOwnProperty.call(point, 'precipSnowUpperIn'))
  const hasPrecip = slice.some((point) => Object.prototype.hasOwnProperty.call(point, 'precipHourIn'))
  const snow = hasSnow ? carryForward(slice.map((point) => (point.forecast ? null : point.precipSnowIn))) : null
  const upper = hasUpper ? carryForward(slice.map((point) => (point.forecast ? null : point.precipSnowUpperIn))) : null
  const precip = hasPrecip ? carryForward(slice.map((point) => point.precipHourIn)) : null
  return slice.map((point, index) => {
    const next = { ...point }
    if (!point.forecast && snow) next.precipSnowCumIn = snow[index]
    if (!point.forecast && upper) next.precipSnowUpperCumIn = upper[index]
    if (precip && (!point.forecast || point.precipHourIn != null)) next.precipCumIn = precip[index]
    return next
  })
}

export function fmtNum(value, digits = 1) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  const text = Number(value).toFixed(digits)
  return text.replace(/\.0$/, '')
}

export function fmtStat(value, estimated) {
  const text = fmtNum(value, 1)
  if (text === '—') return text
  return estimated ? `~${text}` : text
}

export function fmtWhen(ms) {
  if (!ms) return '—'
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(ms))
}

export function fmtTick(ms, range) {
  const base = { timeZone: 'America/Los_Angeles' }
  if (range === '24h') {
    return new Intl.DateTimeFormat('en-US', { ...base, weekday: 'short', hour: 'numeric' }).format(new Date(ms))
  }
  if (range === '3d') {
    return new Intl.DateTimeFormat('en-US', { ...base, month: 'short', day: 'numeric', hour: 'numeric' }).format(new Date(ms))
  }
  return new Intl.DateTimeFormat('en-US', { ...base, month: 'short', day: 'numeric' }).format(new Date(ms))
}

export function statReading(stats, stat) {
  if (!stats) return { value: null, estimated: false }
  if (stat === 'snow24') return { value: stats.snow24 ?? null, estimated: Boolean(stats.snow24Est) }
  if (stat === 'snow7d') return { value: stats.snow7d ?? null, estimated: Boolean(stats.snow7dEst) }
  return { value: stats.depth ?? null, estimated: false }
}

export function readingFor(stat, observation, forecast) {
  const key = FORECAST_KEYS[stat]
  if (key) return { value: forecast?.[key] ?? null, estimated: false }
  return statReading(observation, stat)
}

export function colorFor(value, stat) {
  if (value == null || Number.isNaN(Number(value))) return '#66788a'
  const cap = statCap(stat)
  const t = Math.max(0, Math.min(1, Number(value) / cap))
  const stops = [
    [0, [90, 112, 128]],
    [0.18, [36, 132, 150]],
    [0.42, [86, 176, 114]],
    [0.7, [228, 186, 72]],
    [1, [222, 98, 62]],
  ]
  let index = 0
  while (index < stops.length - 2 && t > stops[index + 1][0]) index += 1
  const [startT, start] = stops[index]
  const [endT, end] = stops[index + 1]
  const mix = endT === startT ? 0 : (t - startT) / (endT - startT)
  const channels = start.map((channel, channelIndex) => Math.round(channel + (end[channelIndex] - channel) * mix))
  return `rgb(${channels[0]}, ${channels[1]}, ${channels[2]})`
}

export function withDisplayCoords(stations) {
  const groups = new Map()
  for (const station of stations) {
    const key = `${station.lat.toFixed(3)}|${station.lon.toFixed(3)}`
    const list = groups.get(key)
    if (list) list.push(station)
    else groups.set(key, [station])
  }
  const placed = []
  for (const list of groups.values()) {
    list.sort((a, b) => (a.elevationFt || 0) - (b.elevationFt || 0) || a.name.localeCompare(b.name))
    list.forEach((station, index) => {
      if (list.length === 1) {
        placed.push({ ...station, displayLat: station.lat, displayLon: station.lon })
        return
      }
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / list.length
      placed.push({
        ...station,
        displayLat: station.lat + 0.0034 * Math.sin(angle),
        displayLon: station.lon + 0.0048 * Math.cos(angle),
      })
    })
  }
  return placed
}

export function matchesQuery(station, query) {
  const text = query.trim().toLowerCase()
  if (!text) return true
  const hay = `${station.name} ${station.state || ''} ${station.source} ${station.county || ''} ${station.operator || ''}`.toLowerCase()
  return text.split(/\s+/).every((part) => hay.includes(part))
}
