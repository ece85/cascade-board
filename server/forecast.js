import { accumulateSnow, FORECAST_WINDOWS, HOUR_MS } from '../client/src/snow.js'
import { AIGFS_FIELD_NOTE, AIGFS_MODEL_ID, AIGFS_SNOW_NOTE, ingestAigfsRun } from './aigfs.js'
import { readJson, writeJson } from './cache.js'
import { ECMWF_SOURCE_LABEL, fetchEcmwfOpen, fetchWithEcmwfFallback } from './ecmwf-open.js'
import { cleanErrorMessage, hasForecastData, retainForecast, retryDelay } from './forecast-keep.js'
import { fetchGfsMirrorHour, gfsMirrorHasHour, isGfsServerError } from './gfs-mirror.js'
import { decodeGrib, gridIndex } from './grib2.js'
import { fetchBuffer, fetchText } from './http.js'
import { cloudCoverPercent, cloudFields } from './cloud.js'
import { fetchOpenMeteo, OPEN_METEO_SNOW_NOTE } from './openmeteo.js'

export { accumulateSnow, HOUR_MS }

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
export const SOURCE =
  'NOAA NOMADS gfs.tCCz.pgrb2.0p25, then AWS noaa-gfs-bdp-pds, then Google Cloud global-forecast-system, then Open-Meteo gfs_global'
export const SNOW_RATIO = 10
export const HORIZON_HOURS = 336
export const PARTIAL_HOURS = [24, 72, 240]
export const CHECK_INTERVAL_MS = HOUR_MS
// IFS and AIFS each publish about four cycles a day. Polling faster than
// that is what tripped the Open-Meteo per-IP limit.
export const ECMWF_CHECK_INTERVAL_MS = 6 * HOUR_MS
export const GFS_SNOW_NOTE =
  'Snow is 10:1 from precipitation while GFS categorical snow is on, or while 2 m temperature is at or below freezing if that flag is missing.'

export const MODELS = {
  gfs_pgrb2_0p25: {
    id: MODEL_ID,
    label: MODEL_LABEL,
    short: 'GFS',
    source: SOURCE,
    snowRatio: SNOW_RATIO,
    snowNote: GFS_SNOW_NOTE,
    horizonHours: HORIZON_HOURS,
    cache: 'forecast-gfs025.json',
  },
  ecmwf_ifs025: {
    id: 'ecmwf_ifs025',
    label: 'ECMWF IFS 0.25°',
    short: 'Euro',
    source:
      'Open-Meteo ecmwf_ifs025 at api.open-meteo.com, then previous-runs-api.open-meteo.com on 5xx or timeout, then ECMWF Open Data ifs/0p25/oper',
    snowRatio: null,
    snowNote: OPEN_METEO_SNOW_NOTE,
    horizonHours: HORIZON_HOURS,
    cache: 'forecast-ecmwf-ifs025.json',
  },
  ecmwf_aifs025_single: {
    id: 'ecmwf_aifs025_single',
    label: 'ECMWF AIFS 0.25°',
    short: 'AI',
    source:
      'Open-Meteo ecmwf_aifs025_single at api.open-meteo.com, then previous-runs-api.open-meteo.com on 5xx or timeout, then ECMWF Open Data aifs-single/0p25/oper',
    snowRatio: null,
    snowNote: OPEN_METEO_SNOW_NOTE,
    horizonHours: HORIZON_HOURS,
    cache: 'forecast-ecmwf-aifs025.json',
  },
  [AIGFS_MODEL_ID]: {
    id: AIGFS_MODEL_ID,
    label: 'Google AI (AIGFS)',
    short: 'Google',
    source:
      'NOAA NOMADS aigfs.tCCz.sfc.fFFF.grib2, then AWS noaa-nws-graphcastgfs-pds, then Open-Meteo ncep_aigfs025',
    snowRatio: 10,
    snowNote: AIGFS_SNOW_NOTE,
    fieldNote: AIGFS_FIELD_NOTE,
    horizonHours: HORIZON_HOURS,
    cache: 'forecast-graphcast025.json',
  },
}

const MODEL_ALIAS = { ecmwf_aifs025: 'ecmwf_aifs025_single', aigfs025: AIGFS_MODEL_ID }
const ECMWF_MODEL_IDS = ['ecmwf_ifs025', 'ecmwf_aifs025_single']

export function resolveModel(id) {
  const key = MODEL_ALIAS[id] || id
  return MODELS[key] ? key : MODEL_ID
}
const BBOX = { left: -125.5, right: -116, top: 49.5, bottom: 41.5 }
const FETCH_CONCURRENCY = 2
const FETCH_GAP_MS = 120

let stationLoader = null
let cachedStations = null
let stationTask = null
let nextSlot = 0
const running = {}
const attempts = {}
const timers = {}
const preferEcmwf = {}

function emptyRecord() {
  return { status: 'empty', stations: {} }
}

// The JSON file lives on the local disk. Render's filesystem is wiped on
// spin-down and on deploy, and there is no durable store on this service
// without a new account. An empty cache starts a fetch immediately; a 429
// from Open-Meteo goes straight to ECMWF Open Data, which is the warm start.
function loadCached(name) {
  const cached = readJson(name)
  if (!hasForecastData(cached)) return emptyRecord()
  return { ...cached, status: cached.status === 'error' ? 'stale' : cached.status || 'ready', stale: true }
}

const records = Object.fromEntries(Object.values(MODELS).map((model) => [model.id, loadCached(model.cache)]))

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
    'lev_entire_atmosphere=on',
  ].join('&')
  const variables = [
    'var_TMP=on',
    'var_UGRD=on',
    'var_VGRD=on',
    'var_GUST=on',
    'var_APCP=on',
    'var_HGT=on',
    'var_CSNOW=on',
    'var_TCDC=on',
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

async function fetchHourBuffer(cycle, hour, mirror) {
  if (!mirror.useS3) {
    try {
      await pace()
      const buffer = await fetchBuffer(filterUrl(cycle, hour), { timeout: 12000 })
      if (buffer.slice(0, 4).toString('ascii') !== 'GRIB') {
        const error = new Error('NOMADS did not return GRIB')
        error.status = 502
        throw error
      }
      return buffer
    } catch (error) {
      if (error.status === 404) return null
      if (!isGfsServerError(error)) throw error
      mirror.useS3 = true
      console.warn(`NOMADS failed (${cleanErrorMessage(error)}); GFS fallback is AWS, then Google Cloud`)
    }
  }
  try {
    const fetched = await fetchGfsMirrorHour(cycle, hour)
    if (!fetched) return null
    mirror.sourceLabel = fetched.sourceLabel
    return fetched.buffer
  } catch (error) {
    if (error.status === 404) return null
    throw error
  }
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
  // Instantaneous total cloud cover is category 6, parameter 1, entire
  // atmosphere. The period-average message has a range and is ignored.
  const cloud = messages.find(
    (message) =>
      message.product.category === 6 &&
      message.product.parameter === 1 &&
      message.product.levelType === 10 &&
      message.product.rangeHours == null,
  )
  const cloudValue = cloud && index >= 0 && Number.isFinite(cloud.values[index]) ? cloud.values[index] : null
  return {
    tempK: at((message) => message.product.category === 0 && message.product.parameter === 0 && message.product.levelType === 103 && message.product.level === 2),
    u: at((message) => message.product.category === 2 && message.product.parameter === 2 && message.product.levelType === 103 && message.product.level === 10),
    v: at((message) => message.product.category === 2 && message.product.parameter === 3 && message.product.levelType === 103 && message.product.level === 10),
    gust: at((message) => message.product.category === 2 && message.product.parameter === 22 && message.product.levelType === 1),
    freezeM: at((message) => message.product.category === 3 && message.product.parameter === 5 && message.product.levelType === 4),
    precipCumMm: accumulated && index >= 0 && Number.isFinite(accumulated.values[index]) ? accumulated.values[index] : null,
    snowCat: at((message) => message.product.category === 1 && message.product.parameter === 195 && message.product.template === 0),
    cloudCoverPct: cloudCoverPercent(cloudValue),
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
      cloudCoverPct: cloudCoverPercent(sample.cloudCoverPct),
    })
    previousHour = sample.hour
  }
  return steps
}

function round2(value) {
  if (value == null || Number.isNaN(value)) return null
  return Math.round(value * 100) / 100
}

export function describeForecast(source, ids = [], now = Date.now(), meta = null) {
  const wanted = new Set((ids || []).map((id) => String(id).trim()).filter(Boolean).slice(0, 8))
  const stations = []
  const series = []
  const entries = Object.entries(source?.stations || {})
  for (const [id, steps] of entries) {
    const totals = {}
    let partial = false
    for (const [key, duration] of FORECAST_WINDOWS) {
      const accumulated = accumulateSnow(steps, now, duration)
      totals[key] = round2(accumulated.value)
      if (key === 'snow14d') partial = accumulated.partial
    }
    stations.push({ id, ...totals, partial })
    if (wanted.has(id)) series.push({ id, points: Array.isArray(steps) ? steps : [] })
  }
  return {
    model: meta?.id || source?.model || MODEL_ID,
    modelLabel: meta?.label || source?.modelLabel || MODEL_LABEL,
    shortLabel: meta?.short || 'GFS',
    source: source?.source || meta?.source || SOURCE,
    sourceLabel: source?.sourceLabel || null,
    runTime: source?.runTime ?? null,
    fetchedAt: source?.fetchedAt ?? null,
    asOf: now,
    stale: Boolean(source?.stale),
    status: source?.status || 'empty',
    error: source?.error ?? null,
    elevationAdjusted: false,
    snowRatio:
      source && 'snowRatio' in source
        ? source.snowRatio
        : meta?.snowRatio === undefined
          ? SNOW_RATIO
          : meta.snowRatio,
    snowNote: source?.snowNote || meta?.snowNote || GFS_SNOW_NOTE,
    fieldNote: source?.fieldNote || meta?.fieldNote || null,
    horizonHours: meta?.horizonHours || HORIZON_HOURS,
    hoursReceived: source?.hoursReceived ?? null,
    partial: Boolean(source?.partial),
    cloudSource: source?.cloudSource ?? null,
    cloudNote: source?.cloudNote ?? null,
    stations,
    ...(wanted.size ? { series } : {}),
  }
}

export function selectModelPayload(store, requested, ids = [], now = Date.now()) {
  const id = resolveModel(requested)
  const meta = MODELS[id]
  const body = describeForecast(store?.[id], ids, now, meta)
  body.models = Object.values(MODELS).map((model) => {
    const record = store?.[model.id] || {}
    return {
      id: model.id,
      label: model.label,
      short: model.short,
      status: record.status || 'empty',
      stale: Boolean(record.stale),
      error: record.error || null,
      runTime: record.runTime ?? null,
      sourceLabel: record.sourceLabel || null,
    }
  })
  return body
}

export function forecastPayload(ids = [], now = Date.now(), requested = MODEL_ID) {
  return selectModelPayload(records, requested, ids, now)
}

async function cycleSource(cycle) {
  const url = `https://nomads.ncep.noaa.gov/pub/data/nccf/com/gfs/prod/gfs.${cycle.ymd}/${cycle.hh}/atmos/`
  try {
    const listing = await fetchText(url, { timeout: 20000 })
    if (listing.includes('pgrb2.0p25.f336')) return 'nomads'
  } catch {
    /* NOMADS listing failed; the public S3 mirror may still have the run. */
  }
  try {
    if (await gfsMirrorHasHour(cycle, HORIZON_HOURS)) return 's3'
  } catch {
    /* try the previous cycle */
  }
  return null
}

async function latestCompleteCycle(now) {
  for (const cycle of cycleCandidates(now)) {
    const via = await cycleSource(cycle)
    if (via) return { ...cycle, via }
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

function gfsRecord(cycle, mirror, stations, samples, received, hours, partial) {
  const byId = {}
  for (const station of stations) {
    byId[station.id] = stepsFromSamples(samples.get(station.id), cycle.runTime)
  }
  return {
    model: MODEL_ID,
    source: mirror.sourceLabel ? `GFS 0.25° via ${mirror.sourceLabel}` : 'NOAA NOMADS gfs.tCCz.pgrb2.0p25',
    sourceLabel: mirror.sourceLabel || 'NOAA NOMADS',
    runTime: cycle.runTime,
    fetchedAt: Date.now(),
    status: 'ready',
    stale: false,
    error: null,
    partial: Boolean(partial),
    hoursReceived: received,
    hoursExpected: hours.length,
    stations: byId,
    ...cloudFields(
      byId,
      mirror.sourceLabel || 'NOAA NOMADS',
      'Cloud cover is GFS total cloud cover for the entire atmosphere.',
    ),
  }
}

export function partialDue(hour, published) {
  return PARTIAL_HOURS.find((mark) => hour >= mark && !published.has(mark)) || null
}

export async function ingestGfsCycle(cycle, stations, options = {}) {
  const onPartial = typeof options === 'function' ? options : options.onPartial
  const fetchHour = options.fetchHour || ((hour, mirror) => fetchHourBuffer(cycle, hour, mirror))
  const decode = options.decodeGrib || decodeGrib
  return ingest(cycle, stations, onPartial, fetchHour, decode)
}

async function ingest(cycle, stations, onPartial, fetchHour = (hour, mirror) => fetchHourBuffer(cycle, hour, mirror), decode = decodeGrib) {
  const hours = forecastLeadHours()
  const samples = new Map(stations.map((station) => [station.id, []]))
  let grid = null
  const placed = []
  let received = 0
  let failed = 0
  let latestHour = 0
  const published = new Set()
  const mirror = { useS3: cycle.via === 's3' }
  const publishPartial = (hour) => {
    const mark = partialDue(hour, published)
    if (!mark || received < 24 || typeof onPartial !== 'function') return
    published.add(mark)
    try {
      onPartial(gfsRecord(cycle, mirror, stations, samples, received, hours, true))
      console.log(`GFS ${cycle.ymd} ${cycle.hh}Z partial through ${mark}h, ${received}/${hours.length} hours`)
    } catch (error) {
      console.warn(`GFS partial publish failed: ${error.message}`)
    }
  }
  await pool(hours, cycle.via === 's3' ? 1 : FETCH_CONCURRENCY, async (hour) => {
    let buffer
    try {
      buffer = await fetchHour(hour, mirror)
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
      messages = decode(buffer)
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
    if (hour > latestHour) latestHour = hour
    publishPartial(latestHour)
    if (received % 20 === 0) console.log(`GFS ${cycle.ymd} ${cycle.hh}Z ${received}/${hours.length} hours`)
    await new Promise((resolve) => setImmediate(resolve))
  })
  if (received < 24) {
    throw new Error(`GFS run ${cycle.ymd} ${cycle.hh}Z returned only ${received} hours`)
  }
  console.log(
    `GFS ${cycle.ymd} ${cycle.hh}Z ready. ${received}/${hours.length} hours, ${failed} missed, ${stations.length} stations`,
  )
  return gfsRecord(cycle, mirror, stations, samples, received, hours, false)
}

function schedule(id, delay) {
  clearTimeout(timers[id])
  const timer = setTimeout(() => void refreshModel(id), delay)
  if (typeof timer.unref === 'function') timer.unref()
  timers[id] = timer
}

const GFS_OPEN_METEO_NOTE =
  'Snow is the Open-Meteo gfs_global snowfall field, in inches. This is used only after NOMADS, the AWS Open Data bucket, and the Google Cloud bucket all fail. It is not the 10:1 precipitation rule.'

async function ingestGfsGrib(stations) {
  const cycle = await latestCompleteCycle()
  if (!cycle) throw new Error('No complete GFS 0.25° run is published')
  const current = records[MODEL_ID]
  if (
    current?.runTime === cycle.runTime &&
    current.hoursReceived &&
    hasForecastData(current) &&
    !current.partial &&
    !current.source
  ) {
    return { ...current, status: 'ready', stale: false, error: null }
  }
  return ingestGfsCycle(cycle, stations, (partial) => {
    records[MODEL_ID] = partial
    noteForecastWindow(MODEL_ID)
  })
}

async function ingestGfs(stations) {
  try {
    return await ingestGfsGrib(stations)
  } catch (error) {
    console.warn(`GFS GRIB failed (${cleanErrorMessage(error)}); trying Open-Meteo gfs_global`)
    const fetched = await fetchOpenMeteo('gfs_global', stations)
    return {
      model: MODEL_ID,
      modelLabel: MODEL_LABEL,
      source: 'Open-Meteo gfs_global after NOMADS, AWS Open Data, and Google Cloud failed',
      sourceLabel: 'Open-Meteo',
      snowRatio: null,
      snowNote: GFS_OPEN_METEO_NOTE,
      runTime: fetched.runTime,
      fetchedAt: Date.now(),
      status: 'ready',
      stale: false,
      error: null,
      hoursReceived: fetched.hoursReceived,
      stations: fetched.stations,
      ...cloudFields(
        fetched.stations,
        'Open-Meteo gfs_global',
        'Cloud cover is Open-Meteo gfs_global because the GFS GRIB sources failed.',
      ),
    }
  }
}

function openMeteoSource(sourceLabel) {
  if (sourceLabel === 'Open-Meteo previous runs') return 'Open-Meteo previous-runs-api.open-meteo.com'
  return 'Open-Meteo api.open-meteo.com'
}

async function ingestEcmwfModel(meta, stations, { force = false } = {}) {
  const previous = records[meta.id]
  const fetched = await fetchWithEcmwfFallback({
    force,
    fetchOpenMeteo: async () => {
      const result = await fetchOpenMeteo(meta.id, stations)
      const sourceLabel = String(result.host || '').includes('previous-runs') ? 'Open-Meteo previous runs' : 'Open-Meteo'
      return {
        ...result,
        sourceLabel,
        snowNote: OPEN_METEO_SNOW_NOTE,
        source: openMeteoSource(sourceLabel),
        ...cloudFields(result.stations, sourceLabel, 'Cloud cover is Open-Meteo total cloud cover.'),
      }
    },
    fetchEcmwf: () =>
      fetchEcmwfOpen(meta.id, stations, {
        previousRunTime: previous?.sourceLabel === ECMWF_SOURCE_LABEL ? previous.runTime : null,
        onPartial: (partial) => {
          records[meta.id] = ecmwfRecord(meta, partial)
          noteForecastWindow(meta.id)
        },
      }),
  })
  if (fetched.unchanged && hasForecastData(previous)) {
    return { ...previous, status: 'ready', stale: false, error: null }
  }
  return ecmwfRecord(meta, fetched)
}

function ecmwfRecord(meta, fetched) {
  const sourceLabel = fetched.sourceLabel || 'Open-Meteo'
  return {
    model: meta.id,
    modelLabel: meta.label,
    source: fetched.source || openMeteoSource(sourceLabel),
    sourceLabel,
    snowRatio: null,
    snowNote: fetched.snowNote || OPEN_METEO_SNOW_NOTE,
    runTime: fetched.runTime,
    fetchedAt: Date.now(),
    status: 'ready',
    stale: false,
    error: null,
    partial: Boolean(fetched.partial),
    hoursReceived: fetched.hoursReceived,
    stations: fetched.stations,
    cloudSource: fetched.cloudSource ?? null,
    cloudNote: fetched.cloudNote ?? null,
  }
}

async function ingestAigfs(stations) {
  const previous = records[AIGFS_MODEL_ID]
  const fetched = await ingestAigfsRun(stations, {
    previous,
    onPartial: (partial) => {
      records[AIGFS_MODEL_ID] = aigfsRecord(partial)
      noteForecastWindow(AIGFS_MODEL_ID)
    },
  })
  if (fetched.unchanged && hasForecastData(previous)) {
    return { ...previous, status: 'ready', stale: false, error: null }
  }
  return aigfsRecord(fetched)
}

function aigfsRecord(fetched) {
  const meta = MODELS[AIGFS_MODEL_ID]
  return {
    model: meta.id,
    modelLabel: meta.label,
    source: fetched.source || meta.source,
    sourceLabel: fetched.sourceLabel,
    snowRatio: fetched.snowRatio === undefined ? meta.snowRatio : fetched.snowRatio,
    snowNote: fetched.snowNote || meta.snowNote,
    fieldNote: fetched.fieldNote || meta.fieldNote,
    runTime: fetched.runTime,
    fetchedAt: Date.now(),
    status: 'ready',
    stale: false,
    error: null,
    partial: Boolean(fetched.partial),
    hoursReceived: fetched.hoursReceived,
    stations: fetched.stations,
    cloudSource: fetched.cloudSource ?? null,
    cloudNote: fetched.cloudNote ?? null,
  }
}

async function stationsForForecast() {
  if (!stationLoader) throw new Error('Forecast station list is not configured')
  if (cachedStations?.length) return cachedStations
  if (!stationTask) {
    stationTask = Promise.resolve()
      .then(() => stationLoader())
      .then((list) => {
        if (Array.isArray(list) && list.length) cachedStations = list
        return cachedStations
      })
      .finally(() => {
        stationTask = null
      })
  }
  const list = await stationTask
  if (!list?.length) throw new Error('Station list unavailable')
  return list
}

function markLoading(id) {
  const current = records[id] || emptyRecord()
  if (hasForecastData(current) && current.status !== 'error') return
  records[id] = { ...current, status: 'loading', error: null, stations: current.stations || {} }
}

export function forecastHealth() {
  return Object.values(MODELS).map((model) => {
    const record = records[model.id] || emptyRecord()
    return {
      id: model.id,
      label: model.label,
      status: record.status || 'empty',
      sourceLabel: record.sourceLabel || null,
      runTime: record.runTime ?? null,
      fetchedAt: record.fetchedAt ?? null,
      error: record.error || null,
      hoursReceived: record.hoursReceived ?? null,
      partial: Boolean(record.partial),
    }
  })
}

// Starts every model without awaiting the previous one. Kept for tests that
// still want a fully parallel start. Boot uses the priority queue instead.
export async function coordinateWarmStart(ids, runOne) {
  await Promise.all(
    ids.map(async (id) => {
      try {
        await runOne(id)
      } catch (error) {
        console.warn(`Forecast warm start ${id} failed: ${cleanErrorMessage(error)}`)
      }
    }),
  )
}

export function warmStartOrder(priorityId, ids = Object.keys(MODELS)) {
  const first = resolveModel(priorityId)
  const rest = ids.filter((id) => id !== first)
  return [first, ...rest]
}

// One GRIB decoder at a time until the requested model has a usable window.
// After that, one background model may run beside the backfill so a tab
// switch is not stuck behind the rest of a 14-day download.
export function createWarmQueue({ run, models = Object.keys(MODELS) } = {}) {
  const pending = []
  const windowed = new Set()
  const active = new Set()
  let priority = models[0]

  function enqueue(id, front = false) {
    if (!models.includes(id) || active.has(id)) return
    const index = pending.indexOf(id)
    if (index >= 0) pending.splice(index, 1)
    if (front) pending.unshift(id)
    else pending.push(id)
  }

  function pump() {
    if (!pending.length) return
    const priorityWaiting = active.has(priority) && !windowed.has(priority)
    if (priorityWaiting) return
    const limit = windowed.has(priority) || !active.has(priority) ? 2 : 1
    while (pending.length && active.size < limit) {
      if (active.has(priority) && !windowed.has(priority)) break
      const id = pending.shift()
      if (active.has(id)) continue
      active.add(id)
      Promise.resolve()
        .then(() => run(id))
        .catch((error) => {
          console.warn(`Forecast warm start ${id} failed: ${cleanErrorMessage(error)}`)
        })
        .finally(() => {
          active.delete(id)
          windowed.add(id)
          pump()
        })
    }
  }

  return {
    start(priorityId = models[0]) {
      priority = resolveModel(priorityId)
      pending.length = 0
      for (const id of warmStartOrder(priority, models)) enqueue(id)
      pump()
    },
    prioritize(requested) {
      const id = resolveModel(requested)
      priority = id
      if (!active.has(id) && !windowed.has(id)) enqueue(id, true)
      // A tab switch during the first window starts that model now. The
      // download already in flight keeps going; nothing new starts beside it
      // until the requested model has published.
      if (!active.has(id) && !windowed.has(id) && active.size < 2) {
        const index = pending.indexOf(id)
        if (index >= 0) pending.splice(index, 1)
        active.add(id)
        Promise.resolve()
          .then(() => run(id))
          .catch((error) => {
            console.warn(`Forecast warm start ${id} failed: ${cleanErrorMessage(error)}`)
          })
          .finally(() => {
            active.delete(id)
            windowed.add(id)
            pump()
          })
      }
      pump()
    },
    noteWindow(id) {
      windowed.add(id)
      pump()
    },
    snapshot() {
      return { priority, pending: [...pending], active: [...active], windowed: [...windowed] }
    },
  }
}

let warmQueue = null

function noteForecastWindow(id) {
  warmQueue?.noteWindow(id)
}

export function prioritizeForecast(requested) {
  warmQueue?.prioritize(requested || MODEL_ID)
}

export function noteForecastResult(id, record) {
  if (!MODELS[id]) return
  records[id] = record
}

async function refreshModel(id) {
  if (running[id]) return
  running[id] = true
  const meta = MODELS[id]
  const force = Boolean(preferEcmwf[id])
  preferEcmwf[id] = false
  markLoading(id)
  try {
    const stations = await stationsForForecast()
    const next =
      id === MODEL_ID
        ? await ingestGfs(stations)
        : id === AIGFS_MODEL_ID
          ? await ingestAigfs(stations)
          : await ingestEcmwfModel(meta, stations, { force })
    if (next.status === 'ready' && !next.sourceLabel) {
      next.sourceLabel = id === MODEL_ID || id === AIGFS_MODEL_ID ? 'NOAA NOMADS' : ECMWF_SOURCE_LABEL
    }
    records[id] = next
    if (!next.partial) writeJson(meta.cache, next)
    if (!next.partial) noteForecastWindow(id)
    attempts[id] = 0
    schedule(id, id === MODEL_ID || id === AIGFS_MODEL_ID ? CHECK_INTERVAL_MS : ECMWF_CHECK_INTERVAL_MS)
  } catch (error) {
    console.warn(`${meta.label} refresh failed: ${cleanErrorMessage(error)}`)
    records[id] = retainForecast(records[id], error)
    const delay = retryDelay(attempts[id] || 0)
    attempts[id] = (attempts[id] || 0) + 1
    schedule(id, delay)
    noteForecastWindow(id)
  } finally {
    running[id] = false
    if (preferEcmwf[id]) void refreshModel(id)
  }
}

// `via=ecmwf` on the forecast route. Skips Open-Meteo for the named ECMWF
// model, or for both Euro and AI when no ECMWF model is named. AIGFS is
// never sent down the ECMWF path.
export function ecmwfRequestIds(requested = '') {
  const resolved = requested ? resolveModel(requested) : ''
  if (ECMWF_MODEL_IDS.includes(resolved)) return [resolved]
  return [...ECMWF_MODEL_IDS]
}

export function requestEcmwf(requested = '') {
  const ids = ecmwfRequestIds(requested)
  for (const id of ids) {
    preferEcmwf[id] = true
    attempts[id] = 0
    void refreshModel(id)
  }
}

export function startForecast(loadStations) {
  stationLoader = loadStations
  const ids = Object.keys(MODELS)
  for (const id of ids) markLoading(id)
  warmQueue = createWarmQueue({ run: (id) => refreshModel(id), models: ids })
  warmQueue.start(MODEL_ID)
}

export function bustForecast() {
  for (const id of Object.keys(MODELS)) attempts[id] = 0
  if (!warmQueue) {
    warmQueue = createWarmQueue({ run: (id) => refreshModel(id) })
  }
  warmQueue.start(MODEL_ID)
}
