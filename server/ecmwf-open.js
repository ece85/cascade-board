import { cloudFields, ecmwfCloudPercent } from './cloud.js'
import { decodeMessage, gridIndex } from './grib2.js'
import { isRetryableUpstream } from './forecast-keep.js'
import { USER_AGENT } from './http.js'

// ECMWF asks callers to keep concurrent connections limited. One download
// runs at a time, for both models, and the next file starts only after the
// current one is decoded.
const HOUR_MS = 60 * 60 * 1000
const M_TO_IN = 39.37007874015748
const MPS_TO_MPH = 2.2369362920544

export const ECMWF_MIRRORS = [
  'https://data.ecmwf.int/forecasts',
  'https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com',
  'https://storage.googleapis.com/ecmwf-open-data',
]

export const ECMWF_SOURCE_LABEL = 'ECMWF Open Data'

export const ECMWF_SNOW_NOTE =
  'Snow is the ECMWF snowfall field (sf), converted from water equivalent to inches at 10:1. IFS stores sf in metres and AIFS stores it in kg/m². If sf is missing, snow is 10:1 from precipitation while 2 m temperature is at or below freezing.'

const FIELDS = {
  ifs: ['2t', '10u', '10v', '10fg', 'tp', 'sf', 'tcc'],
  aifs: ['2t', '10u', '10v', 'tp', 'sf', 'tcc'],
}

// The first answer wins, and later files stay on that mirror. Two models
// share a couple of in-flight files so a slow Euro run cannot park AI
// behind it, and a free-tier instance is not decoding a pile of grids at once.
let preferredMirror = null
let ecmwfSlots = 2
const ecmwfWaiters = []

function acquireEcmwfSlot() {
  if (ecmwfSlots > 0) {
    ecmwfSlots -= 1
    return Promise.resolve()
  }
  return new Promise((resolve) => ecmwfWaiters.push(resolve))
}

function releaseEcmwfSlot() {
  const next = ecmwfWaiters.shift()
  if (next) next()
  else ecmwfSlots += 1
}

export function resetEcmwfMirrors() {
  preferredMirror = null
}

export function ecmwfPublishDue(kind, count) {
  const first = kind === 'aifs' ? 4 : 8
  if (count < first) return false
  return count === first || (count - first) % 8 === 0
}

export function ecmwfKind(modelId) {
  return String(modelId).includes('aifs') ? 'aifs' : 'ifs'
}

export function ecmwfLeadHours(kind, horizon = 336) {
  const hours = []
  if (kind === 'aifs') {
    for (let hour = 6; hour <= horizon; hour += 6) hours.push(hour)
    return hours
  }
  for (let hour = 3; hour <= Math.min(144, horizon); hour += 3) hours.push(hour)
  for (let hour = 150; hour <= horizon; hour += 6) hours.push(hour)
  return hours
}

export function ecmwfObject(kind, cycle, step) {
  const stream = kind === 'aifs' ? 'aifs-single/0p25/oper' : 'ifs/0p25/oper'
  return `${cycle.ymd}/${cycle.hh}z/${stream}/${cycle.ymd}${cycle.hh}0000-${step}h-oper-fc`
}

export function ecmwfCycleCandidates(now = Date.now()) {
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

export function parseEcmwfIndex(text) {
  const rows = []
  for (const line of String(text).split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    rows.push(JSON.parse(trimmed))
  }
  return rows
}

export function ecmwfFieldRange(rows, param) {
  const row = (rows || []).find((item) => item.param === param && (item.levtype == null || item.levtype === 'sfc'))
  if (!row || !Number.isFinite(Number(row._offset)) || !Number.isFinite(Number(row._length))) return null
  return { offset: Number(row._offset), length: Number(row._length) }
}

// IFS Open Data stores total precipitation and snowfall in metres.
// AIFS stores the same parameters in kg/m² (millimetres of water).
export function waterMeters(kind, value) {
  if (value == null || !Number.isFinite(value)) return null
  return kind === 'aifs' ? value / 1000 : value
}

export function accumToStep(values) {
  let previous = 0
  return (values || []).map((value) => {
    if (value == null || !Number.isFinite(value)) return null
    const step = Math.max(0, value - previous)
    previous = Math.max(previous, value)
    return step
  })
}

export function snowInches({ sfMeters, precipMeters, tempK } = {}) {
  if (sfMeters != null && Number.isFinite(sfMeters)) {
    return { snowIn: sfMeters * M_TO_IN * 10, via: 'sf' }
  }
  if (precipMeters == null || !Number.isFinite(precipMeters) || tempK == null || !Number.isFinite(tempK)) {
    return { snowIn: null, via: null }
  }
  return { snowIn: tempK <= 273.15 ? precipMeters * M_TO_IN * 10 : 0, via: 'temp' }
}

function windVector(u, v) {
  if (u == null || v == null || !Number.isFinite(u) || !Number.isFinite(v)) return { windMph: null, windDir: null }
  const windMph = Math.hypot(u, v) * MPS_TO_MPH
  const degrees = (Math.atan2(-u, -v) * 180) / Math.PI
  return { windMph, windDir: (degrees + 360) % 360 }
}

export function ecmwfSnowNote(usedSf, usedTemp) {
  if (usedSf && !usedTemp) {
    return 'Snow is the ECMWF snowfall field (sf), converted from water equivalent to inches at 10:1. IFS stores sf in metres and AIFS stores it in kg/m².'
  }
  if (usedTemp && !usedSf) {
    return 'Snow is 10:1 from precipitation while 2 m temperature is at or below freezing. This ECMWF Open Data run had no snowfall field.'
  }
  if (usedSf && usedTemp) {
    return 'Snow is the ECMWF snowfall field (sf) where that field is present, converted from water equivalent to inches at 10:1. Hours without sf use 10:1 from precipitation while 2 m temperature is at or below freezing.'
  }
  return ECMWF_SNOW_NOTE
}

export function stepsFromEcmwf(kind, samples, runTime) {
  const ordered = [...(samples || [])].filter((sample) => sample && sample.hour > 0).sort((a, b) => a.hour - b.hour)
  const precip = accumToStep(ordered.map((sample) => waterMeters(kind, sample.tp)))
  const snow = accumToStep(ordered.map((sample) => waterMeters(kind, sample.sf)))
  let previousHour = 0
  let usedSf = false
  let usedTemp = false
  const steps = ordered.map((sample, index) => {
    const stepMs = (sample.hour - previousHour) * HOUR_MS
    previousHour = sample.hour
    const fallen = snowInches({ sfMeters: snow[index], precipMeters: precip[index], tempK: sample.tempK })
    if (fallen.via === 'sf') usedSf = true
    if (fallen.via === 'temp') usedTemp = true
    const wind = windVector(sample.u, sample.v)
    return {
      t: runTime + sample.hour * HOUR_MS,
      stepMs,
      snowIn: fallen.snowIn,
      precipIn: precip[index] == null ? null : precip[index] * M_TO_IN,
      tempF: sample.tempK == null || !Number.isFinite(sample.tempK) ? null : ((sample.tempK - 273.15) * 9) / 5 + 32,
      freezingFt: null,
      windMph: wind.windMph,
      gustMph: sample.gust == null || !Number.isFinite(sample.gust) ? null : sample.gust * MPS_TO_MPH,
      windDir: wind.windDir,
      cloudCoverPct: ecmwfCloudPercent(kind, sample.tcc),
    }
  })
  return { steps, usedSf, usedTemp }
}

function yieldEventLoop() {
  return new Promise((resolve) => setImmediate(resolve))
}

function mirrorOrder() {
  if (!preferredMirror) return ECMWF_MIRRORS
  return [preferredMirror, ...ECMWF_MIRRORS.filter((base) => base !== preferredMirror)]
}

async function readFromMirror(base, path, { range, fetchImpl, timeout, signal }) {
  const url = `${base}/${path}`
  const headers = { 'User-Agent': USER_AGENT, Accept: range ? 'application/octet-stream' : 'application/json' }
  if (range) headers.Range = `bytes=${range.offset}-${range.offset + range.length - 1}`
  const response = await fetchImpl(url, { headers, signal: signal || AbortSignal.timeout(timeout) })
  if (range ? response.status !== 206 : !response.ok) {
    void response.body?.cancel?.()
    const error = new Error(`HTTP ${response.status} for ${url}`)
    error.status = response.status === 200 && range ? 502 : response.status
    throw error
  }
  if (range) {
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length < 4 || buffer.subarray(0, 4).toString('ascii') !== 'GRIB') {
      const error = new Error(`ECMWF range from ${base} is not GRIB`)
      error.status = 502
      throw error
    }
    return buffer
  }
  const text = await response.text()
  if (!text.includes('"param"')) {
    const error = new Error(`ECMWF index from ${base} is empty`)
    error.status = 502
    throw error
  }
  return text
}

async function readSequential(path, options) {
  let last = null
  for (const base of mirrorOrder()) {
    try {
      const body = await readFromMirror(base, path, options)
      preferredMirror = base
      return body
    } catch (error) {
      last = error
      if (preferredMirror === base) preferredMirror = null
    }
  }
  throw last || new Error(`ECMWF Open Data failed for ${path}`)
}

// Production fetches race the mirrors and keep the first one that answers,
// so a slow data.ecmwf.int does not add a second to every file when Google
// Cloud already has the object. Tests pass fetchImpl and stay in order.
function readRaced(path, options) {
  if (preferredMirror) return readSequential(path, options)
  const bases = ECMWF_MIRRORS
  return new Promise((resolve, reject) => {
    let pending = bases.length
    let last = null
    let settled = false
    const controllers = bases.map(() => new AbortController())
    bases.forEach((base, index) => {
      const signal = AbortSignal.any([controllers[index].signal, AbortSignal.timeout(options.timeout)])
      readFromMirror(base, path, { ...options, signal })
        .then((body) => {
          if (settled) return
          settled = true
          preferredMirror = base
          controllers.forEach((controller, other) => {
            if (other !== index) controller.abort()
          })
          if (!options.announced) {
            options.announced = true
            console.log(`ECMWF Open Data using ${base}`)
          }
          resolve(body)
        })
        .catch((error) => {
          last = error
          pending -= 1
          if (!settled && pending === 0) reject(last || new Error(`ECMWF Open Data failed for ${path}`))
        })
    })
  })
}

export async function readEcmwfPath(path, options = {}) {
  const settings = { fetchImpl: options.fetchImpl || fetch, timeout: options.timeout || 12000, range: options.range }
  if (options.fetchImpl && !options.race) return readSequential(path, settings)
  await acquireEcmwfSlot()
  try {
    return await readRaced(path, settings)
  } finally {
    releaseEcmwfSlot()
  }
}

function sampleMessage(buffer, stations) {
  const message = decodeMessage(buffer)
  return stations.map((station) => {
    const index = gridIndex(message.grid, station.lat, station.lon)
    if (index < 0) return null
    const value = message.values[index]
    return Number.isFinite(value) ? value : null
  })
}

async function latestCycle(kind, fetchImpl) {
  const hours = ecmwfLeadHours(kind)
  const last = hours[hours.length - 1]
  let lastError = null
  for (const cycle of ecmwfCycleCandidates()) {
    try {
      // Only a test fetch stays in mirror order. The default fetch races.
      const text = await readEcmwfPath(`${ecmwfObject(kind, cycle, last)}.index`, fetchImpl ? { fetchImpl } : {})
      if (String(text).includes('"param"')) return cycle
    } catch (error) {
      lastError = error
    }
  }
  throw lastError || new Error('No complete ECMWF Open Data run is published')
}

async function fetchEcmwfOpenNow(modelId, stations, options = {}) {
  const kind = ecmwfKind(modelId)
  const list = (stations || []).filter((station) => Number.isFinite(station.lat) && Number.isFinite(station.lon))
  if (!list.length) throw new Error('No stations to forecast')
  const cycle = options.cycle || (await latestCycle(kind, options.fetchImpl))
  if (options.previousRunTime && cycle.runTime === options.previousRunTime) return { unchanged: true, runTime: cycle.runTime }
  const hours = ecmwfLeadHours(kind)
  const samples = list.map(() => [])
  const fields = FIELDS[kind]
  console.log(`ECMWF Open Data ${kind} ${cycle.ymd} ${cycle.hh}z, ${hours.length} steps`)
  for (const hour of hours) {
    const objectPath = ecmwfObject(kind, cycle, hour)
    let rows
    try {
      rows = parseEcmwfIndex(await readEcmwfPath(`${objectPath}.index`, options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}))
    } catch (error) {
      if (samples[0].length && samples[0].at(-1).hour >= 48) break
      throw error
    }
    const values = {}
    try {
      for (const param of fields) {
        const range = ecmwfFieldRange(rows, param)
        values[param] = range ? sampleMessage(await readEcmwfPath(`${objectPath}.grib2`, options.fetchImpl ? { range, fetchImpl: options.fetchImpl } : { range }), list) : list.map(() => null)
        await yieldEventLoop()
      }
    } catch (error) {
      if (samples[0].length && samples[0].at(-1).hour >= 48 && (error.status === 404 || isRetryableUpstream(error))) break
      throw error
    }
    list.forEach((station, index) => {
      samples[index].push({
        hour,
        tempK: values['2t'][index],
        u: values['10u'][index],
        v: values['10v'][index],
        gust: values['10fg'] ? values['10fg'][index] : null,
        tp: values.tp[index],
        sf: values.sf[index],
        tcc: values.tcc ? values.tcc[index] : null,
      })
    })
    const count = samples[0].length
    if (count === 1 || count % 8 === 0) console.log(`ECMWF Open Data ${kind} ${cycle.ymd} ${cycle.hh}z ${count}/${hours.length} steps`)
    if (options.onPartial && ecmwfPublishDue(kind, count)) {
      try {
        options.onPartial(ecmwfPayload(kind, list, samples, cycle, { partial: true }))
      } catch (error) {
        console.warn(`ECMWF ${kind} partial publish failed: ${error.message}`)
      }
    }
  }
  const payload = ecmwfPayload(kind, list, samples, cycle, { partial: false })
  if (!samples[0].length || payload.valued < Math.ceil(list.length / 2)) {
    throw new Error(`ECMWF Open Data returned values for ${payload.valued} of ${list.length} stations`)
  }
  return payload
}

function ecmwfPayload(kind, list, samples, cycle, { partial }) {
  const byId = {}
  let usedSf = false
  let usedTemp = false
  let valued = 0
  list.forEach((station, index) => {
    const built = stepsFromEcmwf(kind, samples[index], cycle.runTime)
    if (built.usedSf) usedSf = true
    if (built.usedTemp) usedTemp = true
    byId[station.id] = built.steps
    if (built.steps.some((step) => step.tempF != null || step.snowIn != null || step.precipIn != null)) valued += 1
  })
  const stream = kind === 'aifs' ? 'aifs-single/0p25/oper' : 'ifs/0p25/oper'
  return {
    runTime: cycle.runTime,
    hoursReceived: samples[0]?.length || 0,
    stations: byId,
    valued,
    partial,
    sourceLabel: ECMWF_SOURCE_LABEL,
    snowNote: ecmwfSnowNote(usedSf, usedTemp),
    source: `ECMWF Open Data ${stream} GRIB2 from data.ecmwf.int, then AWS ecmwf-forecasts, then Google Cloud ecmwf-open-data`,
    ...cloudFields(
      byId,
      ECMWF_SOURCE_LABEL,
      kind === 'aifs' ? 'Cloud cover is ECMWF AIFS total cloud cover.' : 'Cloud cover is ECMWF IFS total cloud cover.',
    ),
  }
}

export function fetchEcmwfOpen(modelId, stations, options = {}) {
  return fetchEcmwfOpenNow(modelId, stations, options)
}

// Open-Meteo first. A 429, 5xx, or timeout from that attempt (the Open-Meteo
// client already skipped the second host on 429) is fetched from ECMWF.
export async function fetchWithEcmwfFallback({ fetchOpenMeteo, fetchEcmwf, force = false }) {
  if (!force) {
    try {
      return await fetchOpenMeteo()
    } catch (error) {
      if (!isRetryableUpstream(error)) throw error
    }
  }
  return fetchEcmwf()
}
