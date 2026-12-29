import { describe, expect, it } from 'vitest'
import { DEFAULT_RADAR, boundsForStations, frameAt } from './radar'

describe('radar helpers', () => {
  it('frames the selected stations and falls back to the Cascades', () => {
    expect(boundsForStations([])).toEqual([
      [41.8, -125.2],
      [49.4, -116.4],
    ])
    const bounds = boundsForStations([
      { lat: 45.33, lon: -121.71 },
      { lat: 46.85, lon: -121.76 },
    ])
    expect(bounds[0][0]).toBeLessThan(45.33)
    expect(bounds[1][0]).toBeGreaterThan(46.85)
    expect(bounds[0][1]).toBeLessThan(-121.76)
    expect(bounds[1][1]).toBeGreaterThan(-121.71)
  })

  it('keeps precip type on the NOAA MRMS layer and IEM as intensity only', () => {
    expect(DEFAULT_RADAR.type.layer).toBe('conus_pcpn_typ')
    expect(DEFAULT_RADAR.intensity.layer).toBe('conus_bref_qcd')
    expect(DEFAULT_RADAR.fallback.type.url).toContain('preview-opengeo.ncep.noaa.gov')
    expect(DEFAULT_RADAR.intensityFallback.url).toContain('nexrad-n0q-900913')
    expect(DEFAULT_RADAR.intensityFallback.layer).toBeUndefined()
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
