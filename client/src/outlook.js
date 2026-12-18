import { fmtNum } from './format.js'
import {
  overnightWindows,
  pacificDayLabel,
  pacificHourLabel,
  pacificParts,
  pacificWeekday,
  sunriseSunset,
} from './time.js'

const HOUR_MS = 60 * 60 * 1000

export const SKI_THRESHOLDS = {
  storm24hIn: 6,
  overnightIn: 4,
  freezingF: 32,
  primeTempF: 28,
  primeSnowIn: 8,
  primeBaseSnowIn: 6,
  primeBaseIn: 40,
  heavySnowIn: 4,
  windMph: 25,
  gustMph: 35,
  rainHourIn: 0.02,
  snowEndIn: 0.3,
  daySnowIn: 1,
}

// 2 m temperature wins. A freezing level is only a stand-in when that step
// has no temperature, so a mid-30s hour is never treated as cold.
export function aboveFreezing(hour, elevationFt) {
  if (!hour) return false
  if (hour.tempF != null) return hour.tempF > SKI_THRESHOLDS.freezingF
  if (hour.freezingFt != null && elevationFt != null) return hour.freezingFt > elevationFt
  return false
}

export function expandForecastHours(steps, now, end) {
  const hours = []
  for (const step of steps || []) {
    if (!step || !(step.stepMs > 0) || step.t == null) continue
    const slots = Math.max(1, Math.round(step.stepMs / HOUR_MS))
    const snowEach = step.snowIn == null ? null : step.snowIn / slots
    const precipEach = step.precipIn == null ? null : step.precipIn / slots
    for (let slot = 0; slot < slots; slot += 1) {
      const t = step.t - step.stepMs + (slot + 1) * HOUR_MS
      if (t <= now || t > end) continue
      hours.push({
        t,
        snowIn: snowEach,
        precipIn: precipEach,
        tempF: step.tempF ?? null,
        windMph: step.windMph ?? null,
        gustMph: step.gustMph ?? null,
        freezingFt: step.freezingFt ?? null,
      })
    }
  }
  hours.sort((a, b) => a.t - b.t)
  return hours
}

function snowBetween(hours, start, end) {
  let total = 0
  let saw = false
  for (const hour of hours) {
    if (hour.t <= start || hour.t > end || hour.snowIn == null) continue
    total += hour.snowIn
    saw = true
  }
  return saw ? total : 0
}

function findStorm(hours) {
  let best = null
  for (const endHour of hours) {
    const windowStart = endHour.t - 24 * HOUR_MS
    let total = 0
    let first = null
    for (const hour of hours) {
      if (hour.t <= windowStart || hour.t > endHour.t || !(hour.snowIn > 0)) continue
      total += hour.snowIn
      if (first == null) first = hour.t
    }
    if (total < SKI_THRESHOLDS.storm24hIn || first == null) continue
    if (!best || first < best.start) best = { kind: 'storm', start: first, total }
  }
  return best
}

function skiableMorning(hours, lat, lon, sunrise, elevationFt) {
  const noonParts = pacificParts(sunrise)
  const sun = sunriseSunset(lat, lon, noonParts.year, noonParts.month, noonParts.day)
  const noon = sun.sunrise == null ? sunrise + 6 * HOUR_MS : Math.min(sun.sunset ?? sunrise + 8 * HOUR_MS, sunrise + 6 * HOUR_MS)
  let rainHours = 0
  let seen = false
  for (const hour of hours) {
    if (hour.t <= sunrise || hour.t > noon) continue
    seen = true
    if ((hour.precipIn ?? 0) >= SKI_THRESHOLDS.rainHourIn && aboveFreezing(hour, elevationFt) && !(hour.snowIn > 0.02)) {
      rainHours += 1
    }
  }
  if (!seen) return true
  return rainHours < 2
}

function findOvernight(hours, lat, lon, now, end, elevationFt) {
  for (const night of overnightWindows(lat, lon, now, end)) {
    const total = snowBetween(hours, night.sunset, night.sunrise)
    if (total < SKI_THRESHOLDS.overnightIn) continue
    if (!skiableMorning(hours, lat, lon, night.sunrise, elevationFt)) continue
    let first = null
    for (const hour of hours) {
      if (hour.t <= night.sunset || hour.t > night.sunrise || !(hour.snowIn > 0)) continue
      first = hour.t
      break
    }
    if (first == null) continue
    return { kind: 'overnight', start: first, sunrise: night.sunrise, total }
  }
  return null
}

function skiDayFor(lat, lon, event) {
  const anchor = event.kind === 'overnight' ? event.sunrise : event.start
  let parts = pacificParts(anchor)
  let sun = sunriseSunset(lat, lon, parts.year, parts.month, parts.day)
  if (sun.sunset != null && anchor > sun.sunset) {
    const next = pacificParts(anchor + 18 * HOUR_MS)
    parts = next
    sun = sunriseSunset(lat, lon, next.year, next.month, next.day)
  }
  return { sunrise: sun.sunrise, sunset: sun.sunset }
}

function skiDayHours(hours, skiDay) {
  if (skiDay.sunrise == null || skiDay.sunset == null) return []
  return hours.filter((hour) => hour.t > skiDay.sunrise && hour.t <= skiDay.sunset)
}

function maxReading(hours, key) {
  let max = null
  for (const hour of hours) {
    if (hour[key] == null) continue
    max = Math.max(max ?? 0, hour[key])
  }
  return max
}

function isDeep(snow, depth) {
  if (snow >= SKI_THRESHOLDS.primeSnowIn) return true
  return snow >= SKI_THRESHOLDS.primeBaseSnowIn && depth != null && depth >= SKI_THRESHOLDS.primeBaseIn
}

function temperatureCall(day) {
  const temps = day.filter((hour) => hour.tempF != null)
  if (!temps.length) return { kind: 'unknown' }
  let crossed = null
  let sawAtOrBelow = false
  let sawAbove = false
  let allBelowPrime = true
  for (const hour of temps) {
    if (hour.tempF > SKI_THRESHOLDS.freezingF) {
      sawAbove = true
      if (sawAtOrBelow && crossed == null) crossed = hour.t
    } else {
      sawAtOrBelow = true
    }
    if (!(hour.tempF < SKI_THRESHOLDS.primeTempF)) allBelowPrime = false
  }
  if (crossed != null) return { kind: 'warming', at: crossed }
  if (sawAbove) return { kind: 'manky' }
  if (allBelowPrime) return { kind: 'cold' }
  return { kind: 'between' }
}

function windText(wind) {
  const shown = Math.max(SKI_THRESHOLDS.windMph + 1, Math.round(wind))
  return `steady winds to ${shown} mph`
}

function baseTiming(hours, event, skiDay, day) {
  const morningSnow = snowBetween(hours, skiDay.sunrise, (skiDay.sunrise || 0) + 3 * HOUR_MS)
  const weekday = pacificWeekday(skiDay.sunrise || event.start)
  if (event.kind === 'overnight' && morningSnow < SKI_THRESHOLDS.snowEndIn) {
    return { id: 'first', weekday, text: `first chair ${weekday} morning` }
  }
  const afternoonSnow = snowBetween(hours, (skiDay.sunrise || 0) + 3 * HOUR_MS, skiDay.sunset || 0)
  const staysAtOrBelow =
    day.length > 0 && day.every((hour) => hour.tempF == null || hour.tempF <= SKI_THRESHOLDS.freezingF)
  if (afternoonSnow >= SKI_THRESHOLDS.daySnowIn && staysAtOrBelow) {
    return { id: 'allday', weekday, text: 'skis well all day, afternoon refills' }
  }
  return { id: 'morning', weekday, text: `ski ${weekday} morning while it is fresh` }
}

function conditionPhrase(hours, event, skiDay, snow, depth) {
  const day = skiDayHours(hours, skiDay)
  const until = skiDay.sunset || event.start + 18 * HOUR_MS
  const judged = day.some((hour) => hour.tempF != null)
    ? day
    : hours.filter((hour) => hour.t > event.start - HOUR_MS && hour.t <= until)
  const call = temperatureCall(judged)
  const wind = maxReading(judged, 'windMph')
  const stormy = wind != null && wind > SKI_THRESHOLDS.windMph
  const deep = isDeep(snow, depth)
  const timing = baseTiming(hours, event, skiDay, judged)
  let text
  if (call.kind === 'warming') {
    const early = `get there early, before ${pacificHourLabel(call.at)}, gets manky`
    text = stormy ? `stormy, ${early}` : early
  } else if (call.kind === 'manky') {
    const heavy = snow >= SKI_THRESHOLDS.heavySnowIn
    if (stormy && heavy) text = 'stormy, manky, heavy snow'
    else if (stormy) text = `stormy and manky, ${windText(wind)}`
    else text = heavy ? 'manky, heavy snow' : 'warm and manky'
  } else if (stormy && call.kind === 'cold' && deep) {
    text = 'deep and cold, but stormy'
  } else if (stormy) {
    text = `stormy, ${windText(wind)}`
  } else if (call.kind === 'cold' && deep) {
    if (timing.id === 'first') text = 'prime first chair'
    else if (timing.id === 'allday') text = 'prime all day with refills'
    else text = `prime ${timing.weekday} morning`
  } else {
    text = timing.text
  }
  return { text, wind, stormy }
}

function riskPhrase(hours, event, skiDay, elevationFt, depthIn, callout) {
  const until = skiDay.sunset || event.start + 18 * HOUR_MS
  const slice = hours.filter((hour) => hour.t > event.start - HOUR_MS && hour.t <= until)
  let rainAt = null
  let fallen = 0
  let maxGust = null
  let gustSeen = false
  for (const hour of slice) {
    if (hour.snowIn) fallen += hour.snowIn
    const raining =
      (hour.precipIn ?? 0) >= SKI_THRESHOLDS.rainHourIn &&
      aboveFreezing(hour, elevationFt) &&
      !(hour.snowIn > 0.02)
    if (raining && (depthIn > 0 || fallen > 0.2) && rainAt == null) rainAt = hour.t
    if (hour.gustMph != null) {
      gustSeen = true
      maxGust = Math.max(maxGust ?? 0, hour.gustMph)
    }
  }
  const bits = []
  if (rainAt) bits.push(`rain on snow after ${pacificHourLabel(rainAt)}`)
  if (gustSeen && maxGust >= SKI_THRESHOLDS.gustMph) bits.push(`gusts to ${Math.round(maxGust)} mph`)
  if (callout.stormy && !callout.text.includes('steady winds')) bits.push(windText(callout.wind))
  return bits.join(' · ')
}

function tempRange(hours, skiDay) {
  let low = null
  let high = null
  for (const hour of hours) {
    if (skiDay.sunrise != null && skiDay.sunset != null && (hour.t <= skiDay.sunrise || hour.t > skiDay.sunset)) continue
    if (hour.tempF == null) continue
    low = low == null ? hour.tempF : Math.min(low, hour.tempF)
    high = high == null ? hour.tempF : Math.max(high, hour.tempF)
  }
  if (low == null || high == null) return ''
  if (Math.round(low) === Math.round(high)) return `${Math.round(low)}°`
  return `${Math.round(low)}–${Math.round(high)}°`
}

export function skiOutlook({ steps, depthIn = null, lat, lon, elevationFt = null, now, horizonMs }) {
  if (!Number.isFinite(now) || !(horizonMs > 0) || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { kind: 'none', text: '', detail: '' }
  }
  const end = now + horizonMs
  const hours = expandForecastHours(steps, now, end)
  if (!hours.length) return { kind: 'none', text: '', detail: '' }
  const storm = findStorm(hours)
  const overnight = findOvernight(hours, lat, lon, now, end, elevationFt)
  let event = storm || overnight
  if (storm && overnight) event = overnight.start <= storm.start ? overnight : storm
  if (!event) return { kind: 'quiet', text: 'No big storms in the forecast', detail: '' }
  const skiDay = skiDayFor(lat, lon, event)
  const through = skiDay.sunset || event.start + 12 * HOUR_MS
  const snow = snowBetween(hours, now, through)
  const depth = depthIn == null || Number.isNaN(Number(depthIn)) ? null : Number(depthIn)
  const snowText = depth == null ? `${fmtNum(snow)} in new` : `${fmtNum(snow)} in new, ${fmtNum(depth, 0)} in deep`
  const temps = tempRange(hours, skiDay)
  const when = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    weekday: 'short',
    hour: 'numeric',
  }).format(new Date(event.start))
  const callout = conditionPhrase(hours, event, skiDay, snow, depth)
  const parts = [when, snowText]
  if (temps) parts.push(temps)
  parts.push(callout.text)
  return {
    kind: 'event',
    text: parts.join(' · '),
    detail: riskPhrase(hours, event, skiDay, elevationFt, depth, callout),
    day: pacificDayLabel(event.start),
  }
}
