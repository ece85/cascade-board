import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { listSeries, readJson, seriesFile } from './cache.js'
import { projectWindow, summarize } from './derive.js'
import { bustAvalanche, avalanchePayload, startAvalanche } from './avalanche.js'
import { bustForecast, forecastPayload, startForecast } from './forecast.js'
import { getNwacStations } from './nwac.js'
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
    const [nwac, snotel] = await Promise.all([getNwacStations(), getSnotelStations()])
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
    summary.lastError = error.message
    console.error(error)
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

app.get('/api/stations', async (req, res) => {
  try {
    const source = String(req.query.source || 'all')
    if (source === 'nwac') {
      const stations = await getNwacStations()
      remember(stations)
      return res.json({ source, fetchedAt: Date.now(), stations })
    }
    if (source === 'snotel') {
      const stations = await getSnotelStations()
      remember(stations)
      return res.json({ source, fetchedAt: Date.now(), stations })
    }
    const [nwac, snotel] = await Promise.all([getNwacStations(), getSnotelStations()])
    remember(nwac)
    remember(snotel)
    res.json({ source: 'all', fetchedAt: Date.now(), stations: [...nwac, ...snotel] })
  } catch (error) {
    res.status(502).json({ error: error.message, stations: [] })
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
    const result = await refreshPlotted(ids, {
      hours,
      now,
      lookup: ensureStation,
      load: (station) => loadSeries(station, { force: true }),
      onLoaded: (station, series) => record(station, series),
    })
    bustForecast()
    bustAvalanche()
    res.json(result)
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message, stations: [] })
  }
})

app.get('/api/avalanche', (_req, res) => {
  res.json(avalanchePayload())
})

app.get('/api/forecast', (req, res) => {
  const ids = String(req.query.ids || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, 8)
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
      const station = await ensureStation(id)
      if (!station) {
        stations.push({ id, error: 'Unknown station' })
        continue
      }
      try {
        const series = await loadSeries(station, { acceptStale: true })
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
          fetchedAt: series.fetchedAt,
          observedAt: summarize(series).observedAt,
          stale: Boolean(series.stale),
          hours,
          points: projectWindow(series, start, end),
        })
      } catch (error) {
        stations.push({ id, name: station.name, source: station.source, hours, error: error.message })
      }
    }
    res.json({ hours, start, end, stations })
  } catch (error) {
    res.status(500).json({ error: error.message })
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
    const [nwac, snotel] = await Promise.all([getNwacStations(), getSnotelStations()])
    remember(nwac)
    remember(snotel)
    return [...nwac, ...snotel]
  })
})
