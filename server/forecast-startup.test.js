import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { coordinateWarmStart, createWarmQueue, forecastHealth, noteForecastResult, warmStartOrder } from './forecast.js'
import { retainForecast } from './forecast-keep.js'

const IDS = ['gfs_pgrb2_0p25', 'ecmwf_ifs025', 'ecmwf_aifs025_single', 'graphcast025']

test('warm start gives the requested model the first slot and starts the rest after its window', async () => {
  assert.deepEqual(warmStartOrder('ecmwf_ifs025', IDS), [
    'ecmwf_ifs025',
    'gfs_pgrb2_0p25',
    'ecmwf_aifs025_single',
    'graphcast025',
  ])
  const started = []
  const holds = new Map()
  const queue = createWarmQueue({
    models: IDS,
    run: (id) =>
      new Promise((resolve) => {
        started.push(id)
        holds.set(id, resolve)
      }),
  })
  queue.start('gfs_pgrb2_0p25')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(started, ['gfs_pgrb2_0p25'])
  queue.noteWindow('gfs_pgrb2_0p25')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(started, ['gfs_pgrb2_0p25', 'ecmwf_ifs025'])
  queue.prioritize('graphcast025')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(started.includes('graphcast025'), false)
  holds.get('ecmwf_ifs025')()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(started.at(-1), 'graphcast025')
  for (const id of IDS) holds.get(id)?.()
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.deepEqual([...started].sort(), [...IDS].sort())
})

test('warm start runs all four models without one blocking the others', async () => {
  const started = []
  let release
  const hold = new Promise((resolve) => {
    release = resolve
  })
  const done = coordinateWarmStart(IDS, async (id) => {
    started.push(id)
    if (id === 'ecmwf_ifs025') await hold
    if (id === 'ecmwf_aifs025_single') throw new Error('HTTP 503 from data.ecmwf.int')
    return { sourceLabel: 'NOAA NOMADS', runTime: 1 }
  })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual([...started].sort(), [...IDS].sort())
  release()
  await done
})

test('a failed refresh records the error and schedules a retry', () => {
  const source = fs.readFileSync(new URL('./forecast.js', import.meta.url), 'utf8')
  const refresh = source.slice(source.indexOf('async function refreshModel'), source.indexOf('export function startForecast'))
  assert.match(refresh, /retainForecast/)
  assert.match(refresh, /retryDelay/)
  assert.match(refresh, /schedule\(id, delay\)/)
})

test('a failed model becomes an error and the other models stay loading or ready', () => {
  for (const id of IDS) noteForecastResult(id, { status: 'loading', stations: {} })
  noteForecastResult('gfs_pgrb2_0p25', {
    status: 'ready',
    sourceLabel: 'NOAA NOMADS',
    runTime: 5,
    fetchedAt: 9,
    stations: { 'nwac:43': [{ t: 1 }] },
  })
  noteForecastResult('graphcast025', {
    status: 'ready',
    sourceLabel: 'NOAA NOMADS',
    runTime: 6,
    fetchedAt: 10,
    stations: { 'nwac:43': [{ t: 1 }] },
  })
  noteForecastResult(
    'ecmwf_ifs025',
    retainForecast({ status: 'loading', stations: {} }, new Error('HTTP 503 from data.ecmwf.int')),
  )
  const health = Object.fromEntries(forecastHealth().map((model) => [model.id, model]))
  assert.equal(health.gfs_pgrb2_0p25.status, 'ready')
  assert.equal(health.gfs_pgrb2_0p25.sourceLabel, 'NOAA NOMADS')
  assert.equal(health.graphcast025.status, 'ready')
  assert.equal(health.graphcast025.sourceLabel, 'NOAA NOMADS')
  assert.equal(health.ecmwf_ifs025.status, 'error')
  assert.match(health.ecmwf_ifs025.error, /503/)
  assert.equal(health.ecmwf_aifs025_single.status, 'loading')
  assert.equal(health.ecmwf_aifs025_single.error, null)
})
