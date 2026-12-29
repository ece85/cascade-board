import { USER_AGENT } from './http.js'

export const STEER_HOURS = 6
export const MOTION_TTL_MS = 30 * 60 * 1000
export const OPEN_METEO_HOSTS = [
  'https://api.open-meteo.com',
  'https://previous-runs-api.open-meteo.com',
]

const cache = new Map()

export function resetStormMotionCache() {
  cache.clear()
}

export function parsePoints(query) {
  const raw = String(query || '')
    .split(';')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8)
  const points = []
  for (const item of raw) {
    const [latText, lonText] = item.split(',')
    const lat = Number(latText)
    const lon = Number(lonText)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) continue
    points.push({ lat, lon })
  }
  return points
}

export function vectorMean(samples) {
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
  const speedMph = Math.hypot(u, v)
  const fromDir = (Math.atan2(-u, -v) * 180) / Math.PI
  return {
    speedMph,
    fromDir: (fromDir + 360) % 360,
    hours: n,
  }
}

export function motionFromHourly(hourly, hours = STEER_HOURS) {
  const speeds = hourly?.wind_speed_700hPa || []
  const dirs = hourly?.wind_direction_700hPa || []
  const samples = []
  for (let i = 0; i < Math.min(hours, speeds.length, dirs.length); i += 1) {
    samples.push({ speedMph: speeds[i], fromDir: dirs[i] })
  }
  return vectorMean(samples)
}

function cacheKey(points) {
  return points.map((point) => `${point.lat.toFixed(3)},${point.lon.toFixed(3)}`).join(';')
}

function openMeteoUrl(host, points) {
  const params = new URLSearchParams({
    latitude: points.map((point) => point.lat).join(','),
    longitude: points.map((point) => point.lon).join(','),
    hourly: 'wind_speed_700hPa,wind_direction_700hPa',
    wind_speed_unit: 'mph',
    forecast_hours: String(STEER_HOURS),
    timezone: 'UTC',
  })
  return `${host}/v1/forecast?${params}`
}

async function fetchJson(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status} for ${url}`)
    error.status = response.status
    throw error
  }
  return response.json()
}

function asList(payload) {
  if (Array.isArray(payload)) return payload
  if (payload && typeof payload === 'object') return [payload]
  return []
}

export async function loadStormMotion(points, { fetchImpl = fetch, now = Date.now() } = {}) {
  if (!points.length) return { status: 'empty', stations: [] }
  const key = cacheKey(points)
  const hit = cache.get(key)
  if (hit && now - hit.at < MOTION_TTL_MS) return hit.payload

  let lastError = null
  for (const host of OPEN_METEO_HOSTS) {
    try {
      const payload = await fetchJson(openMeteoUrl(host, points), fetchImpl)
      const rows = asList(payload)
      const stations = points.map((point, index) => {
        const motion = motionFromHourly(rows[index]?.hourly)
        return {
          lat: point.lat,
          lon: point.lon,
          speedMph: motion ? Math.round(motion.speedMph * 10) / 10 : null,
          fromDir: motion ? Math.round(motion.fromDir) : null,
          hours: motion?.hours || 0,
          source: 'open-meteo-700hPa',
          sourceLabel: host.includes('previous-runs') ? 'Open-Meteo previous runs 700 hPa' : 'Open-Meteo 700 hPa',
        }
      })
      const result = {
        status: stations.some((row) => row.speedMph != null) ? 'ready' : 'empty',
        level: '700 hPa',
        hours: STEER_HOURS,
        stations,
        fetchedAt: now,
      }
      cache.set(key, { at: now, payload: result })
      return result
    } catch (error) {
      lastError = error
      if (error.status === 429) break
    }
  }

  const failed = {
    status: 'error',
    error: lastError ? lastError.message : 'Steering wind unavailable',
    stations: points.map((point) => ({ lat: point.lat, lon: point.lon, speedMph: null, fromDir: null })),
    fetchedAt: now,
  }
  return failed
}
