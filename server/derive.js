import { toF, toInches } from './units.js'

const HOUR = 3600 * 1000
export const FREEZING_F = 32
export const PRECIP_SNOW_RATIO = 10

export function round(value, digits = 2) {
  if (value == null || !Number.isFinite(value)) return null
  const factor = 10 ** digits
  return Math.round((value + Number.EPSILON) * factor) / factor
}

function finite(value) {
  // Number(null) is 0, which would turn a missing snow board into a real zero reading.
  if (value == null || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

/** Drop a one-hour spike that disagrees with both nearby readings. */
export function despike(values, maxDelta) {
  const out = values.slice()
  for (let i = 0; i < values.length; i++) {
    const value = values[i]
    if (value == null) continue
    let prev = null
    let next = null
    for (let j = i - 1; j >= 0 && i - j <= 2; j--) {
      if (values[j] != null) {
        prev = values[j]
        break
      }
    }
    for (let j = i + 1; j < values.length && j - i <= 2; j++) {
      if (values[j] != null) {
        next = values[j]
        break
      }
    }
    if (prev == null || next == null) continue
    if (
      Math.abs(value - prev) > maxDelta &&
      Math.abs(value - next) > maxDelta &&
      Math.abs(prev - next) <= maxDelta
    ) {
      out[i] = null
    }
  }
  return out
}

function clipDepth(value) {
  const n = finite(value)
  if (n == null || n < -2) return null
  if (n < 0) return 0
  return n
}

/**
 * Snow-depth cleanup.
 * Blewett Pass sits around 125–200 in while also reporting bare-ground values; that whole sensor is rejected.
 * Hood Meadows Base occasionally reports a 288 in sentinel for a few hours; those points are dropped, the rest kept.
 */
export function cleanDepth(raw, { forceBogus = false } = {}) {
  const vals = raw.map(clipDepth)
  if (forceBogus) return { values: vals.map(() => null), bogus: true }
  const nums = vals.filter((value) => value != null)
  if (nums.length < 6) return { values: despike(vals, 8), bogus: false }

  const sorted = nums.slice().sort((a, b) => a - b)
  const min = sorted[0]
  const max = sorted[sorted.length - 1]
  const median = sorted[Math.floor(sorted.length / 2)]
  const rawHi = nums.filter((value) => value >= 120).length
  const rawLo = nums.filter((value) => value <= 20).length
  let hiJumps = 0
  for (let i = 1; i < vals.length; i++) {
    const left = vals[i - 1]
    const right = vals[i]
    if (left == null || right == null) continue
    if (left >= 100 && right >= 100 && Math.abs(left - right) > 20) hiJumps++
  }
  const hiShare = rawHi / nums.length
  const bogus =
    (hiShare > 0.45 && rawLo >= 3 && max - min > 100) ||
    (hiShare > 0.5 && hiJumps >= 2) ||
    (median >= 100 && hiJumps >= 2 && rawLo >= 3)
  if (bogus) return { values: vals.map(() => null), bogus: true }

  const near = nums.filter((value) => Math.abs(value - median) <= 12).length / nums.length
  const working =
    near >= 0.55 ? vals.map((value) => (value == null || Math.abs(value - median) <= 18 ? value : null)) : vals
  return { values: despike(working, 8), bogus: false }
}

/** A 24-hour snow board full of negatives (Hood Meadows Base reads about -100 in) is unusable. */
export function cleanBoard(raw) {
  const finiteCount = raw.filter((value) => finite(value) != null).length
  const negatives = raw.filter((value) => {
    const n = finite(value)
    return n != null && n < 0
  }).length
  if (finiteCount === 0 || negatives / finiteCount > 0.25) {
    return { values: raw.map(() => null), usable: false }
  }
  const vals = raw.map((value) => {
    const n = finite(value)
    if (n == null || n < 0 || n > 72) return null
    return n
  })
  return { values: despike(vals, 12), usable: true }
}

export function deriveNewSnow(times, depth, board, boardUsable) {
  const out = times.map(() => ({ value: null, estimated: false }))
  for (let i = 1; i < times.length; i++) {
    const dt = times[i] - times[i - 1]
    if (!(dt > 0 && dt <= 3 * HOUR)) continue
    const previousBoard = board[i - 1]
    const nextBoard = board[i]
    if (boardUsable && previousBoard != null && nextBoard != null) {
      const delta = nextBoard - previousBoard
      if (delta >= -0.05 && delta <= 10) {
        out[i] = { value: round(Math.max(0, delta), 2), estimated: false }
        continue
      }
      // The board was cleared. Snow since the reset is the new reading.
      if (delta < -0.05 && nextBoard >= 0 && nextBoard <= 8) {
        out[i] = { value: round(nextBoard, 2), estimated: false }
        continue
      }
    }
    const previousDepth = depth[i - 1]
    const nextDepth = depth[i]
    if (previousDepth == null || nextDepth == null) continue
    const delta = nextDepth - previousDepth
    if (delta > 10 || delta < -8) continue
    if (delta <= 0.05) {
      out[i] = { value: 0, estimated: true }
      continue
    }
    // Ultrasonic depth sensors chatter by an inch or two and then fall back.
    // A rise that disappears within 12 hours is not counted as new snow.
    let reversed = false
    for (let j = i + 1; j < depth.length && times[j] - times[i] <= 12 * HOUR; j++) {
      if (depth[j] == null) continue
      if (depth[j] <= previousDepth + 0.4) {
        reversed = true
        break
      }
    }
    out[i] = { value: reversed ? 0 : round(delta, 2), estimated: true }
  }
  return out
}

export function cleanPrecipHour(raw) {
  const vals = raw.map((value) => {
    const n = finite(value)
    if (n == null || n < 0 || n > 4) return null
    return n
  })
  return despike(vals, 1.5)
}

/** Turn an SNOTEL PREC accumulator into hourly increments. */
export function precipHoursFromCumulative(raw) {
  const vals = raw.map((value) => {
    const n = finite(value)
    return n == null || n < 0 ? null : n
  })
  const cleaned = despike(vals, 2)
  const hours = cleaned.map(() => null)
  let last = null
  for (let i = 0; i < cleaned.length; i++) {
    const value = cleaned[i]
    if (value == null) continue
    if (last == null) {
      last = value
      hours[i] = 0
      continue
    }
    const delta = value - last
    if (delta >= -0.2 && delta <= 2) {
      hours[i] = round(Math.max(0, delta), 3)
      if (delta >= 0) last = value
    } else if (delta < -0.2) {
      hours[i] = round(Math.min(Math.max(value, 0), 2), 3)
      last = value
    }
  }
  return hours
}

export function cumulativeInWindow(hours) {
  let sum = 0
  let started = false
  return hours.map((value) => {
    if (value == null) return started ? round(sum, 2) : null
    started = true
    sum += value
    return round(sum, 2)
  })
}

/** Running total that starts at 0. A missing hour adds nothing and does not break the total. */
export function cumulativeCarry(hours) {
  let sum = 0
  return (hours || []).map((value) => {
    if (value != null && Number.isFinite(value)) sum += value
    return round(sum, 2)
  })
}

/** Air temperature only. Soil and equipment temperatures are not candidates. */
export function isAirTempName(name) {
  return name === 'air_temp' || /^air_temp(?:_\d+|_set_\d+)$/.test(name || '')
}

/**
 * Sensor elevation in feet. A height above the station is added to the station
 * elevation. No published elevation means the caller treats the sensor as
 * mounted at the station, which is where the precip gauge is.
 */
export function elevationFromVariable(variable, stationElevationFt) {
  if (!variable || typeof variable !== 'object') return null
  const feet = finite(variable.elevation_ft ?? variable.elevation)
  if (feet != null && feet > 0 && feet < 20000) return feet
  const heightFt = finite(variable.height_ft ?? variable.sensor_height_ft)
  if (heightFt != null && stationElevationFt != null) return stationElevationFt + heightFt
  const heightM = finite(variable.height_m)
  if (heightM != null && stationElevationFt != null) return stationElevationFt + heightM * 3.280839895
  return null
}

/**
 * The air-temperature series closest to the precip gauge. A series with no
 * elevation of its own is treated as sitting at the gauge. Ties prefer the
 * series named air_temp.
 */
export function chooseAirTemp(candidates, precipElevationFt) {
  const air = (candidates || []).filter((item) => item && isAirTempName(item.name))
  if (!air.length) return null
  const elev = (item) => (item.elevationFt == null ? precipElevationFt : item.elevationFt)
  return air.slice().sort((a, b) => {
    const gauge = precipElevationFt ?? 0
    const da = Math.abs((elev(a) ?? gauge) - gauge)
    const db = Math.abs((elev(b) ?? gauge) - gauge)
    if (da !== db) return da - db
    if (a.name === 'air_temp' && b.name !== 'air_temp') return -1
    if (b.name === 'air_temp' && a.name !== 'air_temp') return 1
    return String(a.name).localeCompare(String(b.name))
  })[0]
}

/** At or below 32°F, snow inches = precip inches × 10. Above 32°F, 0. Missing either input is a gap. */
export function snowFromPrecip(tempF, precipIn) {
  if (tempF == null || precipIn == null) return null
  if (!Number.isFinite(tempF) || !Number.isFinite(precipIn)) return null
  if (precipIn < 0) return null
  if (tempF <= FREEZING_F) return round(precipIn * PRECIP_SNOW_RATIO, 2)
  return 0
}

/** Convert the station's own units, then apply snowFromPrecip. */
export function snowFromPrecipReading(temp, tempUnit, precip, precipUnit) {
  return snowFromPrecip(toF(temp, tempUnit), toInches(precip, precipUnit))
}

export function buildSeries(rows, { forceBogusDepth = false, precipSnow = false } = {}) {
  const sorted = rows.slice().sort((a, b) => a.t - b.t)
  const depthClean = cleanDepth(
    sorted.map((row) => row.depthRaw),
    { forceBogus: forceBogusDepth },
  )
  const boardClean = cleanBoard(sorted.map((row) => row.boardRaw))
  const depthValues = depthClean.bogus ? sorted.map(() => null) : depthClean.values
  const boardValues = boardClean.values
  const news = deriveNewSnow(
    sorted.map((row) => row.t),
    depthValues,
    boardValues,
    boardClean.usable,
  )
  const precip = cleanPrecipHour(sorted.map((row) => row.precipHourRaw))
  const notes = []
  const anyBoard = sorted.some((row) => finite(row.boardRaw) != null)
  const anyDepth = sorted.some((row) => finite(row.depthRaw) != null)
  if (depthClean.bogus) {
    notes.push('Snow depth sensor rejected: readings jump between bare ground and 120+ inches.')
  }
  if (anyBoard && !boardClean.usable && !depthClean.bogus && depthValues.some((value) => value != null)) {
    notes.push('24-hour snow board rejected (impossible values). New snow is estimated from snow depth.')
  } else if (anyBoard && !boardClean.usable) {
    notes.push('24-hour snow board rejected (impossible values).')
  } else if (!anyBoard && depthValues.some((value) => value != null)) {
    notes.push('No 24-hour snow board. New snow is estimated from snow-depth rises.')
  } else if (!anyDepth && !anyBoard) {
    notes.push('No snow sensor at this station.')
  }
  if (depthClean.bogus && boardClean.usable) {
    notes.push('New snow is taken from the 24-hour board.')
  }
  if (!sorted.length) notes.push('No observations in the requested window.')
  return {
    bogusDepth: depthClean.bogus,
    boardUsable: boardClean.usable,
    notes,
    points: sorted.map((row, index) => {
      const tempF = round(row.tempF, 1)
      const upperTempF = Object.prototype.hasOwnProperty.call(row, 'upperTempF') ? round(row.upperTempF, 1) : undefined
      return {
        t: row.t,
        tempF,
        windMph: round(row.windMph, 1),
        gustMph: round(row.gustMph, 1),
        windDir: round(row.windDir, 0),
        depthIn: depthValues[index] == null ? null : round(depthValues[index], 1),
        newSnowIn: news[index].value,
        newSnowEst: news[index].estimated,
        precipHourIn: precip[index] == null ? null : round(precip[index], 3),
        sweIn: round(row.sweIn, 2),
        ...(precipSnow ? { precipSnowIn: snowFromPrecip(tempF, precip[index]) } : {}),
        ...(upperTempF !== undefined
          ? { upperTempF, precipSnowUpperIn: precipSnow ? snowFromPrecip(upperTempF, precip[index]) : null }
          : {}),
      }
    }),
  }
}

function sumNewSnow(points, now, windowMs) {
  let sum = 0
  let count = 0
  let estimatedInches = 0
  const cutoff = now - windowMs
  for (const point of points) {
    if (point.t < cutoff || point.t > now + HOUR) continue
    if (point.newSnowIn == null) continue
    sum += point.newSnowIn
    count++
    if (point.newSnowEst) estimatedInches += point.newSnowIn
  }
  if (!count) return { value: null, estimated: false }
  const measured = sum - estimatedInches
  return { value: round(sum, 1), estimated: estimatedInches > 0 && estimatedInches >= measured }
}

export function summarize(series, now = Date.now()) {
  const snow24 = sumNewSnow(series.points, now, 24 * HOUR)
  const snow7d = sumNewSnow(series.points, now, 7 * 24 * HOUR)
  let depth = null
  let temp = null
  let wind = null
  let gust = null
  let dir = null
  let swe = null
  let observedAt = null
  for (let i = series.points.length - 1; i >= 0; i--) {
    const point = series.points[i]
    if (point.t > now + 2 * HOUR) continue
    if (observedAt == null) observedAt = point.t
    if (point.t < now - 36 * HOUR) break
    if (depth == null && point.depthIn != null) depth = point.depthIn
    if (temp == null && point.tempF != null) temp = point.tempF
    if (wind == null && point.windMph != null) wind = point.windMph
    if (gust == null && point.gustMph != null) gust = point.gustMph
    if (dir == null && point.windDir != null) dir = point.windDir
    if (swe == null && point.sweIn != null) swe = point.sweIn
  }
  return {
    snow24: snow24.value,
    snow24Est: snow24.estimated,
    snow7d: snow7d.value,
    snow7dEst: snow7d.estimated,
    depth,
    temp,
    wind,
    gust,
    dir,
    swe,
    observedAt,
    notes: series.notes,
    bogusDepth: series.bogusDepth,
  }
}

export function projectWindow(series, startMs, endMs) {
  const points = series.points.filter((point) => point.t >= startMs && point.t <= endMs + 60 * 1000)
  const precip = cumulativeInWindow(points.map((point) => point.precipHourIn))
  const hasPrecipSnow = points.some((point) => Object.prototype.hasOwnProperty.call(point, 'precipSnowIn'))
  const precipSnow = hasPrecipSnow ? cumulativeCarry(points.map((point) => point.precipSnowIn)) : null
  const hasUpperSnow = points.some((point) => Object.prototype.hasOwnProperty.call(point, 'precipSnowUpperIn'))
  const upperSnow = hasUpperSnow ? cumulativeCarry(points.map((point) => point.precipSnowUpperIn)) : null
  return points.map((point, index) => ({
    ...point,
    precipCumIn: precip[index],
    ...(precipSnow ? { precipSnowCumIn: precipSnow[index] } : {}),
    ...(upperSnow ? { precipSnowUpperCumIn: upperSnow[index] } : {}),
  }))
}
