import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { forecastAccumSeries } from '../client/src/snow.js'
import { decodeGrib, gridIndex } from './grib2.js'
import {
  CHECK_INTERVAL_MS,
  HORIZON_HOURS,
  HOUR_MS,
  MODEL_ID,
  SOURCE,
  accumulateSnow,
  cycleCandidates,
  describeForecast,
  forecastLeadHours,
  ingestGfsCycle,
  sampleHour,
  stepsFromSamples,
} from './forecast.js'

const FIXTURE = new URL('./fixtures/gfs025-f006.grib', import.meta.url)
const HOOD = { lat: 45.349, lon: -121.651 }

test('GFS 0.25° GRIB parses the regional grid and Hood surface fields', () => {
  const messages = decodeGrib(fs.readFileSync(FIXTURE))
  const grid = messages[0].grid
  assert.equal(grid.ni, 37)
  assert.equal(grid.nj, 33)
  assert.equal(grid.la1, 41.5)
  assert.equal(grid.di, 0.25)
  assert.equal(grid.scan & 0x40, 0x40)
  const index = gridIndex(grid, HOOD.lat, HOOD.lon)
  assert.equal(index, 568)
  const sample = sampleHour(messages, index)
  assert.ok(Math.abs(sample.tempK - 279.28) < 0.05, `temp ${sample.tempK}`)
  assert.ok(sample.precipCumMm > 1, `precip ${sample.precipCumMm}`)
  assert.ok(Math.abs(sample.precipCumMm - 5.5) < 0.05, `precip ${sample.precipCumMm}`)
  assert.ok(Math.abs(sample.gust - 13.82) < 0.05, `gust ${sample.gust}`)
  assert.ok(Math.abs(sample.freezeM - 2550.9) < 1, `freeze ${sample.freezeM}`)
  const accumulated = messages.filter((message) => message.product.category === 1 && message.product.parameter === 8)
  assert.ok(accumulated.every((message) => message.product.rangeHours === 6))
  assert.equal(sample.cloudCoverPct, null)
})

test('sampleHour uses instantaneous GFS total cloud cover and ignores the period average', () => {
  const messages = [
    { product: { category: 6, parameter: 1, levelType: 10, rangeHours: 3, template: 8 }, values: [100] },
    { product: { category: 6, parameter: 1, levelType: 10, rangeHours: null, template: 0 }, values: [67.1] },
  ]
  assert.equal(sampleHour(messages, 0).cloudCoverPct, 67)
  const steps = stepsFromSamples([{ hour: 3, cloudCoverPct: 67, tempK: 270, precipCumMm: 0 }], Date.parse('2026-12-09T18:00:00Z'))
  assert.equal(steps[0].cloudCoverPct, 67)
})

test('forecast hours cover 48 hourly steps and then 3-hourly through day 14', () => {
  const hours = forecastLeadHours()
  assert.equal(hours[0], 1)
  assert.ok(hours.includes(48))
  assert.equal(hours.includes(49), false)
  assert.ok(hours.includes(51))
  assert.ok(hours.includes(240))
  assert.equal(hours.at(-1), HORIZON_HOURS)
  assert.equal(HORIZON_HOURS, 336)
  assert.equal(hours.length, 48 + (HORIZON_HOURS - 51) / 3 + 1)
})

test('cycle candidates walk backward from the latest 6-hour slot', () => {
  const cycles = cycleCandidates(Date.parse('2026-12-10T00:47:00Z'))
  assert.deepEqual(
    cycles.map((cycle) => `${cycle.ymd}${cycle.hh}`),
    ['2026121000', '2026120918', '2026120912', '2026120906'],
  )
  assert.equal(cycles[1].runTime, Date.parse('2026-12-09T18:00:00Z'))
})

test('steps difference cumulative precip and apply 10:1 only while it is snowing', () => {
  const run = Date.parse('2026-12-09T18:00:00Z')
  const steps = stepsFromSamples(
    [
      { hour: 1, precipCumMm: 1, snowCat: 0, tempK: 280, u: 1, v: 0, gust: 2, freezeM: 1000 },
      { hour: 2, precipCumMm: 3, snowCat: 1, tempK: 270, u: 0, v: 1, gust: 4, freezeM: 500 },
    ],
    run,
  )
  assert.equal(steps.length, 2)
  assert.equal(steps[0].snowIn, 0)
  assert.ok(Math.abs(steps[0].precipIn - 1 / 25.4) < 1e-9)
  assert.ok(Math.abs(steps[1].snowIn - (2 / 25.4) * 10) < 1e-9)
  assert.ok(Math.abs(steps[0].windDir - 270) < 1e-6)
  assert.ok(Math.abs(steps[1].windDir - 180) < 1e-6)
  assert.equal(steps[0].t, run + HOUR_MS)
  assert.equal(steps[1].stepMs, HOUR_MS)
  assert.ok(steps[0].tempF > 32)
  assert.ok(steps[1].tempF < 32)
  assert.ok(Math.abs(steps[0].freezingFt - 3280.839895) < 1e-6)
})

test('accumulation prorates partial steps and ignores snow already in the past', () => {
  const now = 10_000_000
  const steps = [
    { t: now, stepMs: HOUR_MS, snowIn: 5 },
    { t: now + 30 * 60 * 1000, stepMs: HOUR_MS, snowIn: 2 },
    { t: now + 2 * HOUR_MS, stepMs: HOUR_MS, snowIn: 4 },
    { t: now + 24 * HOUR_MS, stepMs: HOUR_MS, snowIn: 9 },
    { t: now + 25 * HOUR_MS, stepMs: HOUR_MS, snowIn: 7 },
  ]
  const day = accumulateSnow(steps, now, 24 * HOUR_MS)
  // The step ending at now is out. The step straddling now contributes half of 2.
  // The middle hour contributes 4. The step ending at the window end contributes 9.
  // The step after the window contributes nothing.
  assert.ok(Math.abs(day.value - (1 + 4 + 9)) < 1e-9, day.value)
  assert.equal(day.partial, false)

  const oneHour = accumulateSnow([{ t: now + 6 * HOUR_MS, stepMs: 6 * HOUR_MS, snowIn: 6 }], now + 2 * HOUR_MS, HOUR_MS)
  assert.ok(Math.abs(oneHour.value - 1) < 1e-9)

  const none = accumulateSnow(steps, now + 48 * HOUR_MS, HOUR_MS)
  assert.equal(none.value, null)
  assert.equal(none.partial, true)
})

test('a 24-hour window is elapsed time across the Pacific daylight-saving change', () => {
  const now = Date.parse('2026-03-08T09:30:00Z')
  const steps = []
  for (let hour = 1; hour <= 30; hour += 1) {
    steps.push({ t: now + hour * HOUR_MS, stepMs: HOUR_MS, snowIn: 1 })
  }
  const day = accumulateSnow(steps, now, 24 * HOUR_MS)
  assert.ok(Math.abs(day.value - 24) < 1e-9)
  assert.equal(day.partial, false)
  const week = accumulateSnow(steps, now, 7 * 24 * HOUR_MS)
  assert.ok(Math.abs(week.value - 30) < 1e-9)
  assert.equal(week.partial, true)
})

test('forecast payload exposes model, run, and the five snow windows', () => {
  const run = Date.parse('2026-12-09T18:00:00Z')
  const now = run
  const steps = []
  for (let hour = 1; hour <= 336; hour += 1) {
    steps.push({ t: run + hour * HOUR_MS, stepMs: HOUR_MS, snowIn: 0.1 })
  }
  const payload = describeForecast(
    { status: 'ready', runTime: run, fetchedAt: now, stale: false, hoursReceived: 160, stations: { 'nwac:43': steps } },
    [],
    now,
  )
  assert.equal(payload.model, MODEL_ID)
  assert.equal(payload.modelLabel, 'GFS 0.25°')
  assert.equal(payload.source, SOURCE)
  assert.equal(payload.source.includes('seamless'), false)
  assert.equal(payload.elevationAdjusted, false)
  assert.equal(payload.snowRatio, 10)
  assert.equal(payload.horizonHours, 336)
  assert.equal(payload.runTime, run)
  assert.equal(payload.asOf, now)
  assert.equal(payload.series, undefined)
  assert.equal(payload.stations.length, 1)
  const row = payload.stations[0]
  assert.equal(row.id, 'nwac:43')
  assert.equal(typeof row.snow24, 'number')
  assert.equal(typeof row.snow48, 'number')
  assert.equal(typeof row.snow7d, 'number')
  assert.equal(typeof row.snow10d, 'number')
  assert.equal(typeof row.snow14d, 'number')
  assert.ok(row.snow48 > row.snow24)
  assert.ok(row.snow7d > row.snow48)
  assert.ok(row.snow10d > row.snow7d)
  assert.ok(row.snow14d > row.snow10d)
  assert.equal(row.partial, false)
  const detailed = describeForecast(
    { status: 'ready', runTime: run, fetchedAt: now, stations: { 'nwac:43': steps } },
    ['nwac:43', 'missing'],
    now,
  )
  assert.equal(detailed.series.length, 1)
  assert.equal(detailed.series[0].id, 'nwac:43')
  assert.equal(detailed.series[0].points.length, 336)
  assert.deepEqual(Object.keys(detailed.stations[0]).sort(), ['id', 'partial', 'snow10d', 'snow14d', 'snow24', 'snow48', 'snow7d'])
})

test('the cumulative forecast line matches the map totals at 24h, 48h, 7d, 10d, and 14d', () => {
  const now = Date.parse('2026-12-10T01:00:00Z')
  const steps = []
  for (let hour = 1; hour <= 336; hour += 1) {
    steps.push({ t: now + hour * HOUR_MS, stepMs: HOUR_MS, snowIn: hour % 5 === 0 ? 0 : 0.2 + (hour % 3) * 0.05 })
  }
  const payload = describeForecast(
    { status: 'ready', runTime: now - 6 * HOUR_MS, fetchedAt: now, stations: { 'nwac:42': steps } },
    ['nwac:42'],
    now,
  )
  const series = forecastAccumSeries(steps, now)
  assert.equal(series[0].t, now)
  assert.equal(series[0].forecastAccumIn, 0)
  const row = payload.stations[0]
  for (const [key, hours] of [
    ['snow24', 24],
    ['snow48', 48],
    ['snow7d', 168],
    ['snow10d', 240],
    ['snow14d', 336],
  ]) {
    const point = series.find((item) => item.t === now + hours * HOUR_MS)
    assert.ok(point, key)
    const rounded = Math.round(point.forecastAccumIn * 100) / 100
    assert.equal(rounded, row[key], key)
    assert.equal(rounded, Math.round(accumulateSnow(steps, now, hours * HOUR_MS).value * 100) / 100)
  }
})

test('GFS publishes a partial run at 24 hours and at 72 hours', async () => {
  const partials = []
  const cycle = { ymd: '20261218', hh: '06', runTime: Date.parse('2026-12-18T06:00:00Z'), via: 's3' }
  const grid = { ni: 1, nj: 1, la1: 90, lo1: 0, di: 0.25, dj: 0.25, scan: 0 }
  const message = (product, value) => ({ grid, product, values: [value] })
  const fetched = await ingestGfsCycle(cycle, [{ id: 'nwac:43', lat: 90, lon: 0 }], {
    onPartial: (record) => partials.push(record),
    fetchHour: async () => Buffer.from('GRIB'),
    decodeGrib: () => [
      message({ category: 0, parameter: 0, levelType: 103, level: 2, template: 0 }, 270),
      message({ category: 2, parameter: 2, levelType: 103, level: 10, template: 0 }, 1),
      message({ category: 2, parameter: 3, levelType: 103, level: 10, template: 0 }, 0),
      message({ category: 1, parameter: 8, rangeHours: 6, template: 8 }, 2),
    ],
  })
  assert.deepEqual(
    partials.map((record) => record.hoursReceived),
    [24, 56, 112],
  )
  assert.equal(partials.every((record) => record.partial && record.status === 'ready'), true)
  assert.equal(fetched.partial, false)
  assert.equal(fetched.hoursReceived, forecastLeadHours().length)
  assert.equal(forecastLeadHours().length, 144)
  assert.equal(fetched.stations['nwac:43'].at(-1).t, cycle.runTime + 336 * HOUR_MS)
})

test('the forecast route is served beside the existing API', () => {
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8')
  assert.match(source, /app\.get\('\/api\/forecast'/)
  assert.equal(CHECK_INTERVAL_MS, HOUR_MS)
})
