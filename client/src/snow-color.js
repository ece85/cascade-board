// Temperature colors for the accumulated snow lines.
// ≤20°F clamps to light blue. 20→26°F shades to dark blue. 26→32°F shades to dark purple.
// (32, 33)°F is the transition from that dark purple to yellow. 33°F is yellow.
// 33→40°F shades to red. ≥40°F clamps to that red. A missing temperature is gray.
export const PRECIP_SNOW_COLORS = {
  cold: '#9ad7ff',
  cool: '#1d4ed8',
  freezing: '#9333ea',
  thaw: '#f6e05e',
  warm: '#dc2626',
  missing: '#94a3b8',
}

export const PRECIP_SNOW_SCALE = '≤20°F light blue · dark blue · 32°F dark purple · 33°F yellow · ≥40°F red'

export const PRECIP_SNOW_SCALE_CSS =
  'linear-gradient(90deg, #9ad7ff 0%, #1d4ed8 28%, #9333ea 56%, #f6e05e 68%, #dc2626 100%)'

const COLD = [154, 215, 255]
const COOL = [29, 78, 216]
const FREEZING = [147, 51, 234]
const THAW = [246, 224, 94]
const WARM = [220, 38, 38]

function mix(from, to, amount) {
  const t = Math.min(1, Math.max(0, amount))
  return from.map((channel, index) => Math.round(channel + (to[index] - channel) * t))
}

function hex(rgb) {
  return `#${rgb.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

export function precipSnowTempColor(tempF) {
  if (tempF == null || !Number.isFinite(Number(tempF))) return PRECIP_SNOW_COLORS.missing
  const temp = Number(tempF)
  if (temp <= 20) return PRECIP_SNOW_COLORS.cold
  if (temp <= 26) return hex(mix(COLD, COOL, (temp - 20) / 6))
  if (temp <= 32) return hex(mix(COOL, FREEZING, (temp - 26) / 6))
  if (temp < 33) return hex(mix(FREEZING, THAW, temp - 32))
  if (temp < 40) return hex(mix(THAW, WARM, (temp - 33) / 7))
  return PRECIP_SNOW_COLORS.warm
}

// Stops follow temperature, not a straight RGB blend, so 32°F to 40°F passes through yellow.
export function precipSnowGradientStops(samples) {
  const raw = []
  const push = (x, temp) => raw.push({ x, color: precipSnowTempColor(temp) })
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index]
    if (index === 0 || !(sample.x > samples[index - 1].x)) {
      push(sample.x, sample.temp)
      continue
    }
    const previous = samples[index - 1]
    const from = previous.temp
    const to = sample.temp
    const span = sample.x - previous.x
    if (from == null || to == null || !Number.isFinite(from) || !Number.isFinite(to)) {
      push(sample.x, to)
      continue
    }
    const steps = Math.min(12, Math.max(1, Math.ceil(Math.abs(to - from))))
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps
      push(previous.x + span * t, from + (to - from) * t)
    }
  }
  if (!raw.length) return []
  const x0 = raw[0].x
  const x1 = raw[raw.length - 1].x
  const span = x1 - x0 || 1
  const stops = []
  for (const stop of raw) {
    const offset = (stop.x - x0) / span
    const prior = stops[stops.length - 1]
    if (prior && Math.abs(prior.offset - offset) < 1e-6) {
      prior.color = stop.color
      continue
    }
    stops.push({ offset, color: stop.color })
  }
  return stops
}
