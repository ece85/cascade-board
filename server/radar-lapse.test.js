import assert from 'node:assert/strict'
import test from 'node:test'
import {
  LAPSE_HOURS,
  LAPSE_STEP_MIN,
  lapseFillForTime,
  lapseFrames,
  lapseIntensityUrl,
  radarLapse,
  resetLapseCache,
} from './radar-lapse.js'

test('the radar lapse covers 12 hours of 10-minute archive frames', () => {
  const now = Date.parse('2026-12-29T22:10:00Z')
  const frames = lapseFrames(now)
  assert.equal(LAPSE_HOURS, 12)
  assert.equal(LAPSE_STEP_MIN, 10)
  assert.equal(frames.length, 73)
  assert.equal(frames[0].time, '2026-12-29T09:50:00.000Z')
  assert.equal(frames[frames.length - 1].time, '2026-12-29T21:50:00.000Z')
  const spanH = (Date.parse(frames[frames.length - 1].time) - Date.parse(frames[0].time)) / 36e5
  assert.equal(spanH, 12)
  assert.equal(frames[1].stamp, '202612291000')
  assert.match(lapseIntensityUrl(frames[0].stamp), /mrms::lcref-202612290950/)
})

test('playback fill matches an archived HRRR frame and the lapse stays intensity only', () => {
  resetLapseCache()
  const fill = lapseFillForTime('2026-12-29T10:10:00.000Z')
  assert.equal(fill.forecastMinute, 15)
  assert.match(fill.url, /hrrr::REFP-F0015-202612291000/)
  const payload = radarLapse(Date.parse('2026-12-29T22:10:00Z'))
  assert.equal(payload.typeIncluded, false)
  assert.equal(payload.frames.length, 73)
  assert.match(payload.note, /intensity only/)
  assert.equal(payload.frames[0].fill.url.includes('hrrr::REFP'), true)
})
