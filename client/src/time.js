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

const TICK_STEPS = [1, 2, 4, 6, 12, 24, 48, 72]

function hourLabel(hour) {
  if (hour === 0) return '12a'
  if (hour === 12) return '12p'
  return `${hour % 12}${hour < 12 ? 'a' : 'p'}`
}

function dayLabel(ms) {
  const parts = pacificParts(ms)
  const month = new Intl.DateTimeFormat('en-US', { timeZone: PACIFIC, month: 'short' }).format(new Date(ms))
  return `${month} ${parts.day}`
}

function weekdayLabel(ms) {
  return new Intl.DateTimeFormat('en-US', { timeZone: PACIFIC, weekday: 'short' }).format(new Date(ms))
}

// Base cadence from the visible span. The 24-hour button draws 24 hours on
// each side of now, so a span up to 48 hours still uses 4-hour ticks.
export function tickStepHours(spanHours, plotWidth = 640) {
  let step = 72
  if (spanHours <= 10) step = 1
  else if (spanHours <= 18) step = 2
  else if (spanHours <= 48) step = 4
  else if (spanHours <= 84) step = 6
  else if (spanHours <= 8 * 24) step = 12
  else if (spanHours <= 16 * 24) step = 24
  else if (spanHours <= 24 * 24) step = 48
  // Labels thin out separately. Coarsen the ticks only when the marks
  // themselves would sit closer than a few pixels.
  let index = TICK_STEPS.indexOf(step)
  while (index < TICK_STEPS.length - 1 && plotWidth / Math.max(1, spanHours / TICK_STEPS[index]) < 8) {
    index += 1
  }
  return TICK_STEPS[index]
}

function pacificDayNumber(year, month, day) {
  return Math.round((pacificWallTime(year, month, day, 12) - pacificWallTime(2020, 1, 1, 12)) / DAY_MS)
}

function wallTick(year, month, day, hour) {
  const t = pacificWallTime(year, month, day, hour)
  const parts = pacificParts(t)
  if (parts.year !== year || parts.month !== month || parts.day !== day || parts.hour !== hour) return null
  return t
}

// Midnight and noon gridlines stay on the 12-hour Pacific clock, separate
// from the denser or coarser time ticks along the axis.
export function timeGridMarks(t0, t1) {
  if (!(t1 > t0)) return []
  const first = pacificParts(t0 - DAY_MS)
  let cursor = { year: first.year, month: first.month, day: first.day }
  const marks = []
  for (let guard = 0; guard < 80; guard += 1) {
    for (const hour of [0, 12]) {
      const t = wallTick(cursor.year, cursor.month, cursor.day, hour)
      if (t != null && t >= t0 && t <= t1) marks.push({ t, hour })
    }
    const next = addPacificDays(cursor.year, cursor.month, cursor.day, 1)
    cursor = next
    if (pacificWallTime(next.year, next.month, next.day, 0) > t1 + HOUR_MS) break
  }
  return marks
}

function tickLabel(mark, stepHours, firstOfDay) {
  if (stepHours >= 24) return dayLabel(mark.t)
  if (mark.hour === 0) return `${weekdayLabel(mark.t)} 12a`
  if (firstOfDay) return `${weekdayLabel(mark.t)} ${hourLabel(mark.hour)}`
  return hourLabel(mark.hour)
}

// Time ticks follow the visible span and the chart width. Labels skip a tick
// when the next label would collide, and the first tick of each day keeps the
// date so a panned window still names the day.
export function timeAxisMarks(t0, t1, { plotWidth = 640 } = {}) {
  if (!(t1 > t0)) return []
  const spanHours = (t1 - t0) / HOUR_MS
  const stepHours = tickStepHours(spanHours, plotWidth)
  const first = pacificParts(t0 - DAY_MS)
  let cursor = { year: first.year, month: first.month, day: first.day }
  const marks = []
  const dayStep = stepHours >= 24 ? stepHours / 24 : 1
  for (let guard = 0; guard < 400; guard += 1) {
    if (stepHours >= 24) {
      const dayNumber = pacificDayNumber(cursor.year, cursor.month, cursor.day)
      if (dayNumber % dayStep === 0) {
        const t = wallTick(cursor.year, cursor.month, cursor.day, 0)
        if (t != null && t >= t0 && t <= t1) marks.push({ t, hour: 0, label: null, thin: false, stepHours })
      }
    } else {
      for (let hour = 0; hour < 24; hour += stepHours) {
        const t = wallTick(cursor.year, cursor.month, cursor.day, hour)
        if (t != null && t >= t0 && t <= t1) marks.push({ t, hour, label: null, thin: false, stepHours })
      }
    }
    const next = addPacificDays(cursor.year, cursor.month, cursor.day, 1)
    cursor = next
    if (pacificWallTime(next.year, next.month, next.day, 0) > t1 + HOUR_MS) break
  }
  const narrow = plotWidth < 420
  const minPx = narrow ? 36 : 32
  let lastDay = null
  const labeled = []
  for (const mark of marks) {
    const parts = pacificParts(mark.t)
    const dayKey = `${parts.year}-${parts.month}-${parts.day}`
    const firstOfDay = dayKey !== lastDay
    lastDay = dayKey
    mark.x = ((mark.t - t0) / (t1 - t0)) * plotWidth
    mark.firstOfDay = firstOfDay
    mark.dayLabel = mark.hour === 0 || firstOfDay || stepHours >= 24
  }
  for (const mark of marks) {
    if (!mark.dayLabel) continue
    const crowded = labeled.some((other) => Math.abs(other.x - mark.x) < minPx)
    if (crowded) continue
    mark.label = tickLabel(mark, stepHours, mark.firstOfDay && mark.hour !== 0)
    mark.thin = narrow || spanHours > 72
    labeled.push(mark)
  }
  for (const mark of marks) {
    if (mark.label) continue
    const crowded = labeled.some((other) => Math.abs(other.x - mark.x) < minPx)
    if (crowded) continue
    mark.label = tickLabel(mark, stepHours, false)
    mark.thin = narrow || spanHours > 72
    labeled.push(mark)
  }
  marks.stepHours = stepHours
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
