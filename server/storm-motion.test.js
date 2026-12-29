import assert from 'node:assert/strict'
import test from 'node:test'
import {
  loadStormMotion,
  motionFromHourly,
  parsePoints,
  resetStormMotionCache,
  vectorMean,
} from './storm-motion.js'

test('storm motion parses up to eight station coordinates', () => {
  const points = parsePoints('45.331,-121.711;46.9,-121.6;bad;91,0')
  assert.deepEqual(points, [
    { lat: 45.331, lon: -121.711 },
    { lat: 46.9, lon: -121.6 },
  ])
})

test('700 hPa samples become a vector-mean steering wind', () => {
  const motion = vectorMean([
    { speedMph: 40, fromDir: 200 },
    { speedMph: 50, fromDir: 210 },
  ])
  assert.ok(motion.speedMph > 40 && motion.speedMph < 50)
  assert.ok(motion.fromDir > 200 && motion.fromDir < 210)
  const hourly = motionFromHourly({
    wind_speed_700hPa: [40.7, 45.6, 43.2, 48, 55.2, 51.9],
    wind_direction_700hPa: [200, 201, 206, 211, 206, 207],
  })
  assert.equal(hourly.hours, 6)
  assert.ok(hourly.speedMph > 40)
})

test('Open-Meteo 700 hPa is the steering source and previous-runs is the fallback host', async () => {
  resetStormMotionCache()
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(String(url))
    if (String(url).startsWith('https://api.open-meteo.com')) {
      return { ok: false, status: 503, json: async () => ({}) }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        hourly: {
          wind_speed_700hPa: [30, 32, 31, 29, 30, 28],
          wind_direction_700hPa: [250, 248, 252, 255, 250, 249],
        },
      }),
    }
  }
  const payload = await loadStormMotion([{ lat: 45.331, lon: -121.711 }], { fetchImpl, now: 10 })
  assert.equal(payload.status, 'ready')
  assert.equal(payload.stations[0].source, 'open-meteo-700hPa')
  assert.match(payload.stations[0].sourceLabel, /previous runs/)
  assert.ok(calls[0].includes('api.open-meteo.com'))
  assert.ok(calls[1].includes('previous-runs-api.open-meteo.com'))
})

test('a 429 does not call the other Open-Meteo host', async () => {
  resetStormMotionCache()
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(String(url))
    return { ok: false, status: 429, json: async () => ({}) }
  }
  const payload = await loadStormMotion([{ lat: 45.331, lon: -121.711 }], { fetchImpl, now: 11 })
  assert.equal(payload.status, 'error')
  assert.equal(calls.length, 1)
})
