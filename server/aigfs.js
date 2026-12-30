import { cloudFields, mergeCloudCover } from './cloud.js'
import { hasForecastData, isRetryableUpstream } from './forecast-keep.js'
import { decodeGrib as decodeGribReal, gridIndex } from './grib2.js'
import { fetchBuffer, fetchText } from './http.js'
import { fetchOpenMeteo as fetchOpenMeteoReal } from './openmeteo.js'

// Google DeepMind WeatherNext 2 (and WeatherNext Graph) is not usable here.
// The gridded forecast is an approved Google Cloud / Earth Engine / BigQuery
// feed. The public dm_graphcast bucket is weights and samples, not an
// operational forecast. Open-Meteo serves google_weathernext2_ensemble, but
// that host is the same per-IP limit that already returns 429, and it has no
// independent GRIB mirror, so it cannot be the primary source.
//
// NOAA's GraphCastGFS / EAGLE SOLO files stopped being published (the
// graphcastgfs NOMADS tree returns 403, and noaa-nws-graphcastgfs-pds has no
// current graphcast.YYYYMMDD objects). The operational successor on that
// same bucket is AIGFS v1.1: GraphCast fine-tuned on GDAS, global 0.25°,
// 6-hourly out to 16 days. This ingest reads through 14 days (336 hours).
// Surface files are aigfs.tCCz.sfc.fFFF.grib2.

export const AIGFS_MODEL_ID = 'graphcast025'
export const AIGFS_OPEN_METEO_MODEL = 'ncep_aigfs025'
export const AIGFS_HORIZON_HOURS = 336
export const AIGFS_PARTIAL_HOURS = [24, 72, 240]
export const AIGFS_FIELD_NOTE = 'no gusts or freezing level'
export const AIGFS_SNOW_NOTE =
  'Snow is 10:1 from precipitation while 2 m temperature is at or below freezing. AIGFS does not publish categorical snow, gusts, or a freezing level, so gust and freezing-level series stay empty.'
export const AIGFS_OPEN_METEO_NOTE =
  'Snow is the Open-Meteo ncep_aigfs025 snowfall field, in inches. This is used only after NOAA NOMADS and the AWS Open Data bucket both fail. Gusts and freezing level are not in this feed, so those series stay empty.'

export const AIGFS_HOSTS = [
  {
    id: 'nomads',
    label: 'NOAA NOMADS',
    url: 'https://nomads.ncep.noaa.gov/pub/data/nccf/com/aigfs/prod',
  },
  {
    id: 'aws',
    label: 'AWS Open Data',
    url: 'https://noaa-nws-graphcastgfs-pds.s3.amazonaws.com',
  },
]

const OPEN_METEO_RETRY_MS = 6 * 60 * 60 * 1000

export function aigfsLeadHours() {
  const hours = []
  for (let hour = 6; hour <= AIGFS_HORIZON_HOURS; hour += 6) hours.push(hour)
  return hours
}

export function aigfsCycleCandidates(now = Date.now()) {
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

export function aigfsFileUrl(cycle, hour, base) {
  const fff = String(hour).padStart(3, '0')
  return `${base}/aigfs.${cycle.ymd}/${cycle.hh}/model/atmos/grib2/aigfs.t${cycle.hh}z.sfc.f${fff}.grib2`
}

export function parseAigfsIdx(text) {
  const rows = []
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = line.match(/^(\d+):(\d+):d=\d+:([^:]+):([^:]+):(.*)$/)
    if (!match) continue
    rows.push({
      message: Number(match[1]),
      offset: Number(match[2]),
      variable: match[3],
      level: match[4],
      forecast: match[5].trim().replace(/:$/, ''),
    })
  }
  return rows
}

function stepStartHour(forecast) {
  const match = String(forecast || '').match(/(\d+)-(\d+) hour acc/)
  return match ? Number(match[1]) : -1
}

// One message each for 10 m wind, 2 m temperature, and the per-step
// precipitation. The file also carries 100 m wind and a second APCP that
// accumulates from hour 0 of the run; those are not the plot fields.
export function aigfsFieldRanges(rows) {
  const listed = rows.map((row, index) => ({
    ...row,
    end: index + 1 < rows.length ? rows[index + 1].offset : null,
  }))
  const usable = (row) => row.end == null || row.end > row.offset
  const first = (predicate) => listed.find((row) => predicate(row) && usable(row)) || null
  const apcp = listed
    .filter((row) => row.variable === 'APCP' && row.level === 'surface' && stepStartHour(row.forecast) >= 0 && usable(row))
    .sort((a, b) => stepStartHour(b.forecast) - stepStartHour(a.forecast))[0]
  return [
    first((row) => row.variable === 'UGRD' && row.level === '10 m above ground'),
    first((row) => row.variable === 'VGRD' && row.level === '10 m above ground'),
    first((row) => row.variable === 'TMP' && row.level === '2 m above ground'),
    apcp || null,
  ].filter(Boolean)
}

// Each surface file's APCP is the precipitation over that 6-hour step, not
// a running total. stepsFromSamples differences a running total, so the step
// amounts are added up first.
export function aigfsSamplesToCumulative(samples) {
  const ordered = [...(samples || [])].filter((sample) => sample.hour > 0).sort((a, b) => a.hour - b.hour)
  let cum = 0
  return ordered.map((sample) => {
    if (sample.precipCumMm == null) return { ...sample }
    cum += sample.precipCumMm
    return { ...sample, precipCumMm: cum }
  })
}

function isMissing(error) {
  return Number(error?.status) === 404 || /HTTP 404/.test(String(error?.message || ''))
}

function tryNextHost(error) {
  if (isMissing(error) || isRetryableUpstream(error)) return true
  if (Number(error?.status) === 403 || /HTTP 403/.test(String(error?.message || ''))) return true
  return true
}

async function defaultFetchRange(url, start, end) {
  const header = end === '' || end == null ? `bytes=${start}-` : `bytes=${start}-${end}`
  return fetchBuffer(url, { timeout: 25000, headers: { Range: header } })
}

async function readHost(host, cycle, hour, fetchIndex, fetchRange) {
  const url = aigfsFileUrl(cycle, hour, host.url)
  const idx = await fetchIndex(`${url}.idx`)
  const ranges = aigfsFieldRanges(parseAigfsIdx(idx))
  if (!ranges.some((range) => range.variable === 'TMP') || !ranges.some((range) => range.variable === 'APCP')) {
    throw new Error(`AIGFS f${String(hour).padStart(3, '0')} index is missing temperature or precipitation`)
  }
  const parts = []
  for (const range of ranges) {
    const end = range.end == null ? '' : range.end - 1
    const part = await fetchRange(url, range.offset, end)
    if (!part || part.slice(0, 4).toString('ascii') !== 'GRIB') {
      throw new Error(`AIGFS range for ${range.variable} is not GRIB`)
    }
    parts.push(part)
  }
  return Buffer.concat(parts)
}

async function findCompleteCycle(now, fetchIndex) {
  for (const cycle of aigfsCycleCandidates(now)) {
    for (let hostIndex = 0; hostIndex < AIGFS_HOSTS.length; hostIndex += 1) {
      const host = AIGFS_HOSTS[hostIndex]
      try {
        await fetchIndex(`${aigfsFileUrl(cycle, AIGFS_HORIZON_HOURS, host.url)}.idx`)
        return { ...cycle, hostIndex }
      } catch (error) {
        if (!tryNextHost(error)) throw error
      }
    }
  }
  return null
}

function freshOpenMeteo(previous, now) {
  if (!hasForecastData(previous) || previous.sourceLabel !== 'Open-Meteo') return false
  const fetchedAt = Number(previous.fetchedAt) || 0
  return now - fetchedAt < OPEN_METEO_RETRY_MS
}

async function downloadCycle(cycle, stations, { fetchIndex, fetchRange, decode, leadHours, minHours, sampleHour, stepsFromSamples, onPartial }) {
  const state = { hostIndex: cycle.hostIndex, sourceLabel: AIGFS_HOSTS[cycle.hostIndex].label }
  const samples = new Map(stations.map((station) => [station.id, []]))
  let grid = null
  const placed = []
  let received = 0
  let failed = 0

  const missed = []
  const takeHour = async (hour) => {
    let buffer = null
    let last = null
    for (let hostIndex = state.hostIndex; hostIndex < AIGFS_HOSTS.length; hostIndex += 1) {
      const host = AIGFS_HOSTS[hostIndex]
      try {
        buffer = await readHost(host, cycle, hour, fetchIndex, fetchRange)
        if (hostIndex !== state.hostIndex) {
          console.warn(`AIGFS switched to ${host.label}`)
          state.hostIndex = hostIndex
          state.sourceLabel = host.label
        }
        last = null
        break
      } catch (error) {
        last = error
        if (!tryNextHost(error)) break
      }
    }
    if (!buffer) {
      if (last) console.warn(`AIGFS f${String(hour).padStart(3, '0')} ${last.message}`)
      return false
    }
    let messages
    try {
      messages = decode(buffer)
    } catch (error) {
      console.warn(`AIGFS f${String(hour).padStart(3, '0')} decode ${error.message}`)
      return false
    }
    if (!messages?.length) return false
    if (!grid) {
      grid = messages[0].grid
      for (const station of stations) placed.push({ id: station.id, index: gridIndex(grid, station.lat, station.lon) })
    } else if (messages[0].grid?.ni !== grid.ni || messages[0].grid?.nj !== grid.nj) {
      return false
    }
    for (const station of placed) {
      if (station.index < 0) continue
      const sample = sampleHour(messages, station.index)
      sample.hour = hour
      samples.get(station.id).push(sample)
    }
    received += 1
    if (received % 8 === 0) {
      console.log(`AIGFS ${cycle.ymd} ${cycle.hh}Z ${received}/${leadHours.length} hours via ${state.sourceLabel}`)
    }
    publishPartial(hour)
    return true
  }

  const published = new Set()
  const publishPartial = (hour) => {
    const mark = AIGFS_PARTIAL_HOURS.find((item) => hour >= item && !published.has(item))
    if (!mark || received < 4 || typeof onPartial !== 'function') return
    published.add(mark)
    const byId = {}
    for (const station of stations) {
      byId[station.id] = stepsFromSamples(aigfsSamplesToCumulative(samples.get(station.id)), cycle.runTime)
    }
    try {
      onPartial({
        unchanged: false,
        partial: true,
        sourceLabel: state.sourceLabel,
        source: `${state.sourceLabel} aigfs.tCCz.sfc.fFFF.grib2`,
        snowNote: AIGFS_SNOW_NOTE,
        snowRatio: 10,
        fieldNote: AIGFS_FIELD_NOTE,
        runTime: cycle.runTime,
        hoursReceived: received,
        stations: byId,
      })
      console.log(`AIGFS ${cycle.ymd} ${cycle.hh}Z partial through ${mark}h, ${received}/${leadHours.length} hours`)
    } catch (error) {
      console.warn(`AIGFS partial publish failed: ${error.message}`)
    }
  }

  for (const hour of leadHours) {
    if (!(await takeHour(hour))) missed.push(hour)
    await new Promise((resolve) => setImmediate(resolve))
  }
  // AWS often lags the newest NOMADS cycle, so a miss is retried once on the
  // host that is already serving the run before the hour is dropped.
  for (const hour of missed) {
    if (!(await takeHour(hour))) failed += 1
    await new Promise((resolve) => setImmediate(resolve))
  }

  if (received < minHours) {
    throw new Error(`AIGFS run ${cycle.ymd} ${cycle.hh}Z returned only ${received} hours`)
  }
  const byId = {}
  for (const station of stations) {
    byId[station.id] = stepsFromSamples(aigfsSamplesToCumulative(samples.get(station.id)), cycle.runTime)
  }
  console.log(
    `AIGFS ${cycle.ymd} ${cycle.hh}Z ready. ${received}/${leadHours.length} hours, ${failed} missed, ${stations.length} stations, ${state.sourceLabel}`,
  )
  return {
    unchanged: false,
    sourceLabel: state.sourceLabel,
    source: `${state.sourceLabel} aigfs.tCCz.sfc.fFFF.grib2`,
    snowNote: AIGFS_SNOW_NOTE,
    snowRatio: 10,
    fieldNote: AIGFS_FIELD_NOTE,
    runTime: cycle.runTime,
    hoursReceived: received,
    partial: false,
    stations: byId,
  }
}

export async function ingestAigfsRun(stations, options = {}) {
  const fetchIndex = options.fetchIndex || ((url) => fetchText(url, { timeout: 15000 }))
  const fetchRange = options.fetchRange || defaultFetchRange
  const decode = options.decodeGrib || decodeGribReal
  const fetchFallback = options.fetchOpenMeteo || fetchOpenMeteoReal
  const leadHours = options.leadHours || aigfsLeadHours()
  const minHours = options.minHours ?? Math.min(8, leadHours.length)
  const now = options.now || Date.now()
  const previous = options.previous || null
  const tools = options.sampleHour
    ? { sampleHour: options.sampleHour, stepsFromSamples: options.stepsFromSamples }
    : await import('./forecast.js')

  const cycle = await findCompleteCycle(now, fetchIndex)
  const gribLabels = new Set(AIGFS_HOSTS.map((host) => host.label))
  if (
    cycle &&
    previous?.runTime === cycle.runTime &&
    gribLabels.has(previous.sourceLabel) &&
    hasForecastData(previous) &&
    !previous.partial
  ) {
    return { unchanged: true }
  }

  if (cycle) {
    try {
      const record = await downloadCycle(cycle, stations, {
        fetchIndex,
        fetchRange,
        decode,
        leadHours,
        minHours,
        sampleHour: tools.sampleHour,
        stepsFromSamples: tools.stepsFromSamples,
        onPartial: options.onPartial,
      })
      return await attachAigfsCloud(record, stations, fetchFallback)
    } catch (error) {
      console.warn(`AIGFS GRIB failed (${error.message}); trying Open-Meteo ${AIGFS_OPEN_METEO_MODEL}`)
      if (freshOpenMeteo(previous, now)) return { unchanged: true }
    }
  } else if (freshOpenMeteo(previous, now)) {
    return { unchanged: true }
  }

  const fetched = await fetchFallback(AIGFS_OPEN_METEO_MODEL, stations)
  return {
    unchanged: false,
    sourceLabel: 'Open-Meteo',
    source: `Open-Meteo ${AIGFS_OPEN_METEO_MODEL} after NOAA NOMADS and AWS Open Data failed`,
    snowNote: AIGFS_OPEN_METEO_NOTE,
    snowRatio: null,
    fieldNote: AIGFS_FIELD_NOTE,
    runTime: fetched.runTime,
    hoursReceived: fetched.hoursReceived,
    stations: fetched.stations,
    ...cloudFields(
      fetched.stations,
      'Open-Meteo ncep_aigfs025',
      'Cloud cover is Open-Meteo ncep_aigfs025 total cloud cover.',
    ),
  }
}

// AIGFS surface GRIB has no total cloud cover. After a successful snow
// ingest, cloud cover is read from Open-Meteo ncep_aigfs025 and matched by
// time. A failed cloud fetch leaves the snow forecast in place and marks
// cloud cover unavailable. A 429 is not retried on the other Open-Meteo host.
async function attachAigfsCloud(record, stations, fetchFallback) {
  try {
    const clouds = await fetchFallback(AIGFS_OPEN_METEO_MODEL, stations)
    const byId = {}
    for (const station of stations) {
      byId[station.id] = mergeCloudCover(record.stations?.[station.id], clouds.stations?.[station.id])
    }
    return {
      ...record,
      stations: byId,
      ...cloudFields(
        byId,
        'Open-Meteo ncep_aigfs025',
        'Cloud cover is Open-Meteo ncep_aigfs025 because the AIGFS surface GRIB has no total cloud cover.',
      ),
    }
  } catch (error) {
    console.warn(`AIGFS cloud cover unavailable (${error.message})`)
    return {
      ...record,
      cloudSource: null,
      cloudNote: 'Cloud cover unavailable',
    }
  }
}
