import { METRICS, STATS as STAT_LIST } from './format'
import { normalizeModel } from './models'

const STORAGE_KEY = 'cascade-board-v1'

export const DEFAULT_STATE = {
  view: 'map',
  source: 'all',
  range: '7d',
  metrics: ['newsnow', 'depth', 'temp', 'wind'],
  selected: ['nwac:43', 'nwac:35', 'snotel:804:WA:SNTL'],
  stat: 'snow7d',
  basemap: 'topo',
  model: 'gfs_pgrb2_0p25',
  open: [],
  radarCollapsed: [],
  liftsCollapsed: [],
}

const VIEWS = new Set(['map', 'plots'])
const SOURCES = new Set(['all', 'nwac', 'snotel', 'ski'])

export const SOURCE_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'nwac', label: 'NWAC' },
  { id: 'snotel', label: 'SNOTEL' },
  { id: 'ski', label: 'Ski resorts' },
]
const RANGES = new Set(['24h', '3d', '7d', '10d', '14d'])
const STATS = new Set(STAT_LIST.map((item) => item.id))
const BASEMAPS = new Set(['topo', 'usgs', 'streets', 'satellite'])
const METRIC_IDS = new Set(METRICS.map((metric) => metric.id))

function cleanMetrics(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',')
  const metrics = list.map((item) => String(item).trim()).filter((item) => METRIC_IDS.has(item))
  return metrics.length ? metrics : DEFAULT_STATE.metrics
}

function cleanSelected(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',')
  return list.map((item) => String(item).trim()).filter(Boolean).slice(0, 8)
}

function cleanOpen(value) {
  if (value == null) return []
  const list = Array.isArray(value) ? value : String(value).split(',')
  return [...new Set(list.map((item) => String(item).trim()).filter(Boolean))].slice(0, 8)
}

function cleanRadarCollapsed(value) {
  if (value == null) return []
  const list = Array.isArray(value) ? value : String(value).split(',')
  return [...new Set(list.map((item) => String(item).trim()).filter(Boolean))].slice(0, 40)
}

function savedRadarCollapsed() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    return cleanRadarCollapsed(saved?.radarCollapsed)
  } catch {
    return []
  }
}

function savedLiftsCollapsed() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    return cleanRadarCollapsed(saved?.liftsCollapsed)
  } catch {
    return []
  }
}

function decode(params) {
  return {
    view: VIEWS.has(params.get('view')) ? params.get('view') : DEFAULT_STATE.view,
    source: SOURCES.has(params.get('src')) ? params.get('src') : DEFAULT_STATE.source,
    range: RANGES.has(params.get('r')) ? params.get('r') : DEFAULT_STATE.range,
    metrics: params.has('m') ? cleanMetrics(params.get('m')) : DEFAULT_STATE.metrics,
    selected: params.has('s') ? cleanSelected(params.get('s')) : DEFAULT_STATE.selected,
    stat: STATS.has(params.get('stat')) ? params.get('stat') : DEFAULT_STATE.stat,
    basemap: BASEMAPS.has(params.get('b')) ? params.get('b') : DEFAULT_STATE.basemap,
    model: normalizeModel(params.get('model')),
    open: params.has('open') ? cleanOpen(params.get('open')) : DEFAULT_STATE.open,
  }
}

export function loadState() {
  const params = new URLSearchParams(window.location.search)
  if (['view', 'src', 'r', 'm', 's', 'stat', 'b', 'open', 'model'].some((key) => params.has(key))) {
    return { ...decode(params), radarCollapsed: savedRadarCollapsed(), liftsCollapsed: savedLiftsCollapsed() }
  }
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    if (saved && typeof saved === 'object') {
      return {
        ...DEFAULT_STATE,
        ...saved,
        view: VIEWS.has(saved.view) ? saved.view : DEFAULT_STATE.view,
        source: SOURCES.has(saved.source) ? saved.source : DEFAULT_STATE.source,
        range: RANGES.has(saved.range) ? saved.range : DEFAULT_STATE.range,
        stat: STATS.has(saved.stat) ? saved.stat : DEFAULT_STATE.stat,
        basemap: BASEMAPS.has(saved.basemap) ? saved.basemap : DEFAULT_STATE.basemap,
        model: normalizeModel(saved.model),
        metrics: cleanMetrics(saved.metrics || DEFAULT_STATE.metrics),
        selected: cleanSelected(saved.selected || DEFAULT_STATE.selected),
        open: cleanOpen(saved.open),
        radarCollapsed: cleanRadarCollapsed(saved.radarCollapsed),
        liftsCollapsed: cleanRadarCollapsed(saved.liftsCollapsed),
      }
    }
  } catch {
    /* ignore broken local storage */
  }
  return DEFAULT_STATE
}

export function persistState(state) {
  const params = new URLSearchParams()
  params.set('view', state.view)
  params.set('src', state.source)
  params.set('r', state.range)
  params.set('m', state.metrics.join(','))
  params.set('s', state.selected.join(','))
  params.set('stat', state.stat)
  params.set('b', state.basemap)
  params.set('model', normalizeModel(state.model))
  params.set('open', (state.open || []).join(','))
  const next = `${window.location.pathname}?${params.toString()}`
  const current = `${window.location.pathname}${window.location.search}`
  if (next !== current) window.history.replaceState(null, '', next)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
}
