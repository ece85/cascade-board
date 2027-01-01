import { existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { TRAIL_MAP_AREAS } from './trail-maps'
import { RESORT_ANCHORS, RESORT_LOGOS, RESORT_LOGO_ZOOM, anchorStation, labelPlacement, project, resortLogoFor, spreadBadges, stationMatchesSource } from './resort-logos'

const logoDir = join(dirname(fileURLToPath(import.meta.url)), '../public/resort-logos')

describe('ski resort map logos', () => {
  it('records a local logo or a neutral fallback for every mapped ski area', () => {
    for (const area of TRAIL_MAP_AREAS) {
      const logo = RESORT_LOGOS[area.id]
      expect(logo, area.id).toBeTruthy()
      expect(logo.source.length).toBeGreaterThan(8)
      expect(logo.initials).toMatch(/^[A-Z]{2}$/)
      if (logo.src) {
        expect(logo.src.startsWith('/resort-logos/')).toBe(true)
        expect(logo.src.includes('http')).toBe(false)
        const file = join(logoDir, logo.src.split('/').pop())
        expect(existsSync(file), file).toBe(true)
        expect(statSync(file).size).toBeLessThan(40_000)
      } else {
        expect(area.id).toBe('crystal')
        expect(logo.source).toMatch(/fallback/)
      }
    }
  })

  it('keeps ski stations and drops stations that are not at a ski area', () => {
    expect(stationMatchesSource({ id: 'nwac:42', source: 'nwac' }, 'ski')).toBe(true)
    expect(stationMatchesSource({ id: 'snotel:791:WA:SNTL', source: 'snotel' }, 'ski')).toBe(true)
    expect(stationMatchesSource({ id: 'nwac:35', source: 'nwac' }, 'ski')).toBe(false)
    expect(stationMatchesSource({ id: 'nwac:42', source: 'nwac' }, 'snotel')).toBe(false)
    expect(resortLogoFor('nwac:28')?.initials).toBe('CM')
    expect(resortLogoFor('nwac:28')?.src).toBe(null)
    expect(resortLogoFor('nwac:35')).toBe(null)
  })

  it('places one anchor station on every mapped resort', () => {
    for (const area of TRAIL_MAP_AREAS) {
      expect(area.stations).toContain(RESORT_ANCHORS[area.id])
    }
    expect(anchorStation('meadows', [{ id: 'nwac:42' }, { id: 'nwac:43' }]).id).toBe('nwac:43')
    expect(anchorStation('meadows', [{ id: 'nwac:42' }]).id).toBe('nwac:42')
    expect(RESORT_LOGO_ZOOM).toBeLessThanOrEqual(6)
  })

  it('spreads overlapping resort badges and keeps every resort', () => {
    const resorts = [
      { id: 'meadows', lat: 45.3326, lon: -121.666 },
      { id: 'timberline', lat: 45.33, lon: -121.7113 },
      { id: 'skibowl', lat: 45.3016, lon: -121.7721 },
      { id: 'snoqualmie', lat: 47.4249, lon: -121.414 },
      { id: 'alpental', lat: 47.4441, lon: -121.4249 },
    ]
    const placed = spreadBadges(resorts, 6)
    expect(placed).toHaveLength(5)
    expect(placed.filter((badge) => badge.shifted).length).toBeGreaterThanOrEqual(4)
    for (let i = 0; i < placed.length; i += 1) {
      for (let j = i + 1; j < placed.length; j += 1) {
        const a = project(placed[i].badgeLat, placed[i].badgeLon, 6)
        const b = project(placed[j].badgeLat, placed[j].badgeLon, 6)
        const apart = Math.abs(a.x - b.x) >= 78 || Math.abs(a.y - b.y) >= 40
        expect(apart, `${placed[i].id} ${placed[j].id}`).toBe(true)
      }
    }
  })

  it('stacks labels for a tight ski cluster so they do not cover each other', () => {
    const stations = [
      { id: 'nwac:28', name: 'Crystal Base', lat: 46.9305, lon: -121.4758, elevationFt: 4400 },
      { id: 'nwac:29', name: 'Crystal Summit', lat: 46.9351, lon: -121.5004, elevationFt: 6800 },
      { id: 'nwac:27', name: 'Crystal Green Valley', lat: 46.9394, lon: -121.4943, elevationFt: 5600 },
      { id: 'nwac:54', name: 'Crystal Campbell Basin', lat: 46.9253, lon: -121.4973, elevationFt: 5200 },
    ]
    const zoom = 10
    const scale = 256 * 2 ** zoom
    const pinY = (lat) => {
      const sin = Math.sin((lat * Math.PI) / 180)
      return (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale
    }
    const tops = stations
      .map((station) => pinY(station.lat) + labelPlacement(station.id, stations, zoom).offset[1])
      .sort((a, b) => a - b)
    expect(new Set(tops.map((value) => Math.round(value))).size).toBe(4)
    for (let index = 1; index < tops.length; index += 1) {
      expect(tops[index] - tops[index - 1]).toBeGreaterThanOrEqual(24)
    }
  })
})
