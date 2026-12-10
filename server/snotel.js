import { readJson, writeJson } from './cache.js'
import { buildSeries, precipHoursFromCumulative } from './derive.js'
import { fetchJson } from './http.js'
import { num, pacificDate, parseStationTime, toDir, toF, toInches, toMph } from './units.js'

export const LIST_TTL = 6 * 60 * 60 * 1000
const LIST_URL = 'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/stations?stationTriplets=*:WA:SNTL,*:OR:SNTL&activeOnly=true'

let listCache = { at: 0, stations: null, pending: null }
let loggedUnits = false

function mapStation(row) {
  const lat = num(row.latitude)
  const lon = num(row.longitude)
  if (lat == null || lon == null || !row.stationTriplet) return null
  if (row.networkCode && row.networkCode !== 'SNTL') return null
  return {
    id: `snotel:${row.stationTriplet}`,
    source: 'snotel',
    stid: String(row.stationId || ''),
    triplet: row.stationTriplet,
    name: row.name,
    lat,
    lon,
    elevationFt: num(row.elevation),
    state: row.stateCode || null,
    operator: row.operator || 'NRCS',
    county: row.countyName || null,
    tzOffset: num(row.dataTimeZone) ?? -8,
    archived: false,
  }
}

export function getSnotelStations() {
  if (listCache.stations && Date.now() - listCache.at < LIST_TTL) return Promise.resolve(listCache.stations)
  const disk = readJson('snotel-stations.json')
  if (disk?.stations && Date.now() - disk.fetchedAt < LIST_TTL) {
    listCache = { at: disk.fetchedAt, stations: disk.stations, pending: null }
    return Promise.resolve(disk.stations)
  }
  if (!listCache.pending) {
    listCache.pending = fetchJson(LIST_URL, { timeout: 120000, retries: 3 })
      .then((payload) => {
        if (!Array.isArray(payload)) throw new Error('Unexpected SNOTEL station list')
        const stations = payload.map(mapStation).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name))
        const fetchedAt = Date.now()
        writeJson('snotel-stations.json', { fetchedAt, stations })
        listCache = { at: fetchedAt, stations, pending: null }
        console.log(`SNOTEL catalog: ${stations.length} active WA/OR stations`)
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

export async function fetchSnotelSeries(station) {
  const url = new URL('https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data')
  url.searchParams.set('stationTriplets', station.triplet)
  url.searchParams.set('elements', 'WTEQ,SNWD,PREC,TOBS,WSPDV,WSPDX,WDIRV')
  url.searchParams.set('duration', 'HOURLY')
  url.searchParams.set('beginDate', pacificDate(Date.now() - 15 * 24 * 60 * 60 * 1000))
  url.searchParams.set('endDate', pacificDate(Date.now() + 24 * 60 * 60 * 1000))
  const payload = await fetchJson(url, { timeout: 70000, retries: 3 })
  const stationRow = Array.isArray(payload)
    ? payload.find((item) => item.stationTriplet === station.triplet) || payload[0]
    : null
  if (!stationRow?.data) throw new Error(`No SNOTEL observations for ${station.name}`)

  const byTime = new Map()
  const units = {}
  const ensure = (t) => {
    let row = byTime.get(t)
    if (!row) {
      row = {
        t,
        tempF: null,
        windMph: null,
        gustMph: null,
        windDir: null,
        depthRaw: null,
        boardRaw: null,
        precipHourRaw: null,
        sweIn: null,
      }
      byTime.set(t, row)
    }
    return row
  }

  for (const block of stationRow.data) {
    const code = block.stationElement?.elementCode
    const unit = block.stationElement?.storedUnitCode || ''
    if (code) units[code] = unit
    for (const sample of block.values || []) {
      if (sample?.value == null) continue
      const t = parseStationTime(sample.date, station.tzOffset)
      if (t == null) continue
      const row = ensure(t)
      if (code === 'TOBS') {
        const temp = toF(sample.value, unit)
        row.tempF = temp != null && temp >= -90 && temp <= 140 ? temp : null
      } else if (code === 'WSPDV') {
        const wind = toMph(sample.value, unit)
        row.windMph = wind != null && wind >= 0 && wind <= 200 ? wind : null
      } else if (code === 'WSPDX') {
        const gust = toMph(sample.value, unit)
        row.gustMph = gust != null && gust >= 0 && gust <= 250 ? gust : null
      } else if (code === 'WDIRV') {
        row.windDir = toDir(sample.value)
      } else if (code === 'SNWD') {
        row.depthRaw = toInches(sample.value, unit)
      } else if (code === 'WTEQ') {
        const swe = toInches(sample.value, unit)
        row.sweIn = swe != null && swe >= 0 && swe <= 400 ? swe : null
      } else if (code === 'PREC') {
        row.precipCum = toInches(sample.value, unit)
      }
    }
  }

  if (!loggedUnits) {
    loggedUnits = true
    console.log('SNOTEL element units', units)
  }

  const rows = [...byTime.values()].sort((a, b) => a.t - b.t)
  const hours = precipHoursFromCumulative(rows.map((row) => row.precipCum))
  rows.forEach((row, index) => {
    row.precipHourRaw = hours[index]
  })
  const built = buildSeries(rows)
  return { ...station, ...built, fetchedAt: Date.now() }
}
