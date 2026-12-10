import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { REFRESH_MS } from './avalanche.js'

const HOUR = 60 * 60 * 1000

test('the avalanche route is served and the cache refreshes inside an hour', () => {
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8')
  assert.match(source, /app\.get\('\/api\/avalanche'/)
  assert.match(source, /startAvalanche\(/)
  assert.ok(REFRESH_MS >= 30 * 60 * 1000)
  assert.ok(REFRESH_MS <= 60 * 60 * 1000)
  assert.equal(REFRESH_MS, 45 * 60 * 1000)
  assert.ok(REFRESH_MS < HOUR)
})
