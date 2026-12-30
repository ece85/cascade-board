// Cloud cover is stored as a percent from 0 to 100. A missing value stays
// missing. Nothing here invents a reading.

export function cloudCoverPercent(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0 || number > 100.5) return null
  return Math.max(0, Math.min(100, Math.round(number)))
}

// ECMWF IFS Open Data stores total cloud cover as a 0–1 fraction.
// ECMWF AIFS Open Data stores the same field as a percent.
export function ecmwfCloudPercent(kind, value) {
  if (value == null || value === '') return null
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  const pct = kind === 'ifs' && number <= 1.0001 ? number * 100 : number
  return cloudCoverPercent(pct)
}

export function stationsHaveCloud(stations) {
  return Object.values(stations || {}).some((steps) => (steps || []).some((step) => step?.cloudCoverPct != null))
}

export function cloudFields(stations, source, note) {
  if (stationsHaveCloud(stations)) {
    return { cloudSource: source || null, cloudNote: note || null }
  }
  return { cloudSource: null, cloudNote: 'Cloud cover unavailable' }
}

export function mergeCloudCover(steps, cloudSteps) {
  const byTime = new Map((cloudSteps || []).map((step) => [step.t, step.cloudCoverPct ?? null]))
  return (steps || []).map((step) => ({
    ...step,
    cloudCoverPct: byTime.has(step.t) ? byTime.get(step.t) : (step.cloudCoverPct ?? null),
  }))
}
