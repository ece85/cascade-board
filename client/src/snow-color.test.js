import { describe, expect, it } from 'vitest'
import { PRECIP_SNOW_COLORS, precipSnowGradientStops, precipSnowTempColor } from './snow-color'

describe('precip snow temperature colors', () => {
  it('clamps the blue end at 20 F and the red end at 40 F', () => {
    expect(precipSnowTempColor(10)).toBe(PRECIP_SNOW_COLORS.cold)
    expect(precipSnowTempColor(20)).toBe(PRECIP_SNOW_COLORS.cold)
    expect(precipSnowTempColor(26)).toBe(PRECIP_SNOW_COLORS.cool)
    expect(precipSnowTempColor(32)).toBe(PRECIP_SNOW_COLORS.freezing)
    expect(precipSnowTempColor(33)).toBe(PRECIP_SNOW_COLORS.thaw)
    expect(precipSnowTempColor(40)).toBe(PRECIP_SNOW_COLORS.warm)
    expect(precipSnowTempColor(55)).toBe(PRECIP_SNOW_COLORS.warm)
    expect(precipSnowTempColor(null)).toBe(PRECIP_SNOW_COLORS.missing)
    expect(PRECIP_SNOW_COLORS.cold).toBe('#9ad7ff')
    expect(PRECIP_SNOW_COLORS.cool).toBe('#1d4ed8')
    expect(PRECIP_SNOW_COLORS.freezing).toBe('#9333ea')
    expect(PRECIP_SNOW_COLORS.thaw).toBe('#f6e05e')
    expect(PRECIP_SNOW_COLORS.warm).toBe('#dc2626')
    expect(PRECIP_SNOW_COLORS.missing).toBe('#94a3b8')
  })

  it('shades light blue to dark blue to dark purple, then yellow to red', () => {
    const towardBlue = precipSnowTempColor(23)
    expect(towardBlue).not.toBe(PRECIP_SNOW_COLORS.cold)
    expect(towardBlue).not.toBe(PRECIP_SNOW_COLORS.cool)
    const towardPurple = precipSnowTempColor(29)
    expect(towardPurple).not.toBe(PRECIP_SNOW_COLORS.cool)
    expect(towardPurple).not.toBe(PRECIP_SNOW_COLORS.freezing)
    const mid = precipSnowTempColor(32.5)
    expect(mid).not.toBe(PRECIP_SNOW_COLORS.freezing)
    expect(mid).not.toBe(PRECIP_SNOW_COLORS.thaw)
    expect(precipSnowTempColor(36)).not.toBe(PRECIP_SNOW_COLORS.thaw)
    expect(precipSnowTempColor(36)).not.toBe(PRECIP_SNOW_COLORS.warm)
  })

  it('keeps a flat warm segment warm and walks 32 F to 40 F through yellow', () => {
    const flat = precipSnowGradientStops([
      { x: 0, temp: 45 },
      { x: 40, temp: 44 },
    ])
    expect(flat.length).toBeGreaterThan(1)
    expect(flat.every((stop) => stop.color === PRECIP_SNOW_COLORS.warm)).toBe(true)
    const warming = precipSnowGradientStops([
      { x: 0, temp: 32 },
      { x: 10, temp: 33 },
      { x: 30, temp: 40 },
    ])
    expect(warming[0].color).toBe(PRECIP_SNOW_COLORS.freezing)
    expect(warming.some((stop) => stop.color === PRECIP_SNOW_COLORS.thaw)).toBe(true)
    expect(warming.at(-1).color).toBe(PRECIP_SNOW_COLORS.warm)
  })
})
