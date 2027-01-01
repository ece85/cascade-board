import { trailMapFor } from './trail-maps'

// Local copies of each resort's own icon, downloaded once on Jan 1, 2027
// and served from /resort-logos. Crystal Mountain's site returned a bot
// check instead of an icon, so that area uses a neutral ski mark and the
// initials CM. Alpental is operated as part of The Summit at Snoqualmie,
// and that site publishes one icon, so Alpental uses the same file.

export const RESORT_LOGOS = {
  meadows: {
    src: '/resort-logos/meadows.png',
    initials: 'MH',
    source: 'https://www.skihood.com/apple-touch-icon.png',
  },
  crystal: {
    src: null,
    initials: 'CM',
    source: 'fallback: crystalmountainresort.com returned a bot-check page, no icon file',
  },
  baker: {
    src: '/resort-logos/baker.png',
    initials: 'MB',
    source: 'https://www.mtbaker.us/wp-content/uploads/2026/08/cropped-Web-Icon-scaled-1-180x180.png',
  },
  snoqualmie: {
    src: '/resort-logos/snoqualmie.png',
    initials: 'SS',
    source: 'https://cdn.sanity.io/images/8ts88bij/summit/ec50f576f39699cf9028793880b464b3449e03e6-1024x1024.svg (apple-touch icon on summitatsnoqualmie.com)',
  },
  alpental: {
    src: '/resort-logos/alpental.png',
    initials: 'AL',
    source: 'same Summit at Snoqualmie apple-touch icon; the site publishes no separate Alpental icon',
  },
  stevens: {
    src: '/resort-logos/stevens.png',
    initials: 'SP',
    source: 'https://www.stevenspass.com/favicon.ico (48px frame, stored at 96px)',
  },
  timberline: {
    src: '/resort-logos/timberline.png',
    initials: 'TL',
    source: 'https://timberlinelodge.com/favicons/favicon.svg',
  },
  skibowl: {
    src: '/resort-logos/skibowl.png',
    initials: 'SB',
    source: 'https://skibowl.com/wp-content/uploads/2023/09/cropped-Mt-Hood-Skibowl-Logo-Square-1-180x180.png',
  },
  whitepass: {
    src: '/resort-logos/whitepass.png',
    initials: 'WP',
    source: 'https://whitepass-cdn.nyc3.cdn.digitaloceanspaces.com/icons/apple-touch-icon-144x144.png',
  },
  mission: {
    src: '/resort-logos/mission.png',
    initials: 'MR',
    source: 'https://www.missionridge.com/wp-content/uploads/2023/09/MR_new_favicon-500x500.png',
  },
  bachelor: {
    src: '/resort-logos/bachelor.png',
    initials: 'BA',
    source: 'https://www.mtbachelor.com/icons/icon-192x192.png',
  },
  hurricane: {
    src: '/resort-logos/hurricane.png',
    initials: 'HR',
    source: 'https://www.hurricaneridge.com/wp-content/uploads/2018/09/cropped-HR_Logo-60-Black-web-180x180.jpg',
  },
  spokane: {
    src: '/resort-logos/spokane.png',
    initials: 'MS',
    source: 'https://irp.cdn-website.com/d9eb3da0/dms3rep/multi/57x57mtspokane.png',
  },
  hoodoo: {
    src: '/resort-logos/hoodoo.png',
    initials: 'HO',
    source: 'https://hoodoo.com/wp-content/uploads/2022/10/cropped-Hoodoo-H-Favicon-Blue-180x180.png',
  },
  willamette: {
    src: '/resort-logos/willamette.png',
    initials: 'WI',
    source: 'https://www.willamettepass.ski/wp-content/uploads/sites/13/fbrfg/apple-touch-icon.png',
  },
}

const SOLO = { direction: 'right', offset: [10, 0] }
const LABEL_GAP = 26

// Primary station for each resort logo. Lift-status stations are used
// when the resort has one. The others use the base or only catalog station.
export const RESORT_ANCHORS = {
  meadows: 'nwac:43',
  crystal: 'nwac:28',
  baker: 'nwac:5',
  snoqualmie: 'nwac:21',
  alpental: 'nwac:1',
  stevens: 'nwac:13',
  timberline: 'nwac:44',
  skibowl: 'nwac:46',
  whitepass: 'nwac:37',
  mission: 'nwac:24',
  bachelor: 'snotel:815:OR:SNTL',
  hurricane: 'nwac:4',
  spokane: 'snotel:707:WA:SNTL',
  hoodoo: 'snotel:526:OR:SNTL',
  willamette: 'snotel:388:OR:SNTL',
}

export const RESORT_LOGO_ZOOM = 5
export const BADGE_WIDTH = 78
export const BADGE_HEIGHT = 40

export function resortLogoFor(stationId) {
  const area = trailMapFor(stationId)
  if (!area) return null
  const logo = RESORT_LOGOS[area.id]
  if (!logo) return null
  return { ...logo, areaId: area.id, name: area.name }
}

export function stationMatchesSource(station, source) {
  if (source === 'all') return true
  if (source === 'ski') return Boolean(trailMapFor(station.id))
  return station.source === source
}

function coord(station) {
  return {
    lat: station.displayLat ?? station.lat,
    lon: station.displayLon ?? station.lon,
  }
}

function nearby(a, b) {
  const left = coord(a)
  const right = coord(b)
  return Math.abs(left.lat - right.lat) < 0.05 && Math.abs(left.lon - right.lon) < 0.06
}

export function project(lat, lon, zoom) {
  const scale = 256 * 2 ** zoom
  const x = ((lon + 180) / 360) * scale
  const sin = Math.sin((lat * Math.PI) / 180)
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale
  return { x, y }
}

function unproject(x, y, zoom) {
  const scale = 256 * 2 ** zoom
  const lon = (x / scale) * 360 - 180
  const n = Math.PI - (2 * Math.PI * y) / scale
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n))
  return { lat, lon }
}

export function anchorStation(areaId, stations) {
  const preferred = RESORT_ANCHORS[areaId]
  return stations.find((station) => station.id === preferred) || stations[0] || null
}

// One badge per resort. When badges would cover each other, they are
// pushed apart and a leader line is drawn back to the resort point.
// No resort is hidden to make room.
export function spreadBadges(resorts, zoom, width = BADGE_WIDTH, height = BADGE_HEIGHT) {
  const placed = resorts
    .map((resort) => {
      const point = project(resort.lat, resort.lon, zoom)
      return { ...resort, x: point.x, y: point.y, homeX: point.x, homeY: point.y }
    })
    .sort((a, b) => a.id.localeCompare(b.id))

  for (let iter = 0; iter < 80; iter += 1) {
    let moved = false
    for (let i = 0; i < placed.length; i += 1) {
      for (let j = i + 1; j < placed.length; j += 1) {
        const a = placed[i]
        const b = placed[j]
        const dx = b.x - a.x
        const dy = b.y - a.y
        const overlapX = width - Math.abs(dx)
        const overlapY = height - Math.abs(dy)
        if (overlapX <= 0 || overlapY <= 0) continue
        if (overlapX < overlapY) {
          const push = overlapX / 2 + 1
          const dir = dx === 0 ? (i % 2 === 0 ? -1 : 1) : Math.sign(dx)
          a.x -= dir * push
          b.x += dir * push
        } else {
          const push = overlapY / 2 + 1
          const dir = dy === 0 ? (i % 2 === 0 ? -1 : 1) : Math.sign(dy)
          a.y -= dir * push
          b.y += dir * push
        }
        moved = true
      }
    }
    if (!moved) break
  }

  return placed.map((item) => {
    const badge = unproject(item.x, item.y, zoom)
    const shift = Math.hypot(item.x - item.homeX, item.y - item.homeY)
    return {
      ...item,
      badgeLat: badge.lat,
      badgeLon: badge.lon,
      shifted: shift > 6,
    }
  })
}

function clusterOf(station, stations) {
  const group = [station]
  const seen = new Set([station.id])
  for (let index = 0; index < group.length; index += 1) {
    for (const other of stations) {
      if (!seen.has(other.id) && nearby(group[index], other)) {
        seen.add(other.id)
        group.push(other)
      }
    }
  }
  return group
}

// A lone station keeps its label beside the pin. Stations packed closer
// than a phone label, such as the Crystal or Meadows cluster, stack their
// labels in one column beside the group. The offset cancels each pin's
// own position so the column stays aligned. Pins stay put.
export function labelPlacement(stationId, stations, zoom = 10) {
  const station = stations.find((item) => item.id === stationId)
  if (!station) return SOLO
  const cluster = clusterOf(station, stations).sort(
    (a, b) => coord(b).lat - coord(a).lat || a.id.localeCompare(b.id),
  )
  if (cluster.length < 2) return SOLO
  const index = Math.max(0, cluster.findIndex((item) => item.id === stationId))
  const points = cluster.map((item) => {
    const here = coord(item)
    return project(here.lat, here.lon, zoom)
  })
  const here = coord(station)
  const pin = project(here.lat, here.lon, zoom)
  const anchorX = Math.max(...points.map((point) => point.x))
  const anchorY = points.reduce((sum, point) => sum + point.y, 0) / points.length
  const slot = (index - (cluster.length - 1) / 2) * LABEL_GAP
  return {
    direction: 'right',
    offset: [12 + (anchorX - pin.x), slot + (anchorY - pin.y)],
  }
}
