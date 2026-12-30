import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchGfsMirrorHour, gfsFileName, gfsIdxRanges, gfsObjectUrl, isGfsServerError, parseGfsIdx } from './gfs-mirror.js'

const IDX = [
  '1:0:d=2026121018:TMP:2 mb:3 hour fcst:',
  '10:1000:d=2026121018:TMP:2 m above ground:3 hour fcst:',
  '11:5000:d=2026121018:UGRD:10 m above ground:3 hour fcst:',
  '12:9000:d=2026121018:APCP:surface:0-3 hour acc fcst:',
  '13:9400:d=2026121018:APCP:surface:0-3 hour acc fcst:',
  '14:9800:d=2026121018:CSNOW:surface:3 hour fcst:',
  '15:10000:d=2026121018:HGT:500 mb:3 hour fcst:',
  '16:11000:d=2026121018:TCDC:entire atmosphere:3 hour fcst:',
  '17:11800:d=2026121018:TCDC:entire atmosphere:0-3 hour ave fcst:',
  '18:12600:d=2026121018:HGT:0C isotherm:3 hour fcst:',
].join('\n')

test('the GFS index selects surface messages and the byte range of each one', () => {
  const rows = parseGfsIdx(IDX)
  const ranges = gfsIdxRanges(rows)
  const tmp = ranges.find((range) => range.variable === 'TMP')
  assert.equal(tmp.level, '2 m above ground')
  assert.equal(tmp.offset, 1000)
  assert.equal(tmp.end, 5000)
  const precip = ranges.filter((range) => range.variable === 'APCP')
  assert.equal(precip.length, 2)
  assert.equal(precip[0].end, 9400)
  assert.equal(precip[1].end, 9800)
  assert.equal(ranges.some((range) => range.level === '2 mb'), false)
  assert.equal(ranges.some((range) => range.level === '500 mb'), false)
  const cloud = ranges.filter((range) => range.variable === 'TCDC')
  assert.equal(cloud.length, 1)
  assert.equal(cloud[0].forecast, '3 hour fcst')
  assert.equal(cloud[0].offset, 11000)
  assert.equal(cloud[0].end, 11800)
})

test('the mirror URL is the public AWS object for that cycle and hour', () => {
  const cycle = { ymd: '20261210', hh: '18' }
  assert.equal(gfsFileName(cycle, 3), 'gfs.20261210/18/atmos/gfs.t18z.pgrb2.0p25.f003')
  assert.equal(
    gfsObjectUrl(cycle, 384),
    'https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.20261210/18/atmos/gfs.t18z.pgrb2.0p25.f384',
  )
})

test('5xx, 429, and timeouts send GFS to the next endpoint', () => {
  const server = new Error('HTTP 503 for https://nomads.ncep.noaa.gov/cgi-bin/filter')
  server.status = 503
  assert.equal(isGfsServerError(server), true)
  assert.equal(isGfsServerError(new Error('HTTP 500 from upstream')), true)
  const limited = new Error('HTTP 429')
  limited.status = 429
  assert.equal(isGfsServerError(limited), true)
  assert.equal(isGfsServerError(new Error('The operation was aborted due to timeout')), true)
  const missing = new Error('HTTP 404')
  missing.status = 404
  assert.equal(isGfsServerError(missing), false)
})

test('a 503 from AWS falls through to the Google Cloud GFS bucket', async () => {
  const cycle = { ymd: '20261211', hh: '06' }
  const calls = []
  const fetched = await fetchGfsMirrorHour(
    cycle,
    3,
    async (url) => {
      calls.push(url)
      if (url.includes('amazonaws.com')) {
        const error = new Error('HTTP 503 for https://noaa-gfs-bdp-pds.s3.amazonaws.com')
        error.status = 503
        throw error
      }
      return IDX
    },
    async () => Buffer.from('GRIB fake'),
  )
  assert.equal(fetched.buffer.slice(0, 4).toString('ascii'), 'GRIB')
  assert.equal(fetched.sourceLabel, 'Google Cloud')
  assert.match(calls[0], /noaa-gfs-bdp-pds\.s3\.amazonaws\.com/)
  assert.match(calls[1], /storage\.googleapis\.com\/global-forecast-system/)
})

test('429, timeout, empty index, and corrupt GRIB fall through to the Google Cloud GFS bucket', async () => {
  const cycle = { ymd: '20261211', hh: '06' }
  const failures = [
    Object.assign(new Error('HTTP 429'), { status: 429 }),
    new Error('The operation was aborted due to timeout'),
    null,
  ]
  for (const failure of failures) {
    const calls = []
    const fetched = await fetchGfsMirrorHour(
      cycle,
      3,
      async (url) => {
        calls.push(url)
        if (url.includes('amazonaws.com')) {
          if (failure) throw failure
          return ''
        }
        return IDX
      },
      async (url) => (url.includes('amazonaws.com') ? Buffer.from('nope') : Buffer.from('GRIB')),
    )
    assert.equal(fetched.sourceLabel, 'Google Cloud')
    assert.equal(fetched.buffer.slice(0, 4).toString('ascii'), 'GRIB')
    assert.ok(calls.some((url) => url.includes('storage.googleapis.com/global-forecast-system')))
  }

  const corrupt = await fetchGfsMirrorHour(
    cycle,
    3,
    async (url) => {
      if (url.includes('amazonaws.com')) return IDX
      return IDX
    },
    async (url) => (url.includes('amazonaws.com') ? Buffer.from('HTML') : Buffer.from('GRIB')),
  )
  assert.equal(corrupt.sourceLabel, 'Google Cloud')

  await assert.rejects(
    () =>
      fetchGfsMirrorHour(
        cycle,
        3,
        async () => {
          throw Object.assign(new Error('HTTP 503'), { status: 503 })
        },
        async () => Buffer.from('GRIB'),
      ),
    /503/,
  )
})
