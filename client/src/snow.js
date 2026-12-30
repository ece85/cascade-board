export const HOUR_MS = 60 * 60 * 1000

// Same windows the map colors and the forecast API report.
export const FORECAST_WINDOWS = [
  ['snow24', 24 * HOUR_MS],
  ['snow48', 48 * HOUR_MS],
  ['snow7d', 7 * 24 * HOUR_MS],
  ['snow10d', 10 * 24 * HOUR_MS],
  ['snow14d', 14 * 24 * HOUR_MS],
]

// Each step covers (t - stepMs, t]. The window is [now, now + duration) in elapsed
// milliseconds, so a daylight-saving transition does not add or drop an hour.
// A step that only partly overlaps the window is prorated. A step that ends at
// `now` or starts at the window end contributes nothing.
export function accumulateSnow(steps, now, durationMs) {
  const end = now + durationMs
  let total = 0
  let covered = now
  let saw = false
  for (const step of steps || []) {
    if (step?.snowIn == null || !(step.stepMs > 0)) continue
    const start = step.t - step.stepMs
    const overlapEnd = Math.min(step.t, end)
    const overlapStart = Math.max(start, now)
    const overlap = overlapEnd - overlapStart
    if (overlap <= 0) continue
    saw = true
    total += step.snowIn * (overlap / step.stepMs)
    if (overlapEnd > covered) covered = overlapEnd
  }
  if (!saw) return { value: null, partial: true }
  return { value: total, partial: covered < end - 1 }
}

// Cumulative forecast snowfall for the new-snow plot. The first sample is 0 at
// `now`. Later samples are accumulateSnow from now, so the line passes through
// the same 24h / 48h / 7d / 10d / 14d totals the plots report.
export function forecastAccumSeries(steps, now) {
  const future = (steps || []).filter((step) => step && step.t > now && step.stepMs > 0 && step.snowIn != null)
  if (!future.length) return []
  const last = future.reduce((max, step) => Math.max(max, step.t), now)
  const times = new Set([now])
  for (const step of future) times.add(step.t)
  for (const [, duration] of FORECAST_WINDOWS) {
    const t = now + duration
    if (t <= last) times.add(t)
  }
  return [...times]
    .sort((a, b) => a - b)
    .map((t) => ({
      t,
      forecastAccumIn: t === now ? 0 : accumulateSnow(steps, now, t - now).value,
    }))
}

// Temperature of the forecast step that covers t, or the next step when t is
// still before the first hour. Synthetic accumulated-line anchors use this.
export function forecastTempAt(steps, t) {
  let covering = null
  let next = null
  for (const step of steps || []) {
    if (step?.t == null || !(step.stepMs > 0)) continue
    const start = step.t - step.stepMs
    if (t > start && t <= step.t) covering = step
    if (step.t > t && (next == null || step.t < next.t)) next = step
  }
  const step = covering || next
  return step?.tempF ?? null
}

export function forecastCloudAt(steps, t) {
  let covering = null
  let next = null
  for (const step of steps || []) {
    if (step?.t == null || !(step.stepMs > 0)) continue
    const start = step.t - step.stepMs
    if (t > start && t <= step.t) covering = step
    if (step.t > t && (next == null || step.t < next.t)) next = step
  }
  const step = covering || next
  return step?.cloudCoverPct ?? null
}

// Last observed point of the primary accumulated snow curve. The upper-sensor
// dashed total is not the anchor. Missing telemetry, or a curve that never
// appears, leaves the forecast line starting at 0.
export function observedAccumAnchor(points) {
  let end = null
  for (const point of points || []) {
    if (!point || point.forecast) continue
    if (point.precipSnowCumIn == null || !Number.isFinite(point.precipSnowCumIn)) continue
    if (!end || point.t >= end.t) end = point
  }
  if (!end) return { t: null, y: 0 }
  return { t: end.t, y: end.precipSnowCumIn }
}

function forecastAddition(steps, now, t) {
  if (!(t > now)) return 0
  const added = accumulateSnow(steps, now, t - now).value
  return added == null ? 0 : added
}

export function applyForecastAccum(points, steps, now) {
  const anchors = forecastAccumSeries(steps, now)
  if (!anchors.length) {
    return (points || []).map((point) => ({ ...point, forecastAccumIn: null, forecastAddIn: null }))
  }
  const anchor = observedAccumAnchor(points)
  const startT = anchor.t ?? now
  const anchorAt = new Set(anchors.map((point) => point.t))
  const merged = (points || []).map((point) => {
    if (point.t < startT) return { ...point, forecastAccumIn: null, forecastAddIn: null }
    const add = forecastAddition(steps, now, point.t)
    return { ...point, forecastAddIn: add, forecastAccumIn: anchor.y + add }
  })
  const have = new Set(merged.map((point) => point.t))
  const extraTimes = new Set([startT, ...anchorAt])
  for (const t of extraTimes) {
    if (have.has(t) || t < startT) continue
    const add = forecastAddition(steps, now, t)
    merged.push({
      t,
      forecastAddIn: add,
      forecastAccumIn: anchor.y + add,
      forecast: t > now,
      tempF: forecastTempAt(steps, t),
      cloudCoverPct: forecastCloudAt(steps, t),
    })
  }
  merged.sort((a, b) => a.t - b.t)
  return merged
}
