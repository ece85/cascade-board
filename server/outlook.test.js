import assert from 'node:assert/strict'
import test from 'node:test'
import { skiOutlook } from '../client/src/outlook.js'
import { pacificWallTime, sunriseSunset, timeAxisMarks, timeGridMarks } from '../client/src/time.js'

test('Pacific midnight and a Hood winter sunrise are in the morning', () => {
  assert.equal(new Date(pacificWallTime(2026, 12, 14, 0)).toISOString(), '2026-12-14T08:00:00.000Z')
  const sun = sunriseSunset(45.331, -121.667, 2026, 12, 14)
  assert.ok(sun.sunrise < sun.sunset)
  const grid = timeGridMarks(pacificWallTime(2026, 12, 14, 0), pacificWallTime(2026, 12, 16, 0))
  assert.ok(grid.some((mark) => mark.hour === 12))
  const marks = timeAxisMarks(pacificWallTime(2026, 12, 14, 0), pacificWallTime(2026, 12, 16, 0), {
    plotWidth: 900,
  })
  assert.equal(marks.stepHours, 4)
  assert.ok(marks.some((mark) => mark.label === 'Mon 12a'))
})

test('a cold 8-inch burst is an event and a 1-inch burst is not', () => {
  const now = Date.parse('2026-12-14T18:00:00Z')
  const hour = 60 * 60 * 1000
  const start = pacificWallTime(2026, 12, 15, 8)
  const storm = []
  const light = []
  for (let i = 0; i < 8; i += 1) {
    storm.push({ t: start + i * hour, stepMs: hour, snowIn: 1, precipIn: 0.1, tempF: 24, windMph: 8 })
    light.push({ t: start + i * hour, stepMs: hour, snowIn: 0.1, precipIn: 0.01, tempF: 30, windMph: 4 })
  }
  const place = { lat: 45.331, lon: -121.667, elevationFt: 5380, now, horizonMs: 72 * hour }
  const event = skiOutlook({ steps: storm, depthIn: 40, ...place })
  assert.equal(event.kind, 'event')
  assert.match(event.text, /in new, 40 in deep/)
  assert.equal(skiOutlook({ steps: light, ...place }).text, 'No big storms in the forecast')
  assert.equal(skiOutlook({ steps: [], ...place }).text, '')
})
