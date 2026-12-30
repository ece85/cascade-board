import { isRetryableUpstream } from './forecast-keep.js'
import { fetchBuffer, fetchText } from './http.js'

// Public copies of the same gfs.tCCz.pgrb2.0p25 files NOMADS serves.
// The .idx file is the byte index used for range requests. AWS is tried
// first; Google Cloud Public Datasets hosts the same layout.
export const S3_BASE = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com'
export const GCS_BASE = 'https://storage.googleapis.com/global-forecast-system'
export const MIRROR_BASES = [S3_BASE, GCS_BASE]

export const GFS_SURFACE_FIELDS = [
  { variable: 'TMP', level: '2 m above ground' },
  { variable: 'UGRD', level: '10 m above ground' },
  { variable: 'VGRD', level: '10 m above ground' },
  { variable: 'GUST', level: 'surface' },
  { variable: 'APCP', level: 'surface' },
  { variable: 'CSNOW', level: 'surface' },
  { variable: 'HGT', level: '0C isotherm' },
  { variable: 'TCDC', level: 'entire atmosphere' },
]

export function gfsFileName(cycle, hour) {
  const fff = String(hour).padStart(3, '0')
  return `gfs.${cycle.ymd}/${cycle.hh}/atmos/gfs.t${cycle.hh}z.pgrb2.0p25.f${fff}`
}

export function gfsObjectUrl(cycle, hour, base = S3_BASE) {
  return `${base}/${gfsFileName(cycle, hour)}`
}

export function parseGfsIdx(text) {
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

export function gfsIdxRanges(rows, fields = GFS_SURFACE_FIELDS) {
  const wanted = new Set(fields.map((field) => `${field.variable}|${field.level}`))
  const ranges = []
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    if (!wanted.has(`${row.variable}|${row.level}`)) continue
    // GFS publishes both an instantaneous total cloud cover and a period
    // average. The plot uses the instantaneous field.
    if (row.variable === 'TCDC' && /\bave\b/i.test(row.forecast || '')) continue
    const next = rows[index + 1]
    ranges.push({ ...row, end: next ? next.offset : null })
  }
  return ranges
}

export function isGfsServerError(error) {
  return isRetryableUpstream(error)
}

function isMissing(error) {
  if (Number(error?.status) === 404) return true
  return /HTTP 404/.test(String(error?.message || ''))
}

async function readRange(url, start, end) {
  return fetchBuffer(url, { timeout: 20000, headers: { Range: `bytes=${start}-${end}` } })
}

async function fetchFromBase(base, cycle, hour, fetchIndex, fetchRange) {
  const objectUrl = gfsObjectUrl(cycle, hour, base)
  const idx = await fetchIndex(`${objectUrl}.idx`, { timeout: 12000 })
  const ranges = gfsIdxRanges(parseGfsIdx(idx)).filter((range) => range.end > range.offset)
  if (!ranges.length) throw new Error(`GFS index for f${String(hour).padStart(3, '0')} has none of the surface fields`)
  const parts = []
  for (const range of ranges) {
    const part = await fetchRange(objectUrl, range.offset, range.end - 1)
    if (!part || part.slice(0, 4).toString('ascii') !== 'GRIB') {
      throw new Error(`GRIB range for ${range.variable} from ${base} is not GRIB`)
    }
    parts.push(part)
  }
  return Buffer.concat(parts)
}

export function gfsMirrorLabel(base) {
  return String(base).includes('storage.googleapis.com') ? 'Google Cloud' : 'AWS Open Data'
}

export async function fetchGfsMirrorHour(cycle, hour, fetchIndex = fetchText, fetchRange = readRange) {
  let last = null
  for (const base of MIRROR_BASES) {
    try {
      const buffer = await fetchFromBase(base, cycle, hour, fetchIndex, fetchRange)
      return { buffer, sourceLabel: gfsMirrorLabel(base) }
    } catch (error) {
      // A corrupt or empty hour is as unusable as a 5xx. Try the other mirror.
      last = error
    }
  }
  if (last && isMissing(last)) return null
  throw last || new Error('GFS mirror failed')
}

export async function gfsMirrorHasHour(cycle, hour) {
  for (const base of MIRROR_BASES) {
    try {
      const response = await fetch(`${gfsObjectUrl(cycle, hour, base)}.idx`, {
        method: 'HEAD',
        signal: AbortSignal.timeout(8000),
      })
      if (response.ok) return true
    } catch {
      /* the other mirror may still have this hour */
    }
  }
  return false
}
