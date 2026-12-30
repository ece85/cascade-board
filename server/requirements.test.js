import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { LIST_TTL as NWAC_LIST_TTL, TOKEN_TTL } from './nwac.js'
import { FRESH_MS, STALE_MS } from './series.js'
import { LIST_TTL as SNOTEL_LIST_TTL } from './snotel.js'

const HOUR = 60 * 60 * 1000

test('NWAC token and station list use the published cache windows', () => {
  assert.equal(TOKEN_TTL, 12 * HOUR)
  assert.equal(NWAC_LIST_TTL, 6 * HOUR)
  assert.equal(SNOTEL_LIST_TTL, 6 * HOUR)
})

test('observations stay fresh for 15 minutes and may be shown stale for 6 hours', () => {
  assert.equal(FRESH_MS, 15 * 60 * 1000)
  assert.equal(STALE_MS, 6 * HOUR)
})

test('the server binds process.env.PORT on 0.0.0.0', () => {
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8')
  assert.match(source, /Number\(process\.env\.PORT\)/)
  assert.match(source, /app\.listen\(port,\s*'0\.0\.0\.0'/)
  assert.match(source, /pool\(nwac,\s*8/)
  assert.match(source, /pool\(snotel,\s*4/)
})

test('plots radar metadata is served from /api/radar', () => {
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8')
  assert.match(source, /app\.get\('\/api\/radar'/)
  assert.match(source, /loadRadar/)
  assert.match(source, /app\.get\('\/api\/radar-lapse'/)
  assert.match(source, /radarLapse/)
  assert.match(source, /app\.get\('\/api\/storm-motion'/)
  assert.match(source, /loadStormMotion/)
  assert.match(source, /app\.get\('\/api\/lifts'/)
  assert.match(source, /loadLifts/)
})

test('plot refresh is scoped to the requested stations and rejects an empty list', () => {
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8')
  assert.match(source, /refreshPlotted/)
  assert.match(source, /loadSeries\(station, \{ force: true \}\)/)
  assert.match(source, /Station ids are required/)
  const handler = source.slice(source.indexOf("app.post('/api/refresh'"), source.indexOf("app.get('/api/avalanche'"))
  assert.doesNotMatch(handler, /startJob\(/)
})

test('no NWAC widget token is committed in server source', () => {
  const source = fs.readFileSync(new URL('./nwac.js', import.meta.url), 'utf8')
  assert.match(source, /getToken/)
  assert.doesNotMatch(source, /['"][a-f0-9]{32,}['"]/i)
})

test('gitignore keeps node_modules, dist, and the on-disk cache out of git', () => {
  const ignore = fs.readFileSync(new URL('../.gitignore', import.meta.url), 'utf8')
  for (const entry of ['node_modules', 'dist', 'server/cache']) {
    assert.match(ignore, new RegExp(`^${entry}$`, 'm'))
  }
})
