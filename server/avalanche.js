import { buildForecastZones, pickCurrentProducts } from '../client/src/avy.js'
import { readJson, writeJson } from './cache.js'
import { fetchJson } from './http.js'

export const REFRESH_MS = 45 * 60 * 1000
const CACHE_NAME = 'avalanche-nwac.json'
const MAP_URL = 'https://api.avalanche.org/v2/public/products/map-layer/NWAC'

let record = loadCached()
let running = false

function loadCached() {
  const cached = readJson(CACHE_NAME)
  if (!cached?.zones) return { status: 'empty', zones: [], fetchedAt: null }
  return { ...cached, status: cached.zones.length ? 'ready' : 'empty', stale: true }
}

function ymd(ms) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms))
}

function productsUrl(now) {
  // The products query treats date_end as exclusive, and a forecast issued the
  // evening before its valid day can fall on the next UTC date.
  const end = ymd(now + 2 * 24 * 60 * 60 * 1000)
  const start = ymd(now - 3 * 24 * 60 * 60 * 1000)
  return `https://api.avalanche.org/v2/public/products?avalanche_center_id=NWAC&date_start=${start}&date_end=${end}`
}

async function pool(items, limit, fn) {
  if (!items.length) return []
  const results = new Array(items.length)
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await fn(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
  return results
}

export function avalanchePayload() {
  return {
    status: record.status || 'empty',
    fetchedAt: record.fetchedAt ?? null,
    stale: Boolean(record.stale),
    error: record.error ?? null,
    center: 'NWAC',
    source: 'api.avalanche.org',
    zones: record.zones || [],
  }
}

export async function refreshAvalanche(now = Date.now(), { force = false } = {}) {
  if (!force && record.status === 'ready' && record.fetchedAt && now - record.fetchedAt < REFRESH_MS) return record
  if (running) return record
  running = true
  try {
    const [mapLayer, listed] = await Promise.all([
      fetchJson(MAP_URL, { timeout: 30000 }),
      fetchJson(productsUrl(now), { timeout: 30000 }),
    ])
    const list = Array.isArray(listed) ? listed : []
    const wanted = pickCurrentProducts(list, now)
    const details = await pool([...wanted.values()], 4, async (product) => {
      try {
        return await fetchJson(`https://api.avalanche.org/v2/public/product/${product.id}`, { timeout: 30000 })
      } catch (error) {
        console.warn(`avalanche product ${product.id} ${error.message}`)
        return product
      }
    })
    const zones = buildForecastZones(mapLayer, details.length ? details : list, now)
    record = {
      status: zones.length ? 'ready' : 'empty',
      fetchedAt: now,
      stale: false,
      error: null,
      zones,
    }
    writeJson(CACHE_NAME, record)
    console.log(`NWAC avalanche forecasts ready for ${zones.length} zones`)
  } catch (error) {
    record = {
      ...record,
      status: record.zones?.length ? 'ready' : 'error',
      stale: true,
      error: error.message,
    }
    console.warn(`avalanche refresh failed: ${error.message}`)
  } finally {
    running = false
  }
  return record
}

export function bustAvalanche() {
  record = { ...record, stale: true, fetchedAt: 0 }
  void refreshAvalanche(Date.now(), { force: true })
}

export function startAvalanche() {
  void refreshAvalanche()
  const timer = setInterval(() => void refreshAvalanche(), REFRESH_MS)
  timer.unref?.()
}
