// North American Avalanche Danger Scale, the colors NWAC publishes on the map.
export const DANGER_SCALE = {
  1: { label: 'Low', color: '#55b64f', ink: '#ffffff' },
  2: { label: 'Moderate', color: '#f4e500', ink: '#1c1408' },
  3: { label: 'Considerable', color: '#ff9933', ink: '#1c1408' },
  4: { label: 'High', color: '#e31c23', ink: '#ffffff' },
  5: { label: 'Extreme', color: '#111111', ink: '#ffffff' },
}

const NO_RATING = { label: 'No rating', color: '#888888', ink: '#ffffff' }

export function dangerInfo(level) {
  const numeric = Number(level)
  return DANGER_SCALE[numeric] || NO_RATING
}

export function stripHtml(value) {
  return String(value || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function normLevel(value) {
  const numeric = Number(value)
  if (!Number.isInteger(numeric) || numeric < 1 || numeric > 5) return null
  return numeric
}

export function bandsFromDay(day) {
  if (!day || typeof day !== 'object') return { above: null, near: null, below: null }
  return {
    above: normLevel(day.upper),
    near: normLevel(day.middle),
    below: normLevel(day.lower),
  }
}

export function overallLevel(bands) {
  const values = [bands?.above, bands?.near, bands?.below].filter((value) => value != null)
  if (!values.length) return null
  return Math.max(...values)
}

const ELEVATION_ORDER = ['above', 'near', 'below']

export function parseProblems(list) {
  return (Array.isArray(list) ? list : []).map((problem) => {
    const elevations = new Set()
    for (const token of problem?.location || []) {
      const parts = String(token).toLowerCase().split(/\s+/)
      if (parts.includes('upper')) elevations.add('above')
      if (parts.includes('middle')) elevations.add('near')
      if (parts.includes('lower')) elevations.add('below')
    }
    return {
      name: problem?.name || 'Problem',
      likelihood: problem?.likelihood || null,
      size: Array.isArray(problem?.size) ? problem.size.map((item) => String(item)) : [],
      elevations: ELEVATION_ORDER.filter((item) => elevations.has(item)),
    }
  })
}

export function parseProduct(product) {
  const zone = (product?.forecast_zone || [])[0] || {}
  const days = Array.isArray(product?.danger) ? product.danger : []
  const current = bandsFromDay(days.find((day) => day?.valid_day === 'current') || days[0])
  const tomorrow = bandsFromDay(days.find((day) => day?.valid_day === 'tomorrow'))
  const overall = overallLevel(current)
  return {
    productId: product?.id ?? null,
    zoneId: zone.id ?? null,
    zoneName: zone.name || '',
    url: zone.url || null,
    issued: product?.published_time || product?.start_date || null,
    expires: product?.expires_time || product?.end_date || null,
    bottomLine: stripHtml(product?.bottom_line).slice(0, 900),
    current,
    tomorrow,
    overall,
    noRating: overall == null,
    problems: parseProblems(product?.forecast_avalanche_problems),
  }
}

export function exteriorRing(geometry) {
  if (!geometry) return []
  if (geometry.type === 'Polygon') return geometry.coordinates?.[0] || []
  if (geometry.type === 'MultiPolygon') {
    let best = []
    for (const polygon of geometry.coordinates || []) {
      const ring = polygon?.[0] || []
      if (ring.length > best.length) best = ring
    }
    return best
  }
  return []
}

export function pointInRing(lon, lat, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const xi = Number(ring[index][0])
    const yi = Number(ring[index][1])
    const xj = Number(ring[previous][0])
    const yj = Number(ring[previous][1])
    const crosses = yi > lat !== yj > lat
    if (crosses && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function centroid(ring) {
  if (!Array.isArray(ring) || ring.length < 1) return null
  const closed =
    ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
  const count = closed ? ring.length - 1 : ring.length
  if (!count) return null
  let lon = 0
  let lat = 0
  for (let index = 0; index < count; index += 1) {
    lon += Number(ring[index][0])
    lat += Number(ring[index][1])
  }
  return [lon / count, lat / count]
}

function zonePoint(zone) {
  if (Number.isFinite(Number(zone?.lon)) && Number.isFinite(Number(zone?.lat))) {
    return [Number(zone.lon), Number(zone.lat)]
  }
  return centroid(zone?.polygon)
}

// Polygons win. A point outside every polygon has no NWAC forecast. Nearest zone
// is only used when the feed has locations but no polygons.
export function assignZone(zones, lat, lon) {
  const latitude = Number(lat)
  const longitude = Number(lon)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  const list = Array.isArray(zones) ? zones : []
  const polygons = list.filter((zone) => Array.isArray(zone?.polygon) && zone.polygon.length >= 3)
  if (polygons.length) {
    return polygons.find((zone) => pointInRing(longitude, latitude, zone.polygon)) || null
  }
  let best = null
  let bestDistance = Infinity
  for (const zone of list) {
    const point = zonePoint(zone)
    if (!point) continue
    const distance = (point[1] - latitude) ** 2 + (point[0] - longitude) ** 2
    if (distance < bestDistance) {
      bestDistance = distance
      best = zone
    }
  }
  return best
}

export function pickCurrentProducts(products, now = Date.now()) {
  const groups = new Map()
  for (const product of products || []) {
    const zone = (product?.forecast_zone || [])[0]
    if (zone?.id == null) continue
    const key = String(zone.id)
    const list = groups.get(key) || []
    list.push(product)
    groups.set(key, list)
  }
  const chosen = new Map()
  for (const [key, list] of groups) {
    const sorted = [...list].sort(
      (a, b) => Date.parse(b.published_time || b.start_date || 0) - Date.parse(a.published_time || a.start_date || 0),
    )
    const live = sorted.find((product) => Date.parse(product.expires_time || product.end_date || 0) > now)
    chosen.set(key, live || sorted[0])
  }
  return chosen
}

export function buildForecastZones(mapLayer, products, now = Date.now()) {
  const chosen = pickCurrentProducts(products, now)
  const features = mapLayer?.features || []
  return features
    .filter((feature) => feature?.geometry && (feature.properties?.center_id || 'NWAC') === 'NWAC')
    .map((feature) => {
      const props = feature.properties || {}
      const ring = exteriorRing(feature.geometry)
      const center = centroid(ring)
      const product = chosen.get(String(feature.id))
      const parsed = product ? parseProduct(product) : null
      const levelFromMap = normLevel(props.danger_level)
      return {
        id: feature.id,
        name: parsed?.zoneName || props.name || 'NWAC zone',
        url: parsed?.url || props.link || null,
        polygon: ring,
        lon: center ? center[0] : null,
        lat: center ? center[1] : null,
        offSeason: Boolean(props.off_season) && !parsed,
        issued: parsed?.issued || props.start_date || null,
        expires: parsed?.expires || props.end_date || null,
        bottomLine: parsed?.bottomLine || '',
        current: parsed?.current || { above: null, near: null, below: null },
        tomorrow: parsed?.tomorrow || { above: null, near: null, below: null },
        overall: parsed ? parsed.overall : levelFromMap,
        noRating: parsed ? parsed.noRating : levelFromMap == null,
        problems: parsed?.problems || [],
      }
    })
}

export function locationForecast(avalanche, station) {
  const zones = avalanche?.zones || []
  if (!zones.length) {
    if (avalanche?.status === 'error') {
      return { kind: 'error', message: avalanche.error || 'Avalanche forecast unavailable' }
    }
    if (avalanche?.status === 'ready' || avalanche?.status === 'empty') return { kind: 'outside' }
    return { kind: 'loading' }
  }
  const lat = Number(station?.lat)
  const lon = Number(station?.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { kind: 'loading' }
  const zone = assignZone(zones, lat, lon)
  if (!zone) return { kind: 'outside' }
  return { kind: 'zone', zone }
}
