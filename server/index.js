import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { listSeries, readJson, seriesFile } from './cache.js'
import { projectWindow, summarize } from './derive.js'
import { bustAvalanche, avalanchePayload, startAvalanche } from './avalanche.js'
import { cleanErrorMessage } from './forecast-keep.js'
import { bustForecast, forecastHealth, forecastPayload, prioritizeForecast, requestEcmwf, startForecast } from './forecast.js'
import { getNwacStations } from './nwac.js'
import { loadRadar } from './radar.js'
import { radarLapse } from './radar-lapse.js'
import { loadLifts } from './lifts.js'
import { loadStormMotion, parsePoints } from './storm-motion.js'
import { refreshPlotted } from './refresh.js'
import { loadSeries } from './series.js'
import { getSnotelStations } from './snotel.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const directory = new Map()

const summary = {
  updatedAt: null,
  running: false,
  startedAt: null,
  lastError: null,
  nwac: { done: 0, total: 0, errors: 0 },
  snotel: { done: 0, total: 0, errors: 0 },
  byId: {},
}

function remember(stations) {
  for (const station of stations) directory.set(station.id, station)
}

function hydrate() {
  const cutoff = Date.now() - 6 * 60 * 60 * 1000
  for (const file of listSeries()) {
    const series = readJson(file)
    if (!series?.id || !series.points || !series.fetchedAt || series.fetchedAt < cutoff) continue
    summary.byId[series.id] = {
      ...summarize(series),
      fetchedAt: series.fetchedAt,
      stale: Date.now() - series.fetchedAt > 15 * 60 * 1000,
      error: null,
    }
  }
  if (Object.keys(summary.byId).length) {
    console.log(`Hydrated ${Object.keys(summary.byId).length} cached station summaries`)
  }
}

function record(station, series, extra = {}) {
  summary.byId[station.id] = {
    ...summarize(series),
    fetchedAt: series.fetchedAt || null,
    stale: Boolean(extra.stale),
    error: extra.error || null,
  }
}

async function loadOne(station) {
  try {
    const series = await loadSeries(station)
    record(station, series)
    return true
  } catch (error) {
    const cached = readJson(seriesFile(station.id))
    if (cached?.points) record(station, cached, { stale: true, error: error.message })
    else summary.byId[station.id] = { error: error.message, notes: [] }
    console.warn(`${station.id} ${error.message}`)
    return false
  }
}

async function pool(items, limit, fn) {
  if (!items.length) return
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const current = cursor++
      await fn(items[current])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
}

let again = false

async function doJob() {
  summary.running = true
  summary.startedAt = Date.now()
  summary.lastError = null
  try {
    const [nwacResult, snotelResult] = await Promise.allSettled([getNwacStations(), getSnotelStations()])
    const nwac = nwacResult.status === 'fulfilled' ? nwacResult.value : []
    const snotel = snotelResult.status === 'fulfilled' ? snotelResult.value : []
    if (nwacResult.status === 'rejected') console.warn(`NWAC catalog: ${cleanErrorMessage(nwacResult.reason)}`)
    if (snotelResult.status === 'rejected') console.warn(`SNOTEL catalog: ${cleanErrorMessage(snotelResult.reason)}`)
    if (!nwac.length && !snotel.length) throw nwacResult.reason || snotelResult.reason || new Error('Station list unavailable')
    remember(nwac)
    remember(snotel)
    summary.nwac = { done: 0, total: nwac.length, errors: 0 }
    summary.snotel = { done: 0, total: snotel.length, errors: 0 }
    console.log(`Refreshing ${nwac.length} NWAC and ${snotel.length} SNOTEL stations`)
    await Promise.all([
      pool(nwac, 8, async (station) => {
        const ok = await loadOne(station)
        summary.nwac.done += 1
        if (!ok) summary.nwac.errors += 1
      }),
      pool(snotel, 4, async (station) => {
        const ok = await loadOne(station)
        summary.snotel.done += 1
        if (!ok) summary.snotel.errors += 1
      }),
    ])
    summary.updatedAt = Date.now()
    console.log(
      `Refresh done. NWAC errors ${summary.nwac.errors}, SNOTEL errors ${summary.snotel.errors}`,
    )
  } catch (error) {
    summary.lastError = cleanErrorMessage(error)
    console.error(`Station refresh failed: ${summary.lastError}`)
  } finally {
    summary.running = false
    if (again) {
      again = false
      void doJob()
    }
  }
}

function startJob() {
  if (summary.running) {
    again = true
    return
  }
  void doJob()
}

async function ensureStation(id) {
  if (directory.has(id)) return directory.get(id)
  if (id.startsWith('nwac:')) remember(await getNwacStations())
  else if (id.startsWith('snotel:')) remember(await getSnotelStations())
  return directory.get(id) || null
}

const app = express()
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
})

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    directory: directory.size,
    running: summary.running,
    nwac: summary.nwac,
    snotel: summary.snotel,
    colored: Object.keys(summary.byId).length,
    lastError: summary.lastError,
  })
})

const ROUTE_BUDGET_MS = 18000

function budget(promise, ms = ROUTE_BUDGET_MS) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Upstream timed out')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

app.get('/api/radar', async (_req, res) => {
  try {
    const payload = await budget(loadRadar(), 12000)
    res.json(payload)
  } catch (error) {
    res.status(502).json({ error: cleanErrorMessage(error), status: 'error' })
  }
})

app.get('/api/radar-lapse', (_req, res) => {
  res.json(radarLapse())
})

app.get('/api/lifts', async (req, res) => {
  try {
    const ids = String(req.query.ids || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
    if (!ids.length) {
      res.status(400).json({ error: 'Station ids are required', status: 'error' })
      return
    }
    const payload = await budget(loadLifts(ids), 45000)
    res.json(payload)
  } catch (error) {
    res.status(502).json({ error: cleanErrorMessage(error), status: 'error' })
  }
})

app.get('/api/storm-motion', async (req, res) => {
  try {
    const points = parsePoints(req.query.pts)
    if (!points.length) {
      res.status(400).json({ error: 'Station coordinates are required', status: 'error' })
      return
    }
    const payload = await budget(loadStormMotion(points), 12000)
    res.json(payload)
  } catch (error) {
    res.status(502).json({ error: cleanErrorMessage(error), status: 'error' })
  }
})

app.get('/api/stations', async (req, res) => {
  const source = String(req.query.source || 'all')
  try {
    const stations = await budget((async () => {
      if (source === 'nwac') {
        const nwac = await getNwacStations()
        remember(nwac)
        return nwac
      }
      if (source === 'snotel') {
        const snotel = await getSnotelStations()
        remember(snotel)
        return snotel
      }
      const [nwacResult, snotelResult] = await Promise.allSettled([getNwacStations(), getSnotelStations()])
      const list = []
      if (nwacResult.status === 'fulfilled') {
        remember(nwacResult.value)
        list.push(...nwacResult.value)
      }
      if (snotelResult.status === 'fulfilled') {
        remember(snotelResult.value)
        list.push(...snotelResult.value)
      }
      if (!list.length) throw nwacResult.reason || snotelResult.reason || new Error('Station list unavailable')
      return list
    })())
    res.json({ source, fetchedAt: Date.now(), stations })
  } catch (error) {
    const cached = [...directory.values()].filter((station) => source === 'all' || station.source === source)
    if (cached.length) {
      res.json({ source, fetchedAt: Date.now(), stations: cached, stale: true, error: cleanErrorMessage(error) })
      return
    }
    res.status(502).json({ error: cleanErrorMessage(error), stations: [] })
  }
})

app.get('/api/summary', (_req, res) => {
  res.json(summary)
})

app.post('/api/refresh', express.json({ limit: '8kb' }), async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : String(req.body?.ids || '').split(',')
  const requested = [...new Set(ids.map((item) => String(item).trim()).filter(Boolean))]
  if (!requested.length) {
    res.status(400).json({ ok: false, error: 'Station ids are required' })
    return
  }
  const hours = Math.min(24 * 16, Math.max(1, Number(req.body?.hours) || 168))
  const now = Date.now()
  try {
    const result = await budget(refreshPlotted(ids, {
      hours,
      now,
      lookup: ensureStation,
      load: (station) => loadSeries(station, { force: true }),
      onLoaded: (station, series) => record(station, series),
    }))
    bustForecast()
    bustAvalanche()
    res.json(result)
  } catch (error) {
    res.status(502).json({ ok: false, error: cleanErrorMessage(error), stations: [] })
  }
})

app.get('/api/avalanche', (_req, res) => {
  res.json(avalanchePayload())
})

app.get('/api/forecast/health', (_req, res) => {
  res.json({ asOf: Date.now(), models: forecastHealth() })
})

app.get('/api/forecast', (req, res) => {
  const ids = String(req.query.ids || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, 8)
  if (String(req.query.via || '') === 'ecmwf') requestEcmwf(String(req.query.model || ''))
  prioritizeForecast(String(req.query.model || ''))
  res.json(forecastPayload(ids, Date.now(), String(req.query.model || '')))
})

app.get('/api/series', async (req, res) => {
  try {
    const ids = String(req.query.ids || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
      .slice(0, 12)
    const hours = Math.min(24 * 16, Math.max(1, Number(req.query.hours) || 168))
    const end = Date.now()
    const start = end - hours * 60 * 60 * 1000
    const stations = []
    for (const id of ids) {
      let station = null
      try {
        station = await budget(ensureStation(id), 12000)
        if (!station) {
          stations.push({ id, error: 'Unknown station' })
          continue
        }
        const series = await budget(loadSeries(station, { acceptStale: true }), 12000)
        record(station, series, { stale: series.stale })
        stations.push({
          id: station.id,
          name: station.name,
          source: station.source,
          elevationFt: station.elevationFt,
          lat: station.lat,
          lon: station.lon,
          state: station.state,
          archived: Boolean(station.archived),
          notes: series.notes || [],
          upperSnow: series.upperSnow || null,
          fetchedAt: series.fetchedAt,
          observedAt: summarize(series).observedAt,
          stale: Boolean(series.stale),
          hours,
          points: projectWindow(series, start, end),
        })
      } catch (error) {
        stations.push({ id, name: station?.name, source: station?.source, hours, error: cleanErrorMessage(error) })
      }
    }
    res.json({ hours, start, end, stations })
  } catch (error) {
    res.status(502).json({ error: cleanErrorMessage(error), stations: [] })
  }
})

if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false }))
}

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next()
  const index = path.join(dist, 'index.html')
  if (fs.existsSync(index)) res.sendFile(index)
  else res.status(503).type('text/plain').send('Cascade Board client is not built. Run npm run build.')
})

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection', reason)
})

hydrate()
const port = Number(process.env.PORT) || 8787
app.listen(port, '0.0.0.0', () => {
  console.log(`Cascade Board listening on http://127.0.0.1:${port}`)
  startJob()
  startAvalanche()
  startForecast(async () => {
    const [nwacResult, snotelResult] = await Promise.allSettled([getNwacStations(), getSnotelStations()])
    const stations = []
    if (nwacResult.status === 'fulfilled') {
      remember(nwacResult.value)
      stations.push(...nwacResult.value)
    } else {
      console.warn(`NWAC catalog: ${cleanErrorMessage(nwacResult.reason)}`)
    }
    if (snotelResult.status === 'fulfilled') {
      remember(snotelResult.value)
      stations.push(...snotelResult.value)
    } else {
      console.warn(`SNOTEL catalog: ${cleanErrorMessage(snotelResult.reason)}`)
    }
    if (!stations.length) {
      throw new Error(`Station list unavailable: ${cleanErrorMessage(nwacResult.reason || snotelResult.reason)}`)
    }
    return stations
  })
})
