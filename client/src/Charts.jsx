import { useEffect, useId, useRef, useState } from 'react'
import { fmtTick } from './format'
import { PRECIP_SNOW_SCALE_CSS, precipSnowGradientStops, precipSnowTempColor } from './snow-color.js'
import { nightIntervals, timeAxisMarks, timeGridMarks } from './time.js'
import { gestureAxis, isZoomed, panWindow, pointerDistance, pointerMidpoint, timeAt, zoomAround } from './zoom.js'

function niceTicks(low, high, count = 4) {
  const span = high - low
  if (!(span > 0)) return [low]
  const rough = span / count
  const mag = 10 ** Math.floor(Math.log10(rough))
  const error = rough / mag
  const nice = error >= 7.5 ? 10 : error >= 3.5 ? 5 : error >= 1.5 ? 2 : 1
  const step = nice * mag
  const start = Math.ceil((low - step * 0.01) / step) * step
  const ticks = []
  for (let value = start; value <= high + step * 0.01; value += step) {
    const rounded = Number(value.toFixed(6))
    if (rounded >= low - step * 0.2 && rounded <= high + step * 0.05) ticks.push(rounded)
  }
  return ticks.length ? ticks : [low, high]
}

function formatTickValue(value) {
  if (Math.abs(value) >= 100) return String(Math.round(value))
  if (Math.abs(value) >= 10) return String(Math.round(value * 10) / 10).replace(/\.0$/, '')
  return String(Math.round(value * 10) / 10).replace(/\.0$/, '')
}

function overlayList(overlay) {
  if (!overlay) return []
  return Array.isArray(overlay) ? overlay : [overlay]
}

function tipValue(point, item, markForecast) {
  const value = point[item.key]
  if (value == null || !Number.isFinite(value)) return null
  let text = `${item.label} ${formatTickValue(value)}`
  if (markForecast && point.forecast) text += ' forecast'
  if (item.incrementKey) {
    const increment = point[item.incrementKey]
    text += increment == null || !Number.isFinite(increment) ? ' · this hour —' : ` · this hour ${formatTickValue(increment)}`
  }
  if (item.addKey) {
    const added = point[item.addKey]
    if (added != null && Number.isFinite(added) && Math.abs(value - added) > 0.001) {
      text += ` · forecast +${formatTickValue(added)}`
    }
  }
  return text
}

export const CLOUD_BAND_PX = 7

export function chartTipText(point, series, overlay, tickRange, cloudCover = false) {
  if (!point) return null
  const bits = [
    ...(series || []).map((item) => tipValue(point, item, true)),
    ...overlayList(overlay).map((item) => tipValue(point, item, false)),
  ].filter(Boolean)
  if (cloudCover && point.cloudCoverPct != null && Number.isFinite(point.cloudCoverPct)) {
    bits.push(`Cloud cover ${Math.round(point.cloudCoverPct)}%`)
  }
  if (!bits.length) return null
  return `${fmtTick(point.t, tickRange)} · ${bits.join(' · ')}`
}

export function nearestChartPoint(points, xOf, localX, maxDistance = 40) {
  let best = null
  let bestDist = Infinity
  for (const point of points || []) {
    const dist = Math.abs(xOf(point.t) - localX)
    if (dist < bestDist) {
      bestDist = dist
      best = point
    }
  }
  if (!best || bestDist > maxDistance) return null
  return best
}

export function TimeChart({
  points,
  kind = 'line',
  series = [],
  lines = [],
  yLabel,
  min,
  max,
  ticks,
  tickFormat,
  range,
  now,
  overlay,
  domain,
  fullDomain,
  onDomainChange,
  lat,
  lon,
  cloudCover = false,
  cloudSource = null,
  cloudNote = null,
  cloudReady = false,
}) {
  const ref = useRef(null)
  const svgRef = useRef(null)
  const gesture = useRef({ pointers: new Map(), pinch: null, pan: null, lastTap: 0 })
  const gradientId = `precip-snow-${useId().replace(/:/g, '')}`
  const [tip, setTip] = useState(null)
  const [hiddenLines, setHiddenLines] = useState(() => new Set())
  const [width, setWidth] = useState(() => {
    if (typeof window === 'undefined') return 640
    return Math.max(160, Math.min(640, window.innerWidth - 48))
  })

  useEffect(() => {
    const element = ref.current
    if (!element) return undefined
    const observer = new ResizeObserver(() => setWidth(Math.max(280, element.clientWidth || 640)))
    observer.observe(element)
    setWidth(Math.max(280, element.clientWidth || 640))
    return () => observer.disconnect()
  }, [])

  const overlayLeft = Boolean(overlay?.key && overlay.axis === 'left' && !hiddenLines.has(overlay.key))
  const activeLeft = [
    ...(lines || []).filter((item) => item.axis !== 'right' && !hiddenLines.has(item.key)),
    ...(overlayLeft ? [overlay] : []),
  ]
  const activeRight = [
    ...(overlay?.key && overlay.axis !== 'left' ? [overlay] : []),
    ...(lines || []).filter((item) => item.axis === 'right'),
  ].filter((item) => !hiddenLines.has(item.key))
  const tempLines = [...activeLeft, ...activeRight].filter((item) => item.tempKey)
  const view = domain || fullDomain
  const values = []
  const rightValues = []
  for (const point of points || []) {
    if (view && (point.t < view.t0 || point.t > view.t1)) continue
    for (const item of [...series, ...activeLeft]) {
      const value = point[item.key]
      if (value != null && Number.isFinite(value)) values.push(value)
    }
    for (const item of activeRight) {
      const value = point[item.key]
      if (value != null && Number.isFinite(value)) rightValues.push(value)
    }
  }

  const overlayOn = rightValues.length > 0
  const rightLabel =
    activeRight.length === 1 ? activeRight[0].yLabel || activeRight[0].label : overlayOn ? 'Accumulated' : ''

  const height = 176
  const pad = {
    l: width < 420 ? 34 : 40,
    r: overlayOn ? (width < 420 ? 36 : 42) : width < 420 ? 26 : 12,
    t: overlayOn ? 16 : 12,
    b: 28,
  }
  const plotW = Math.max(20, width - pad.l - pad.r)
  const plotH = height - pad.t - pad.b
  let low = 0
  let high = 1
  if (values.length) {
    low = min != null ? min : Math.min(...values)
    high = max != null ? max : Math.max(...values)
    if (min == null) low -= (high - low || 1) * 0.08
    if (max == null) high += (Math.max(...values) - Math.min(...values) || 1) * 0.1
    if (high <= low) high = low + 1
  }

  const pinnedMin = activeRight.reduce((lowest, item) => (item.min != null ? Math.min(lowest, item.min) : lowest), Infinity)
  let overlayLow = Number.isFinite(pinnedMin) ? pinnedMin : Math.min(...rightValues)
  let overlayHigh = rightValues.length ? Math.max(...rightValues) : overlayLow + 1
  if (overlay?.max != null) overlayHigh = Math.max(overlayHigh, overlay.max)
  if (!(overlayHigh > overlayLow)) overlayHigh = overlayLow + 1

  const t0 = domain?.t0 ?? points[0].t
  const t1raw = domain?.t1 ?? points[points.length - 1].t
  const t1 = t1raw === t0 ? t0 + 3600000 : t1raw
  const x = (t) => pad.l + ((t - t0) / (t1 - t0)) * plotW
  const y = (value) => pad.t + ((high - value) / (high - low)) * plotH
  const yRight = (value) => pad.t + ((overlayHigh - value) / (overlayHigh - overlayLow)) * plotH
  const yTicks = ticks || niceTicks(low, high, 4)
  const overlayTicks = overlayOn ? niceTicks(overlayLow, overlayHigh, 4) : []
  const xMarks = timeAxisMarks(t0, t1, { range: range || '7d', plotWidth: plotW })
  const gridMarks = timeGridMarks(t0, t1)
  const nights = nightIntervals(lat, lon, t0, t1)
  const gaps = []
  for (let index = 1; index < points.length; index += 1) {
    const delta = points[index].t - points[index - 1].t
    if (delta > 0 && delta <= 3 * 3600000) gaps.push(delta)
  }
  const step = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 3600000
  const barW = Math.max(1.4, Math.min(12, ((plotW * step) / (t1 - t0)) * 0.72))
  const estimated = series.some((item) => item.estKey && points.some((point) => point[item.estKey] && point[item.key] != null))

  const linePath = (key, forecast) => {
    let path = ''
    let drawing = false
    for (let index = 0; index < points.length; index += 1) {
      const point = points[index]
      const value = point[key]
      const isForecast = Boolean(point.forecast)
      if (value == null || !Number.isFinite(value) || isForecast !== forecast) {
        drawing = false
        continue
      }
      if (!drawing && forecast && index > 0) {
        const previous = points[index - 1]
        const previousValue = previous[key]
        if (previousValue != null && Number.isFinite(previousValue)) {
          path += `M${x(previous.t).toFixed(1)},${y(previousValue).toFixed(1)}`
          drawing = true
        }
      }
      path += `${drawing ? 'L' : 'M'}${x(point.t).toFixed(1)},${y(value).toFixed(1)}`
      drawing = true
    }
    return path
  }
  const pathOn = (key, yOf) => {
    let path = ''
    let drawing = false
    for (const point of points) {
      const value = point[key]
      if (value == null || !Number.isFinite(value)) {
        drawing = false
        continue
      }
      path += `${drawing ? 'L' : 'M'}${x(point.t).toFixed(1)},${yOf(value).toFixed(1)}`
      drawing = true
    }
    return path
  }
  const tempGradients = tempLines
    .map((item, index) => {
      const samples = points
        .filter((point) => Number.isFinite(point[item.key]) && (item.forecastTemps || !point.forecast))
        .map((point) => ({ x: x(point.t), temp: point[item.tempKey] }))
      return {
        key: item.key,
        id: `${gradientId}-${index}`,
        stops: precipSnowGradientStops(samples),
        x1: samples[0]?.x ?? 0,
        x2: samples.at(-1)?.x ?? 1,
      }
    })
  const hasForecast = points.some((point) => point.forecast)
  const showForecastSwatch = hasForecast && (kind === 'bar' || series.length > 0)
  const hasCloud = cloudCover && points.some((point) => point.cloudCoverPct != null && Number.isFinite(point.cloudCoverPct))
  const cloudBands = []
  if (cloudCover) {
    for (let index = 0; index < points.length; index += 1) {
      const point = points[index]
      const pct = point.cloudCoverPct
      if (pct == null || !Number.isFinite(pct)) continue
      if (point.t < t0 || point.t > t1) continue
      const prev = points[index - 1]?.t ?? point.t - step
      const next = points[index + 1]?.t ?? point.t + step
      const x0 = x((prev + point.t) / 2)
      const x1 = x((point.t + next) / 2)
      cloudBands.push({
        t: point.t,
        x: x0,
        width: Math.max(0.6, x1 - x0),
        height: Math.max(0, Math.min(1, pct / 100)) * CLOUD_BAND_PX,
      })
    }
  }
  const spanHours = (t1 - t0) / 3600000
  const tickRange = range || (spanHours > 72 ? '7d' : spanHours > 30 ? '3d' : '24h')

  function showTip(event) {
    const svg = svgRef.current
    if (!svg) return
    const bounds = svg.getBoundingClientRect()
    if (!bounds.width) return
    const localX = ((event.clientX - bounds.left) / bounds.width) * width
    const point = nearestChartPoint(points, x, localX)
    if (!point) {
      setTip(null)
      return
    }
    setTip(chartTipText(point, [...series, ...activeLeft.filter((item) => item.key !== overlay?.key)], overlayLeft || overlayOn ? [...(overlayLeft ? [overlay] : []), ...activeRight] : null, tickRange, cloudCover))
  }

  function toggleLine(key) {
    setHiddenLines((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const full = fullDomain || domain
  const zoomed = isZoomed(domain, full)

  function chartBounds() {
    const svg = svgRef.current
    if (!svg) return null
    const bounds = svg.getBoundingClientRect()
    return { left: bounds.left, width: bounds.width, viewWidth: width }
  }

  function anchorTime(clientX) {
    const bounds = chartBounds()
    if (!bounds || !domain) return domain?.t0
    return timeAt(clientX, bounds, domain, pad.l, pad.r)
  }

  function applyWindow(next) {
    if (typeof onDomainChange === 'function') onDomainChange(next)
  }

  useEffect(() => {
    const svg = svgRef.current
    if (!svg || !full || typeof onDomainChange !== 'function') return undefined

    const onWheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const scale = event.deltaY < 0 ? 1.12 : 1 / 1.12
      applyWindow(zoomAround(domain, full, anchorTime(event.clientX), scale))
    }

    const onTouchMove = (event) => {
      if (event.touches.length >= 2) event.preventDefault()
      else if (gesture.current.pan?.locked) event.preventDefault()
    }

    svg.addEventListener('wheel', onWheel, { passive: false })
    svg.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      svg.removeEventListener('wheel', onWheel)
      svg.removeEventListener('touchmove', onTouchMove)
    }
  })

  function pinchAnchor(clientX, window) {
    const bounds = chartBounds()
    if (!bounds || !window) return window?.t0
    return timeAt(clientX, bounds, window, pad.l, pad.r)
  }

  function onPointerDown(event) {
    const state = gesture.current
    state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (state.pointers.size === 2 && domain && full) {
      const [a, b] = [...state.pointers.values()]
      state.pinch = { distance: pointerDistance(a, b), window: domain }
      state.pan = null
      state.lastTap = 0
      setTip(null)
      return
    }
    if (state.pointers.size === 1) {
      state.pan = {
        x: event.clientX,
        y: event.clientY,
        window: domain,
        locked: false,
        axis: null,
        moved: false,
      }
      // A tap inspects the nearest sample. A drag past the slop pans or scrolls instead.
      showTip(event)
    }
  }

  function onPointerMove(event) {
    const state = gesture.current
    if (state.pointers.has(event.pointerId)) {
      state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    }
    if (state.pinch && state.pointers.size >= 2 && full) {
      const [a, b] = [...state.pointers.values()]
      const distance = pointerDistance(a, b)
      if (state.pinch.distance > 8 && distance > 8) {
        const mid = pointerMidpoint(a, b)
        // Scale from the window at pinch start, around the current midpoint.
        // A two-finger slide with a steady span leaves the window where it is.
        applyWindow(zoomAround(state.pinch.window, full, pinchAnchor(mid.x, state.pinch.window), distance / state.pinch.distance))
      }
      return
    }
    if (state.pan && state.pointers.size === 1) {
      const dx = event.clientX - state.pan.x
      const dy = event.clientY - state.pan.y
      if (!state.pan.axis) state.pan.axis = gestureAxis(dx, dy)
      if (state.pan.axis) {
        state.pan.moved = true
        setTip(null)
      }
      if (state.pan.axis === 'x' && zoomed && state.pan.window && full) {
        state.pan.locked = true
        const svg = svgRef.current
        if (svg?.setPointerCapture) {
          try {
            svg.setPointerCapture(event.pointerId)
          } catch {
            /* jsdom does not capture pointers */
          }
        }
        const bounds = chartBounds()
        const plotWidth = Math.max(1, (bounds?.width || width) - pad.l - pad.r)
        const deltaMs = (-dx / plotWidth) * (state.pan.window.t1 - state.pan.window.t0)
        applyWindow(panWindow(state.pan.window, full, deltaMs))
        return
      }
      if (state.pan.axis) return
    }
    if (event.pointerType === 'mouse' && event.buttons === 0) showTip(event)
  }

  function onPointerUp(event) {
    const state = gesture.current
    const pan = state.pan
    state.pointers.delete(event.pointerId)
    if (state.pointers.size < 2) state.pinch = null
    if (state.pointers.size === 0) {
      const tapped = pan && !pan.moved
      state.pan = null
      if (tapped && zoomed) {
        const nowTap = Date.now()
        if (nowTap - state.lastTap < 320) {
          applyWindow(full)
          state.lastTap = 0
          setTip(null)
          return
        }
        state.lastTap = nowTap
      } else {
        state.lastTap = 0
      }
    }
  }

  if (!points?.length || (!values.length && !rightValues.length)) {
    return (
      <div className="chart" ref={ref}>
        <div className="chart-label">{yLabel}</div>
        <p className="chart-empty">No data in this window.</p>
      </div>
    )
  }

  return (
    <div className="chart" ref={ref}>
      <div className={overlayOn ? 'chart-label has-overlay' : 'chart-label'}>
        <span>{yLabel}</span>
        {overlayOn && <span className="chart-label-right">{rightLabel}</span>}
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        role="img"
        aria-label={yLabel}
        data-t0={t0}
        data-t1={t1}
        data-zoomed={zoomed ? 'true' : 'false'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') setTip(null)
        }}
      >
        {tempGradients.map((gradient) =>
          gradient.stops.length > 1 ? (
            <linearGradient key={gradient.id} id={gradient.id} gradientUnits="userSpaceOnUse" x1={gradient.x1} x2={gradient.x2} y1="0" y2="0">
              {gradient.stops.map((stop) => (
                <stop key={`${gradient.id}-${stop.offset}-${stop.color}`} offset={stop.offset} stopColor={stop.color} />
              ))}
            </linearGradient>
          ) : null,
        )}
        {nights.map((band) => (
          <rect
            key={`${band.t0}-${band.t1}`}
            className="night"
            data-night="true"
            x={x(band.t0)}
            y={pad.t}
            width={Math.max(0, x(band.t1) - x(band.t0))}
            height={plotH}
          />
        ))}
        {yTicks.map((tick) => (
          <g key={tick}>
            <line x1={pad.l} x2={width - pad.r} y1={y(tick)} y2={y(tick)} className="grid grid-y" />
            <text x={pad.l - 6} y={y(tick) + 3} textAnchor="end" className="tick">
              {tickFormat ? tickFormat(tick) : formatTickValue(tick)}
            </text>
          </g>
        ))}
        {kind === 'bar' && series[0] &&
          points.map((point) => {
            const item = series[0]
            const value = point[item.key]
            if (value == null) return null
            const baseline = y(min ?? 0)
            const top = y(value)
            const est = item.estKey && point[item.estKey]
            return (
              <rect
                key={point.t}
                x={x(point.t) - barW / 2}
                y={Math.min(top, baseline)}
                width={barW}
                height={Math.max(0, Math.abs(baseline - top))}
                fill={est ? item.estColor : item.color}
                fillOpacity={point.forecast ? 0.45 : 0.95}
                stroke={point.forecast ? item.color : 'none'}
                strokeDasharray={point.forecast ? '2 1' : undefined}
                rx="1"
              />
            )
          })}
        {cloudBands.map((band) => (
          <rect
            key={`cloud-${band.t}`}
            className="cloud-cover"
            data-cloud="true"
            x={band.x}
            y={pad.t}
            width={band.width}
            height={band.height}
          />
        ))}
        {kind === 'line' &&
          series.map((item) => (
            <g key={item.key}>
              <path d={linePath(item.key, false)} fill="none" stroke={item.color} strokeWidth="1.7" strokeDasharray={item.dash ? '4 3' : undefined} />
              <path d={linePath(item.key, true)} fill="none" stroke={item.color} strokeWidth="1.7" strokeDasharray="6 4" />
            </g>
          ))}
        {activeLeft.filter((item) => !item.tempKey).map((item) => {
          const d = linePath(item.key, false)
          if (!d) return null
          return (
            <g key={item.key}>
              <path d={d} fill="none" stroke="#1c140c" strokeWidth="4.2" strokeLinejoin="round" strokeLinecap="round" />
              <path
                d={d}
                fill="none"
                stroke={item.color}
                strokeWidth="2.2"
                strokeLinejoin="round"
                strokeLinecap="round"
                data-series={item.key}
              />
            </g>
          )
        })}
        {(overlayOn || overlayLeft) &&
          [...activeLeft.filter((item) => item.tempKey), ...activeRight].map((item) => {
            const d = pathOn(item.key, item.axis === 'left' || (overlayLeft && item.key === overlay?.key) ? y : yRight)
            if (!d) return null
            const gradient = tempGradients.find((entry) => entry.key === item.key)
            const stroke =
              item.tempKey && gradient && gradient.stops.length > 1
                ? `url(#${gradient.id})`
                : item.tempKey
                  ? precipSnowTempColor(points.find((point) => Number.isFinite(point[item.key]))?.[item.tempKey])
                  : item.color
            const dash = item.dash ? '7 4' : undefined
            return (
              <g key={item.key}>
                <path
                  d={d}
                  fill="none"
                  stroke="#1c140c"
                  strokeWidth={item.dash ? 3.4 : 4.4}
                  strokeLinejoin="round"
                  strokeLinecap={item.dash ? 'butt' : 'round'}
                  strokeDasharray={dash}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={item.dash ? 2.4 : 2.2}
                  strokeLinejoin="round"
                  strokeLinecap={item.dash ? 'butt' : 'round'}
                  strokeDasharray={dash}
                  data-series={item.key}
                />
              </g>
            )
          })}
        {overlayOn &&
          overlayTicks.map((tick) => (
            <text key={`overlay-${tick}`} x={width - pad.r + 6} y={yRight(tick) + 3} textAnchor="start" className="tick tick-overlay">
              {formatTickValue(tick)}
            </text>
          ))}
        {kind === 'dot' && series[0] &&
          points.map((point) => {
            const value = point[series[0].key]
            if (value == null) return null
            return (
              <circle
                key={point.t}
                cx={x(point.t)}
                cy={y(value)}
                r="2.3"
                fill={point.forecast ? 'none' : series[0].color}
                stroke={series[0].color}
              />
            )
          })}
        {gridMarks.map((mark) => (
          <line
            key={`grid-${mark.t}`}
            className="grid grid-x"
            data-hour={mark.hour}
            x1={x(mark.t)}
            x2={x(mark.t)}
            y1={pad.t}
            y2={pad.t + plotH}
          />
        ))}
        {xMarks.map((mark) => (
          <line
            key={`tick-${mark.t}`}
            className="axis-tick"
            data-tick={mark.hour}
            x1={x(mark.t)}
            x2={x(mark.t)}
            y1={pad.t + plotH}
            y2={pad.t + plotH + 4}
          />
        ))}
        {now != null && now >= t0 && now <= t1 && (
          <g className="now-marker">
            <line className="now-line" x1={x(now)} x2={x(now)} y1={pad.t} y2={pad.t + plotH} stroke="#f4e7c5" strokeDasharray="2 3" />
            <text x={Math.min(width - pad.r - 4, x(now) + 4)} y={pad.t + 10} className="tick now-label">
              now
            </text>
          </g>
        )}
        {xMarks.map((mark) => {
          if (!mark.label) return null
          const px = x(mark.t)
          let anchor = 'middle'
          let labelX = px
          if (px < pad.l + 34) {
            anchor = 'start'
            labelX = pad.l
          } else if (px > width - pad.r - 34) {
            anchor = 'end'
            labelX = width - pad.r
          }
          return (
            <text
              key={`label-${mark.t}`}
              x={labelX}
              y={height - 6}
              textAnchor={anchor}
              className={mark.thin ? 'tick tick-x thin' : 'tick tick-x'}
              data-hour={mark.hour}
              data-xlabel="true"
            >
              {mark.label}
            </text>
          )
        })}
      </svg>
      <div className="chart-legend">
        {series.map((item) => (
          <span key={item.key}>
            <i style={{ background: item.color }} />
            {item.label}
          </span>
        ))}
        {estimated && (
          <span>
            <i style={{ background: series[0].estColor }} />
            est.
          </span>
        )}
        {showForecastSwatch && (
          <span>
            <i className="forecast-swatch" />
            forecast
          </span>
        )}
        {(overlayOn || overlayLeft) &&
          [overlay]
            .filter((item) => item?.key && !hiddenLines.has(item.key))
            .map((item) => (
              <span key={item.key} className="legend-static">
                {item.tempKey ? (
                  <i className="temp-scale" style={{ background: PRECIP_SNOW_SCALE_CSS }} />
                ) : (
                  <i style={{ background: item.color }} />
                )}
                <span className="legend-copy">
                  <span>{item.label}</span>
                  {item.scale ? <span className="temp-scale-note">{item.scale}</span> : null}
                </span>
              </span>
            ))}
        {cloudCover && (hasCloud || cloudReady) && (
          <span className="legend-static" title={cloudNote || cloudSource || undefined}>
            <i className="cloud-swatch" />
            <span className="legend-copy">
              <span>{hasCloud ? 'Cloud cover' : 'Cloud cover unavailable'}</span>
              {hasCloud && cloudSource ? <span className="temp-scale-note">{cloudSource}</span> : null}
            </span>
          </span>
        )}
        {(lines || []).map((item) => (
          <button
            key={item.key}
            type="button"
            className="legend-toggle"
            aria-pressed={!hiddenLines.has(item.key)}
            onClick={() => toggleLine(item.key)}
          >
            {item.tempKey ? (
              <i className={item.dash ? 'temp-scale dashed' : 'temp-scale'} style={{ background: PRECIP_SNOW_SCALE_CSS }} />
            ) : (
              <i style={{ background: item.color }} />
            )}
            <span className="legend-copy">
              <span>{item.label}</span>
              {item.scale ? <span className="temp-scale-note">{item.scale}</span> : null}
            </span>
          </button>
        ))}
      </div>
      {zoomed && (
        <button type="button" className="zoom-reset" onClick={() => applyWindow(full)}>
          Reset zoom
        </button>
      )}
      {tip && <p className="chart-tip">{tip}</p>}
    </div>
  )
}
