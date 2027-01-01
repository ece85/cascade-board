// Official trail-map pages for ski areas that have catalog stations.
// Lift status stays on the primary station only. A trail-map link is a
// static URL, so every station at that ski area can show it.
//
// Checked on Jan 1, 2027. Each URL is the resort's stable trail-map page,
// not a season-dated PDF. Crystal Mountain and Stevens Pass answer a
// browser; a plain script request can get a bot-check page instead.

export const TRAIL_MAP_AREAS = [
  {
    id: 'meadows',
    name: 'Mt. Hood Meadows',
    url: 'https://www.skihood.com/explore/trail-maps',
    stations: ['nwac:43', 'nwac:42', 'nwac:41'],
  },
  {
    id: 'crystal',
    name: 'Crystal Mountain',
    url: 'https://www.crystalmountainresort.com/the-mountain/trail-maps',
    stations: ['nwac:28', 'nwac:29', 'nwac:27', 'nwac:54'],
  },
  {
    id: 'baker',
    name: 'Mt. Baker',
    url: 'https://www.mtbaker.us/the-mountain/trail-map/',
    stations: ['nwac:5', 'nwac:6'],
  },
  {
    id: 'snoqualmie',
    name: 'Summit at Snoqualmie',
    url: 'https://www.summitatsnoqualmie.com/trail-maps',
    stations: ['nwac:21', 'nwac:22', 'nwac:23'],
  },
  {
    id: 'alpental',
    name: 'Alpental',
    url: 'https://www.summitatsnoqualmie.com/trail-maps',
    stations: ['nwac:1', 'nwac:2', 'nwac:3'],
  },
  {
    id: 'stevens',
    name: 'Stevens Pass',
    url: 'https://www.stevenspass.com/the-mountain/about-the-mountain/trail-maps.aspx',
    stations: ['nwac:13', 'nwac:14', 'nwac:15', 'nwac:17', 'nwac:18', 'nwac:50', 'nwac:51', 'snotel:791:WA:SNTL'],
  },
  {
    id: 'timberline',
    name: 'Timberline',
    url: 'https://timberlinelodge.com/mountain/trail-map/',
    stations: ['nwac:44', 'nwac:45', 'nwac:56'],
  },
  {
    id: 'skibowl',
    name: 'Mt. Hood Skibowl',
    url: 'https://skibowl.com/about-winter/trail-map/',
    stations: ['nwac:46', 'nwac:47'],
  },
  {
    id: 'whitepass',
    name: 'White Pass',
    url: 'https://skiwhitepass.com/the-mountain/trail-maps',
    stations: ['nwac:37', 'nwac:39', 'nwac:49', 'snotel:863:WA:SNTL'],
  },
  {
    id: 'mission',
    name: 'Mission Ridge',
    url: 'https://www.missionridge.com/maps/',
    stations: ['nwac:24', 'nwac:25', 'nwac:26'],
  },
  {
    id: 'bachelor',
    name: 'Mt. Bachelor',
    url: 'https://www.mtbachelor.com/the-mountain/maps/winter-lift-trail-map/',
    stations: ['snotel:815:OR:SNTL'],
  },
  {
    id: 'hurricane',
    name: 'Hurricane Ridge',
    url: 'https://www.hurricaneridge.com/ski-area-map/',
    stations: ['nwac:4'],
  },
  {
    id: 'spokane',
    name: 'Mt. Spokane',
    url: 'https://www.mtspokane.com/trail-maps',
    stations: ['snotel:707:WA:SNTL'],
  },
  {
    id: 'hoodoo',
    name: 'Hoodoo',
    url: 'https://hoodoo.com/explore/trail-map/',
    stations: ['snotel:526:OR:SNTL'],
  },
  {
    id: 'willamette',
    name: 'Willamette Pass',
    url: 'https://www.willamettepass.ski/trail-map/',
    stations: ['snotel:388:OR:SNTL'],
  },
]

const AREA_BY_STATION = new Map()
for (const area of TRAIL_MAP_AREAS) {
  for (const station of area.stations) AREA_BY_STATION.set(station, area)
}

export function trailMapFor(stationId) {
  return AREA_BY_STATION.get(stationId) || null
}
