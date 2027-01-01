import { existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { TRAIL_MAP_AREAS } from './trail-maps'
import { RESORT_LOGOS, labelPlacement, resortLogoFor, stationMatchesSource } from './resort-logos'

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
        expect(statSync(file).size).toBeLessThan(12_000)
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

  it('puts labels for stations at the same resort on different sides', () => {
    const stations = [
      { id: 'nwac:43', name: 'Mt. Hood Meadows - Base', elevationFt: 4500 },
      { id: 'nwac:42', name: 'Mt. Hood Meadows - Blue', elevationFt: 6540 },
      { id: 'nwac:41', name: 'Mt. Hood Meadows - Cascade Express', elevationFt: 5400 },
    ]
    const sides = stations.map((station) => labelPlacement(station.id, stations).direction)
    expect(new Set(sides).size).toBe(3)
  })
})
