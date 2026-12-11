import assert from 'node:assert/strict'
import test from 'node:test'
import { refreshPlotted } from './refresh.js'
import { FORCE_MS, cacheDecision, forceAllowed, markForced, resetForceLimits } from './series.js'

test('a plotted refresh fetches only the requested stations once', async () => {
  const calls = []
  const now = Date.parse('2026-12-10T23:00:00Z')
  const result = await refreshPlotted(['nwac:42', 'snotel:804:WA:SNTL', 'nwac:42', 'extra'], {
    now,
    hours: 24,
    lookup: async (id) => (id === 'extra' ? null : { id, name: id, source: id.startsWith('nwac') ? 'nwac' : 'snotel' }),
    load: async (station) => {
      calls.push(station.id)
      return {
        id: station.id,
        name: station.name,
        points: [
          { t: now - 2 * 60 * 60 * 1000, tempF: 20 },
          { t: now - 30 * 60 * 1000, tempF: 28 },
        ],
        notes: [],
        fetchedAt: now,
      }
    },
  })
  assert.deepEqual(calls, ['nwac:42', 'snotel:804:WA:SNTL'])
  assert.deepEqual(result.ids, ['nwac:42', 'snotel:804:WA:SNTL', 'extra'])
  assert.equal(result.scope, 'plots')
  assert.equal(result.stations[0].observedAt, now - 30 * 60 * 1000)
  assert.equal(result.stations[0].points.length, 2)
  assert.equal(result.stations[2].error, 'Unknown station')
  assert.equal(calls.includes('extra'), false)
})

test('a failed station is reported and the others still refresh', async () => {
  const result = await refreshPlotted(['nwac:1', 'nwac:2'], {
    lookup: async (id) => ({ id, name: id, source: 'nwac' }),
    load: async (station) => {
      if (station.id === 'nwac:2') throw new Error('upstream down')
      return { id: station.id, name: 'One', points: [{ t: 10, tempF: 1 }], notes: [], fetchedAt: 10 }
    },
  })
  assert.equal(result.stations[0].name, 'One')
  assert.equal(result.stations[1].error, 'upstream down')
})

test('a forced refresh is limited to once a minute per station when a cache exists', () => {
  resetForceLimits()
  const now = 1_000_000
  assert.equal(cacheDecision({ force: true, allowed: forceAllowed('nwac:42', now), hasCache: true }), 'fetch')
  markForced('nwac:42', now)
  assert.equal(forceAllowed('nwac:42', now + 30 * 1000), false)
  assert.equal(cacheDecision({ force: true, allowed: false, hasCache: true }), 'limited')
  assert.equal(cacheDecision({ force: true, allowed: false, hasCache: false }), 'fetch')
  assert.equal(forceAllowed('nwac:42', now + FORCE_MS), true)
  assert.equal(cacheDecision({ force: false, fresh: true }), 'fresh')
  assert.equal(cacheDecision({ force: false, fresh: false }), 'fetch')
  assert.equal(FORCE_MS, 60 * 1000)
  resetForceLimits()
})
