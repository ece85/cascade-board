import { fetchBuffer, fetchText } from './http.js'

// Public AWS Open Data copy of the same gfs.tCCz.pgrb2.0p25 files NOMADS
// serves. The .idx file is the byte index used for range requests.
export const S3_BASE = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com'

export const GFS_SURFACE_FIELDS = [
  { variable: 'TMP', level: '2 m above ground' },
  { variable: 'UGRD', level: '10 m above ground' },
  { variable: 'VGRD', level: '10 m above ground' },
  { variable: 'GUST', level: 'surface' },
  { variable: 'APCP', level: 'surface' },
  { variable: 'CSNOW', level: 'surface' },
  { variable: 'HGT', level: '0C isotherm' },
]

export function gfsFileName(cycle, hour) {
  const fff = String(hour).padStart(3, '0')
  return `gfs.${cycle.ymd}/${cycle.hh}/atmos/gfs.t${cycle.hh}z.pgrb2.0p25.f${fff}`
}

export function gfsObjectUrl(cycle, hour) {
  return `${S3_BASE}/${gfsFileName(cycle, hour)}`
}

export function parseGfsIdx(text) {
  const rows = []
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = line.match(/^(\d+):(\d+):d=\d+:([^:]+):([^:]+):/)
    if (!match) continue
    rows.push({
      message: Number(match[1]),
      offset: Number(match[2]),
      variable: match[3],
      level: match[4],
    })
  }
  return rows
}

export function gfsIdxRanges(rows, fields = GFS_SURFACE_FIELDS) {
  const wanted = new Set(fields.map((field) => `${field.variable}|${field.level}`))
  const ranges = []
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    if (!wanted.has(`${row.variable}|${row.level}`)) continue
    const next = rows[index + 1]
    ranges.push({ ...row, end: next ? next.offset : null })
  }
  return ranges
}

export function isGfsServerError(error) {
  const status = Number(error?.status)
  if (status >= 500 && status <= 599) return true
  return /HTTP 5\d\d/.test(String(error?.message || ''))
}

async function readRange(url, start, end) {
  return fetchBuffer(url, { timeout: 60000, headers: { Range: `bytes=${start}-${end}` } })
}

export async function fetchGfsMirrorHour(cycle, hour, fetchIndex = fetchText, fetchRange = readRange) {
  const objectUrl = gfsObjectUrl(cycle, hour)
  const idx = await fetchIndex(`${objectUrl}.idx`, { timeout: 20000 })
  const ranges = gfsIdxRanges(parseGfsIdx(idx)).filter((range) => range.end > range.offset)
  if (!ranges.length) throw new Error(`GFS index for f${String(hour).padStart(3, '0')} has none of the surface fields`)
  const parts = []
  for (const range of ranges) {
    const part = await fetchRange(objectUrl, range.offset, range.end - 1)
    if (!part || part.slice(0, 4).toString('ascii') !== 'GRIB') {
      throw new Error(`S3 range for ${range.variable} is not GRIB`)
    }
    parts.push(part)
  }
  return Buffer.concat(parts)
}

export async function gfsMirrorHasHour(cycle, hour) {
  const response = await fetch(`${gfsObjectUrl(cycle, hour)}.idx`, {
    method: 'HEAD',
    signal: AbortSignal.timeout(15000),
  })
  return response.ok
}
