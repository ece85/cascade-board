import assert from 'node:assert/strict'
import test from 'node:test'
import { RETRY_BACKOFF_MS, applyModelFailure, cleanErrorMessage, retainForecast, retryDelay } from './forecast-keep.js'

test('a failed refresh keeps the last good forecast and records a short error', () => {
  const previous = {
    runTime: 10,
    status: 'ready',
    stale: false,
    stations: { 'nwac:43': [{ t: 1, snowIn: 1, stepMs: 3600000 }] },
  }
  const html = `HTTP 503 <!DOCTYPE html><html><body><h1>Service Unavailable</h1><p>${'x'.repeat(400)}</p></body></html>`
  const kept = retainForecast(previous, new Error(html))
  assert.equal(kept.status, 'stale')
  assert.equal(kept.stale, true)
  assert.equal(kept.runTime, 10)
  assert.equal(kept.stations['nwac:43'][0].snowIn, 1)
  assert.equal(kept.error, 'HTTP 503 from the forecast source')
  assert.equal(kept.error.includes('<'), false)
})

test('the first failure, with nothing cached, is an error and does not invent stations', () => {
  const kept = retainForecast({ status: 'loading', stations: {} }, new Error('socket hang up'))
  assert.equal(kept.status, 'error')
  assert.equal(kept.stale, false)
  assert.deepEqual(kept.stations, {})
  assert.equal(kept.error, 'socket hang up')
})

test('retry delays are 1, 2, 5, then 15 minutes', () => {
  assert.deepEqual(RETRY_BACKOFF_MS, [60_000, 120_000, 300_000, 900_000])
  assert.equal(retryDelay(0), 60_000)
  assert.equal(retryDelay(1), 120_000)
  assert.equal(retryDelay(2), 300_000)
  assert.equal(retryDelay(3), 900_000)
  assert.equal(retryDelay(9), 900_000)
})

test('one model failing leaves the other model records alone', () => {
  const records = {
    gfs_pgrb2_0p25: { runTime: 5, status: 'ready', stations: { a: [{}] } },
    ecmwf_ifs025: { runTime: 9, status: 'ready', stations: { a: [{}] } },
  }
  const next = applyModelFailure(records, 'ecmwf_ifs025', new Error('HTTP 503 upstream'))
  assert.equal(next.gfs_pgrb2_0p25, records.gfs_pgrb2_0p25)
  assert.equal(next.ecmwf_ifs025.status, 'stale')
  assert.equal(next.ecmwf_ifs025.runTime, 9)
  assert.equal(cleanErrorMessage('plain'), 'plain')
})
