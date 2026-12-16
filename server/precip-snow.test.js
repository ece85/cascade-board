import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSeries, cumulativeCarry } from './derive.js'
import { parseNwacTimeseries } from './nwac.js'

// A Meadows-shaped hourly gauge: inches and °F, with hours above, at, and below 32°F.
const hourly = {
  UNITS: {
    air_temp: 'fahrenheit',
    precip_accum_one_hour: 'inches',
    precip_accum: 'inches',
  },
  STATION: [
    {
      stid: '43',
      name: 'Mt. Hood Meadows Base',
      observations: {
        date_time: [
          '2026-12-16T00:00:00Z',
          '2026-12-16T01:00:00Z',
          '2026-12-16T02:00:00Z',
          '2026-12-16T03:00:00Z',
          '2026-12-16T04:00:00Z',
        ],
        air_temp: [28.2, 32, 32.6, null, 41],
        precip_accum_one_hour: [0.04, 0.03, 0.1, 0.05, 0.02],
        precip_accum: [4, 8, 12, 16, 20],
      },
    },
  ],
}

test('an hourly NWAC gauge uses the one-hour precip, and exactly 32 F counts as snow', () => {
  const parsed = parseNwacTimeseries(hourly, { stid: '43', name: 'Mt. Hood Meadows Base', elevationFt: 5380 })
  const series = buildSeries(parsed.rows, { precipSnow: true })
  assert.deepEqual(
    series.points.map((point) => point.precipHourIn),
    [0.04, 0.03, 0.1, 0.05, 0.02],
  )
  assert.deepEqual(
    series.points.map((point) => point.tempF),
    [28.2, 32, 32.6, null, 41],
  )
  // 28.2°F × 0.04, 32°F × 0.03, 32.6°F adds 0, missing temp adds nothing, 41°F adds 0.
  assert.deepEqual(
    series.points.map((point) => point.precipSnowIn),
    [0.4, 0.3, 0, null, 0],
  )
  assert.deepEqual(cumulativeCarry(series.points.map((point) => point.precipSnowIn)), [0.4, 0.7, 0.7, 0.7, 0.7])
})

test('a running-total NWAC gauge is differenced before the 10:1 ratio', () => {
  const payload = {
    UNITS: { air_temp: 'celsius', precip_accum: 'mm' },
    STATION: [
      {
        stid: '28',
        observations: {
          date_time: ['2026-12-01T16:00:00Z', '2026-12-01T17:00:00Z', '2026-12-01T18:00:00Z', '2026-12-01T19:00:00Z'],
          air_temp: [0, -1, 1, 0],
          precip_accum: [25.4, 30.48, null, 35.56],
        },
      },
    ],
  }
  const parsed = parseNwacTimeseries(payload, { stid: '28', name: 'Crystal Base', elevationFt: 4540 })
  const series = buildSeries(parsed.rows, { precipSnow: true })
  // 0°C is 32°F and counts. Millimeters become inches, then increments: 0, +0.20, a gap, +0.20 since the last valid total.
  assert.deepEqual(
    series.points.map((point) => point.precipHourIn),
    [0, 0.2, null, 0.2],
  )
  assert.deepEqual(
    series.points.map((point) => point.precipSnowIn),
    [0, 2, null, 2],
  )
})
