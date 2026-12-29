import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MOTION,
  DEFAULT_RADAR,
  boundsForReach,
  frameAt,
  motionFromForecast,
  reachForStation,
} from './radar'

const HOOD = { id: 'nwac:43', name: 'Mt. Hood Meadows Base', lat: 45.331, lon: -121.711 }

describe('radar helpers', () => {
  it('sizes the 12-hour reach from steering speed and biases the view upstream', () => {
    const reach = reachForStation(HOOD, { speedMph: 40, fromDir: 250, sourceLabel: 'test' })
    expect(reach.miles).toBe(480)
    expect(reach.upstream.lon).toBeLessThan(HOOD.lon)
    const bounds = boundsForReach(HOOD, reach)
    expect(bounds[0][1]).toBeLessThan(reach.upstream.lon + 0.2)
    expect(bounds[1][0]).toBeGreaterThan(HOOD.lat - 0.2)
    expect(bounds[0][0]).toBeLessThan(HOOD.lat)
  })

  it('uses the documented default motion and clamps extreme steering speeds', () => {
    expect(reachForStation(HOOD, DEFAULT_MOTION).miles).toBe(360)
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
    expect(DEFAULT_RADAR.satellite.layer).toBe('IMERG_Precipitation_Rate')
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
