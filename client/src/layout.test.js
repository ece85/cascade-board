import { describe, expect, it } from 'vitest'
import { isCompactLayout } from './layout'

describe('compact layout', () => {
  it('treats phone portrait, phone landscape, and portrait tablets as compact', () => {
    expect(isCompactLayout(390, 844)).toBe(true)
    expect(isCompactLayout(360, 740)).toBe(true)
    expect(isCompactLayout(430, 932)).toBe(true)
    expect(isCompactLayout(844, 390)).toBe(true)
    expect(isCompactLayout(932, 430)).toBe(true)
    expect(isCompactLayout(768, 1024)).toBe(true)
  })

  it('leaves a desktop window on the wide layout', () => {
    expect(isCompactLayout(1280, 800)).toBe(false)
    expect(isCompactLayout(1440, 900)).toBe(false)
    expect(isCompactLayout(1920, 1080)).toBe(false)
  })

  it('ignores a missing viewport', () => {
    expect(isCompactLayout(0, 800)).toBe(false)
    expect(isCompactLayout(400, 0)).toBe(false)
  })
})
