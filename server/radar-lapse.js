export const LAPSE_HOURS = 12
export const LAPSE_STEP_MIN = 10
export const LAPSE_LAG_MIN = 12
export const LAPSE_FRAME_MS = 500
export const IEM_TILE_BASE = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0'
export const LAPSE_TTL_MS = 60 * 1000

let cache = { at: 0, payload: null }

export function resetLapseCache() {
  cache = { at: 0, payload: null }
}

export function lapseStamp(ms) {
  const date = new Date(ms)
  if (!Number.isFinite(date.getTime())) return null
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  const h = String(date.getUTCHours()).padStart(2, '0')
  const min = String(date.getUTCMinutes()).padStart(2, '0')
  return `${y}${m}${d}${h}${min}`
}

export function lapseFrames(now = Date.now()) {
  const step = LAPSE_STEP_MIN * 60 * 1000
  const end = Math.floor((now - LAPSE_LAG_MIN * 60 * 1000) / step) * step
  const start = end - LAPSE_HOURS * 60 * 60 * 1000
  const frames = []
  for (let time = start; time <= end; time += step) {
    frames.push({
      time: new Date(time).toISOString(),
      stamp: lapseStamp(time),
    })
  }
  return frames
}

export function lapseIntensityUrl(stamp) {
  return `${IEM_TILE_BASE}/mrms::lcref-${stamp}/{z}/{x}/{y}.png`
}

export function lapseFillForTime(iso) {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  const date = new Date(ms)
  let init = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours())
  let minute = Math.round((ms - init) / (15 * 60 * 1000)) * 15
  if (minute >= 60) {
    init += 60 * 60 * 1000
    minute = 0
  }
  const stamp = lapseStamp(init)
  const ffff = String(minute).padStart(4, '0')
  const validAt = new Date(init + minute * 60 * 1000).toISOString()
  return {
    kind: 'tms',
    url: `${IEM_TILE_BASE}/hrrr::REFP-F${ffff}-${stamp}/{z}/{x}/{y}.png`,
    validAt,
    forecastMinute: minute,
    initAt: new Date(init).toISOString(),
  }
}

export function radarLapse(now = Date.now()) {
  if (cache.payload && now - cache.at < LAPSE_TTL_MS) return cache.payload
  const frames = lapseFrames(now).map((frame) => ({
    ...frame,
    fill: lapseFillForTime(frame.time),
  }))
  const payload = {
    status: 'ready',
    hours: LAPSE_HOURS,
    stepMinutes: LAPSE_STEP_MIN,
    frameMs: LAPSE_FRAME_MS,
    typeIncluded: false,
    source: 'iem-mrms-lcref',
    sourceLabel: 'Iowa Environmental Mesonet MRMS composite reflectivity archive',
    intensityUrl: `${IEM_TILE_BASE}/mrms::lcref-{stamp}/{z}/{x}/{y}.png`,
    note: 'The 12-hour loop is intensity only. Archived MRMS precip-type tiles are not available, so type is left off during playback.',
    frames,
    startedAt: frames[0]?.time || null,
    endedAt: frames[frames.length - 1]?.time || null,
    fetchedAt: now,
  }
  cache = { at: now, payload }
  return payload
}
