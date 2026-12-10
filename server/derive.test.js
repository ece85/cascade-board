import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildSeries,
  cleanDepth,
  cumulativeInWindow,
  deriveNewSnow,
  precipHoursFromCumulative,
  projectWindow,
  summarize,
} from './derive.js'
import { parseStationTime } from './units.js'

const HOUR = 3600 * 1000

function hours(count, start = 0) {
  return Array.from({ length: count }, (_, index) => start + index * HOUR)
}

test('24-hour board rises count as new snow and a reset keeps only the new reading', () => {
  const times = hours(7)
  const board = [0, 0, 1, 1, 3, 0, 1]
  const depth = [10, 10, 11, 11, 14, 14, 15]
  const snow = deriveNewSnow(times, depth, board, true)
  assert.deepEqual(
    snow.map((point) => point.value),
    [null, 0, 1, 0, 2, 0, 1],
  )
  assert.equal(snow.every((point, index) => index === 0 || point.estimated === false), true)
})

test('a gap longer than three hours does not dump the whole rise into one hour', () => {
  const snow = deriveNewSnow([0, 10 * HOUR], [1, 9], [null, null], false)
  assert.equal(snow[1].value, null)
})

test('depth chatter that falls back within 12 hours is not new snow', () => {
  const depth = [7, 8, 8, 8, 8, 7, 7]
  const snow = deriveNewSnow(hours(depth.length), depth, depth.map(() => null), false)
  assert.deepEqual(
    snow.map((point) => point.value),
    [null, 0, 0, 0, 0, 0, 0],
  )
})

test('a depth rise that sticks is estimated new snow', () => {
  const depth = [7, 10, 10, 10, 11]
  const snow = deriveNewSnow(hours(depth.length), depth, depth.map(() => null), false)
  assert.equal(snow[1].value, 3)
  assert.equal(snow[1].estimated, true)
  assert.equal(snow[4].value, 1)
  assert.equal(snow[4].estimated, true)
})

test('a missing snow board is not treated as a zero board', () => {
  const times = hours(4)
  const rows = times.map((t, index) => ({
    t,
    tempF: 30,
    windMph: null,
    gustMph: null,
    windDir: null,
    depthRaw: [0, 0, 3, 3][index],
    boardRaw: null,
    precipHourRaw: null,
    sweIn: 2,
  }))
  const series = buildSeries(rows)
  assert.equal(series.boardUsable, false)
  assert.equal(series.points[2].newSnowIn, 3)
  assert.equal(series.points[2].newSnowEst, true)
  assert.match(series.notes.join(' '), /estimated from snow-depth rises/)
})

test('a missing depth reading stays missing', () => {
  const cleaned = cleanDepth([10, null, 10, 10, 10, 10])
  assert.equal(cleaned.values[1], null)
  assert.equal(cleaned.bogus, false)
})

test('a negative snow board is discarded and depth rises are marked estimated', () => {
  const times = hours(4)
  const rows = times.map((t, index) => ({
    t,
    tempF: 30,
    windMph: 5,
    gustMph: 12,
    windDir: 270,
    depthRaw: [10, 10, 12, 12][index],
    boardRaw: -120,
    precipHourRaw: 0,
    sweIn: null,
  }))
  const series = buildSeries(rows)
  assert.equal(series.boardUsable, false)
  assert.equal(series.bogusDepth, false)
  assert.equal(series.points[2].newSnowIn, 2)
  assert.equal(series.points[2].newSnowEst, true)
  assert.match(series.notes.join(' '), /estimated from snow depth/)
})

test('Hood Meadows-style 288 in depth spikes are removed and the real depth remains', () => {
  const depth = Array.from({ length: 48 }, (_, index) => (index % 10 === 0 ? 288 : 7))
  const cleaned = cleanDepth(depth)
  assert.equal(cleaned.bogus, false)
  assert.equal(cleaned.values.some((value) => value === 288), false)
  assert.equal(cleaned.values.filter((value) => value === 7).length > 30, true)
})

test('an isolated depth spike is dropped', () => {
  const cleaned = cleanDepth([10, 10, 10, 40, 10, 10])
  assert.equal(cleaned.values[3], null)
  assert.equal(cleaned.values[2], 10)
  assert.equal(cleaned.values[4], 10)
})

test('Blewett-style depth that swings from bare ground to 120+ inches is rejected', () => {
  const depth = []
  for (let index = 0; index < 40; index++) {
    if (index % 11 === 0) depth.push(8)
    else depth.push(170 + (index % 3) * 8)
  }
  const cleaned = cleanDepth(depth)
  assert.equal(cleaned.bogus, true)
  assert.equal(cleaned.values.every((value) => value == null), true)

  const times = hours(depth.length)
  const rows = depth.map((value, index) => ({
    t: times[index],
    tempF: 28,
    windMph: 10,
    gustMph: 20,
    windDir: 250,
    depthRaw: value,
    boardRaw: index % 5 === 0 ? 0 : 1,
    precipHourRaw: 0,
    sweIn: null,
  }))
  const series = buildSeries(rows)
  assert.equal(series.bogusDepth, true)
  assert.equal(series.points.every((point) => point.depthIn == null), true)
  assert.equal(series.points[1].newSnowEst, false)
  assert.match(series.notes.join(' '), /24-hour board/)
})

test('a one-hour 47 in board spike does not become new snow', () => {
  const board = [1, 2, 2, 47, 2, 3, 3]
  const times = hours(board.length)
  const rows = board.map((value, index) => ({
    t: times[index],
    tempF: 20,
    windMph: null,
    gustMph: null,
    windDir: null,
    depthRaw: 15,
    boardRaw: value,
    precipHourRaw: 0,
    sweIn: null,
  }))
  const series = buildSeries(rows)
  assert.equal(series.points[3].newSnowIn === 45, false)
  assert.ok(series.points[3].newSnowIn == null || series.points[3].newSnowIn < 5)
})

test('SNOTEL accumulator noise does not invent precipitation', () => {
  assert.deepEqual(precipHoursFromCumulative([10, 10.2, 10.1, 11]), [0, 0.2, 0, 0.8])
  assert.deepEqual(cumulativeInWindow([0.1, null, 0.2]), [0.1, 0.1, 0.3])
})

test('projectWindow cumulative precip starts over at the left edge', () => {
  const points = [0, 1, 2, 3].map((index) => ({
    t: index * HOUR,
    precipHourIn: 0.25,
    newSnowIn: 0,
    newSnowEst: false,
    depthIn: 1,
    tempF: 30,
    windMph: 1,
    gustMph: 2,
    windDir: 10,
    sweIn: null,
  }))
  const sliced = projectWindow({ points }, 2 * HOUR, 3 * HOUR)
  assert.equal(sliced.length, 2)
  assert.equal(sliced[0].precipCumIn, 0.25)
  assert.equal(sliced[1].precipCumIn, 0.5)
})

test('a mixed total is estimated only when estimated inches are the majority', () => {
  const now = 10 * HOUR
  const points = [
    { t: 1 * HOUR, newSnowIn: 10, newSnowEst: false },
    { t: 2 * HOUR, newSnowIn: 1, newSnowEst: true },
    { t: 3 * HOUR, newSnowIn: 6, newSnowEst: true },
    { t: 4 * HOUR, newSnowIn: 6, newSnowEst: true },
  ]
  const mostlyMeasured = summarize({ points: points.slice(0, 2), notes: [], bogusDepth: false }, now)
  const mostlyEstimated = summarize({ points, notes: [], bogusDepth: false }, now)
  assert.equal(mostlyMeasured.snow7d, 11)
  assert.equal(mostlyMeasured.snow7dEst, false)
  assert.equal(mostlyEstimated.snow7dEst, true)
})

test('station-local SNOTEL timestamps convert with the reported UTC offset', () => {
  assert.equal(parseStationTime('2026-12-09 06:00', -8), Date.parse('2026-12-09T14:00:00Z'))
})
