import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { parseNwacTimeseries } from './nwac.js'
import { groupMates, hasWind, mergeDonorWind, rankWindDonors } from './nwac-wind.js'

const blue = JSON.parse(fs.readFileSync(new URL('./fixtures/nwac-blue-wind.json', import.meta.url)))
const base = JSON.parse(fs.readFileSync(new URL('./fixtures/nwac-base-nowind.json', import.meta.url)))
const blueStation = { stid: '42', name: 'Mt. Hood Meadows - Blue', elevationFt: 6540 }
const baseStation = { stid: '43', name: 'Mt. Hood Meadows Base', elevationFt: 5380 }

test('a Meadows Blue payload keeps speed and gust in mph', () => {
  const rows = parseNwacTimeseries(blue, blueStation).rows
  const latest = rows.at(-1)
  assert.equal(latest.windMph, 31)
  assert.equal(latest.gustMph, 58)
  assert.equal(latest.windDir, 252)
  assert.equal(rows[1].windMph, 30)
  assert.equal(rows[1].gustMph, 63)
  assert.equal(hasWind(rows), true)
})

test('a Meadows Base payload has precip and no invented wind', () => {
  const rows = parseNwacTimeseries(base, baseStation).rows
  assert.equal(hasWind(rows), false)
  assert.ok(rows.every((row) => row.windMph == null && row.gustMph == null && row.windDir == null))
  assert.equal(rows.at(-1).precipHourRaw, 0.01)
  assert.equal(rows.at(-1).depthRaw, 24)
  assert.equal(rows.at(-1).tempF, 25)
})

test('Base borrows Blue wind by timestamp and keeps its own precip', () => {
  const blueRows = parseNwacTimeseries(blue, blueStation).rows
  const merged = mergeDonorWind(parseNwacTimeseries(base, baseStation).rows, blueRows)
  const latest = merged.at(-1)
  assert.equal(latest.windMph, 31)
  assert.equal(latest.gustMph, 58)
  assert.equal(latest.windDir, 252)
  assert.equal(latest.precipHourRaw, 0.01)
  assert.equal(latest.depthRaw, 24)
  assert.equal(merged[1].windMph, 30)
  assert.equal(merged[1].gustMph, 63)
})

test('wind_speed_average and wind_speed_maximum in m/s become mph, and a missing sensor stays empty', () => {
  const alias = {
    UNITS: { wind_speed_average: 'm/s', wind_speed_maximum: 'm/s', wind_direction: 'degrees', air_temp: 'fahrenheit' },
    STATION: [
      {
        stid: '29',
        observations: {
          date_time: ['2026-12-15T14:00:00Z'],
          air_temp: [20],
          wind_speed_average: [10],
          wind_speed_maximum: [15],
          wind_direction: [270],
        },
      },
    ],
  }
  const row = parseNwacTimeseries(alias, { stid: '29', name: 'Crystal Summit', elevationFt: 6830 }).rows[0]
  assert.ok(Math.abs(row.windMph - 22.36936) < 0.01)
  assert.ok(Math.abs(row.gustMph - 33.55404) < 0.01)
  assert.equal(row.windDir, 270)

  const empty = {
    UNITS: { air_temp: 'fahrenheit' },
    STATION: [{ stid: '21', observations: [{ date_time: '2026-12-15T14:00:00Z', air_temp: 32, wind_speed: null, wind_gust: '' }] }],
  }
  const quiet = parseNwacTimeseries(empty, { stid: '21', name: 'Snoqualmie Pass', elevationFt: 3010 }).rows[0]
  assert.equal(quiet.windMph, null)
  assert.equal(quiet.gustMph, null)
  assert.equal(quiet.tempF, 32)
})

test('a real zero is kept and is not replaced by the donor', () => {
  const calm = {
    UNITS: { wind_speed: 'mph', wind_gust: 'mph' },
    STATION: [
      {
        stid: '41',
        observations: {
          date_time: ['2026-12-15T14:00:00Z'],
          wind_speed: [0],
          wind_gust: [0],
          wind_direction: [203],
        },
      },
    ],
  }
  const rows = parseNwacTimeseries(calm, { stid: '41', name: 'Cascade Express', elevationFt: 7300 }).rows
  assert.equal(hasWind(rows), true)
  const donor = parseNwacTimeseries(blue, blueStation).rows
  const merged = mergeDonorWind(rows, donor)
  assert.equal(merged[0].windMph, 0)
  assert.equal(merged[0].gustMph, 0)
  assert.equal(merged[0].windDir, 203)
})

test('page groups point a precip gauge at the higher anemometer', () => {
  assert.deepEqual(groupMates('43'), ['42'])
  assert.deepEqual(groupMates('5'), ['6'])
  assert.deepEqual(groupMates('28'), ['29'])
  assert.deepEqual(groupMates('17'), ['18'])
  assert.deepEqual(groupMates('50'), [])
  const ranked = rankWindDonors('21', [
    { stid: '22', name: 'Dodge Ridge', elevationFt: 3760 },
    { stid: '23', name: 'East Shed', elevationFt: 3770 },
    { stid: '42', name: 'Blue', elevationFt: 6540 },
  ])
  assert.deepEqual(ranked.map((station) => station.stid), ['23', '22'])
})
