import { projectWindow, summarize } from './derive.js'

export function normalizeIds(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',')
  return [...new Set(list.map((item) => String(item).trim()).filter(Boolean))].slice(0, 8)
}

function latestObservation(points) {
  let observedAt = null
  for (const point of points || []) {
    if (point?.t == null) continue
    if (observedAt == null || point.t > observedAt) observedAt = point.t
  }
  return observedAt
}

export async function refreshPlotted(ids, { lookup, load, hours = 168, now = Date.now(), onLoaded } = {}) {
  const unique = normalizeIds(ids)
  const end = now
  const start = end - hours * 60 * 60 * 1000
  const stations = []
  for (const id of unique) {
    const station = await lookup(id)
    if (!station) {
      stations.push({ id, error: 'Unknown station' })
      continue
    }
    try {
      const series = await load(station)
      if (onLoaded) onLoaded(station, series)
      const summary = summarize(series, now)
      stations.push({
        id: station.id,
        name: series.name || station.name,
        source: station.source,
        elevationFt: station.elevationFt ?? null,
        lat: station.lat,
        lon: station.lon,
        state: station.state || null,
        archived: Boolean(station.archived),
        notes: series.notes || [],
        upperSnow: series.upperSnow || null,
        fetchedAt: series.fetchedAt || now,
        observedAt: summary.observedAt || latestObservation(series.points),
        stale: Boolean(series.stale),
        limited: Boolean(series.limited),
        hours,
        points: projectWindow(series, start, end),
        summary: {
          ...summary,
          fetchedAt: series.fetchedAt || now,
          stale: Boolean(series.stale),
          error: null,
        },
      })
    } catch (error) {
      stations.push({ id, name: station.name, source: station.source, hours, error: error.message })
    }
  }
  return { ok: true, scope: 'plots', ids: unique, stations }
}
