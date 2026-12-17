import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSeries, projectWindow } from './derive.js'
import { hasAirTemp, mergeUpperTemp, rankUpperTempDonors, selectUpperTemp } from './nwac-wind.js'

const HOUR = 3600 * 1000

function row(extra) {
  return {
    t: 0,
    tempF: null,
    windMph: null,
    gustMph: null,
    windDir: null,
    depthRaw: null,
    boardRaw: null,
    precipHourRaw: null,
    sweIn: null,
    ...extra,
  }
}

test('the upper temperature sensor is the highest strictly taller sibling on the NWAC page', () => {
  const catalog = [
    { stid: '43', name: 'Mt. Hood Meadows Base', elevationFt: 5380 },
    { stid: '42', name: 'Mt. Hood Meadows - Blue', elevationFt: 6540 },
    { stid: '41', name: 'Mt. Hood Meadows - Cascade Express', elevationFt: 7300 },
    { stid: '29', name: 'Crystal Summit', elevationFt: 6830 },
    { stid: '28', name: 'Crystal Base', elevationFt: 4540 },
    { stid: '23', name: 'Snoqualmie Pass - East Shed', elevationFt: 3770 },
    { stid: '22', name: 'Snoqualmie Pass - Dodge Ridge', elevationFt: 3760 },
    { stid: '50', name: 'Stevens Pass - Brooks Precipitation', elevationFt: 4800 },
  ]
  assert.deepEqual(
    rankUpperTempDonors('43', 5380, catalog).map((station) => station.stid),
    ['42'],
  )
  assert.deepEqual(
    rankUpperTempDonors('28', 4540, catalog).map((station) => station.stid),
    ['29'],
  )
  assert.deepEqual(
    rankUpperTempDonors('21', 3010, catalog).map((station) => station.stid),
    ['23', '22'],
  )
  assert.deepEqual(rankUpperTempDonors('42', 6540, catalog), [])
  assert.deepEqual(rankUpperTempDonors('29', 6830, catalog), [])
  assert.deepEqual(rankUpperTempDonors('50', 4800, catalog), [])
  assert.deepEqual(rankUpperTempDonors('43', null, catalog), [])
  const tied = rankUpperTempDonors('43', 5380, [
    { stid: '42', elevationFt: 5380, name: 'Same elevation' },
  ])
  assert.deepEqual(tied, [])
})

test('a warm base adds nothing while the colder upper sensor counts the same precip', () => {
  const merged = mergeUpperTemp(
    [row({ t: HOUR, tempF: 34, precipHourRaw: 0.2 }), row({ t: 2 * HOUR, tempF: 32.04, precipHourRaw: 0.1 })],
    [row({ t: HOUR, tempF: 28 }), row({ t: 2 * HOUR, tempF: 32.06 })],
  )
  const series = buildSeries(merged, { precipSnow: true })
  assert.deepEqual(
    series.points.map((point) => point.precipSnowIn),
    [0, 1],
  )
  assert.deepEqual(
    series.points.map((point) => point.precipSnowUpperIn),
    [2, 0],
  )
  assert.deepEqual(
    series.points.map((point) => point.upperTempF),
    [28, 32.1],
  )
  const withPrior = buildSeries(
    [
      row({ t: 0, tempF: 20, precipHourRaw: 1, upperTempF: 10 }),
      ...merged,
    ],
    { precipSnow: true },
  )
  const windowed = projectWindow(withPrior, HOUR, 2 * HOUR)
  assert.deepEqual(
    windowed.map((point) => point.precipSnowCumIn),
    [0, 1],
  )
  assert.deepEqual(
    windowed.map((point) => point.precipSnowUpperCumIn),
    [2, 2],
  )
})

test('a higher station with no air temperature is skipped, and a station without precip gets no second line', async () => {
  const station = { stid: '21', name: 'Snoqualmie Pass', elevationFt: 3010 }
  const catalog = [
    { stid: '23', name: 'Snoqualmie Pass - East Shed', elevationFt: 3770 },
    { stid: '22', name: 'Snoqualmie Pass - Dodge Ridge', elevationFt: 3760 },
  ]
  const seen = []
  const chosen = await selectUpperTemp(station, [row({ t: 1, tempF: 34, precipHourRaw: 0.25 })], catalog, async (donor) => {
    seen.push(donor.stid)
    if (donor.stid === '23') return [row({ t: 1, tempF: null })]
    return [row({ t: 1, tempF: 27 })]
  })
  assert.deepEqual(seen, ['23', '22'])
  assert.equal(chosen.upperSnow.name, 'Snoqualmie Pass - Dodge Ridge')
  assert.equal(chosen.upperSnow.elevationFt, 3760)
  assert.equal(chosen.rows[0].upperTempF, 27)
  assert.equal(hasAirTemp([row({ tempF: null })]), false)

  let called = false
  const dry = await selectUpperTemp(station, [row({ t: 1, tempF: 30, precipHourRaw: null })], catalog, async () => {
    called = true
    return []
  })
  assert.equal(dry.upperSnow, null)
  assert.equal(called, false)
  assert.equal('precipSnowUpperIn' in buildSeries(dry.rows, { precipSnow: true }).points[0], false)
})
