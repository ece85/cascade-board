import { USER_AGENT } from './http.js'

export const LIFT_TTL_MS = 5 * 60 * 1000
export const LIFT_GAP_MS = 400
export const ROBOTS_TTL_MS = 6 * 60 * 60 * 1000

const cache = new Map()
const robotsCache = new Map()
const hostAt = new Map()
const hostDelay = new Map()

export const AREAS = [
  {
    id: 'meadows',
    name: 'Mt. Hood Meadows',
    stations: ['nwac:43'],
    sourceUrl: 'https://www.skihood.com/mountain-report',
    sourceLabel: 'Mt. Hood Meadows mountain report',
    primary: 'https://www.skihood.com/api/weather/poi?include=Nordic%20Center,Lifts,Parking%20Lots,Access%20Gates,TERRAIN_PARKS',
    fallback: 'https://cloudserv.skihood.com/',
    parsePrimary: parseMeadowsPoi,
    parseFallback: parseMeadowsCloudserv,
  },
  {
    id: 'snoqualmie',
    name: 'Summit at Snoqualmie',
    stations: ['nwac:21'],
    areaNames: ['Summit West', 'Summit Central', 'Summit East'],
    sourceUrl: 'https://www.summitatsnoqualmie.com/mountain-report',
    sourceLabel: 'Summit at Snoqualmie mountain report',
    primary: 'https://www.summitatsnoqualmie.com/api/reportpal?resortName=summit&useReportPal=true',
    parsePrimary: parseSnoqualmie,
    cacheKey: 'snoqualmie-feed',
  },
  {
    id: 'alpental',
    name: 'Alpental',
    stations: ['nwac:1'],
    areaNames: ['Alpental'],
    sourceUrl: 'https://www.summitatsnoqualmie.com/mountain-report',
    sourceLabel: 'Summit at Snoqualmie mountain report',
    primary: 'https://www.summitatsnoqualmie.com/api/reportpal?resortName=summit&useReportPal=true',
    parsePrimary: parseSnoqualmie,
    cacheKey: 'snoqualmie-feed',
  },
  {
    id: 'baker',
    name: 'Mt. Baker',
    stations: ['nwac:5'],
    sourceUrl: 'https://www.mtbaker.us/snow-report/',
    sourceLabel: 'Mt. Baker snow report',
    primary: 'https://www.mtbaker.us/snow-report/',
    parsePrimary: parseBaker,
  },
  {
    id: 'bachelor',
    name: 'Mt. Bachelor',
    stations: ['snotel:815:OR:SNTL'],
    sourceUrl: 'https://www.mtbachelor.com/the-mountain/lift-trail-report/',
    sourceLabel: 'Mt. Bachelor lift report',
    primary: 'https://api.mtbachelor.com/api/v1/dor/agent-friendly/lifts',
    parsePrimary: parseBachelorMarkdown,
    note: 'Three Creeks Meadow is the nearest SNOTEL in the catalog, about 11 miles from the ski area. NWAC has no Bachelor station.',
  },
  {
    id: 'timberline',
    name: 'Timberline',
    stations: ['nwac:44'],
    sourceUrl: 'https://timberlinelodge.com/conditions/',
    sourceLabel: 'Timberline conditions',
    primary: 'https://timberlinelodge.com/conditions/',
    parsePrimary: parseTimberline,
  },
  {
    id: 'skibowl',
    name: 'Mt. Hood Skibowl',
    stations: ['nwac:46'],
    sourceUrl: 'https://skibowl.com/winter-condition-and-lift-status/',
    sourceLabel: 'Mt. Hood Skibowl lift status',
    primary: 'https://skibowl.com/winter-condition-and-lift-status/',
    parsePrimary: parseSkibowl,
  },
  {
    id: 'whitepass',
    name: 'White Pass',
    stations: ['nwac:37'],
    sourceUrl: 'https://skiwhitepass.com/the-mountain/hours-and-lifts',
    sourceLabel: 'White Pass hours and lifts',
    primary: 'https://skiwhitepass.com/the-mountain/hours-and-lifts',
    parsePrimary: parseWhitePass,
  },
  {
    id: 'mission',
    name: 'Mission Ridge',
    stations: ['nwac:24'],
    sourceUrl: 'https://www.missionridge.com/mountain-report/',
    sourceLabel: 'Mission Ridge mountain report',
    primary: 'https://www.missionridge.com/mountain-report/',
    parsePrimary: parseMission,
  },
]

const AREA_BY_STATION = new Map()
for (const area of AREAS) {
  for (const station of area.stations) AREA_BY_STATION.set(station, area)
}

export const LIFT_STATION_IDS = [...AREA_BY_STATION.keys()]

export function areaForStation(stationId) {
  return AREA_BY_STATION.get(stationId) || null
}

export function resetLiftCache() {
  cache.clear()
  robotsCache.clear()
  hostAt.clear()
  hostDelay.clear()
}

function decode(text) {
  return String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

function labelStatus(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  const upper = raw.toUpperCase()
  if (upper === 'OPEN') return 'Open'
  if (upper === 'CLOSED') return 'Closed'
  if (upper === 'FORECAST') return 'Forecast'
  if (upper === 'OUT_OF_PERIOD') return 'Out of period'
  if (upper === 'HOLD') return 'Hold'
  if (upper === 'SCHEDULED') return 'Scheduled'
  if (upper === 'STANDBY') return 'Standby'
  return raw
}

function item(kind, name, status, extra = {}) {
  const cleanName = decode(name)
  const cleanStatus = labelStatus(decode(status))
  if (!cleanName || !cleanStatus) return null
  return {
    kind,
    name: cleanName,
    status: cleanStatus,
    detail: extra.detail ? decode(extra.detail) : '',
    area: extra.area || '',
  }
}

function latestIso(values) {
  let best = null
  for (const value of values) {
    const ms = Date.parse(value)
    if (!Number.isFinite(ms)) continue
    if (best == null || ms > best) best = ms
  }
  return best == null ? null : new Date(best).toISOString()
}

function monthIndex(name) {
  return ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'].indexOf(
    String(name || '').toLowerCase(),
  ) + 1
}

function hour24(hour, ampm) {
  let value = Number(hour) % 12
  if (String(ampm).toLowerCase() === 'pm') value += 12
  return value
}

function pacificYear(now) {
  return Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric' }).format(new Date(now)),
  )
}

function zonedIso(year, month, day, hour, minute) {
  const guess = Date.UTC(year, month - 1, day, hour + 8, minute)
  const shown = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(guess))
  const part = (type) => Number(shown.find((entry) => entry.type === type)?.value)
  const deltaMin = (hour - part('hour')) * 60 + (minute - part('minute'))
  return new Date(guess + deltaMin * 60 * 1000).toISOString()
}

function pacificGuess(text, now = Date.now()) {
  const raw = String(text || '')
  const mission = raw.match(/Last updated:\s*(\d{1,2}):(\d{2})(?::\d{2})?,\s*(\d{4})-(\d{2})-(\d{2})/i)
  if (mission) {
    return zonedIso(Number(mission[3]), Number(mission[4]), Number(mission[5]), Number(mission[1]), Number(mission[2]))
  }
  const timber = raw.match(
    /Updated\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{1,2}):(\d{2})\s*(am|pm)/i,
  )
  if (timber) {
    return zonedIso(pacificYear(now), monthIndex(timber[1]), Number(timber[2]), hour24(timber[3], timber[5]), Number(timber[4]))
  }
  const ski = raw.match(
    /updated\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})\s+at\s+(\d{1,2}):(\d{2})\s*(am|pm)/i,
  )
  if (ski) {
    return zonedIso(pacificYear(now), monthIndex(ski[1]), Number(ski[2]), hour24(ski[3], ski[5]), Number(ski[4]))
  }
  return null
}

function messageOf(poi) {
  const data = poi?.messagePoi?.data
  if (!Array.isArray(data) || !data.length) return ''
  return data[0]?.data || ''
}

function collectGates(sector, gates, stamps, seen) {
  if (!sector) return
  const area = sector.name || ''
  for (const gate of sector.trails || []) {
    const key = `${area}:${decode(gate.name)}`
    if (seen.has(key)) continue
    const row = item('gate', gate.name, gate.openingStatus, { detail: messageOf(gate), area })
    if (!row) continue
    seen.add(key)
    gates.push(row)
    if (gate.lastModified) stamps.push(gate.lastModified)
  }
  for (const child of sector.children || []) collectGates(child, gates, stamps, seen)
}

export function parseMeadowsPoi(payload) {
  const sectors = Array.isArray(payload?.data) ? payload.data : []
  const lifts = []
  const gates = []
  const stamps = []
  const seen = new Set()
  for (const sector of sectors) {
    if (sector?.name === 'Lifts') {
      for (const lift of sector.lifts || []) {
        const row = item('lift', lift.name, lift.openingStatus, { detail: messageOf(lift) })
        if (row) lifts.push(row)
        if (lift.lastModified) stamps.push(lift.lastModified)
      }
    }
    if (['Heather Canyon Gates', 'Private Reserve', 'Super Bowl', 'Access Gates'].includes(sector?.name)) {
      collectGates(sector, gates, stamps, seen)
    }
  }
  if (!lifts.length) throw new Error('Meadows lift feed had no lifts')
  return { lifts, gates, updatedAt: latestIso(stamps), gatesNote: '' }
}

export function parseMeadowsCloudserv(html) {
  const text = String(html || '')
  const start = text.search(/Today's Lift Operations/i)
  const slice = start >= 0 ? text.slice(start, start + 16000) : text
  const lifts = []
  for (const row of slice.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const klass = (row.match(/class="([^"]*)"/) || [])[1] || ''
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => decode(match[1]))
    if (cells.length < 2 || !cells[0] || cells[0] === 'Lift') continue
    let status = ''
    if (/\bclosed\b/i.test(klass) || /^closed$/i.test(cells[1])) status = 'Closed'
    else if (/\bstandby\b/i.test(klass)) status = 'Standby'
    else if (/\bopen\b/i.test(klass)) status = 'Open'
    else status = cells[1]
    const parsed = item('lift', cells[0], status, { detail: cells[2] || (status === 'Open' ? cells[1] : '') })
    if (parsed) lifts.push(parsed)
  }
  if (!lifts.length) throw new Error('Meadows fallback page had no lift table')
  const gateNote = decode((text.match(/Heather Canyon Gates[\s\S]{0,220}/i) || [''])[0]).slice(0, 220)
  return {
    lifts,
    gates: [],
    updatedAt: null,
    gatesNote: gateNote
      ? `The fallback page does not list each gate. ${gateNote}`
      : 'The fallback page does not list each gate.',
  }
}

export function parseSnoqualmie(payload) {
  const areas = payload?.facilities?.areas?.area
  if (!Array.isArray(areas)) throw new Error('Snoqualmie feed had no areas')
  const lifts = []
  const gates = []
  for (const area of areas) {
    for (const lift of area?.lifts?.lift || []) {
      const hours = lift.openTime && lift.closeTime ? `${lift.openTime}–${lift.closeTime}` : ''
      const row = item('lift', lift.name, lift.status, { detail: lift.comment || hours, area: area.name })
      if (row) lifts.push(row)
    }
    for (const gate of area?.gates?.gate || []) {
      const row = item('gate', gate.name, gate.status, { area: area.name })
      if (row) gates.push(row)
    }
  }
  if (!lifts.length) throw new Error('Snoqualmie feed had no lifts')
  const updated = payload.liftsUpdated || payload.updated || null
  const updatedMs = updated ? Date.parse(updated) : NaN
  return { lifts, gates, updatedAt: Number.isFinite(updatedMs) ? new Date(updatedMs).toISOString() : null, gatesNote: '' }
}

export function parseBachelorMarkdown(text) {
  const lifts = []
  for (const line of String(text || '').split('\n')) {
    if (!line.startsWith('|') || line.includes('---') || /\|\s*Name\s*\|/.test(line)) continue
    const cells = line.split('|').map((cell) => cell.trim()).filter(Boolean)
    if (cells.length < 3) continue
    if (/\(Summer\)/i.test(cells[0])) continue
    const hours = cells[5] && cells[5] !== 'N/A' ? cells[5] : ''
    const notes = cells[6] && cells[6] !== 'N/A' ? cells[6] : ''
    const row = item('lift', cells[0], cells[2], {
      detail: [cells[1], hours, notes].filter(Boolean).join(' · '),
      area: cells[1],
    })
    if (row) lifts.push(row)
  }
  if (!lifts.length) throw new Error('Bachelor lift table had no lifts')
  return { lifts, gates: [], updatedAt: null, gatesNote: '' }
}

function tableRows(html) {
  return [...String(html || '').matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((match) => {
    const cells = [...match[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((cell) => decode(cell[1]))
    return { html: match[0], cells }
  })
}

export function parseTimberline(html, now = Date.now()) {
  const lifts = []
  let inLifts = false
  for (const row of tableRows(html)) {
    if (row.cells[0] === 'Lifts' && row.cells[1] === 'Status') {
      inLifts = true
      continue
    }
    if (inLifts && (row.cells[0] === 'Terrain Parks' || row.cells[0] === 'Shuttle & Parking Lots')) break
    if (!inLifts || row.cells.length < 2) continue
    const parsed = item('lift', row.cells[0], row.cells[1], { detail: row.cells[3] || row.cells[2] || '' })
    if (parsed) lifts.push(parsed)
  }
  if (!lifts.length) throw new Error('Timberline page had no lift table')
  return { lifts, gates: [], updatedAt: pacificGuess(html, now), gatesNote: '' }
}

export function parseSkibowl(html, now = Date.now()) {
  const text = String(html || '')
  const table = text.match(/<table[^>]*sbc-lifts[^>]*>[\s\S]*?<\/table>/i)
  const slice = table ? table[0] : ''
  const lifts = []
  for (const row of tableRows(slice)) {
    if (row.cells.length < 2 || row.cells[0] === 'Lift') continue
    const parsed = item('lift', row.cells[0], row.cells[1], { detail: row.cells[2] || '' })
    if (parsed) lifts.push(parsed)
  }
  if (!lifts.length) throw new Error('Skibowl page had no lift table')
  return { lifts, gates: [], updatedAt: pacificGuess(html, now), gatesNote: '' }
}

export function parseWhitePass(html) {
  const lifts = []
  for (const row of tableRows(html)) {
    if (row.cells.length < 2 || row.cells[0] === 'Lifts') continue
    if (!/^(OPEN|CLOSED|HOLD|SCHEDULED|STANDBY)$/i.test(row.cells[1])) continue
    const parsed = item('lift', row.cells[0], row.cells[1], { detail: row.cells[4] ? `${row.cells[4]} vertical` : '' })
    if (parsed) lifts.push(parsed)
  }
  if (!lifts.length) throw new Error('White Pass page had no lift table')
  return { lifts, gates: [], updatedAt: null, gatesNote: '' }
}

export function parseMission(html, now = Date.now()) {
  const lifts = []
  let inLifts = false
  for (const row of tableRows(html)) {
    if (row.cells[0] === 'Lift' && row.cells[1] === 'Status') {
      inLifts = true
      continue
    }
    if (inLifts && row.cells[0] === 'Difficulty') break
    if (!inLifts || row.cells.length < 2) continue
    const parsed = item('lift', row.cells[0], row.cells[1])
    if (parsed) lifts.push(parsed)
  }
  if (!lifts.length) throw new Error('Mission Ridge page had no lift table')
  return { lifts, gates: [], updatedAt: pacificGuess(html, now), gatesNote: '' }
}

export function parseBaker(html) {
  const lifts = []
  for (const row of tableRows(html)) {
    const nameMatch = row.html.match(/class="(?:chair-num|tow-num)">([^<]+)</) || row.html.match(/class="fz">([\s\S]*?)<\/span>/)
    const statusMatch = row.html.match(/class="sr-only">([^<]+)</)
    if (!nameMatch || !statusMatch) continue
    const name = decode(nameMatch[1]).replace(/\s+/g, ' ')
    const hours = row.cells.find((cell) => /\d/.test(cell) && /am|pm|-/i.test(cell)) || ''
    const label = name === 'Feature Zone' ? name : /^\d+$/.test(name) ? `Chair ${name}` : name
    const parsed = item('lift', label, statusMatch[1], { detail: hours })
    if (parsed) lifts.push(parsed)
  }
  if (!lifts.length) throw new Error('Mt. Baker page had no lift table')
  const plain = decode(html)
  const date = plain.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}/)
  const time = plain.match(/Last Updated\s+(\d{1,2}):(\d{2})\s*(AM|PM)/i)
  let updatedAt = null
  if (date && time) {
    const parts = date[0].match(/([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})/)
    updatedAt = zonedIso(Number(parts[3]), monthIndex(parts[1]), Number(parts[2]), hour24(time[1], time[3]), Number(time[2]))
  }
  return { lifts, gates: [], updatedAt, gatesNote: '' }
}

function parseRobots(text) {
  const lines = String(text || '').split(/\r?\n/)
  let inStar = false
  let sawAgent = false
  const disallow = []
  let crawlDelay = 0
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    const agent = line.match(/^user-agent:\s*(.+)$/i)
    if (agent) {
      inStar = agent[1].trim() === '*'
      sawAgent = true
      continue
    }
    if (!sawAgent || !inStar) continue
    const delay = line.match(/^crawl-delay:\s*(\d+(?:\.\d+)?)/i)
    if (delay) crawlDelay = Math.max(crawlDelay, Number(delay[1]) * 1000)
    const blocked = line.match(/^disallow:\s*(\S*)/i)
    if (blocked && blocked[1]) disallow.push(blocked[1])
  }
  for (const raw of lines) {
    const delay = raw.replace(/#.*$/, '').trim().match(/^crawl-delay:\s*(\d+(?:\.\d+)?)/i)
    if (delay) crawlDelay = Math.max(crawlDelay, Number(delay[1]) * 1000)
  }
  return { disallow, crawlDelay }
}

function pathAllowed(robots, pathname) {
  return !(robots?.disallow || []).some((rule) => pathname === rule || pathname.startsWith(rule))
}

async function robotsFor(url, fetchImpl, now) {
  const host = new URL(url).origin
  const hit = robotsCache.get(host)
  if (hit && now - hit.at < ROBOTS_TTL_MS) return hit.robots
  try {
    const response = await fetchImpl(`${host}/robots.txt`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/plain' },
      signal: AbortSignal.timeout(8000),
    })
    const text = response.ok ? await response.text() : ''
    const robots = /user-agent:|disallow:|crawl-delay:/i.test(text) ? parseRobots(text) : { disallow: [], crawlDelay: 0 }
    robotsCache.set(host, { at: now, robots })
    hostDelay.set(host, Math.max(LIFT_GAP_MS, robots.crawlDelay || 0))
    return robots
  } catch {
    const robots = { disallow: [], crawlDelay: 0 }
    robotsCache.set(host, { at: now, robots })
    return robots
  }
}

async function politeFetch(url, fetchImpl, { now = Date.now(), gapMs } = {}) {
  const robots = await robotsFor(url, fetchImpl, now)
  const path = new URL(url).pathname || '/'
  if (!pathAllowed(robots, path)) {
    const error = new Error(`robots.txt disallows ${path}`)
    error.status = 403
    throw error
  }
  const host = new URL(url).origin
  const waitNeed = gapMs == null ? hostDelay.get(host) || LIFT_GAP_MS : gapMs
  const last = hostAt.get(host) || 0
  const wait = waitNeed - (Date.now() - last)
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  hostAt.set(host, Date.now())
  const response = await fetchImpl(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json, text/html, text/plain;q=0.9',
    },
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status} for ${url}`)
    error.status = response.status
    throw error
  }
  const type = response.headers.get('content-type') || ''
  if (type.includes('json')) return response.json()
  return response.text()
}

async function readArea(area, fetchImpl, now, gapMs) {
  const key = area.cacheKey || area.id
  const hit = cache.get(key)
  if (hit?.payload && now - hit.at < LIFT_TTL_MS) return hit
  let parsed = null
  let source = 'primary'
  let error = null
  try {
    const body = await politeFetch(area.primary, fetchImpl, { now, gapMs })
    parsed = area.parsePrimary(body, now)
  } catch (primaryError) {
    error = primaryError
    if (area.fallback && area.parseFallback) {
      try {
        const body = await politeFetch(area.fallback, fetchImpl, { now, gapMs })
        parsed = area.parseFallback(body, now)
        source = 'fallback'
        error = null
      } catch (fallbackError) {
        error = fallbackError
      }
    }
  }
  if (parsed) {
    const payload = {
      ...parsed,
      source,
      fetchedAt: new Date(now).toISOString(),
    }
    const entry = { at: now, payload, lastGood: payload }
    cache.set(key, entry)
    return entry
  }
  if (hit?.lastGood) {
    const entry = { at: hit.at, payload: null, lastGood: hit.lastGood, error: error?.message || 'Lift status unavailable' }
    cache.set(key, entry)
    return entry
  }
  const entry = { at: now, payload: null, lastGood: null, error: error?.message || 'Lift status unavailable' }
  cache.set(key, entry)
  return entry
}

function present(area, entry) {
  const good = entry.payload || entry.lastGood
  const base = {
    stationIds: area.stations,
    areaId: area.id,
    areaName: area.name,
    sourceUrl: area.sourceUrl,
    sourceLabel: area.sourceLabel,
    note: area.note || '',
  }
  if (!good) {
    return {
      ...base,
      status: 'unavailable',
      lifts: [],
      gates: [],
      gatesNote: '',
      updatedAt: null,
      fetchedAt: null,
      stale: false,
      error: 'Lift and gate status is unavailable',
    }
  }
  const lifts = area.areaNames ? good.lifts.filter((row) => area.areaNames.includes(row.area)) : good.lifts
  const gates = area.areaNames ? good.gates.filter((row) => area.areaNames.includes(row.area)) : good.gates
  return {
    ...base,
    status: entry.payload ? 'ready' : 'stale',
    lifts,
    gates,
    gatesNote: good.gatesNote || '',
    updatedAt: good.updatedAt,
    fetchedAt: good.fetchedAt,
    source: good.source,
    stale: !entry.payload,
    error: entry.payload ? null : 'Lift and gate status is unavailable',
  }
}

export async function loadLifts(stationIds, { fetchImpl = fetch, now = Date.now(), gapMs } = {}) {
  const ids = [...new Set((stationIds || []).map((id) => String(id).trim()).filter(Boolean))].slice(0, 8)
  const stations = {}
  const fetched = new Map()
  for (const id of ids) {
    const area = areaForStation(id)
    if (!area) continue
    const key = area.cacheKey || area.id
    if (!fetched.has(key)) fetched.set(key, await readArea(area, fetchImpl, now, gapMs))
    stations[id] = present(area, fetched.get(key))
  }
  return { status: 'ready', stations, fetchedAt: new Date(now).toISOString() }
}
