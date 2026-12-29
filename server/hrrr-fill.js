import { USER_AGENT } from './http.js'

export const HRRR_META_BASE = 'https://mesonet.agron.iastate.edu/data/gis/images/4326/hrrr'
export const HRRR_TILE_BASE = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0'
export const FILL_MAX_SKEW_MS = 90 * 60 * 1000
export const HRRR_WEST_LON = -126
export const HRRR_NORTH_LAT = 50

export const HRRR_FILL_LEGEND = [
  { id: 'rain', label: 'Rain', color: '#228a44' },
  { id: 'snow', label: 'Snow', color: '#0080aa' },
  { id: 'frzr', label: 'Freezing rain', color: '#d11e1f' },
  { id: 'icep', label: 'Ice pellets', color: '#6e58a7' },
]

export function hrrrStamp(initIso) {
  const ms = Date.parse(initIso)
  if (!Number.isFinite(ms)) return null
  const date = new Date(ms)
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  const h = String(date.getUTCHours()).padStart(2, '0')
  const min = String(date.getUTCMinutes()).padStart(2, '0')
  return `${y}${m}${d}${h}${min}`
}

export function hrrrMinuteNear(initIso, now = Date.now()) {
  const init = Date.parse(initIso)
  if (!Number.isFinite(init) || !Number.isFinite(now)) return null
  const raw = Math.round((now - init) / (15 * 60 * 1000)) * 15
  return Math.max(0, Math.min(1080, raw))
}

export function hrrrMetaUrl(minute) {
  const ffff = String(minute).padStart(4, '0')
  return `${HRRR_META_BASE}/refp_${ffff}.json`
}

export function hrrrTileUrl(initIso, minute) {
  const stamp = hrrrStamp(initIso)
  if (!stamp) return null
  const ffff = String(minute).padStart(4, '0')
  return `${HRRR_TILE_BASE}/hrrr::REFP-F${ffff}-${stamp}/{z}/{x}/{y}.png`
}

export function fillFromMeta(meta, now = Date.now()) {
  const initIso = meta?.model_init_utc
  const validIso = meta?.model_forecast_utc
  const minute = Number(meta?.forecast_minute)
  const validMs = Date.parse(validIso)
  const initMs = Date.parse(initIso)
  if (!Number.isFinite(validMs) || !Number.isFinite(initMs) || !Number.isFinite(minute)) return null
  if (Math.abs(validMs - now) > FILL_MAX_SKEW_MS) return null
  const url = hrrrTileUrl(initIso, minute)
  if (!url) return null
  return {
    kind: 'tms',
    url,
    label: 'HRRR model precip type',
    sourceLabel: 'NOAA HRRR via Iowa Environmental Mesonet',
    attribution: 'NOAA HRRR simulated reflectivity with precip type, Iowa Environmental Mesonet',
    initAt: new Date(initMs).toISOString(),
    validAt: new Date(validMs).toISOString(),
    forecastMinute: minute,
    westLon: HRRR_WEST_LON,
    northLat: HRRR_NORTH_LAT,
    legend: HRRR_FILL_LEGEND,
    note: 'HRRR model fill, not observed radar. Coverage ends near 126°W and 50°N.',
  }
}

async function readJson(url, fetchImpl) {
  let last
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
        },
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status} for ${url}`)
        error.status = response.status
        throw error
      }
      const text = typeof response.text === 'function' ? await response.text() : ''
      return JSON.parse(text)
    } catch (error) {
      last = error
    }
  }
  throw last
}

export async function loadHrrrFill({ fetchImpl = fetch, now = Date.now() } = {}) {
  const latest = await readJson(hrrrMetaUrl(1080), fetchImpl)
  const minute = hrrrMinuteNear(latest?.model_init_utc, now)
  if (minute == null) return null
  const meta = minute === 1080 ? latest : await readJson(hrrrMetaUrl(minute), fetchImpl)
  if (meta?.model_init_utc && latest?.model_init_utc && meta.model_init_utc !== latest.model_init_utc) {
    return fillFromMeta(latest, now)
  }
  return fillFromMeta({ ...meta, forecast_minute: Number(meta?.forecast_minute ?? minute) }, now)
}
