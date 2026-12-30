import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AIGFS_HOSTS,
  AIGFS_OPEN_METEO_MODEL,
  aigfsCycleCandidates,
  aigfsFieldRanges,
  aigfsFileUrl,
  aigfsLeadHours,
  aigfsSamplesToCumulative,
  ingestAigfsRun,
  parseAigfsIdx,
} from './aigfs.js'
import { describeForecast, ecmwfRequestIds, resolveModel, selectModelPayload, stepsFromSamples } from './forecast.js'

const IDX = [
  '1:0:d=2026121406:UGRD:100 m above ground:6 hour fcst:',
  '2:10:d=2026121406:UGRD:10 m above ground:6 hour fcst:',
  '3:20:d=2026121406:VGRD:10 m above ground:6 hour fcst:',
  '4:30:d=2026121406:TMP:2 m above ground:6 hour fcst:',
  '5:40:d=2026121406:APCP:surface:6-12 hour acc fcst:',
  '6:50:d=2026121406:APCP:surface:0-12 hour acc fcst:',
].join('\n')

const GRID = { ni: 1, nj: 1, la1: 90, lo1: 0, di: 0.25, dj: 0.25, scan: 0 }

function message(product, value) {
  return { grid: GRID, product, values: [value] }
}

test('AIGFS index keeps 10 m wind, 2 m temperature, and the step precipitation', () => {
  const ranges = aigfsFieldRanges(parseAigfsIdx(IDX))
  assert.deepEqual(
    ranges.map((range) => `${range.variable}:${range.level}:${range.offset}`),
    ['UGRD:10 m above ground:10', 'VGRD:10 m above ground:20', 'TMP:2 m above ground:30', 'APCP:surface:40'],
  )
  assert.equal(ranges.find((range) => range.variable === 'APCP').forecast, '6-12 hour acc fcst')

  const f006 = parseAigfsIdx(
    [
      '1:0:d=2026121406:TMP:2 m above ground:6 hour fcst:',
      '2:10:d=2026121406:APCP:surface:0-6 hour acc fcst:',
      '3:20:d=2026121406:APCP:surface:0-6 hour acc fcst:',
    ].join('\n'),
  )
  const step = aigfsFieldRanges(f006).filter((range) => range.variable === 'APCP')
  assert.equal(step.length, 1)
  assert.equal(step[0].offset, 10)

  const f024 = aigfsFieldRanges(
    parseAigfsIdx(
      [
        '1:0:d=2026121406:TMP:2 m above ground:24 hour fcst:',
        '2:10:d=2026121406:APCP:surface:18-24 hour acc fcst:',
        '3:20:d=2026121406:APCP:surface:0-1 day acc fcst:',
      ].join('\n'),
    ),
  )
  assert.equal(f024.find((range) => range.variable === 'APCP').forecast, '18-24 hour acc fcst')
  assert.equal(aigfsLeadHours().length, 56)
  assert.equal(aigfsLeadHours()[0], 6)
  assert.equal(aigfsLeadHours().at(-1), 336)
  assert.match(aigfsFileUrl({ ymd: '20261214', hh: '06' }, 6, AIGFS_HOSTS[0].url), /aigfs\.t06z\.sfc\.f006\.grib2$/)
})

test('step precipitation is summed before it is differenced, and snow follows the freezing line', () => {
  const cumulative = aigfsSamplesToCumulative([
    { hour: 12, precipCumMm: 25.4, tempK: 280, u: 0, v: 0 },
    { hour: 6, precipCumMm: 25.4, tempK: 270, u: 1, v: 0 },
  ])
  assert.equal(cumulative[0].precipCumMm, 25.4)
  assert.equal(cumulative[1].precipCumMm, 50.8)
  const steps = stepsFromSamples(cumulative, Date.parse('2026-12-14T06:00:00Z'))
  assert.equal(steps[0].precipIn, 1)
  assert.equal(steps[0].snowIn, 10)
  assert.equal(steps[1].precipIn, 1)
  assert.equal(steps[1].snowIn, 0)
  assert.equal(steps[0].gustMph, null)
  assert.equal(steps[0].freezingFt, null)
  assert.equal(steps[0].stepMs, 6 * 60 * 60 * 1000)
})

test('a NOMADS 429 switches the run to AWS and reads cloud cover from Open-Meteo', async () => {
  const urls = []
  const ranges = []
  let decoded = 0
  const now = Date.parse('2026-12-14T14:00:00Z')
  const fetched = await ingestAigfsRun([{ id: 'nwac:43', lat: 90, lon: 0 }], {
    now,
    leadHours: [6, 12],
    fetchIndex: async (url) => {
      urls.push(url)
      if (url.includes('nomads.ncep.noaa.gov') && !url.includes('f336')) {
        throw Object.assign(new Error('HTTP 429'), { status: 429 })
      }
      if (url.includes('nomads.ncep.noaa.gov') && url.includes('f336')) return IDX
      if (url.includes('noaa-nws-graphcastgfs-pds')) return IDX
      throw new Error(`unexpected ${url}`)
    },
    fetchRange: async (url, start) => {
      ranges.push(`${url} ${start}`)
      if (!url.includes('noaa-nws-graphcastgfs-pds')) throw new Error(`range on ${url}`)
      return Buffer.from('GRIB')
    },
    decodeGrib: () => {
      decoded += 1
      const temp = decoded === 1 ? 270 : 280
      return [
        message({ category: 0, parameter: 0, levelType: 103, level: 2, template: 0 }, temp),
        message({ category: 2, parameter: 2, levelType: 103, level: 10, template: 0 }, 1),
        message({ category: 2, parameter: 3, levelType: 103, level: 10, template: 0 }, 0),
        message({ category: 1, parameter: 8, rangeHours: 6, template: 8 }, 25.4),
      ]
    },
    fetchOpenMeteo: async (model) => {
      assert.equal(model, AIGFS_OPEN_METEO_MODEL)
      const run = aigfsCycleCandidates(now)[0].runTime
      return {
        stations: {
          'nwac:43': [
            { t: run + 6 * 60 * 60 * 1000, cloudCoverPct: 74 },
            { t: run + 12 * 60 * 60 * 1000, cloudCoverPct: 21 },
          ],
        },
      }
    },
  })
  assert.equal(fetched.sourceLabel, 'AWS Open Data')
  assert.equal(fetched.cloudSource, 'Open-Meteo ncep_aigfs025')
  assert.equal(fetched.stations['nwac:43'][0].cloudCoverPct, 74)
  assert.equal(fetched.stations['nwac:43'][1].cloudCoverPct, 21)
  assert.equal(fetched.fieldNote, 'no gusts or freezing level')
  assert.equal(fetched.snowRatio, 10)
  assert.equal(fetched.stations['nwac:43'][0].snowIn, 10)
  assert.equal(fetched.stations['nwac:43'][1].snowIn, 0)
  assert.equal(fetched.stations['nwac:43'][0].gustMph, null)
  assert.ok(ranges.every((range) => range.includes('noaa-nws-graphcastgfs-pds')))
  assert.ok(ranges.some((range) => range.endsWith(' 40')))
  assert.ok(!ranges.some((range) => range.endsWith(' 0') || range.endsWith(' 50')))
  assert.equal(fetched.runTime, aigfsCycleCandidates(now)[0].runTime)
})

test('NOMADS stays primary when it answers, and a ready cycle is not downloaded again', async () => {
  const urls = []
  let ranges = 0
  const now = Date.parse('2026-12-14T14:00:00Z')
  const fetched = await ingestAigfsRun([{ id: 'nwac:43', lat: 90, lon: 0 }], {
    now,
    leadHours: [6],
    fetchIndex: async (url) => {
      urls.push(url)
      if (!url.includes('nomads.ncep.noaa.gov')) throw new Error(`unexpected ${url}`)
      return IDX
    },
    fetchRange: async () => {
      ranges += 1
      return Buffer.from('GRIB')
    },
    decodeGrib: () => [
      message({ category: 0, parameter: 0, levelType: 103, level: 2, template: 0 }, 268),
      message({ category: 2, parameter: 2, levelType: 103, level: 10, template: 0 }, 0),
      message({ category: 2, parameter: 3, levelType: 103, level: 10, template: 0 }, 0),
      message({ category: 1, parameter: 8, rangeHours: 6, template: 8 }, 0),
    ],
    fetchOpenMeteo: async () => {
      throw new Error('Open-Meteo should not be called')
    },
  })
  assert.equal(fetched.sourceLabel, 'NOAA NOMADS')
  assert.ok(urls.every((url) => url.includes('nomads.ncep.noaa.gov')))
  assert.ok(ranges > 0)

  ranges = 0
  const again = await ingestAigfsRun([{ id: 'nwac:43', lat: 90, lon: 0 }], {
    now,
    previous: {
      runTime: fetched.runTime,
      sourceLabel: 'NOAA NOMADS',
      fetchedAt: now,
      stations: { 'nwac:43': fetched.stations['nwac:43'] },
    },
    fetchIndex: async (url) => {
      urls.push(url)
      return IDX
    },
    fetchRange: async () => {
      ranges += 1
      return Buffer.from('GRIB')
    },
  })
  assert.equal(again.unchanged, true)
  assert.equal(ranges, 0)
})

test('a NOMADS hour that AWS has not published yet is retried and kept', async () => {
  let reads = 0
  const fetched = await ingestAigfsRun([{ id: 'nwac:43', lat: 90, lon: 0 }], {
    now: Date.parse('2026-12-14T14:00:00Z'),
    leadHours: [6],
    fetchIndex: async (url) => {
      if (url.includes('noaa-nws-graphcastgfs-pds')) {
        throw Object.assign(new Error('HTTP 404'), { status: 404 })
      }
      if (url.includes('f006')) {
        reads += 1
        if (reads === 1) throw Object.assign(new Error('HTTP 404'), { status: 404 })
      }
      return IDX
    },
    fetchRange: async () => Buffer.from('GRIB'),
    decodeGrib: () => [
      message({ category: 0, parameter: 0, levelType: 103, level: 2, template: 0 }, 268),
      message({ category: 2, parameter: 2, levelType: 103, level: 10, template: 0 }, 0),
      message({ category: 2, parameter: 3, levelType: 103, level: 10, template: 0 }, 0),
      message({ category: 1, parameter: 8, rangeHours: 6, template: 8 }, 25.4),
    ],
    fetchOpenMeteo: async () => {
      throw new Error('Open-Meteo should not replace a NOMADS hour that returns on retry')
    },
  })
  assert.equal(reads, 2)
  assert.equal(fetched.sourceLabel, 'NOAA NOMADS')
  assert.equal(fetched.hoursReceived, 1)
  assert.equal(fetched.stations['nwac:43'][0].snowIn, 10)
})

test('a failed AIGFS cloud fetch keeps the GRIB snow forecast and marks cloud cover unavailable', async () => {
  const fetched = await ingestAigfsRun([{ id: 'nwac:43', lat: 90, lon: 0 }], {
    now: Date.parse('2026-12-14T14:00:00Z'),
    leadHours: [6],
    fetchIndex: async () => IDX,
    fetchRange: async () => Buffer.from('GRIB'),
    decodeGrib: () => [
      message({ category: 0, parameter: 0, levelType: 103, level: 2, template: 0 }, 268),
      message({ category: 2, parameter: 2, levelType: 103, level: 10, template: 0 }, 0),
      message({ category: 2, parameter: 3, levelType: 103, level: 10, template: 0 }, 0),
      message({ category: 1, parameter: 8, rangeHours: 6, template: 8 }, 25.4),
    ],
    fetchOpenMeteo: async () => {
      throw Object.assign(new Error('HTTP 429'), { status: 429 })
    },
  })
  assert.equal(fetched.sourceLabel, 'NOAA NOMADS')
  assert.equal(fetched.stations['nwac:43'][0].snowIn, 10)
  assert.equal(fetched.stations['nwac:43'][0].cloudCoverPct ?? null, null)
  assert.equal(fetched.cloudSource, null)
  assert.equal(fetched.cloudNote, 'Cloud cover unavailable')
})

test('both GRIB hosts failing uses Open-Meteo ncep_aigfs025 once, and a fresh copy is kept', async () => {
  const calls = []
  const fetched = await ingestAigfsRun([{ id: 'nwac:43', lat: 90, lon: 0 }], {
    now: Date.parse('2026-12-14T14:00:00Z'),
    fetchIndex: async () => {
      throw Object.assign(new Error('HTTP 503'), { status: 503 })
    },
    fetchOpenMeteo: async (modelId, stations) => {
      calls.push({ modelId, ids: stations.map((station) => station.id) })
      return {
        runTime: Date.parse('2026-12-14T12:00:00Z'),
        hoursReceived: 4,
        stations: { 'nwac:43': [{ t: 1, snowIn: 3, precipIn: 0.4, tempF: 28, gustMph: null, freezingFt: null }] },
      }
    },
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].modelId, AIGFS_OPEN_METEO_MODEL)
  assert.deepEqual(calls[0].ids, ['nwac:43'])
  assert.equal(fetched.sourceLabel, 'Open-Meteo')
  assert.match(fetched.snowNote, /ncep_aigfs025/)
  assert.equal(fetched.snowRatio, null)
  assert.equal(fetched.stations['nwac:43'][0].snowIn, 3)

  const kept = await ingestAigfsRun([{ id: 'nwac:43', lat: 90, lon: 0 }], {
    now: Date.parse('2026-12-14T15:00:00Z'),
    previous: { ...fetched, fetchedAt: Date.parse('2026-12-14T14:00:00Z'), stations: fetched.stations },
    fetchIndex: async () => {
      throw Object.assign(new Error('HTTP 503'), { status: 503 })
    },
    fetchOpenMeteo: async () => {
      calls.push('again')
      throw new Error('should keep the Open-Meteo copy')
    },
  })
  assert.equal(kept.unchanged, true)
  assert.equal(calls.length, 1)
})

test('AIGFS publishes a partial run at 24 hours and at 72 hours', async () => {
  const partials = []
  const leadHours = []
  for (let hour = 6; hour <= 78; hour += 6) leadHours.push(hour)
  const fetched = await ingestAigfsRun([{ id: 'nwac:43', lat: 90, lon: 0 }], {
    now: Date.parse('2026-12-14T14:00:00Z'),
    leadHours,
    onPartial: (record) => partials.push(record),
    fetchIndex: async () => IDX,
    fetchRange: async () => Buffer.from('GRIB'),
    decodeGrib: () => [
      message({ category: 0, parameter: 0, levelType: 103, level: 2, template: 0 }, 270),
      message({ category: 2, parameter: 2, levelType: 103, level: 10, template: 0 }, 1),
      message({ category: 2, parameter: 3, levelType: 103, level: 10, template: 0 }, 0),
      message({ category: 1, parameter: 8, rangeHours: 6, template: 8 }, 25.4),
    ],
    fetchOpenMeteo: async () => {
      throw new Error('Open-Meteo should not be called')
    },
  })
  assert.deepEqual(
    partials.map((record) => record.hoursReceived),
    [4, 12],
  )
  assert.equal(partials.every((record) => record.partial), true)
  assert.equal(fetched.partial, false)
  assert.equal(fetched.hoursReceived, leadHours.length)
})

test('graphcast025 is the fourth model and via=ecmwf does not route it through ECMWF', () => {
  assert.equal(resolveModel('graphcast025'), 'graphcast025')
  assert.equal(resolveModel('aigfs025'), 'graphcast025')
  assert.equal(resolveModel('weathernext'), 'gfs_pgrb2_0p25')
  assert.deepEqual(ecmwfRequestIds('graphcast025'), ['ecmwf_ifs025', 'ecmwf_aifs025_single'])
  assert.deepEqual(ecmwfRequestIds('ecmwf_ifs025'), ['ecmwf_ifs025'])
  const payload = selectModelPayload(
    {
      graphcast025: {
        status: 'ready',
        runTime: Date.parse('2026-12-14T06:00:00Z'),
        sourceLabel: 'NOAA NOMADS',
        fieldNote: 'no gusts or freezing level',
        snowRatio: 10,
        stations: {},
      },
    },
    'graphcast025',
    [],
    Date.parse('2026-12-14T14:00:00Z'),
  )
  assert.equal(payload.model, 'graphcast025')
  assert.equal(payload.modelLabel, 'Google AI (AIGFS)')
  assert.equal(payload.shortLabel, 'Google')
  assert.equal(payload.sourceLabel, 'NOAA NOMADS')
  assert.equal(payload.fieldNote, 'no gusts or freezing level')
  assert.equal(payload.models.length, 4)
  assert.equal(payload.models.find((model) => model.id === 'graphcast025').sourceLabel, 'NOAA NOMADS')
  const described = describeForecast(payload, [], Date.parse('2026-12-14T14:00:00Z'), {
    id: 'graphcast025',
    label: 'Google AI (AIGFS)',
    short: 'Google',
  })
  assert.equal(described.fieldNote, 'no gusts or freezing level')
})
