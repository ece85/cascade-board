import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  areaForStation,
  loadLifts,
  parseBachelorMarkdown,
  parseBaker,
  parseMeadowsCloudserv,
  parseMeadowsPoi,
  parseMission,
  parseSkibowl,
  parseSnoqualmie,
  parseTimberline,
  parseWhitePass,
  resetLiftCache,
} from './lifts.js'

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/lifts/${name}`, import.meta.url), 'utf8')
const NOW = Date.parse('2026-12-30T18:00:00.000Z')

function jsonResponse(body) {
  return {
    ok: true,
    status: 200,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : '') },
    json: async () => body,
    text: async () => JSON.stringify(body),
  }
}

function textResponse(body, type = 'text/html') {
  return {
    ok: true,
    status: 200,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? type : '') },
    json: async () => JSON.parse(body),
    text: async () => body,
  }
}

function robotsResponse() {
  return textResponse('User-agent: *\nAllow: /\n', 'text/plain')
}

test('station mapping uses the primary base station, with Alpental split from Snoqualmie Pass', () => {
  assert.equal(areaForStation('nwac:43')?.id, 'meadows')
  assert.equal(areaForStation('nwac:42'), null)
  assert.equal(areaForStation('nwac:41'), null)
  assert.equal(areaForStation('nwac:21')?.id, 'snoqualmie')
  assert.equal(areaForStation('nwac:1')?.id, 'alpental')
  assert.equal(areaForStation('nwac:5')?.id, 'baker')
  assert.equal(areaForStation('nwac:6'), null)
  assert.equal(areaForStation('snotel:815:OR:SNTL')?.id, 'bachelor')
  assert.equal(areaForStation('nwac:44')?.id, 'timberline')
  assert.equal(areaForStation('nwac:46')?.id, 'skibowl')
  assert.equal(areaForStation('nwac:37')?.id, 'whitepass')
  assert.equal(areaForStation('nwac:24')?.id, 'mission')
  assert.equal(areaForStation('nwac:28'), null)
  assert.equal(areaForStation('nwac:13'), null)
})

test('Meadows POI fixture keeps source lift and gate statuses', () => {
  const parsed = parseMeadowsPoi(JSON.parse(fixture('meadows-poi.json')))
  assert.equal(parsed.lifts.length, 11)
  assert.equal(parsed.lifts.find((row) => row.name === 'Vista Express')?.status, 'Forecast')
  assert.equal(parsed.lifts.find((row) => row.name === 'Cascade Express')?.status, 'Closed')
  assert.equal(parsed.gates.find((row) => row.name === 'Timberline Trail Gate')?.status, 'Closed')
  assert.equal(parsed.gates.find((row) => row.name === '1/2 Moon Bowl')?.status, 'Open')
  assert.equal(parsed.gates.find((row) => row.name === 'Super Bowl')?.area, 'Super Bowl')
  assert.equal(parsed.updatedAt, '2026-12-30T17:49:00.000Z')
})

test('Meadows fallback page reads the lift table and does not invent gate rows', () => {
  const parsed = parseMeadowsCloudserv(fixture('meadows-cloudserv.html'))
  assert.equal(parsed.lifts.length, 11)
  assert.equal(parsed.lifts.find((row) => row.name === 'Cascade Express')?.status, 'Closed')
  assert.equal(parsed.lifts.find((row) => row.name === 'Hood River Express')?.status, 'Open')
  assert.equal(parsed.gates.length, 0)
  assert.match(parsed.gatesNote, /does not list each gate/)
  assert.match(parsed.gatesNote, /Open Twilight to Lift line gates/)
})

test('Snoqualmie fixture keeps Alpental gates and Summit lifts', () => {
  const parsed = parseSnoqualmie(JSON.parse(fixture('snoqualmie.json')))
  assert.ok(parsed.lifts.some((row) => row.area === 'Alpental' && row.name === 'Armstrong Express' && row.status === 'Open'))
  assert.ok(parsed.gates.some((row) => row.name === 'Nash Gate' && row.status === 'Closed'))
  assert.ok(parsed.lifts.some((row) => row.area === 'Summit West'))
  assert.equal(parsed.updatedAt, '2026-12-30T17:44:18.000Z')
})

test('HTML and markdown fixtures keep the published lift status words', () => {
  const baker = parseBaker(fixture('baker.html'))
  assert.equal(baker.lifts.find((row) => row.name === 'Chair 1')?.status, 'Open')
  assert.equal(baker.lifts.find((row) => row.name === 'WS')?.status, 'Closed')
  assert.equal(baker.updatedAt, '2026-12-30T16:05:00.000Z')
  const bakerTagged = parseBaker(fixture('baker.html').replace('Last Updated  8:05 AM', '<span>Last Updated </span>8:05 AM'))
  assert.equal(bakerTagged.updatedAt, '2026-12-30T16:05:00.000Z')

  const bachelor = parseBachelorMarkdown(fixture('bachelor.md'))
  assert.equal(bachelor.lifts.find((row) => row.name === 'Summit')?.status, 'Closed')
  assert.equal(bachelor.lifts.some((row) => /Summer/.test(row.name)), false)

  const timberline = parseTimberline(fixture('timberline.html'), NOW)
  assert.equal(timberline.lifts.find((row) => row.name === 'Magic Mile')?.status, 'Weather Permitting')
  assert.equal(timberline.lifts.find((row) => row.name === 'Timber Tiger')?.status, 'Scheduled to Operate')
  assert.equal(timberline.updatedAt, '2026-12-30T14:37:00.000Z')

  const skibowl = parseSkibowl(fixture('skibowl.html'), NOW)
  assert.equal(skibowl.lifts.length, 8)
  assert.equal(skibowl.lifts[0].name, 'Upper Bowl Chair')
  assert.equal(skibowl.updatedAt, '2026-12-30T16:57:00.000Z')
  const skibowlLiveShape = parseSkibowl(
    `<style>.sbc-lifts{width:40%}</style><table class="sbc-weather"><tr><td>Date</td><td>December 30, 2026</td></tr></table>${fixture('skibowl.html')}`,
    NOW,
  )
  assert.equal(skibowlLiveShape.lifts[0].name, 'Upper Bowl Chair')
  assert.equal(skibowlLiveShape.lifts.some((row) => row.name === 'Date'), false)

  const white = parseWhitePass(fixture('whitepass.html'))
  assert.equal(white.lifts.length, 9)
  assert.equal(white.updatedAt, null)

  const mission = parseMission(fixture('mission.html'), NOW)
  assert.equal(mission.lifts.find((row) => row.name === '100 LAPS Rope Tow')?.status, 'Standby')
  assert.equal(mission.updatedAt, '2026-12-30T17:54:00.000Z')
})

test('a failed Meadows fetch uses the fallback lift table and caches the parsed result', async () => {
  resetLiftCache()
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(String(url))
    if (String(url).endsWith('/robots.txt')) return robotsResponse()
    if (String(url).includes('/api/weather/poi')) {
      return { ok: false, status: 503, headers: { get: () => '' }, text: async () => 'nope' }
    }
    if (String(url).includes('cloudserv.skihood.com')) return textResponse(fixture('meadows-cloudserv.html'))
    throw new Error(`unexpected ${url}`)
  }
  const first = await loadLifts(['nwac:43'], { fetchImpl, now: NOW, gapMs: 0 })
  assert.equal(first.stations['nwac:43'].status, 'ready')
  assert.equal(first.stations['nwac:43'].source, 'fallback')
  assert.equal(first.stations['nwac:43'].lifts.length, 11)
  assert.equal(first.stations['nwac:43'].gates.length, 0)
  const second = await loadLifts(['nwac:43'], { fetchImpl, now: NOW + 1000, gapMs: 0 })
  assert.equal(second.stations['nwac:43'].source, 'fallback')
  assert.equal(calls.filter((url) => url === 'https://cloudserv.skihood.com/' || url.startsWith('https://cloudserv.skihood.com/?')).length, 1)
  assert.equal(calls.filter((url) => url.includes('/api/weather/poi')).length, 1)
})

test('a later failure keeps the last good Meadows status and marks it unavailable', async () => {
  resetLiftCache()
  let fail = false
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/robots.txt')) return robotsResponse()
    if (fail) return { ok: false, status: 503, headers: { get: () => '' }, text: async () => 'nope' }
    if (String(url).includes('/api/weather/poi')) return jsonResponse(JSON.parse(fixture('meadows-poi.json')))
    throw new Error(`unexpected ${url}`)
  }
  const first = await loadLifts(['nwac:43'], { fetchImpl, now: NOW, gapMs: 0 })
  assert.equal(first.stations['nwac:43'].gates.length, 17)
  fail = true
  const stale = await loadLifts(['nwac:43'], { fetchImpl, now: NOW + 6 * 60 * 1000, gapMs: 0 })
  assert.equal(stale.stations['nwac:43'].status, 'stale')
  assert.equal(stale.stations['nwac:43'].stale, true)
  assert.match(stale.stations['nwac:43'].error, /unavailable/)
  assert.equal(stale.stations['nwac:43'].lifts.find((row) => row.name === 'Heather')?.status, 'Open')
  assert.equal(stale.stations['nwac:43'].updatedAt, first.stations['nwac:43'].updatedAt)
})

test('Snoqualmie Pass and Alpental share one resort fetch', async () => {
  resetLiftCache()
  let feeds = 0
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/robots.txt')) return robotsResponse()
    if (String(url).includes('/api/reportpal')) {
      feeds += 1
      return jsonResponse(JSON.parse(fixture('snoqualmie.json')))
    }
    throw new Error(`unexpected ${url}`)
  }
  const payload = await loadLifts(['nwac:21', 'nwac:1'], { fetchImpl, now: NOW, gapMs: 0 })
  assert.equal(feeds, 1)
  assert.ok(payload.stations['nwac:21'].lifts.every((row) => row.area !== 'Alpental'))
  assert.ok(payload.stations['nwac:1'].lifts.every((row) => row.area === 'Alpental'))
  assert.ok(payload.stations['nwac:1'].gates.some((row) => row.name === 'Nash Gate'))
  assert.equal(payload.stations['nwac:21'].gates.length, 0)
})

test('an unmapped station is omitted and a total failure does not invent status', async () => {
  resetLiftCache()
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/robots.txt')) return robotsResponse()
    return { ok: false, status: 503, headers: { get: () => '' }, text: async () => 'nope' }
  }
  const payload = await loadLifts(['nwac:42', 'nwac:43'], { fetchImpl, now: NOW, gapMs: 0 })
  assert.equal(payload.stations['nwac:42'], undefined)
  assert.equal(payload.stations['nwac:43'].status, 'unavailable')
  assert.deepEqual(payload.stations['nwac:43'].lifts, [])
  assert.match(payload.stations['nwac:43'].error, /unavailable/)
})
