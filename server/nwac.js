import { readJson, writeJson } from './cache.js'
import { precipHoursFromCumulative, buildSeries, chooseAirTemp, elevationFromVariable, isAirTempName } from './derive.js'
import { fetchJson, fetchText } from './http.js'
import { hasWind, mergeDonorWind, rankWindDonors, selectUpperTemp, windColumns, windSample, asObservationColumns } from './nwac-wind.js'
import { isArchivedName, isFiveMinuteName, num, stampUtc, toF, toInches } from './units.js'

export const TOKEN_TTL = 12 * 60 * 60 * 1000
export const LIST_TTL = 6 * 60 * 60 * 1000
const PAGES = ['https://nwac.us/', 'https://nwac.us/weather/stations/mt-hood-meadows']
const TOKEN_PATTERNS = [
  /token\\":\\"([a-f0-9]{32,64})\\"/,
  /token":"([a-f0-9]{32,64})"/,
  /[?&]token=([a-f0-9]{32,64})/,
]

let tokenCache = null
let listCache = { at: 0, stations: null, pending: null }

/**
 * The NWAC site embeds a public widget token in its page JSON for api.snowobs.com.
 * It is scraped at runtime so the app keeps working if NWAC rotates that token.
 */
export async function getToken({ force = false } = {}) {
  if (!force && tokenCache && Date.now() - tokenCache.at < TOKEN_TTL) return tokenCache.token
  if (!force) {
    const disk = readJson('nwac-token.json')
    if (disk?.token && Date.now() - disk.fetchedAt < TOKEN_TTL) {
      tokenCache = { token: disk.token, at: disk.fetchedAt }
      return disk.token
    }
  }
  let lastError = null
  for (const page of PAGES) {
    try {
      const html = await fetchText(page, { timeout: 8000 })
      for (const pattern of TOKEN_PATTERNS) {
        const match = html.match(pattern)
        if (!match) continue
        tokenCache = { token: match[1], at: Date.now() }
        writeJson('nwac-token.json', { token: match[1], fetchedAt: tokenCache.at, source: page })
        return match[1]
      }
    } catch (error) {
      lastError = error
    }
  }
  const disk = readJson('nwac-token.json')
  if (disk?.token) return disk.token
  throw lastError || new Error('Could not find the public NWAC widget token on nwac.us')
}

function metadataUrl(token) {
  const url = new URL('https://api.snowobs.com/wx/v1/station/metadata/')
  url.searchParams.set('source', 'nwac')
  url.searchParams.set('token', token)
  return url
}

function mapStation(row) {
  if (isFiveMinuteName(row.name)) return null
  const lat = num(row.latitude)
  const lon = num(row.longitude)
  if (lat == null || lon == null) return null
  return {
    id: `nwac:${row.stid}`,
    source: 'nwac',
    stid: String(row.stid),
    name: row.name,
    lat,
    lon,
    elevationFt: num(row.elevation),
    state: row.meta?.state || null,
    operator: row.meta?.weather_station_partner || null,
    archived: isArchivedName(row.name),
  }
}

async function fetchMetadata() {
  let token = await getToken()
  try {
    return await fetchJson(metadataUrl(token), { timeout: 12000, retries: 2 })
  } catch (error) {
    if (!/HTTP 401|HTTP 403/.test(String(error.message))) throw error
    token = await getToken({ force: true })
    return fetchJson(metadataUrl(token), { timeout: 12000, retries: 1 })
  }
}

export function getNwacStations() {
  if (listCache.stations && Date.now() - listCache.at < LIST_TTL) return Promise.resolve(listCache.stations)
  const disk = readJson('nwac-stations.json')
  if (disk?.stations && Date.now() - disk.fetchedAt < LIST_TTL) {
    listCache = { at: disk.fetchedAt, stations: disk.stations, pending: null }
    return Promise.resolve(disk.stations)
  }
  if (!listCache.pending) {
    listCache.pending = fetchMetadata()
      .then((payload) => {
        if (!Array.isArray(payload)) throw new Error('Unexpected NWAC station list')
        const stations = payload.map(mapStation).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name))
        const fetchedAt = Date.now()
        writeJson('nwac-stations.json', { fetchedAt, stations })
        listCache = { at: fetchedAt, stations, pending: null }
        return stations
      })
      .catch((error) => {
        listCache.pending = null
        if (disk?.stations) {
          listCache = { at: disk.fetchedAt, stations: disk.stations, pending: null }
          return disk.stations
        }
        throw error
      })
  }
  return listCache.pending
}

function arrayName(obs, names) {
  return names.find((name) => Array.isArray(obs[name])) || null
}

function stationBlock(payload, stid) {
  const blocks = Array.isArray(payload?.STATION) ? payload.STATION : []
  if (!blocks.length) return null
  return blocks.find((block) => String(block.stid) === String(stid)) || blocks[0]
}

export function parseNwacTimeseries(payload, station) {
  const block = stationBlock(payload, station.stid)
  if (!block) throw new Error(`No NWAC observations for ${station.name}`)
  const obs = asObservationColumns(block.observations || {})
  const units = payload.UNITS || {}
  const variables = Array.isArray(payload.VARIABLES) ? payload.VARIABLES : []
  const times = Array.isArray(obs.date_time) ? obs.date_time : []
  const hourKey = arrayName(obs, ['precip_accum_one_hour', 'precip_increment'])
  const cumKey = arrayName(obs, ['precip_accum', 'precip_accum_24h'])
  const at = (name, index) => (Array.isArray(obs[name]) ? obs[name][index] : null)
  const wind = windColumns(obs)
  const tempCandidates = Object.keys(obs)
    .filter((name) => isAirTempName(name) && Array.isArray(obs[name]))
    .map((name) => ({
      name,
      unit: units[name],
      values: obs[name],
      elevationFt: elevationFromVariable(
        variables.find((item) => item.variable === name),
        station.elevationFt,
      ),
    }))
  const chosenTemp = chooseAirTemp(tempCandidates, station.elevationFt)
  const rows = []
  for (let i = 0; i < times.length; i++) {
    const t = Date.parse(times[i])
    if (Number.isNaN(t)) continue
    const temp = chosenTemp ? toF(chosenTemp.values[i], chosenTemp.unit) : null
    const sample = windSample(wind, units, i)
    rows.push({
      t,
      tempF: temp != null && temp >= -90 && temp <= 140 ? temp : null,
      windMph: sample.windMph,
      gustMph: sample.gustMph,
      windDir: sample.windDir,
      depthRaw: toInches(at('snow_depth', i), units.snow_depth),
      boardRaw: toInches(at('snow_depth_24h', i), units.snow_depth_24h),
      precipHourRaw: hourKey ? toInches(at(hourKey, i), units[hourKey]) : null,
      sweIn: null,
    })
  }
  if (!hourKey && cumKey) {
    const hours = precipHoursFromCumulative(times.map((_, index) => toInches(at(cumKey, index), units[cumKey])))
    rows.forEach((row, index) => {
      row.precipHourRaw = hours[index]
    })
  }
  let tempNote = null
  if (tempCandidates.length > 1 && chosenTemp) {
    const where = chosenTemp.elevationFt != null ? `${Math.round(chosenTemp.elevationFt)} ft` : 'the station elevation'
    tempNote = `Snow from precip uses ${chosenTemp.name} (${where}), the air-temperature sensor nearest the precip gauge.`
  }
  return { rows, tempNote, hasPrecip: Boolean(hourKey || cumKey) }
}

async function fetchTimeseriesPayload(stid) {
  const end = Date.now() + 60 * 60 * 1000
  const start = Date.now() - 15 * 24 * 60 * 60 * 1000
  let token = await getToken()
  const url = new URL('https://api.snowobs.com/wx/v1/station/data/timeseries/')
  url.searchParams.set('source', 'nwac')
  url.searchParams.set('stid', String(stid))
  url.searchParams.set('start_date', stampUtc(start))
  url.searchParams.set('end_date', stampUtc(end))
  url.searchParams.set('token', token)
  try {
    return await fetchJson(url, { timeout: 12000, retries: 2 })
  } catch (error) {
    if (!/HTTP 401|HTTP 403/.test(String(error.message))) throw error
    token = await getToken({ force: true })
    url.searchParams.set('token', token)
    return fetchJson(url, { timeout: 12000, retries: 1 })
  }
}

export async function fetchNwacSeries(station) {
  const payload = await fetchTimeseriesPayload(station.stid)
  const parsed = parseNwacTimeseries(payload, station)
  let rows = parsed.rows
  let windNote = null
  if (!hasWind(rows)) {
    let donors = []
    try {
      donors = rankWindDonors(station.stid, await getNwacStations())
    } catch {
      donors = []
    }
    for (const donor of donors) {
      try {
        const donorPayload = await fetchTimeseriesPayload(donor.stid)
        const donorRows = parseNwacTimeseries(donorPayload, donor).rows
        if (!hasWind(donorRows)) continue
        rows = mergeDonorWind(rows, donorRows)
        const elev = donor.elevationFt != null ? ` (${Math.round(donor.elevationFt)} ft)` : ''
        windNote = `Wind speed and gust are from ${donor.name}${elev}. This station has no anemometer.`
        break
      } catch {
        /* The precip series still stands when the ridge anemometer cannot be read. */
      }
    }
  }
  let upperSnow = null
  if (parsed.hasPrecip) {
    let catalog = []
    try {
      catalog = await getNwacStations()
    } catch {
      catalog = []
    }
    const upper = await selectUpperTemp(station, rows, catalog, async (donor) => {
      const donorPayload = await fetchTimeseriesPayload(donor.stid)
      return parseNwacTimeseries(donorPayload, donor).rows
    })
    rows = upper.rows
    upperSnow = upper.upperSnow
  }
  // Blewett Pass (stid 48) depth is a known bad sensor that sits near 125–200 in.
  const built = buildSeries(rows, { forceBogusDepth: station.stid === '48', precipSnow: true })
  if (windNote) built.notes.unshift(windNote)
  if (upperSnow) {
    const elev = upperSnow.elevationFt != null ? ` (${Math.round(upperSnow.elevationFt)} ft)` : ''
    built.notes.push(`The dashed 10:1 snow line uses air temperature from ${upperSnow.name}${elev}.`)
  }
  if (parsed.tempNote) built.notes.push(parsed.tempNote)
  return { ...station, ...built, upperSnow, fetchedAt: Date.now() }
}
