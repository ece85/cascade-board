import { describe, expect, it } from 'vitest'
import { TRAIL_MAP_AREAS, trailMapFor } from './trail-maps'

const EXPECTED = {
  'nwac:43': 'https://www.skihood.com/explore/trail-maps',
  'nwac:42': 'https://www.skihood.com/explore/trail-maps',
  'nwac:41': 'https://www.skihood.com/explore/trail-maps',
  'nwac:28': 'https://www.crystalmountainresort.com/the-mountain/trail-maps',
  'nwac:29': 'https://www.crystalmountainresort.com/the-mountain/trail-maps',
  'nwac:27': 'https://www.crystalmountainresort.com/the-mountain/trail-maps',
  'nwac:54': 'https://www.crystalmountainresort.com/the-mountain/trail-maps',
  'nwac:5': 'https://www.mtbaker.us/the-mountain/trail-map/',
  'nwac:6': 'https://www.mtbaker.us/the-mountain/trail-map/',
  'nwac:21': 'https://www.summitatsnoqualmie.com/trail-maps',
  'nwac:22': 'https://www.summitatsnoqualmie.com/trail-maps',
  'nwac:23': 'https://www.summitatsnoqualmie.com/trail-maps',
  'nwac:1': 'https://www.summitatsnoqualmie.com/trail-maps',
  'nwac:2': 'https://www.summitatsnoqualmie.com/trail-maps',
  'nwac:3': 'https://www.summitatsnoqualmie.com/trail-maps',
  'nwac:13': 'https://www.stevenspass.com/the-mountain/about-the-mountain/trail-maps.aspx',
  'nwac:17': 'https://www.stevenspass.com/the-mountain/about-the-mountain/trail-maps.aspx',
  'snotel:791:WA:SNTL': 'https://www.stevenspass.com/the-mountain/about-the-mountain/trail-maps.aspx',
  'nwac:44': 'https://timberlinelodge.com/mountain/trail-map/',
  'nwac:45': 'https://timberlinelodge.com/mountain/trail-map/',
  'nwac:46': 'https://skibowl.com/about-winter/trail-map/',
  'nwac:47': 'https://skibowl.com/about-winter/trail-map/',
  'nwac:37': 'https://skiwhitepass.com/the-mountain/trail-maps',
  'nwac:39': 'https://skiwhitepass.com/the-mountain/trail-maps',
  'snotel:863:WA:SNTL': 'https://skiwhitepass.com/the-mountain/trail-maps',
  'nwac:24': 'https://www.missionridge.com/maps/',
  'nwac:25': 'https://www.missionridge.com/maps/',
  'snotel:815:OR:SNTL': 'https://www.mtbachelor.com/the-mountain/maps/winter-lift-trail-map/',
  'nwac:4': 'https://www.hurricaneridge.com/ski-area-map/',
  'snotel:707:WA:SNTL': 'https://www.mtspokane.com/trail-maps',
  'snotel:526:OR:SNTL': 'https://hoodoo.com/explore/trail-map/',
  'snotel:388:OR:SNTL': 'https://www.willamettepass.ski/trail-map/',
}

describe('ski area trail maps', () => {
  it('gives every mapped station the official trail map page', () => {
    const seen = new Set()
    for (const area of TRAIL_MAP_AREAS) {
      expect(area.url).toMatch(/^https:\/\//)
      expect(area.url).not.toMatch(/\.pdf($|\?)/i)
      expect(area.stations.length).toBeGreaterThan(0)
      for (const id of area.stations) {
        expect(seen.has(id)).toBe(false)
        seen.add(id)
        expect(trailMapFor(id)).toMatchObject({ id: area.id, url: area.url, name: area.name })
      }
    }
    for (const [id, url] of Object.entries(EXPECTED)) {
      expect(trailMapFor(id)?.url).toBe(url)
    }
    expect(seen.size).toBe(TRAIL_MAP_AREAS.reduce((count, area) => count + area.stations.length, 0))
  })

  it('leaves stations that are not at a ski area without a trail map', () => {
    expect(trailMapFor('snotel:999:OR:SNTL')).toBeNull()
    expect(trailMapFor('nwac:35')).toBeNull()
    expect(trailMapFor('snotel:376:WA:SNTL')).toBeNull()
  })
})
