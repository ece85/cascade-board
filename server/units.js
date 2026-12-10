export function num(value) {
  if (value == null || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

export function toF(value, unit) {
  const n = num(value)
  if (n == null) return null
  const u = String(unit || '').toLowerCase().replace(/°/g, '')
  if (u.includes('cels') || u === 'c' || u === 'degc') return (n * 9) / 5 + 32
  return n
}

export function toMph(value, unit) {
  const n = num(value)
  if (n == null) return null
  const u = String(unit || '').toLowerCase()
  if (u.includes('m/s') || u === 'mps' || u.includes('meter')) return n * 2.236936
  if (u.includes('km')) return n * 0.621371
  if (u.includes('knot')) return n * 1.15078
  return n
}

export function toInches(value, unit) {
  const n = num(value)
  if (n == null) return null
  const u = String(unit || '').toLowerCase()
  if (u.includes('mm')) return n / 25.4
  if (u.includes('cm')) return n / 2.54
  if (u === 'm' || u.includes('meter')) return n * 39.3700787
  return n
}

export function toDir(value) {
  const n = num(value)
  if (n == null || n < 0 || n > 360) return null
  return n
}

/** AWDB timestamps are station-local. dataTimeZone is hours relative to UTC. */
export function parseStationTime(dateStr, offsetHours) {
  if (!dateStr) return null
  const match = String(dateStr).match(/(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?/)
  if (!match) return null
  const asUtc = Date.parse(`${match[1]}T${match[2]}:${match[3] || '00'}Z`)
  if (Number.isNaN(asUtc)) return null
  const offset = Number(offsetHours)
  if (!Number.isFinite(offset)) return asUtc
  return asUtc - offset * 3600 * 1000
}

export function pacificDate(ms) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms))
}

export function stampUtc(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}`
}

export function isArchivedName(name) {
  return /st\.?\s*helens|retired/i.test(name || '')
}

export function isFiveMinuteName(name) {
  return /5[\s-]*minute/i.test(name || '')
}
