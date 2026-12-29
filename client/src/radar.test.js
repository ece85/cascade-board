import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MOTION,
  DEFAULT_RADAR,
  boundsForReach,
  fillFromHrrrMeta,
  fillIsCurrent,
  frameAt,
  lapseTileUrl,
  hrrrMinuteNear,
  motionFromForecast,
  reachDisplay,
  reachForStation,
} from './radar'

const HOOD = { id: 'nwac:43', name: 'Mt. Hood Meadows Base', lat: 45.331, lon: -121.711 }

describe('radar helpers', () => {
  it('sizes the 2-hour reach from steering speed and biases the view upstream', () => {
    const reach = reachForStation(HOOD, { speedMph: 40, fromDir: 250, sourceLabel: 'test' })
    expect(reach.hours).toBe(2)
    expect(reach.miles).toBe(80)
    expect(reach.upstream.lon).toBeLessThan(HOOD.lon)
    const bounds = boundsForReach(HOOD, reach)
    expect(bounds[0][1]).toBeLessThan(reach.upstream.lon - 0.15)
    expect(bounds[1][1]).toBeGreaterThan(reach.upstream.lon + 0.15)
    expect(bounds[1][0]).toBeGreaterThan(reach.upstream.lat + 0.15)
    expect(bounds[0][0]).toBeLessThan(reach.upstream.lat - 0.15)
    expect(bounds[0][0]).toBeLessThan(HOOD.lat)
  })

  it('keeps the displayed miles consistent with the speed used for the ring', () => {
    const reach = reachForStation(HOOD, { speedMph: 46.8, fromDir: 205, sourceLabel: 'test' })
    const shown = reachDisplay(reach)
    expect(shown.speedMph).toBe(46.8)
    expect(shown.miles).toBe(Math.round(46.8 * 2))
    expect(shown.miles).toBe(94)
  })

  it('uses the documented default motion and clamps extreme steering speeds', () => {
    expect(reachForStation(HOOD, DEFAULT_MOTION).miles).toBe(60)
    expect(reachForStation(HOOD, { speedMph: 4, fromDir: 250 }).speedMph).toBe(10)
    expect(reachForStation(HOOD, { speedMph: 80, fromDir: 250 }).speedMph).toBe(60)
  })

  it('falls back to the selected model 10 m wind when steering wind is missing', () => {
    const now = Date.parse('2026-12-29T18:00:00Z')
    const motion = motionFromForecast(
      [
        { t: now + 3600000, windMph: 20, windDir: 270 },
        { t: now + 7200000, windMph: 22, windDir: 260 },
      ],
      now,
    )
    expect(motion.source).toBe('forecast-10m')
    expect(motion.speedMph).toBeGreaterThan(15)
  })

  it('keeps precip type on the NOAA MRMS layer and IEM as intensity only', () => {
    expect(DEFAULT_RADAR.type.layer).toBe('conus_pcpn_typ')
    expect(DEFAULT_RADAR.intensity.layer).toBe('conus_bref_qcd')
    expect(DEFAULT_RADAR.fallback.type.url).toContain('preview-opengeo.ncep.noaa.gov')
    expect(DEFAULT_RADAR.intensityFallback.url).toContain('nexrad-n0q-900913')
    expect(DEFAULT_RADAR.fill).toBeNull()
    expect(DEFAULT_RADAR.intensityFallback.url).toContain('nexrad-n0q-900913')
  })

  it('builds a current HRRR tile URL from the forecast minute nearest now', () => {
    const now = Date.parse('2026-12-29T17:58:00Z')
    expect(hrrrMinuteNear('2026-12-29T16:00:00Z', now)).toBe(120)
    const fill = fillFromHrrrMeta(
      {
        model_init_utc: '2026-12-29T16:00:00Z',
        forecast_minute: 120,
        model_forecast_utc: '2026-12-29T18:00:00Z',
      },
      now,
    )
    expect(fill.url).toMatch(/REFP-F0120-202612291600/)
    expect(
      fillFromHrrrMeta(
        {
          model_init_utc: '2026-12-28T16:00:00Z',
          forecast_minute: 0,
          model_forecast_utc: '2026-12-28T16:00:00Z',
        },
        now,
      ),
    ).toBeNull()
  })

  it('draws offshore fill only when the HRRR valid time is close to now', () => {
    const now = Date.parse('2026-12-29T18:00:00Z')
    expect(
      fillIsCurrent(
        {
          url: 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/hrrr::REFP-F0120-202612291600/{z}/{x}/{y}.png',
          validAt: '2026-12-29T18:00:00Z',
        },
        now,
      ),
    ).toBe(true)
    expect(
      fillIsCurrent(
        {
          url: 'https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi',
          validAt: '2026-12-28T23:30:00Z',
        },
        now,
      ),
    ).toBe(false)
  })

  it('builds an archived intensity tile URL from the lapse stamp', () => {
    expect(lapseTileUrl('https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/mrms::lcref-{stamp}/{z}/{x}/{y}.png', '202612290950')).toMatch(
      /mrms::lcref-202612290950/,
    )
  })

  it('reads the selected loop frame', () => {
    const radar = {
      frames: ['2026-12-29T16:00:00.000Z', '2026-12-29T16:02:00.000Z'],
      intensityFrames: ['2026-12-29T15:59:36.000Z', '2026-12-29T16:01:40.000Z'],
    }
    expect(frameAt(radar, 0)).toEqual({
      typeTime: '2026-12-29T16:00:00.000Z',
      intensityTime: '2026-12-29T15:59:36.000Z',
    })
  })
})
