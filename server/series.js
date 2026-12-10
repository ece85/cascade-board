import { readJson, seriesFile, writeJson } from './cache.js'
import { fetchNwacSeries } from './nwac.js'
import { fetchSnotelSeries } from './snotel.js'

export const FRESH_MS = 15 * 60 * 1000
export const STALE_MS = 6 * 60 * 60 * 1000
const inflight = new Map()
let minFetchedAt = 0

export function bustSeriesCache() {
  minFetchedAt = Date.now()
}

function isFresh(entry) {
  return Boolean(entry && entry.fetchedAt >= minFetchedAt && Date.now() - entry.fetchedAt < FRESH_MS)
}

async function fetchSeries(station) {
  if (station.source === 'nwac') return fetchNwacSeries(station)
  if (station.source === 'snotel') return fetchSnotelSeries(station)
  throw new Error(`Unknown source for ${station.id}`)
}

export function loadSeries(station, { acceptStale = false } = {}) {
  const cached = readJson(seriesFile(station.id))
  if (isFresh(cached)) return Promise.resolve({ ...cached, stale: false })
  if (!inflight.has(station.id)) {
    const job = fetchSeries(station)
      .then((data) => {
        writeJson(seriesFile(station.id), data)
        return data
      })
      .finally(() => inflight.delete(station.id))
    inflight.set(station.id, job)
  }
  const pending = inflight.get(station.id)
  if (acceptStale && cached?.points && Date.now() - cached.fetchedAt < STALE_MS) {
    pending.catch(() => {})
    return Promise.resolve({ ...cached, stale: true })
  }
  return pending.then((data) => ({ ...data, stale: false }))
}
