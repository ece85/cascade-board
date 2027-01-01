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

  it('stacks labels for a tight ski cluster so they do not cover each other', () => {
    const stations = [
      { id: 'nwac:28', name: 'Crystal Base', lat: 46.9305, lon: -121.4758, elevationFt: 4400 },
      { id: 'nwac:29', name: 'Crystal Summit', lat: 46.9351, lon: -121.5004, elevationFt: 6800 },
      { id: 'nwac:27', name: 'Crystal Green Valley', lat: 46.9394, lon: -121.4943, elevationFt: 5600 },
      { id: 'nwac:54', name: 'Crystal Campbell Basin', lat: 46.9253, lon: -121.4973, elevationFt: 5200 },
    ]
    const offsets = stations.map((station) => labelPlacement(station.id, stations).offset[1])
    expect(new Set(offsets).size).toBe(4)
    const sorted = [...offsets].sort((a, b) => a - b)
    for (let index = 1; index < sorted.length; index += 1) {
      expect(sorted[index] - sorted[index - 1]).toBeGreaterThanOrEqual(24)
    }
  })
})
