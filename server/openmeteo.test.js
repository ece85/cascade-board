import assert from 'node:assert/strict'
import test from 'node:test'
import { accumulateSnow, HOUR_MS } from '../client/src/snow.js'
import { fetchOpenMeteo, openMeteoUrl, stepsFromOpenMeteoHourly } from './openmeteo.js'
import { resolveModel, selectModelPayload } from './forecast.js'

test('IFS native steps keep 3-hour snowfall and a missing hour stays missing', () => {
  const steps = stepsFromOpenMeteoHourly({
    time: ['2026-12-11T00:00', '2026-12-11T03:00', '2026-12-11T06:00'],
    snowfall: [1.5, null, 0],
    precipitation: [0.2, 0.1, 0],
    temperature_2m: [28, 30, 33],
    wind_speed_10m: [12, 10, 8],
    wind_direction_10m: [270, 280, 290],
    wind_gusts_10m: [20, 18, 15],
    cloud_cover: [80, null, 12],
  })
  assert.equal(steps.length, 3)
  assert.equal(steps[0].stepMs, 3 * HOUR_MS)
  assert.equal(steps[1].stepMs, 3 * HOUR_MS)
  assert.equal(steps[0].snowIn, 1.5)
  assert.equal(steps[1].snowIn, null)
  assert.equal(steps[2].snowIn, 0)
  assert.equal(steps[0].tempF, 28)
  assert.equal(steps[0].gustMph, 20)
  assert.equal(steps[0].cloudCoverPct, 80)
  assert.equal(steps[1].cloudCoverPct, null)
  assert.equal(steps[2].cloudCoverPct, 12)
  const now = Date.parse('2026-12-10T21:00:00Z')
  const day = accumulateSnow(steps, now, 6 * HOUR_MS)
  assert.equal(day.value, 1.5)
})

test('AIFS native steps are 6 hours and the Open-Meteo URL asks for that model', () => {
  const steps = stepsFromOpenMeteoHourly({
    time: ['2026-12-11T00:00', '2026-12-11T06:00'],
    snowfall: [2, 1],
    precipitation: [0.3, 0.2],
    temperature_2m: [26, 24],
    wind_speed_10m: [8, 9],
    wind_direction_10m: [180, 190],
    wind_gusts_10m: [null, null],
  })
  assert.equal(steps[0].stepMs, 6 * HOUR_MS)
  assert.equal(steps[1].stepMs, 6 * HOUR_MS)
  assert.equal(steps[0].gustMph, null)
  const url = openMeteoUrl('ecmwf_aifs025_single', [{ lat: 45.33, lon: -121.67 }])
  assert.match(url, /models=ecmwf_aifs025_single/)
  assert.match(url, /forecast_days=14/)
  assert.match(url, /temporal_resolution=native/)
  assert.match(url, /snowfall_unit=inch/)
  assert.match(url, /latitude=45.33/)
  assert.match(url, /cloud_cover/)
})

test('a model fetch maps rows back to station ids and ignores an empty sibling model', async () => {
  const stations = [
    { id: 'nwac:43', lat: 45.33, lon: -121.67 },
    { id: 'nwac:42', lat: 47.34, lon: -121.66 },
  ]
  const body = stations.map(() => ({
    hourly: {
      time: ['2026-12-11T00:00', '2026-12-11T03:00'],
      snowfall: [1, 2],
      precipitation: [0.1, 0.2],
      temperature_2m: [30, 28],
      wind_speed_10m: [5, 6],
      wind_direction_10m: [10, 20],
      wind_gusts_10m: [9, 11],
    },
  }))
  const fetched = await fetchOpenMeteo('ecmwf_ifs025', stations, async () => body)
  assert.equal(fetched.stations['nwac:43'][1].snowIn, 2)
  assert.equal(fetched.stations['nwac:42'][0].snowIn, 1)
  assert.equal(fetched.hoursReceived, 2)

  const store = {
    gfs_pgrb2_0p25: { status: 'stale', stale: true, error: 'HTTP 503 from the forecast source', runTime: 10, stations: {} },
    ecmwf_ifs025: { status: 'ready', runTime: fetched.runTime, stations: fetched.stations },
    ecmwf_aifs025_single: { status: 'error', error: 'Open-Meteo down', stations: {} },
  }
  const payload = selectModelPayload(store, 'ecmwf_aifs025', ['nwac:43'], Date.parse('2026-12-10T22:00:00Z'))
  assert.equal(resolveModel('ecmwf_aifs025'), 'ecmwf_aifs025_single')
  assert.equal(payload.model, 'ecmwf_aifs025_single')
  assert.equal(payload.modelLabel, 'ECMWF AIFS 0.25°')
  assert.equal(payload.stations.length, 0)
  assert.equal(payload.snowRatio, null)
  assert.match(payload.snowNote, /not the 10:1/)
  const euro = selectModelPayload(store, 'ecmwf_ifs025', ['nwac:43'], Date.parse('2026-12-10T22:00:00Z'))
  assert.equal(euro.stations[0].id, 'nwac:43')
  assert.equal(typeof euro.stations[0].snow24, 'number')
  assert.equal(euro.models.find((model) => model.id === 'ecmwf_ifs025').status, 'ready')
  assert.equal(euro.models.find((model) => model.id === 'gfs_pgrb2_0p25').status, 'stale')
  assert.equal(euro.models.find((model) => model.id === 'ecmwf_aifs025_single').error, 'Open-Meteo down')
})

test('centimetres from a host that ignores the unit parameter become inches', () => {
  const steps = stepsFromOpenMeteoHourly(
    { time: ['2026-12-11T00:00'], snowfall: [2.54], precipitation: [25.4], temperature_2m: [0] },
    { snowfall: 'cm', precipitation: 'mm', temperature_2m: '°C' },
  )
  assert.equal(steps[0].snowIn, 1)
  assert.equal(Math.round(steps[0].precipIn * 1000) / 1000, 1)
  assert.equal(steps[0].tempF, 32)
})

const openMeteoBody = {
  hourly_units: { snowfall: 'cm', precipitation: 'inch', temperature_2m: '°F' },
  hourly: {
    time: ['2026-12-11T00:00', '2026-12-11T03:00'],
    snowfall: [2.54, 0],
    precipitation: [0.1, 0],
    temperature_2m: [30, 28],
    wind_speed_10m: [5, 6],
    wind_direction_10m: [10, 20],
    wind_gusts_10m: [9, 11],
  },
}

test('a 429 from the primary Open-Meteo host does not call the previous-runs host', async () => {
  const stations = [{ id: 'nwac:43', lat: 45.33, lon: -121.67 }]
  const urls = []
  await assert.rejects(
    fetchOpenMeteo('ecmwf_ifs025', stations, async (url) => {
      urls.push(url)
      const error = new Error('HTTP 429 too many requests')
      error.status = 429
      throw error
    }),
    (error) => error.status === 429,
  )
  assert.equal(urls.length, 1)
  assert.match(urls[0], /^https:\/\/api\.open-meteo\.com/)
})

test('a 503 and a timeout from the primary Open-Meteo host use the previous-runs host', async () => {
  const stations = [{ id: 'nwac:43', lat: 45.33, lon: -121.67 }]
  for (const failure of [Object.assign(new Error('HTTP 503'), { status: 503 }), new Error('The operation timed out')]) {
    const urls = []
    const fetched = await fetchOpenMeteo('ecmwf_ifs025', stations, async (url) => {
      urls.push(url)
      if (url.startsWith('https://api.open-meteo.com')) throw failure
      return openMeteoBody
    })
    assert.match(urls[0], /^https:\/\/api\.open-meteo\.com/)
    assert.match(urls[1], /^https:\/\/previous-runs-api\.open-meteo\.com/)
    assert.equal(fetched.host, 'https://previous-runs-api.open-meteo.com')
    assert.equal(fetched.stations['nwac:43'][0].snowIn, 1)
  }
})

test('stations in the same 0.25 degree cell share one Open-Meteo coordinate', async () => {
  const stations = [
    { id: 'nwac:43', lat: 45.33, lon: -121.67 },
    { id: 'nwac:44', lat: 45.2, lon: -121.7 },
    { id: 'snotel:1', lat: 47.4, lon: -121.4 },
  ]
  const urls = []
  const fetched = await fetchOpenMeteo('ecmwf_ifs025', stations, async (url) => {
    urls.push(url)
    const count = new URL(url).searchParams.get('latitude').split(',').length
    const row = openMeteoBody
    return count === 1 ? row : [row, row]
  })
  assert.equal(new URL(urls[0]).searchParams.get('latitude').split(',').length, 2)
  assert.equal(fetched.stations['nwac:43'][0].snowIn, 1)
  assert.equal(fetched.stations['nwac:44'], fetched.stations['nwac:43'])
  assert.equal(fetched.stations['snotel:1'][0].tempF, 30)
})
