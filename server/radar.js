import { USER_AGENT } from './http.js'
import { loadHrrrFill } from './hrrr-fill.js'

export const RADAR_TTL_MS = 90 * 1000
export const LOOP_FRAMES = 8
export const TYPE_LAYER = 'conus_pcpn_typ'
export const INTENSITY_LAYER = 'conus_bref_qcd'

export const NOAA_HOSTS = [
  {
    id: 'opengeo',
    label: 'NOAA MRMS',
    base: 'https://opengeo.ncep.noaa.gov/geoserver/conus',
  },
  {
    id: 'preview',
    label: 'NOAA MRMS preview',
    base: 'https://preview-opengeo.ncep.noaa.gov/geoserver/conus',
  },
]

export const IEM_INTENSITY = {
  kind: 'tms',
  url: 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/{z}/{x}/{y}.png',
  label: 'Iowa Environmental Mesonet NEXRAD mosaic',
  attribution: 'Iowa Environmental Mesonet, NWS NEXRAD',
}

export const TYPE_LEGEND = [
  { id: 'WS', label: 'Wet snow', color: '#6effff' },
  { id: 'S', label: 'Snow', color: '#0450a4' },
  { id: 'C', label: 'Convective', color: '#ff3232' },
  { id: 'H', label: 'Hail', color: '#960096' },
  { id: 'CS', label: 'Convective snow', color: '#c8c8c8' },
  { id: 'ST', label: 'Stratiform', color: '#00f900' },
  { id: 'CT', label: 'Tropical', color: '#009700' },
]

let cache = { at: 0, payload: null }

export function resetRadarCache() {
  cache = { at: 0, payload: null }
}

export function parseWmsTimes(xml) {
  const text = String(xml || '')
  const match = text.match(/<(?:[\w]+:)?Dimension\b[^>]*\bname=["']time["'][^>]*>([^<]+)<\/(?:[\w]+:)?Dimension>/i)
  if (!match) return []
  return match[1]
    .split(',')
    .map((item) => item.trim())
    .filter((item) => Number.isFinite(Date.parse(item)))
}

export function wmsEndpoint(host, layer) {
  return `${host.base}/${layer}/ows`
}

export function nearestTime(times, target) {
  if (!times?.length) return null
  const want = Date.parse(target)
  if (!Number.isFinite(want)) return times[times.length - 1]
  let best = times[0]
  let bestDiff = Infinity
  for (const item of times) {
    const diff = Math.abs(Date.parse(item) - want)
    if (diff < bestDiff) {
      best = item
      bestDiff = diff
    }
  }
  return best
}

export function loopFrames(times, count = LOOP_FRAMES) {
  if (!times?.length) return []
  return times.slice(Math.max(0, times.length - count))
}

function layerPayload(host, layer, times) {
  return {
    kind: 'wms',
    url: wmsEndpoint(host, layer),
    layer,
    times,
    latest: times[times.length - 1] || null,
  }
}

export function radarFromHosts({ host, typeTimes, intensityTimes, fallbackHost = null, fallbackTypeTimes = [], fallbackIntensityTimes = [] }) {
  const typeLatest = typeTimes[typeTimes.length - 1] || null
  const intensityLatest = intensityTimes[intensityTimes.length - 1] || null
  const observedAt = typeLatest || intensityLatest
  const frames = loopFrames(typeTimes.length ? typeTimes : intensityTimes)
  return {
    status: typeLatest ? 'ready' : intensityLatest ? 'intensity-only' : 'error',
    host: host.id,
    sourceLabel: host.label,
    observedAt,
    typeObservedAt: typeLatest,
    intensityObservedAt: intensityLatest,
    frames,
    intensityFrames: frames.map((time) => nearestTime(intensityTimes, time)).filter(Boolean),
    type: typeLatest ? layerPayload(host, TYPE_LAYER, typeTimes) : null,
    intensity: intensityLatest ? layerPayload(host, INTENSITY_LAYER, intensityTimes) : null,
    fallback:
      fallbackHost && (fallbackTypeTimes.length || fallbackIntensityTimes.length)
        ? {
            host: fallbackHost.id,
            sourceLabel: fallbackHost.label,
            type: fallbackTypeTimes.length ? layerPayload(fallbackHost, TYPE_LAYER, fallbackTypeTimes) : null,
            intensity: fallbackIntensityTimes.length ? layerPayload(fallbackHost, INTENSITY_LAYER, fallbackIntensityTimes) : null,
          }
        : null,
    intensityFallback: IEM_INTENSITY,
    typeLegend: TYPE_LEGEND,
    coverage: 'MRMS CONUS, 20–55°N and 130–60°W, including Washington, Oregon, and southern British Columbia where the radars see.',
    attribution: 'NOAA MRMS via NCEP OpenGeo. Intensity fallback: Iowa Environmental Mesonet NEXRAD mosaic.',
    fetchedAt: Date.now(),
  }
}

async function fetchCapabilities(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: {
      Accept: 'application/xml,text/xml;q=0.9,*/*;q=0.8',
      'User-Agent': USER_AGENT,
    },
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status} for ${url}`)
    error.status = response.status
    throw error
  }
  return response.text()
}

async function readLayerTimes(host, layer, fetchImpl) {
  const url = `${wmsEndpoint(host, layer)}?service=WMS&version=1.3.0&request=GetCapabilities`
  const xml = await fetchCapabilities(url, fetchImpl)
  const times = parseWmsTimes(xml)
  if (!times.length) throw new Error(`No radar times for ${layer} on ${host.id}`)
  return times
}

async function readHost(host, fetchImpl) {
  const [typeResult, intensityResult] = await Promise.allSettled([
    readLayerTimes(host, TYPE_LAYER, fetchImpl),
    readLayerTimes(host, INTENSITY_LAYER, fetchImpl),
  ])
  const typeTimes = typeResult.status === 'fulfilled' ? typeResult.value : []
  const intensityTimes = intensityResult.status === 'fulfilled' ? intensityResult.value : []
  if (!typeTimes.length && !intensityTimes.length) {
    const reason = typeResult.reason || intensityResult.reason
    throw reason instanceof Error ? reason : new Error(`Radar host ${host.id} failed`)
  }
  return { host, typeTimes, intensityTimes }
}

export async function loadRadar({ fetchImpl = fetch, now = Date.now(), force = false } = {}) {
  if (!force && cache.payload && now - cache.at < RADAR_TTL_MS) return cache.payload

  const fillPromise = loadHrrrFill({ fetchImpl, now }).catch((error) => {
    const cause = error?.cause?.code || error?.cause?.message || ''
    return { error: cause ? `${error.message} (${cause})` : error.message }
  })

  const errors = []
  let primary = null
  for (const host of NOAA_HOSTS) {
    try {
      primary = await readHost(host, fetchImpl)
      break
    } catch (error) {
      errors.push(`${host.id}: ${error.message}`)
    }
  }

  let fallback = null
  if (primary) {
    const other = NOAA_HOSTS.find((host) => host.id !== primary.host.id)
    if (other) {
      try {
        fallback = await readHost(other, fetchImpl)
      } catch (error) {
        errors.push(`${other.id}: ${error.message}`)
      }
    }
  }

  let payload
  if (primary) {
    payload = radarFromHosts({
      host: primary.host,
      typeTimes: primary.typeTimes,
      intensityTimes: primary.intensityTimes,
      fallbackHost: fallback?.host || null,
      fallbackTypeTimes: fallback?.typeTimes || [],
      fallbackIntensityTimes: fallback?.intensityTimes || [],
    })
  } else {
    payload = {
      status: 'intensity-only',
      host: 'iem',
      sourceLabel: IEM_INTENSITY.label,
      observedAt: null,
      typeObservedAt: null,
      intensityObservedAt: null,
      frames: [],
      intensityFrames: [],
      type: null,
      intensity: IEM_INTENSITY,
      fallback: null,
      intensityFallback: IEM_INTENSITY,
      typeLegend: TYPE_LEGEND,
      coverage: 'NEXRAD mosaic over the contiguous United States.',
      attribution: IEM_INTENSITY.attribution,
      fetchedAt: Date.now(),
      note: 'NOAA MRMS precip type is unavailable. Showing NEXRAD intensity only.',
    }
  }

  const fillResult = await fillPromise
  if (fillResult?.url) {
    payload.fill = fillResult
  } else {
    payload.fill = null
    if (fillResult?.error) errors.push(`hrrr: ${fillResult.error}`)
  }
  payload.attribution = payload.fill
    ? `${payload.attribution} Offshore fill: ${payload.fill.attribution}.`
    : `${payload.attribution} No current offshore fill.`

  if (errors.length) payload.errors = errors
  cache = { at: now, payload }
  return payload
}

export function radarPayload() {
  return cache.payload
}
