import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { decodeGrib, gridIndex } from './grib2.js'
import { ECMWF_CHECK_INTERVAL_MS, HOUR_MS } from './forecast.js'
import {
  accumToStep,
  ecmwfFieldRange,
  ecmwfLeadHours,
  ecmwfPublishDue,
  ecmwfObject,
  ecmwfSnowNote,
  fetchEcmwfOpen,
  fetchWithEcmwfFallback,
  parseEcmwfIndex,
  readEcmwfPath,
  resetEcmwfMirrors,
  snowInches,
  stepsFromEcmwf,
  waterMeters,
} from './ecmwf-open.js'

const FIXTURE = new URL('./fixtures/ecmwf-ifs-2t.grib2', import.meta.url)

test('IFS and AIFS lead hours follow the open-data step schedule', () => {
  const ifs = ecmwfLeadHours('ifs')
  const aifs = ecmwfLeadHours('aifs')
  assert.equal(ifs[0], 3)
  assert.ok(ifs.includes(144))
  assert.ok(ifs.includes(150))
  assert.equal(ifs.at(-1), 336)
  assert.equal(ifs.includes(147), false)
  assert.equal(ifs.includes(240), true)
  assert.equal(ifs.length, 80)
  assert.deepEqual(aifs.slice(0, 2), [6, 12])
  assert.equal(aifs.at(-1), 336)
  assert.equal(aifs.length, 56)
  assert.equal(
    ecmwfObject('aifs', { ymd: '20261213', hh: '12' }, 6),
    '20261213/12z/aifs-single/0p25/oper/20261213120000-6h-oper-fc',
  )
})

test('an ECMWF index selects the byte range for one surface field', () => {
  const rows = parseEcmwfIndex(
    [
      '{"param":"2t","levtype":"sfc","_offset":10,"_length":20}',
      '{"param":"tp","levtype":"pl","levelist":"500","_offset":30,"_length":40}',
      '{"param":"tp","levtype":"sfc","_offset":100,"_length":50}',
    ].join('\n'),
  )
  assert.deepEqual(ecmwfFieldRange(rows, 'tp'), { offset: 100, length: 50 })
  assert.equal(ecmwfFieldRange(rows, 'sf'), null)
})

test('accumulated metres become per-step amounts and snow follows sf or freezing rain', () => {
  const steps = accumToStep([0.01, 0.025, 0.025, null, 0.04])
  assert.equal(steps[0], 0.01)
  assert.ok(Math.abs(steps[1] - 0.015) < 1e-12)
  assert.equal(steps[2], 0)
  assert.equal(steps[3], null)
  assert.equal(steps[4], 0.015)
  assert.equal(waterMeters('ifs', 0.00299), 0.00299)
  assert.equal(waterMeters('aifs', 3.46875), 0.00346875)
  const fromSnow = snowInches({ sfMeters: 0.001, precipMeters: 0.01, tempK: 280 })
  assert.equal(fromSnow.via, 'sf')
  assert.ok(Math.abs(fromSnow.snowIn - 0.3937007874015748) < 1e-9)
  const frozen = snowInches({ sfMeters: null, precipMeters: 0.002, tempK: 270 })
  assert.equal(frozen.via, 'temp')
  assert.ok(Math.abs(frozen.snowIn - 0.7874015748031496) < 1e-9)
  assert.equal(snowInches({ sfMeters: null, precipMeters: 0.002, tempK: 280 }).snowIn, 0)
  const built = stepsFromEcmwf(
    'ifs',
    [
      { hour: 3, tempK: 270, u: 2, v: 0, gust: 4, tp: 0.003, sf: 0.002, tcc: 0.42 },
      { hour: 6, tempK: 271, u: 1, v: 1, gust: null, tp: 0.005, sf: 0.002, tcc: 1 },
    ],
    Date.parse('2026-12-13T12:00:00Z'),
  )
  assert.equal(built.usedSf, true)
  assert.equal(built.usedTemp, false)
  assert.match(ecmwfSnowNote(true, false), /snowfall field/)
  assert.match(ecmwfSnowNote(false, true), /10:1 from precipitation/)
  assert.equal(built.steps[0].stepMs, 3 * HOUR_MS)
  assert.ok(Math.abs(built.steps[0].snowIn - 0.002 * 39.37007874015748 * 10) < 1e-9)
  assert.equal(built.steps[1].snowIn, 0)
  assert.ok(Math.abs(built.steps[1].precipIn - 0.002 * 39.37007874015748) < 1e-9)
  assert.ok(built.steps[0].gustMph > built.steps[0].windMph)
  assert.equal(built.steps[0].cloudCoverPct, 42)
  assert.equal(built.steps[1].cloudCoverPct, 100)
  const fallback = stepsFromEcmwf('aifs', [{ hour: 6, tempK: 270, u: 0, v: 1, tp: 2.54, sf: null, tcc: 63 }], 0)
  assert.equal(fallback.usedTemp, true)
  assert.ok(Math.abs(fallback.steps[0].snowIn - (2.54 / 1000) * 39.37007874015748 * 10) < 1e-6)
  assert.equal(fallback.steps[0].cloudCoverPct, 63)
})

test('CCSDS GRIB2 samples the nearest IFS cell for Mt Hood Meadows', () => {
  const [message] = decodeGrib(fs.readFileSync(FIXTURE))
  const index = gridIndex(message.grid, 45.331, -121.667)
  assert.equal(message.grid.ni, 1440)
  assert.equal(message.grid.nj, 721)
  assert.equal(index, 257993)
  assert.ok(Math.abs(message.values[index] - 269.964447) < 0.001)
  assert.ok(Math.abs(message.values[0] - 249.214447) < 0.001)
  assert.equal(message.values.length, 1440 * 721)
})

test('429, 5xx, and timeout fall through to ECMWF Open Data and a 400 does not', async () => {
  const cases = [
    Object.assign(new Error('HTTP 429'), { status: 429 }),
    Object.assign(new Error('HTTP 503'), { status: 503 }),
    new Error('Upstream timed out'),
    Object.assign(new Error('Open-Meteo ecmwf_ifs025 returned values for 0 of 215 stations'), { status: 502 }),
  ]
  for (const failure of cases) {
    let ecmwf = 0
    const result = await fetchWithEcmwfFallback({
      fetchOpenMeteo: async () => {
        throw failure
      },
      fetchEcmwf: async () => {
        ecmwf += 1
        return { sourceLabel: 'ECMWF Open Data' }
      },
    })
    assert.equal(ecmwf, 1)
    assert.equal(result.sourceLabel, 'ECMWF Open Data')
  }
  let ecmwf = 0
  await assert.rejects(
    fetchWithEcmwfFallback({
      fetchOpenMeteo: async () => {
        throw Object.assign(new Error('HTTP 400'), { status: 400 })
      },
      fetchEcmwf: async () => {
        ecmwf += 1
        return {}
      },
    }),
    (error) => error.status === 400,
  )
  assert.equal(ecmwf, 0)
  let openMeteo = 0
  await fetchWithEcmwfFallback({
    force: true,
    fetchOpenMeteo: async () => {
      openMeteo += 1
      return { sourceLabel: 'Open-Meteo' }
    },
    fetchEcmwf: async () => ({ sourceLabel: 'ECMWF Open Data' }),
  })
  assert.equal(openMeteo, 0)
})

test('a 429 from data.ecmwf.int uses the AWS mirror', async () => {
  const urls = []
  const text = await readEcmwfPath('20261213/12z/ifs/0p25/oper/file.index', {
    fetchImpl: async (url) => {
      urls.push(url)
      if (url.startsWith('https://data.ecmwf.int')) {
        throw Object.assign(new Error('HTTP 429'), { status: 429 })
      }
      return new Response('{"param":"2t"}\n', { status: 200 })
    },
  })
  assert.match(text, /2t/)
  assert.match(urls[0], /^https:\/\/data\.ecmwf\.int/)
  assert.match(urls[1], /^https:\/\/ecmwf-forecasts\.s3\.eu-central-1\.amazonaws\.com/)
  assert.equal(urls.length, 2)
})

test('a 503 from AWS falls through to the Google Cloud ECMWF bucket', async () => {
  const urls = []
  const text = await readEcmwfPath('20261218/00z/ifs/0p25/oper/file.index', {
    fetchImpl: async (url) => {
      urls.push(url)
      if (!url.includes('storage.googleapis.com')) {
        throw Object.assign(new Error(`HTTP 503 for ${url}`), { status: 503 })
      }
      return new Response('{"param":"2t"}\n', { status: 200 })
    },
  })
  assert.match(text, /2t/)
  assert.equal(urls.length, 3)
  assert.match(urls[2], /storage\.googleapis\.com\/ecmwf-open-data/)
})

test('a live ECMWF read races every mirror and keeps the first answer', async () => {
  resetEcmwfMirrors()
  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push(String(url))
    if (String(url).includes('storage.googleapis.com')) {
      return new Response('{"param":"2t"}\n', { status: 200 })
    }
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 4000)
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      })
    })
    return new Response('slow', { status: 200 })
  }
  try {
    const started = Date.now()
    const text = await readEcmwfPath('20261218/00z/ifs/0p25/oper/race.index', { timeout: 2000, fetchImpl, race: true })
    assert.match(text, /2t/)
    assert.equal(seen.length, 3)
    assert.ok(seen.some((url) => url.startsWith('https://data.ecmwf.int/')))
    assert.ok(seen.some((url) => url.includes('ecmwf-forecasts.s3.eu-central-1.amazonaws.com')))
    assert.ok(seen.some((url) => url.includes('storage.googleapis.com/ecmwf-open-data')))
    assert.ok(Date.now() - started < 1500)
  } finally {
    resetEcmwfMirrors()
  }
})

test('429, timeout, empty index, and corrupt GRIB fall through every ECMWF mirror', async () => {
  resetEcmwfMirrors()
  const cases = [
    async (url) => {
      if (!url.includes('storage.googleapis.com')) throw Object.assign(new Error(`HTTP 429 for ${url}`), { status: 429 })
      return new Response('{"param":"2t"}\n', { status: 200 })
    },
    async (url) => {
      if (!url.includes('storage.googleapis.com')) throw new Error('The operation was aborted due to timeout')
      return new Response('{"param":"2t"}\n', { status: 200 })
    },
    async (url) => {
      if (!url.includes('storage.googleapis.com')) return new Response('', { status: 200 })
      return new Response('{"param":"2t"}\n', { status: 200 })
    },
  ]
  for (const fetchImpl of cases) {
    resetEcmwfMirrors()
    const text = await readEcmwfPath('20261218/00z/ifs/0p25/oper/file.index', { fetchImpl })
    assert.match(text, /2t/)
  }
  resetEcmwfMirrors()

  const gribCalls = []
  const grib = await readEcmwfPath('20261218/00z/ifs/0p25/oper/file.grib2', {
    range: { offset: 0, length: 4 },
    fetchImpl: async (url) => {
      gribCalls.push(url)
      if (!url.includes('storage.googleapis.com')) return new Response('HTML', { status: 206 })
      return new Response('GRIB', { status: 206 })
    },
  })
  assert.equal(grib.subarray(0, 4).toString('ascii'), 'GRIB')
  assert.equal(gribCalls.length, 3)

  await assert.rejects(
    () =>
      readEcmwfPath('20261218/00z/aifs-single/0p25/oper/file.index', {
        fetchImpl: async (url) => {
          throw Object.assign(new Error(`HTTP 503 for ${url}`), { status: 503 })
        },
      }),
    /503/,
  )
  resetEcmwfMirrors()
})

test('IFS publishes after 24 hours of steps and AI does not wait for that download', async () => {
  assert.equal(ecmwfPublishDue('ifs', 7), false)
  assert.equal(ecmwfPublishDue('ifs', 8), true)
  assert.equal(ecmwfPublishDue('aifs', 4), true)
  const started = []
  let release
  const hold = new Promise((resolve) => {
    release = resolve
  })
  const fetchImpl = async (url) => {
    started.push(url)
    if (url.includes('aifs-single')) await hold
    if (url.endsWith('.index')) return new Response('{"param":"2t","levtype":"sfc","_offset":0,"_length":4}\n', { status: 200 })
    throw Object.assign(new Error('HTTP 404'), { status: 404 })
  }
  const stations = [{ id: 'nwac:43', lat: 45.33, lon: -121.67 }]
  const cycle = { ymd: '20261218', hh: '00', runTime: Date.parse('2026-12-18T00:00:00Z') }
  const ai = fetchEcmwfOpen('ecmwf_aifs025_single', stations, { cycle, fetchImpl }).catch((error) => error)
  const euro = fetchEcmwfOpen('ecmwf_ifs025', stations, { cycle, fetchImpl }).catch((error) => error)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.ok(started.some((url) => url.includes('/ifs/0p25/')))
  assert.ok(started.some((url) => url.includes('aifs-single')))
  release()
  const settled = await Promise.all([ai, euro])
  assert.ok(settled.every((error) => error instanceof Error))
})

test('ECMWF models refresh on the 6-hour cycle and via=ecmwf is a non-blocking route', () => {
  assert.equal(ECMWF_CHECK_INTERVAL_MS, 6 * HOUR_MS)
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8')
  assert.match(source, /via=ecmwf|req\.query\.via/)
  assert.match(source, /requestEcmwf/)
  const handler = source.slice(source.indexOf("app.get('/api/forecast'"), source.indexOf("app.get('/api/series'"))
  assert.doesNotMatch(handler, /await /)
})
