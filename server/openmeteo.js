import { isRetryableUpstream } from './forecast-keep.js'
import { USER_AGENT } from './http.js'

const HOUR_MS = 60 * 60 * 1000
const BATCH = 40
const BATCH_GAP_MS = 800

// The previous-runs host serves the same model fields from a different
// rate-limit pool. It is the fallback when api.open-meteo.com returns
// 429, 5xx, or times out.
export const OPEN_METEO_HOSTS = [
  'https://api.open-meteo.com',
  'https://previous-runs-api.open-meteo.com',
]

let tail = Promise.resolve()

// ECMWF IFS 0.25° is 3-hourly on the native grid. ECMWF AIFS Single 0.25° is
// 6-hourly. `ecmwf_aifs025` on Open-Meteo currently returns empty fields;
// `ecmwf_aifs025_single` is the feed that has them. Snowfall is the model's
// own snowfall for that step, in inches, not precipitation times 10.
export const OPEN_METEO_SNOW_NOTE =
  'Snow is the model snowfall field from Open-Meteo, in inches, for each native step (3 hours for IFS, 6 hours for AIFS). It is not the 10:1 precipitation rule used for GFS. A missing value stays missing.'

function finite(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function parseStamp(stamp) {
  if (!stamp) return NaN
  return Date.parse(String(stamp).endsWith('Z') ? stamp : `${stamp}Z`)
}

function toInches(value, unit) {
  const number = finite(value)
  if (number == null) return null
  const name = String(unit || '').toLowerCase()
  if (name === 'cm') return number / 2.54
  if (name === 'mm') return number / 25.4
  return number
}

function toFahrenheit(value, unit) {
  const number = finite(value)
  if (number == null) return null
  const name = String(unit || '').toLowerCase()
  if (name === '°c' || name === 'c' || name.includes('celsius')) return (number * 9) / 5 + 32
  return number
}

export function stepsFromOpenMeteoHourly(hourly, units = {}) {
  const times = hourly?.time || []
  const steps = []
  for (let index = 0; index < times.length; index += 1) {
    const t = parseStamp(times[index])
    if (!Number.isFinite(t)) continue
    let stepMs = HOUR_MS
    if (index === 0) {
      const next = parseStamp(times[1])
      if (next > t) stepMs = next - t
    } else {
      const previous = parseStamp(times[index - 1])
      if (t > previous) stepMs = t - previous
    }
    steps.push({
      t,
      stepMs,
      snowIn: toInches(hourly.snowfall?.[index], units.snowfall),
      precipIn: toInches(hourly.precipitation?.[index], units.precipitation),
      tempF: toFahrenheit(hourly.temperature_2m?.[index], units.temperature_2m),
      freezingFt: null,
      windMph: finite(hourly.wind_speed_10m?.[index]),
      gustMph: finite(hourly.wind_gusts_10m?.[index]),
      windDir: finite(hourly.wind_direction_10m?.[index]),
    })
  }
  return steps
}

export function openMeteoUrl(modelId, stations, host = OPEN_METEO_HOSTS[0]) {
  const params = new URLSearchParams({
    latitude: stations.map((station) => station.lat).join(','),
    longitude: stations.map((station) => station.lon).join(','),
    hourly: 'temperature_2m,precipitation,snowfall,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
    models: modelId,
    forecast_days: '10',
    timezone: 'GMT',
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    precipitation_unit: 'inch',
    snowfall_unit: 'inch',
    temporal_resolution: 'native',
  })
  return `${host}/v1/forecast?${params}`
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function tryNextHost(error) {
  if (isRetryableUpstream(error)) return true
  return !/HTTP (400|401|404|422)/.test(String(error?.message || ''))
}

async function fetchOnce(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) {
    const text = await response.text()
    const error = new Error(`HTTP ${response.status} ${text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)}`)
    error.status = response.status
    throw error
  }
  return response.json()
}

async function fetchHost(modelId, stations, fetchJsonFn, host) {
  const byId = {}
  let runTime = null
  let hoursReceived = 0
  let valued = 0
  for (let offset = 0; offset < stations.length; offset += BATCH) {
    if (offset) await sleep(BATCH_GAP_MS)
    const batch = stations.slice(offset, offset + BATCH)
    const body = await fetchJsonFn(openMeteoUrl(modelId, batch, host))
    if (body?.error) {
      const error = new Error(body.reason || 'Open-Meteo request failed')
      error.status = 502
      throw error
    }
    const rows = Array.isArray(body) ? body : [body]
    if (rows.length !== batch.length) {
      throw new Error(`Open-Meteo returned ${rows.length} locations for ${batch.length} stations`)
    }
    for (let index = 0; index < batch.length; index += 1) {
      const steps = stepsFromOpenMeteoHourly(rows[index]?.hourly, rows[index]?.hourly_units)
      byId[batch[index].id] = steps
      if (!hoursReceived) hoursReceived = steps.length
      if (!runTime && steps[0]) runTime = steps[0].t
      if (steps.some((step) => step.tempF != null || step.snowIn != null)) valued += 1
    }
  }
  if (!runTime || valued < Math.ceil(stations.length / 2)) {
    throw new Error(`Open-Meteo ${modelId} returned values for ${valued} of ${stations.length} stations`)
  }
  return { runTime, hoursReceived, stations: byId, host }
}

async function fetchOpenMeteoNow(modelId, stations, fetchJsonFn) {
  const list = (stations || []).filter((station) => Number.isFinite(station.lat) && Number.isFinite(station.lon))
  if (!list.length) throw new Error('No stations to forecast')
  let last = null
  for (const host of OPEN_METEO_HOSTS) {
    try {
      return await fetchHost(modelId, list, fetchJsonFn, host)
    } catch (error) {
      last = error
      if (!tryNextHost(error)) throw error
    }
  }
  throw last
}

// One Open-Meteo model at a time, and one try per batch. A 429 then waits on
// the forecast backoff instead of firing the whole catalog again immediately.
export function fetchOpenMeteo(modelId, stations, fetchJsonFn = fetchOnce) {
  const job = tail.then(() => fetchOpenMeteoNow(modelId, stations, fetchJsonFn), () => fetchOpenMeteoNow(modelId, stations, fetchJsonFn))
  tail = job.then(
    () => {},
    () => {},
  )
  return job
}
