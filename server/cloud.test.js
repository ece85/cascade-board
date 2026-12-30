import assert from 'node:assert/strict'
import test from 'node:test'
import { cloudCoverPercent, cloudFields, ecmwfCloudPercent, mergeCloudCover, stationsHaveCloud } from './cloud.js'

test('cloud cover stays a percent and a missing value stays missing', () => {
  assert.equal(cloudCoverPercent(67.1), 67)
  assert.equal(cloudCoverPercent(0), 0)
  assert.equal(cloudCoverPercent(100), 100)
  assert.equal(cloudCoverPercent(null), null)
  assert.equal(cloudCoverPercent(140), null)
  assert.equal(ecmwfCloudPercent('ifs', 1), 100)
  assert.equal(ecmwfCloudPercent('ifs', 0.42), 42)
  assert.equal(ecmwfCloudPercent('aifs', 100), 100)
  assert.equal(ecmwfCloudPercent('aifs', 1), 1)
  assert.equal(ecmwfCloudPercent('ifs', null), null)
})

test('cloud cover merges by time and an empty series is labeled unavailable', () => {
  const merged = mergeCloudCover(
    [
      { t: 10, snowIn: 1 },
      { t: 20, snowIn: 0 },
    ],
    [
      { t: 10, cloudCoverPct: 80 },
      { t: 30, cloudCoverPct: 10 },
    ],
  )
  assert.equal(merged[0].cloudCoverPct, 80)
  assert.equal(merged[1].cloudCoverPct, null)
  assert.equal(stationsHaveCloud({ a: merged }), true)
  assert.deepEqual(cloudFields({ a: merged }, 'Open-Meteo', 'note'), { cloudSource: 'Open-Meteo', cloudNote: 'note' })
  assert.deepEqual(cloudFields({ a: [{ t: 1, cloudCoverPct: null }] }, 'Open-Meteo', 'note'), {
    cloudSource: null,
    cloudNote: 'Cloud cover unavailable',
  })
})
