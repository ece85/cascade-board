import { describe, expect, it } from 'vitest'
import {
  assignZone,
  buildForecastZones,
  dangerInfo,
  locationForecast,
  parseProduct,
  pickCurrentProducts,
  pointInRing,
  stripHtml,
} from './avy'

const HOOD_RING = [
  [-121.919994, 45.264624],
  [-121.952013, 45.325994],
  [-121.931484, 45.36595],
  [-121.880512, 45.444522],
  [-121.847304, 45.464642],
  [-121.803184, 45.479416],
  [-121.721572, 45.492104],
  [-121.64348, 45.483903],
  [-121.521913, 45.457804],
  [-121.431044, 45.347543],
  [-121.477011, 45.22791],
  [-121.556543, 45.205463],
  [-121.623027, 45.19393],
  [-121.70355, 45.191587],
  [-121.857856, 45.229247],
  [-121.919994, 45.264624],
]

const HOOD_PRODUCT = {
  id: 186899,
  published_time: '2026-12-10T02:00:00+00:00',
  expires_time: '2026-12-11T02:00:00+00:00',
  bottom_line: '<p>Stay off large avalanche paths.<br>Another sentence.</p>',
  danger: [
    { lower: null, upper: 3, middle: 2, valid_day: 'current' },
    { lower: 2, upper: 3, middle: 3, valid_day: 'tomorrow' },
  ],
  forecast_zone: [{ id: 3032, name: 'Mt Hood', url: 'https://nwac.us/forecasts/avalanche/mt-hood' }],
  forecast_avalanche_problems: [
    {
      name: 'Wind Slab',
      likelihood: 'possible',
      size: ['1.5', '2.5'],
      location: ['north upper', 'east middle'],
    },
  ],
}

describe('NWAC zone mapping', () => {
  const zones = [
    { id: 3032, name: 'Mt Hood', polygon: HOOD_RING },
    {
      id: 1,
      name: 'Other',
      polygon: [
        [-122.2, 46.7],
        [-122.0, 46.7],
        [-122.0, 46.9],
        [-122.2, 46.9],
        [-122.2, 46.7],
      ],
    },
  ]

  it('puts Mt Hood Meadows in the Mt Hood polygon and leaves southern Oregon out', () => {
    expect(pointInRing(-121.6723, 45.3436, HOOD_RING)).toBe(true)
    expect(assignZone(zones, 45.3436, -121.6723).name).toBe('Mt Hood')
    expect(assignZone(zones, 42.91, -122.14)).toBeNull()
    expect(locationForecast({ status: 'ready', zones }, { lat: 42.91, lon: -122.14 }).kind).toBe('outside')
  })

  it('uses the nearest zone only when the feed has no polygons', () => {
    const points = [
      { id: 'a', name: 'West', lat: 47.4, lon: -121.7 },
      { id: 'b', name: 'East', lat: 47.4, lon: -120.5 },
    ]
    expect(assignZone(points, 47.45, -120.6).name).toBe('East')
    expect(assignZone(points, 47.45, -121.6).name).toBe('West')
  })
})

describe('avalanche product parsing', () => {
  it('keeps the forecast that is still in effect', () => {
    const now = Date.parse('2026-12-10T16:00:00Z')
    const chosen = pickCurrentProducts(
      [
        {
          id: 1,
          published_time: '2026-12-09T02:00:00Z',
          expires_time: '2026-12-10T02:00:00Z',
          forecast_zone: [{ id: 3032, name: 'Mt Hood' }],
        },
        {
          id: 2,
          published_time: '2026-12-10T02:00:00Z',
          expires_time: '2026-12-11T02:00:00Z',
          forecast_zone: [{ id: 3032, name: 'Mt Hood' }],
        },
      ],
      now,
    )
    expect(chosen.get('3032').id).toBe(2)
  })

  it('reads elevation bands, problems, bottom line, and the nwac.us link', () => {
    const parsed = parseProduct(HOOD_PRODUCT)
    expect(parsed.zoneName).toBe('Mt Hood')
    expect(parsed.url).toBe('https://nwac.us/forecasts/avalanche/mt-hood')
    expect(parsed.current).toEqual({ above: 3, near: 2, below: null })
    expect(parsed.tomorrow).toEqual({ above: 3, near: 3, below: 2 })
    expect(parsed.overall).toBe(3)
    expect(parsed.noRating).toBe(false)
    expect(parsed.bottomLine).toBe('Stay off large avalanche paths.\nAnother sentence.')
    expect(parsed.problems).toEqual([
      { name: 'Wind Slab', likelihood: 'possible', size: ['1.5', '2.5'], elevations: ['above', 'near'] },
    ])
    expect(dangerInfo(3)).toMatchObject({ label: 'Considerable', color: '#ff9933' })
    expect(dangerInfo(null).label).toBe('No rating')
  })

  it('joins the map polygon to the current product and keeps an off-season zone', () => {
    const now = Date.parse('2026-12-10T12:00:00Z')
    const zones = buildForecastZones(
      {
        features: [
          {
            id: 3032,
            properties: { name: 'Mt Hood', center_id: 'NWAC', link: 'https://nwac.us/forecasts/avalanche/mt-hood', off_season: false },
            geometry: { type: 'Polygon', coordinates: [HOOD_RING] },
          },
          {
            id: 9,
            properties: { name: 'Closed', center_id: 'NWAC', off_season: true, link: 'https://nwac.us/', danger_level: -1 },
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-123, 48],
                  [-123.2, 48],
                  [-123.2, 48.2],
                  [-123, 48.2],
                  [-123, 48],
                ],
              ],
            },
          },
        ],
      },
      [HOOD_PRODUCT, { ...HOOD_PRODUCT, id: 1, published_time: '2026-12-09T02:00:00+00:00', forecast_zone: [{ id: 3032, name: 'Mt Hood' }] }],
      now,
    )
    expect(zones).toHaveLength(2)
    const hood = zones.find((zone) => zone.id === 3032)
    expect(hood.overall).toBe(3)
    expect(hood.problems[0].name).toBe('Wind Slab')
    expect(hood.polygon).toHaveLength(HOOD_RING.length)
    expect(assignZone(zones, 45.3436, -121.6723).name).toBe('Mt Hood')
    expect(zones.find((zone) => zone.id === 9).offSeason).toBe(true)
    expect(stripHtml('<p>Stay &amp; ski</p>')).toBe('Stay & ski')
  })
})
