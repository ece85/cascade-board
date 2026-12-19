export const PACIFIC = 'America/Los_Angeles'
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

const pacificFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: PACIFIC,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

export function pacificParts(ms) {
  const parts = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 }
  for (const part of pacificFormat.formatToParts(new Date(ms))) {
    if (part.type in parts) parts[part.type] = Number(part.value)
  }
  if (parts.hour === 24) parts.hour = 0
  return parts
}

// Offset such that UTC instant + offset = Pacific wall clock read as UTC.
export function pacificOffsetMs(ms) {
  const parts = pacificParts(ms)
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  return wall - ms
}

// UTC instant of a Pacific wall-clock time. Iterates so a DST boundary uses
// the offset that applies at that instant.
export function pacificWallTime(year, month, day, hour, minute = 0) {
  let utc = Date.UTC(year, month - 1, day, hour, minute)
  for (let pass = 0; pass < 4; pass += 1) {
    const next = Date.UTC(year, month - 1, day, hour, minute) - pacificOffsetMs(utc)
    if (next === utc) return utc
    utc = next
  }
  return utc
}

function addPacificDays(year, month, day, days) {
  const noon = pacificWallTime(year, month, day, 12) + days * DAY_MS
  const parts = pacificParts(noon)
  return { year: parts.year, month: parts.month, day: parts.day }
}

function julianDay(year, month, day) {
  const a = Math.floor((14 - month) / 12)
  const y = year + 4800 - a
  const m = month + 12 * a - 3
  return (
    day +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045
  )
}

function julianToMs(jd) {
  return (jd - 2440587.5) * DAY_MS
}

// Sunrise and sunset at lat/lon for a civil date, from the sunrise equation.
// Degrees west are negative. -0.833° accounts for refraction and the solar radius.
export function sunriseSunset(lat, lon, year, month, day) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { sunrise: null, sunset: null, kind: 'unknown' }
  const rad = Math.PI / 180
  const n = julianDay(year, month, day) - 2451545.0 + 0.0008
  const jStar = n - lon / 360
  const meanDeg = (357.5291 + 0.98560028 * jStar) % 360
  const mean = meanDeg * rad
  const center = 1.9148 * Math.sin(mean) + 0.02 * Math.sin(2 * mean) + 0.0003 * Math.sin(3 * mean)
  const lambda = ((meanDeg + center + 180 + 102.9372) % 360) * rad
  const transit = 2451545.0 + jStar + 0.0053 * Math.sin(mean) - 0.0069 * Math.sin(2 * lambda)
  const sinDec = Math.sin(lambda) * Math.sin(23.4397 * rad)
  const latR = lat * rad
  const cosHour =
    (Math.sin(-0.833 * rad) - Math.sin(latR) * sinDec) / (Math.cos(latR) * Math.cos(Math.asin(sinDec)))
  if (cosHour >= 1) return { sunrise: null, sunset: null, kind: 'polar-night' }
  if (cosHour <= -1) return { sunrise: null, sunset: null, kind: 'polar-day' }
  const hourAngle = (Math.acos(cosHour) / rad)
  return {
    sunrise: julianToMs(transit - hourAngle / 360),
    sunset: julianToMs(transit + hourAngle / 360),
    kind: 'normal',
  }
}

export function overnightWindows(lat, lon, t0, t1) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !(t1 > t0)) return []
  const origin = pacificParts(t0 - DAY_MS)
  let cursor = { year: origin.year, month: origin.month, day: origin.day }
  const nights = []
  for (let guard = 0; guard < 40; guard += 1) {
    const today = sunriseSunset(lat, lon, cursor.year, cursor.month, cursor.day)
    const next = addPacificDays(cursor.year, cursor.month, cursor.day, 1)
    const tomorrow = sunriseSunset(lat, lon, next.year, next.month, next.day)
    if (
      today.sunset != null &&
      tomorrow.sunrise != null &&
      tomorrow.sunrise > t0 &&
      today.sunset < t1
    ) {
      nights.push({ sunset: today.sunset, sunrise: tomorrow.sunrise })
    }
    cursor = next
    if (pacificWallTime(next.year, next.month, next.day, 12) > t1 + DAY_MS) break
  }
  return nights
}

export function nightIntervals(lat, lon, t0, t1) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !(t1 > t0)) return []
  const origin = pacificParts(t0 - 2 * DAY_MS)
  let cursor = { year: origin.year, month: origin.month, day: origin.day }
  const bands = []
  for (let guard = 0; guard < 40; guard += 1) {
    const today = sunriseSunset(lat, lon, cursor.year, cursor.month, cursor.day)
    const next = addPacificDays(cursor.year, cursor.month, cursor.day, 1)
    const tomorrow = sunriseSunset(lat, lon, next.year, next.month, next.day)
    let start = today.sunset
    let end = tomorrow.sunrise
    if (today.kind === 'polar-night') {
      start = pacificWallTime(cursor.year, cursor.month, cursor.day, 12)
      end = pacificWallTime(next.year, next.month, next.day, 12)
    } else if (today.kind === 'polar-day') {
      start = null
      end = null
    }
    if (start != null && end != null && end > start) {
      const from = Math.max(start, t0)
      const to = Math.min(end, t1)
      if (to > from) bands.push({ t0: from, t1: to })
    }
    const nextNoon = pacificWallTime(next.year, next.month, next.day, 12)
    cursor = next
    if (nextNoon > t1 + DAY_MS) break
  }
  return bands
}

function tickLabel(mark, range) {
  const parts = pacificParts(mark.t)
  if (mark.hour !== 0 && mark.hour !== 12) {
    const hour = parts.hour % 12 || 12
    return `${hour}${parts.hour < 12 ? 'a' : 'p'}`
  }
  if (mark.hour === 12) return '12p'
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: PACIFIC, weekday: 'short' }).format(new Date(mark.t))
  if (range === '24h' || range === '3d' || mark.zoomed) return `${weekday} 12a`
  const month = new Intl.DateTimeFormat('en-US', { timeZone: PACIFIC, month: 'short' }).format(new Date(mark.t))
  return `${month} ${parts.day}`
}

function zoomStepHours(spanHours) {
  if (spanHours <= 18) return 3
  if (spanHours <= 36) return 6
  return 12
}

// Vertical gridlines every 12 hours on Pacific midnight and noon. Labels stay
// readable: short ranges label both, the 14-day button labels midnights only,
// and a stride drops labels that would land on top of each other.
export function timeAxisMarks(t0, t1, { range = '7d', plotWidth = 640 } = {}) {
  if (!(t1 > t0)) return []
  const first = pacificParts(t0 - DAY_MS)
  let cursor = { year: first.year, month: first.month, day: first.day }
  const spanHours = (t1 - t0) / HOUR_MS
  const stepHours = zoomStepHours(spanHours)
  const hours = stepHours === 12 ? [0, 12] : Array.from({ length: 24 / stepHours }, (_, index) => index * stepHours)
  const marks = []
  for (let guard = 0; guard < 80; guard += 1) {
    for (const hour of hours) {
      const t = pacificWallTime(cursor.year, cursor.month, cursor.day, hour)
      if (t >= t0 && t <= t1) marks.push({ t, hour, label: null, anchor: 'middle', thin: false, zoomed: stepHours < 12 })
    }
    const next = addPacificDays(cursor.year, cursor.month, cursor.day, 1)
    const nextMidnight = pacificWallTime(next.year, next.month, next.day, 0)
    cursor = next
    if (nextMidnight > t1 + HOUR_MS) break
  }
  const narrow = plotWidth < 420
  const minPx = narrow ? 56 : 52
  if (stepHours < 12) {
    const pxPerStep = plotWidth / Math.max(1, spanHours / stepHours)
    let stride = 1
    while (pxPerStep * stride < minPx && stride < 8) stride += 1
    marks.forEach((mark, index) => {
      if (index % stride !== 0 && mark.hour !== 0) return
      mark.label = tickLabel(mark, range)
      mark.thin = narrow
    })
    return marks
  }
  const pxPer12 = plotWidth / Math.max(1, spanHours / 12)
  // 7d and 14d axes are 14 and 28 days. A 3-day chart that is two-up is too
  // narrow for both midnight and noon text, so it keeps midnight labels.
  // Never stride a mixed set: that drops every midnight and leaves only "12p".
  const midnightOnly = range === '7d' || range === '14d' || spanHours > 8 * 24 || (narrow && spanHours > 60)
  const labelEvery = !midnightOnly && pxPer12 >= minPx ? 12 : 24
  const pxPerLabel = pxPer12 * (labelEvery / 12)
  let stride = 1
  while (pxPerLabel * stride < minPx && stride < 12) stride += 1
  const labeled = marks.filter((mark) => labelEvery === 12 || mark.hour === 0)
  labeled.forEach((mark, index) => {
    if (index % stride !== 0) return
    mark.label = tickLabel(mark, range)
    mark.thin = spanHours > 72 || narrow
  })
  return marks
}

export function pacificHourLabel(ms) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: PACIFIC,
    hour: 'numeric',
    minute: undefined,
  }).format(new Date(ms))
}

export function pacificDayLabel(ms) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: PACIFIC,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date(ms))
}

export function pacificWeekday(ms) {
  return new Intl.DateTimeFormat('en-US', { timeZone: PACIFIC, weekday: 'short' }).format(new Date(ms))
}
