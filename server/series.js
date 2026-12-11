import { readJson, seriesFile, writeJson } from './cache.js'
import { fetchNwacSeries } from './nwac.js'
import { fetchSnotelSeries } from './snotel.js'

export const FRESH_MS = 15 * 60 * 1000
export const STALE_MS = 6 * 60 * 60 * 1000
export const FORCE_MS = 60 * 1000
const inflight = new Map()
const lastForce = new Map()
let minFetchedAt = 0

export function bustSeriesCache() {
  minFetchedAt = Date.now()
}

export function forceAllowed(id, now = Date.now()) {
  const at = lastForce.get(id) || 0
  return now - at >= FORCE_MS
}

export function markForced(id, now = Date.now()) {
  lastForce.set(id, now)
}

export function resetForceLimits() {
  lastForce.clear()
}

// `limited` serves the cache. `fresh` serves a cache that is still inside the
// normal window. `fetch` goes upstream.
export function cacheDecision({ force = false, fresh = false, allowed = true, hasCache = false } = {}) {
  if (force) return !allowed && hasCache ? 'limited' : 'fetch'
  return fresh ? 'fresh' : 'fetch'
}

function isFresh(entry) {
  return Boolean(entry && entry.fetchedAt >= minFetchedAt && Date.now() - entry.fetchedAt < FRESH_MS)
}

async function fetchSeries(station) {
  if (station.source === 'nwac') return fetchNwacSeries(station)
  if (station.source === 'snotel') return fetchSnotelSeries(station)
  throw new Error(`Unknown source for ${station.id}`)
}

export function loadSeries(station, { acceptStale = false, force = false } = {}) {
  const cached = readJson(seriesFile(station.id))
  const allowed = forceAllowed(station.id)
  if (force && !allowed && inflight.has(station.id)) {
    return inflight.get(station.id).then((data) => ({ ...data, stale: false, limited: true }))
  }
  const decision = cacheDecision({
    force,
    fresh: isFresh(cached),
    allowed,
    hasCache: Boolean(cached?.points),
  })
  if (decision === 'limited') return Promise.resolve({ ...cached, stale: false, limited: true })
  if (decision === 'fresh') return Promise.resolve({ ...cached, stale: false })
  if (!inflight.has(station.id)) {
    if (force) markForced(station.id)
    const job = fetchSeries(station)
      .then((data) => {
        writeJson(seriesFile(station.id), data)
        return data
      })
      .finally(() => inflight.delete(station.id))
    inflight.set(station.id, job)
  } else if (force) {
    markForced(station.id)
  }
  const pending = inflight.get(station.id)
  if (!force && acceptStale && cached?.points && Date.now() - cached.fetchedAt < STALE_MS) {
    pending.catch(() => {})
    return Promise.resolve({ ...cached, stale: true })
  }
  return pending.then((data) => ({ ...data, stale: false, limited: false }))
}
