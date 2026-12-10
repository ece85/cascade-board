import { readJson, writeJson } from './cache.js'
import { decodeGrib, gridIndex } from './grib2.js'
import { USER_AGENT, fetchBuffer, fetchText } from './http.js'

// Open-Meteo's `gfs025` / `ncep_gfs025` is the real global 0.25° grid, but that
// ingest does not include 2 m temperature, 10 m wind, precipitation, or snowfall
// (those fields come back null). `gfs_global` mixes in the 0.11° GFS grid, and
// `gfs_seamless` blends HRRR. SpotWx's gfs_pgrb2_0p25 product is the NOMADS file
// gfs.tCCz.pgrb2.0p25, which is what this module reads.
//
// No elevation adjustment. Each station uses the nearest 0.25° cell, the same
// raw grid SpotWx samples. Snow depth is 10:1 from frozen precipitation
// (categorical snow, or 2 m temperature at or below freezing when that flag
// is missing).

export const MODEL_ID = 'gfs_pgrb2_0p25'
export const MODEL_LABEL = 'GFS 0.25°'
export const SOURCE = 'NOAA NOMADS gfs.tCCz.pgrb2.0p25'
export const SNOW_RATIO = 10
export const HORIZON_HOURS = 384
export const CHECK_INTERVAL_MS = 60 * 60 * 1000
export const HOUR_MS = 60 * 60 * 1000

const CACHE_NAME = 'forecast-gfs025.json'
const BBOX = { left: -125.5, right: -116, top: 49.5, bottom: 41.5 }
const FETCH_CONCURRENCY = 4
const FETCH_GAP_MS = 120

const WINDOWS = [
  ['snow24', 24 * HOUR_MS],
  ['snow48', 48 * HOUR_MS],
  ['snow7d', 7 * 24 * HOUR_MS],
  ['snow10d', 10 * 24 * HOUR_MS],
]

let record = loadCached()
let running = false
let stationLoader = null
let nextSlot = 0

function loadCached() {
  const cached = readJson(CACHE_NAME)
  if (!cached?.runTime || !cached.stations) return { status: 'empty', stations: {} }
  return { ...cached, status: cached.status || 'ready', stale: true }
}

export function forecastLeadHours() {
  const hours = []
  for (let hour = 1; hour <= 48; hour += 1) hours.push(hour)
  for (let hour = 51; hour <= HORIZON_HOURS; hour += 3) hours.push(hour)
  return hours
}

export function cycleCandidates(now = Date.now()) {
  const cursor = new Date(now)
  cursor.setUTCMinutes(0, 0, 0)
  cursor.setUTCHours(Math.floor(cursor.getUTCHours() / 6) * 6)
  const cycles = []
  for (let index = 0; index < 4; index += 1) {
    const ymd = cursor.toISOString().slice(0, 10).replace(/-/g, '')
    const hh = String(cursor.getUTCHours()).padStart(2, '0')
    cycles.push({ ymd, hh, runTime: cursor.getTime() })
    cursor.setUTCHours(cursor.getUTCHours() - 6)
  }
  return cycles
}

function filterUrl(cycle, hour) {
  const hh = String(hour).padStart(3, '0')
  const file = `gfs.t${cycle.hh}z.pgrb2.0p25.f${hh}`
  const dir = encodeURIComponent(`/gfs.${cycle.ymd}/${cycle.hh}/atmos`)
  const levels = [
    'lev_2_m_above_ground=on',
    'lev_10_m_above_ground=on',
    'lev_surface=on',
    'lev_0C_isotherm=on',
  ].join('&')
  const variables = [
    'var_TMP=on',
    'var_UGRD=on',
    'var_VGRD=on',
    'var_GUST=on',
    'var_APCP=on',
    'var_HGT=on',
    'var_CSNOW=on',
  ].join('&')
  return `https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_0p25.pl?file=${file}&${levels}&${variables}&subregion=&leftlon=${BBOX.left}&rightlon=${BBOX.right}&toplat=${BBOX.top}&bottomlat=${BBOX.bottom}&dir=${dir}`
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function pace() {
  const wait = Math.max(0, nextSlot - Date.now())
  nextSlot = Math.max(Date.now(), nextSlot) + FETCH_GAP_MS
  if (wait) await sleep(wait)
}

async function fetchGrib(url) {
  let last
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await pace()
      const buffer = await fetchBuffer(url, { timeout: 45000 })
      if (buffer.slice(0, 4).toString('ascii') !== 'GRIB') throw new Error('NOMADS did not return GRIB')
      return buffer
    } catch (error) {
      if (error.status === 404) return null
      last = error
      await sleep(400 * 2 ** attempt)
    }
  }
  throw last
}

export function sampleHour(messages, index) {
  const at = (predicate) => {
    const found = messages.find(predicate)
    if (!found || index < 0) return null
    const value = found.values[index]
    return Number.isFinite(value) ? value : null
  }
  const accumulated = messages
    .filter((message) => message.product.category === 1 && message.product.parameter === 8 && message.product.rangeHours != null)
    .sort((a, b) => b.product.rangeHours - a.product.rangeHours)[0]
  return {
    tempK: at((message) => message.product.category === 0 && message.product.parameter === 0 && message.product.levelType === 103 && message.product.level === 2),
    u: at((message) => message.product.category === 2 && message.product.parameter === 2 && message.product.levelType === 103 && message.product.level === 10),
    v: at((message) => message.product.category === 2 && message.product.parameter === 3 && message.product.levelType === 103 && message.product.level === 10),
    gust: at((message) => message.product.category === 2 && message.product.parameter === 22 && message.product.levelType === 1),
    freezeM: at((message) => message.product.category === 3 && message.product.parameter === 5 && message.product.levelType === 4),
    precipCumMm: accumulated && index >= 0 && Number.isFinite(accumulated.values[index]) ? accumulated.values[index] : null,
    snowCat: at((message) => message.product.category === 1 && message.product.parameter === 195 && message.product.template === 0),
  }
}

function windVector(u, v) {
  if (u == null || v == null) return { windMph: null, windDir: null }
  const windMph = Math.hypot(u, v) * 2.2369362920544
  const degrees = (Math.atan2(-u, -v) * 180) / Math.PI
  return { windMph, windDir: (degrees + 360) % 360 }
}

export function stepsFromSamples(samples, runTime) {
  const ordered = [...(samples || [])].filter((sample) => sample.hour > 0).sort((a, b) => a.hour - b.hour)
  let previousHour = 0
  let previousCum = 0
  const steps = []
  for (const sample of ordered) {
    const stepMs = (sample.hour - previousHour) * HOUR_MS
    let precipMm = null
    if (sample.precipCumMm != null) {
      precipMm = Math.max(0, sample.precipCumMm - previousCum)
      previousCum = Math.max(previousCum, sample.precipCumMm)
    }
    const snowing = sample.snowCat != null ? sample.snowCat >= 0.5 : sample.tempK != null && sample.tempK <= 273.15
    const precipIn = precipMm == null ? null : precipMm / 25.4
    const { windMph, windDir } = windVector(sample.u, sample.v)
    steps.push({
      t: runTime + sample.hour * HOUR_MS,
      stepMs,
      snowIn: precipIn == null ? null : snowing ? precipIn * SNOW_RATIO : 0,
      precipIn,
      tempF: sample.tempK == null ? null : ((sample.tempK - 273.15) * 9) / 5 + 32,
      freezingFt: sample.freezeM == null ? null : sample.freezeM * 3.280839895,
      windMph,
      gustMph: sample.gust == null ? null : sample.gust * 2.2369362920544,
      windDir,
    })
    previousHour = sample.hour
  }
  return steps
}

// Each step covers (t - stepMs, t]. The window is [now, now + duration) in elapsed
// milliseconds, so a daylight-saving transition does not add or drop an hour.
// A step that only partly overlaps the window is prorated. A step that ends at
// `now` or starts at the window end contributes nothing.
export function accumulateSnow(steps, now, durationMs) {
  const end = now + durationMs
  let total = 0
  let covered = now
  let saw = false
  for (const step of steps || []) {
    if (step?.snowIn == null || !(step.stepMs > 0)) continue
    const start = step.t - step.stepMs
    const overlapEnd = Math.min(step.t, end)
    const overlapStart = Math.max(start, now)
    const overlap = overlapEnd - overlapStart
    if (overlap <= 0) continue
    saw = true
    total += step.snowIn * (overlap / step.stepMs)
    if (overlapEnd > covered) covered = overlapEnd
  }
  if (!saw) return { value: null, partial: true }
  return { value: total, partial: covered < end - 1 }
}

function round2(value) {
  if (value == null || Number.isNaN(value)) return null
  return Math.round(value * 100) / 100
}

export function describeForecast(source, ids = [], now = Date.now()) {
  const wanted = new Set((ids || []).map((id) => String(id).trim()).filter(Boolean).slice(0, 8))
  const stations = []
  const series = []
  const entries = Object.entries(source?.stations || {})
  for (const [id, steps] of entries) {
    const totals = {}
    let partial = false
    for (const [key, duration] of WINDOWS) {
      const accumulated = accumulateSnow(steps, now, duration)
      totals[key] = round2(accumulated.value)
      if (key === 'snow10d') partial = accumulated.partial
    }
    stations.push({ id, ...totals, partial })
    if (wanted.has(id)) series.push({ id, points: Array.isArray(steps) ? steps : [] })
  }
  return {
    model: MODEL_ID,
    modelLabel: MODEL_LABEL,
    source: SOURCE,
    runTime: source?.runTime ?? null,
    fetchedAt: source?.fetchedAt ?? null,
    asOf: now,
    stale: Boolean(source?.stale),
    status: source?.status || 'empty',
    error: source?.error ?? null,
    elevationAdjusted: false,
    snowRatio: SNOW_RATIO,
    horizonHours: HORIZON_HOURS,
    hoursReceived: source?.hoursReceived ?? null,
    stations,
    ...(wanted.size ? { series } : {}),
  }
}

export function forecastPayload(ids = [], now = Date.now()) {
  return describeForecast(record, ids, now)
}

async function latestCompleteCycle(now) {
  for (const cycle of cycleCandidates(now)) {
    const url = `https://nomads.ncep.noaa.gov/pub/data/nccf/com/gfs/prod/gfs.${cycle.ymd}/${cycle.hh}/atmos/`
    try {
      const listing = await fetchText(url, { timeout: 20000 })
      if (listing.includes(`pgrb2.0p25.f384`)) return cycle
    } catch {
      /* try the previous cycle */
    }
  }
  return null
}

async function pool(items, limit, fn) {
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const current = cursor
      cursor += 1
      await fn(items[current], current)
    }
  })
  await Promise.all(workers)
}

async function ingest(cycle, stations) {
  const hours = forecastLeadHours()
  const samples = new Map(stations.map((station) => [station.id, []]))
  let grid = null
  const placed = []
  let received = 0
  let failed = 0
  await pool(hours, FETCH_CONCURRENCY, async (hour) => {
    let buffer
    try {
      buffer = await fetchGrib(filterUrl(cycle, hour))
    } catch (error) {
      failed += 1
      console.warn(`GFS f${hour} ${error.message}`)
      return
    }
    if (!buffer) {
      failed += 1
      return
    }
    let messages
    try {
      messages = decodeGrib(buffer)
    } catch (error) {
      failed += 1
      console.warn(`GFS f${hour} decode ${error.message}`)
      return
    }
    if (!messages.length) return
    if (!grid) {
      grid = messages[0].grid
      for (const station of stations) {
        const index = gridIndex(grid, station.lat, station.lon)
        placed.push({ id: station.id, index })
      }
    } else if (messages[0].grid.ni !== grid.ni || messages[0].grid.nj !== grid.nj) {
      failed += 1
      return
    }
    for (const station of placed) {
      if (station.index < 0) continue
      const sample = sampleHour(messages, station.index)
      sample.hour = hour
      samples.get(station.id).push(sample)
    }
    received += 1
    if (received % 20 === 0) console.log(`GFS ${cycle.ymd} ${cycle.hh}Z ${received}/${hours.length} hours`)
  })
  if (received < 24) {
    throw new Error(`GFS run ${cycle.ymd} ${cycle.hh}Z returned only ${received} hours`)
  }
  const byId = {}
  for (const station of stations) {
    byId[station.id] = stepsFromSamples(samples.get(station.id), cycle.runTime)
  }
  console.log(
    `GFS ${cycle.ymd} ${cycle.hh}Z ready. ${received}/${hours.length} hours, ${failed} missed, ${stations.length} stations`,
  )
  return {
    model: MODEL_ID,
    runTime: cycle.runTime,
    fetchedAt: Date.now(),
    status: 'ready',
    stale: false,
    error: null,
    hoursReceived: received,
    hoursExpected: hours.length,
    stations: byId,
  }
}

async function refresh() {
  if (running) return
  running = true
  try {
    const cycle = await latestCompleteCycle()
    if (!cycle) throw new Error('No complete GFS 0.25° run is published')
    if (record.runTime === cycle.runTime && record.status === 'ready' && record.hoursReceived) {
      record = { ...record, stale: false, error: null }
      return
    }
    if (!stationLoader) throw new Error('Forecast station list is not configured')
    record = { ...record, status: record.runTime ? 'ready' : 'loading', stale: Boolean(record.runTime) }
    const stations = await stationLoader()
    const next = await ingest(cycle, stations)
    record = next
    writeJson(CACHE_NAME, next)
  } catch (error) {
    console.warn(`Forecast refresh failed: ${error.message}`)
    record = {
      ...record,
      status: record.runTime ? 'ready' : 'error',
      error: error.message,
      stale: Boolean(record.runTime),
    }
  } finally {
    running = false
  }
}

export function startForecast(loadStations) {
  stationLoader = loadStations
  void refresh()
  const timer = setInterval(() => void refresh(), CHECK_INTERVAL_MS)
  if (typeof timer.unref === 'function') timer.unref()
}

export function bustForecast() {
  void refresh()
}
