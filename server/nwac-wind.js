import { toDir, toMph } from './units.js'

// Station pages on nwac.us group a precip gauge with the ridge anemometer.
// Wind is often only on the higher station. Checked against the public page list
// on 2026-12-15. A station that is alone in its group has no donor.
export const NWAC_PAGE_GROUPS = [
  ['3', '2', '1'],
  ['12'],
  ['48'],
  ['34'],
  ['32', '33'],
  ['27', '54'],
  ['29', '28'],
  ['10'],
  ['14', '51'],
  ['4'],
  ['11'],
  ['7'],
  ['25', '26', '24'],
  ['6', '5'],
  ['41'],
  ['42', '43'],
  ['40'],
  ['20'],
  ['59'],
  ['35', '36'],
  ['47', '46'],
  ['22', '23', '21'],
  ['13'],
  ['50'],
  ['18', '17'],
  ['30', '31'],
  ['45'],
  ['44', '56'],
  ['19', '53'],
  ['9', '8'],
  ['57'],
  ['39', '37', '49'],
]

const SPEED_KEYS = ['wind_speed', 'wind_speed_average']
const GUST_KEYS = ['wind_gust', 'wind_speed_maximum']
const DIR_KEYS = ['wind_direction']

export function groupMates(stid) {
  const id = String(stid)
  const group = NWAC_PAGE_GROUPS.find((ids) => ids.includes(id))
  if (!group) return []
  return group.filter((mate) => mate !== id)
}

export function rankWindDonors(stid, stations) {
  const mates = new Set(groupMates(stid))
  return (stations || [])
    .filter((station) => mates.has(String(station.stid)))
    .sort((a, b) => (b.elevationFt || 0) - (a.elevationFt || 0))
}

// Highest sibling on the same NWAC page that sits strictly above this station.
export function rankUpperTempDonors(stid, elevationFt, stations) {
  if (elevationFt == null || elevationFt === '') return []
  const own = Number(elevationFt)
  if (!Number.isFinite(own)) return []
  const mates = new Set(groupMates(stid))
  return (stations || [])
    .filter((station) => mates.has(String(station.stid)) && Number(station.elevationFt) > own)
    .sort((a, b) => Number(b.elevationFt) - Number(a.elevationFt))
}

export function hasAirTemp(rows) {
  return (rows || []).some((row) => row?.tempF != null && Number.isFinite(row.tempF))
}

export function hasPrecip(rows) {
  return (rows || []).some((row) => row?.precipHourRaw != null && Number.isFinite(row.precipHourRaw))
}

// Copy the donor's air temperature onto matching timestamps. A gap stays null.
export function mergeUpperTemp(rows, donorRows) {
  const byTime = new Map()
  for (const row of donorRows || []) {
    if (row?.tempF != null && Number.isFinite(row.tempF)) byTime.set(row.t, row.tempF)
  }
  return (rows || []).map((row) => ({
    ...row,
    upperTempF: byTime.has(row.t) ? byTime.get(row.t) : null,
  }))
}

export async function selectUpperTemp(station, rows, stations, fetchRows) {
  if (!hasPrecip(rows)) return { rows, upperSnow: null }
  const donors = rankUpperTempDonors(station?.stid, station?.elevationFt, stations)
  for (const donor of donors) {
    let donorRows = []
    try {
      donorRows = await fetchRows(donor)
    } catch {
      continue
    }
    if (!hasAirTemp(donorRows)) continue
    return {
      rows: mergeUpperTemp(rows, donorRows),
      upperSnow: {
        name: donor.name,
        elevationFt: donor.elevationFt ?? null,
        stid: String(donor.stid),
      },
    }
  }
  return { rows, upperSnow: null }
}

export function asObservationColumns(obs) {
  if (Array.isArray(obs)) {
    const columns = {}
    for (const row of obs) {
      if (!row || typeof row !== 'object') continue
      for (const key of Object.keys(row)) {
        if (!columns[key]) columns[key] = []
      }
    }
    const keys = Object.keys(columns)
    for (const key of keys) columns[key] = obs.map((row) => (row && key in row ? row[key] : null))
    return columns
  }
  return obs && typeof obs === 'object' ? obs : {}
}

function pickColumn(columns, names) {
  for (const name of names) {
    if (Array.isArray(columns[name])) return { name, values: columns[name] }
  }
  return null
}

export function windColumns(obs) {
  const columns = asObservationColumns(obs)
  return {
    speed: pickColumn(columns, SPEED_KEYS),
    gust: pickColumn(columns, GUST_KEYS),
    dir: pickColumn(columns, DIR_KEYS),
  }
}

function acceptSpeed(value) {
  return value != null && value >= 0 && value <= 200 ? value : null
}

function acceptGust(value) {
  return value != null && value >= 0 && value <= 250 ? value : null
}

export function windSample(columns, units, index) {
  const speed = columns.speed ? toMph(columns.speed.values[index], units?.[columns.speed.name]) : null
  const gust = columns.gust ? toMph(columns.gust.values[index], units?.[columns.gust.name]) : null
  const dir = columns.dir ? toDir(columns.dir.values[index]) : null
  return {
    windMph: acceptSpeed(speed),
    gustMph: acceptGust(gust),
    windDir: dir,
  }
}

export function hasWind(rows) {
  return (rows || []).some((row) => row.windMph != null || row.gustMph != null)
}

export function mergeDonorWind(rows, donorRows) {
  const byTime = new Map((donorRows || []).map((row) => [row.t, row]))
  return (rows || []).map((row) => {
    if (row.windMph != null || row.gustMph != null) return row
    const donor = byTime.get(row.t)
    if (!donor || (donor.windMph == null && donor.gustMph == null)) return row
    return {
      ...row,
      windMph: donor.windMph ?? null,
      gustMph: donor.gustMph ?? null,
      windDir: row.windDir != null ? row.windDir : (donor.windDir ?? null),
    }
  })
}
