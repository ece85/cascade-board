import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FILL_MAX_SKEW_MS,
  fillFromMeta,
  hrrrMinuteNear,
  hrrrStamp,
  hrrrTileUrl,
  loadHrrrFill,
} from './hrrr-fill.js'

const INIT = '2026-12-29T16:00:00Z'
const NOW = Date.parse('2026-12-29T17:58:00Z')

test('HRRR fill picks the forecast minute nearest now', () => {
  assert.equal(hrrrStamp(INIT), '202612291600')
  assert.equal(hrrrMinuteNear(INIT, NOW), 120)
  assert.equal(
    hrrrTileUrl(INIT, 120),
    'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/hrrr::REFP-F0120-202612291600/{z}/{x}/{y}.png',
  )
})

test('HRRR fill is kept only when its valid time is close to now', () => {
  const current = fillFromMeta(
    { model_init_utc: INIT, forecast_minute: 120, model_forecast_utc: '2026-12-29T18:00:00Z' },
    NOW,
  )
  assert.equal(current.validAt, '2026-12-29T18:00:00.000Z')
  assert.match(current.url, /REFP-F0120-202612291600/)
  assert.equal(current.legend.find((item) => item.id === 'snow').label, 'Snow')

  const stale = fillFromMeta(
    { model_init_utc: '2026-12-28T16:00:00Z', forecast_minute: 0, model_forecast_utc: '2026-12-28T16:00:00Z' },
    NOW,
  )
  assert.equal(stale, null)
  assert.equal(FILL_MAX_SKEW_MS, 90 * 60 * 1000)
})

test('loadHrrrFill reads the latest run and the minute nearest now', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(String(url))
    const minute = String(url).includes('refp_1080') ? 1080 : 120
    const body = {
      model_init_utc: INIT,
      forecast_minute: minute,
      model_forecast_utc: minute === 1080 ? '2026-12-30T10:00:00Z' : '2026-12-29T18:00:00Z',
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(body),
    }
  }
  const fill = await loadHrrrFill({ fetchImpl, now: NOW })
  assert.equal(fill.forecastMinute, 120)
  assert.equal(fill.validAt, '2026-12-29T18:00:00.000Z')
  assert.ok(calls.some((url) => url.includes('refp_1080.json')))
  assert.ok(calls.some((url) => url.includes('refp_0120.json')))
})

test('loadHrrrFill omits a run whose nearest valid time is stale', async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        model_init_utc: '2026-12-28T12:00:00Z',
        forecast_minute: 1080,
        model_forecast_utc: '2026-12-29T06:00:00Z',
      }),
  })
  const fill = await loadHrrrFill({ fetchImpl, now: NOW })
  assert.equal(fill, null)
})
