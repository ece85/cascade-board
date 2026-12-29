import assert from 'node:assert/strict'
import test from 'node:test'
import {
  IEM_INTENSITY,
  INTENSITY_LAYER,
  NOAA_HOSTS,
  TYPE_LAYER,
  loadRadar,
  loopFrames,
  nearestTime,
  parseWmsTimes,
  radarFromHosts,
  resetRadarCache,
  wmsEndpoint,
} from './radar.js'

const TYPE_XML = `<?xml version="1.0"?>
<WMS_Capabilities>
  <Capability>
    <Layer>
      <Name>conus_pcpn_typ</Name>
      <Dimension name="time" units="ISO8601">2026-12-29T16:00:00.000Z,2026-12-29T16:02:00.000Z,2026-12-29T16:04:00.000Z</Dimension>
    </Layer>
  </Capability>
</WMS_Capabilities>`

const INTENSITY_XML = `<?xml version="1.0"?>
<WMS_Capabilities>
  <Capability>
    <Layer>
      <Name>conus_bref_qcd</Name>
      <Dimension name="time" units="ISO8601">2026-12-29T15:59:36.000Z,2026-12-29T16:01:40.000Z,2026-12-29T16:03:50.000Z</Dimension>
    </Layer>
  </Capability>
</WMS_Capabilities>`

function xmlResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  }
}

test('WMS capabilities expose the radar time list', () => {
  assert.deepEqual(parseWmsTimes(TYPE_XML), [
    '2026-12-29T16:00:00.000Z',
    '2026-12-29T16:02:00.000Z',
    '2026-12-29T16:04:00.000Z',
  ])
  assert.deepEqual(parseWmsTimes('<WMS_Capabilities></WMS_Capabilities>'), [])
})

test('loop frames keep the newest radar scans and match intensity to type time', () => {
  const times = Array.from({ length: 12 }, (_, index) => `2026-12-29T16:${String(index * 2).padStart(2, '0')}:00.000Z`)
  assert.deepEqual(loopFrames(times, 3), times.slice(-3))
  assert.equal(nearestTime(['2026-12-29T16:01:40.000Z', '2026-12-29T16:03:50.000Z'], '2026-12-29T16:04:00.000Z'), '2026-12-29T16:03:50.000Z')
})

test('NOAA hosts publish precip type and reflectivity WMS endpoints', () => {
  assert.equal(wmsEndpoint(NOAA_HOSTS[0], TYPE_LAYER), 'https://opengeo.ncep.noaa.gov/geoserver/conus/conus_pcpn_typ/ows')
  assert.equal(wmsEndpoint(NOAA_HOSTS[1], INTENSITY_LAYER), 'https://preview-opengeo.ncep.noaa.gov/geoserver/conus/conus_bref_qcd/ows')
  assert.match(IEM_INTENSITY.url, /nexrad-n0q-900913/)
})

test('radar metadata keeps the real precip-type product and an intensity fallback', () => {
  const payload = radarFromHosts({
    host: NOAA_HOSTS[0],
    typeTimes: parseWmsTimes(TYPE_XML),
    intensityTimes: parseWmsTimes(INTENSITY_XML),
    fallbackHost: NOAA_HOSTS[1],
    fallbackTypeTimes: parseWmsTimes(TYPE_XML),
    fallbackIntensityTimes: parseWmsTimes(INTENSITY_XML),
  })
  assert.equal(payload.status, 'ready')
  assert.equal(payload.type.layer, TYPE_LAYER)
  assert.equal(payload.intensity.layer, INTENSITY_LAYER)
  assert.equal(payload.observedAt, '2026-12-29T16:04:00.000Z')
  assert.equal(payload.fallback.host, 'preview')
  assert.equal(payload.intensityFallback.url, IEM_INTENSITY.url)
  assert.equal(payload.typeLegend.find((item) => item.id === 'S').label, 'Snow')
})

test('the preview host is used when the primary OpenGeo capabilities fail', async () => {
  resetRadarCache()
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    if (String(url).includes('opengeo.ncep.noaa.gov') && !String(url).includes('preview-opengeo')) {
      return xmlResponse('nope', 503)
    }
    if (String(url).includes(TYPE_LAYER)) return xmlResponse(TYPE_XML)
    return xmlResponse(INTENSITY_XML)
  }
  const payload = await loadRadar({ fetchImpl, now: 1, force: true })
  assert.equal(payload.host, 'preview')
  assert.equal(payload.status, 'ready')
  assert.equal(payload.type.layer, TYPE_LAYER)
  assert.ok(calls.some((url) => url.includes('preview-opengeo.ncep.noaa.gov')))
})

test('IEM intensity is the last resort when both NOAA hosts fail', async () => {
  resetRadarCache()
  const fetchImpl = async () => xmlResponse('down', 502)
  const payload = await loadRadar({ fetchImpl, now: 2, force: true })
  assert.equal(payload.status, 'intensity-only')
  assert.equal(payload.type, null)
  assert.equal(payload.intensity.url, IEM_INTENSITY.url)
  assert.match(payload.note, /intensity only/)
  assert.equal(payload.fill, null)
})

test('radar metadata includes a current HRRR fill and drops a stale one', async () => {
  resetRadarCache()
  const now = Date.parse('2026-12-29T17:58:00Z')
  const fetchImpl = async (url) => {
    const href = String(url)
    if (href.includes('refp_1080.json')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            model_init_utc: '2026-12-29T16:00:00Z',
            forecast_minute: 1080,
            model_forecast_utc: '2026-12-30T10:00:00Z',
          }),
      }
    }
    if (href.includes('refp_0120.json')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            model_init_utc: '2026-12-29T16:00:00Z',
            forecast_minute: 120,
            model_forecast_utc: '2026-12-29T18:00:00Z',
          }),
      }
    }
    if (href.includes(TYPE_LAYER)) return xmlResponse(TYPE_XML)
    return xmlResponse(INTENSITY_XML)
  }
  const payload = await loadRadar({ fetchImpl, now, force: true })
  assert.equal(payload.fill.forecastMinute, 120)
  assert.match(payload.fill.url, /REFP-F0120-202612291600/)
  assert.match(payload.attribution, /HRRR/)
})
