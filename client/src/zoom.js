const HOUR_MS = 60 * 60 * 1000

export const MIN_ZOOM_MS = 6 * HOUR_MS

export function isZoomed(window, full) {
  if (!window || !full) return false
  return window.t1 - window.t0 < full.t1 - full.t0 - 1000
}

export function clampWindow(t0, t1, full, minSpan = MIN_ZOOM_MS) {
  const fullSpan = full.t1 - full.t0
  const floor = Math.min(minSpan, fullSpan)
  let span = Math.max(floor, Math.min(fullSpan, t1 - t0))
  let start = t0
  if (start < full.t0) start = full.t0
  if (start + span > full.t1) start = full.t1 - span
  if (start < full.t0) start = full.t0
  return { t0: start, t1: start + span }
}

// scale > 1 zooms in. The time under the anchor stays under the anchor.
export function zoomAround(window, full, anchorT, scale, minSpan = MIN_ZOOM_MS) {
  const current = window || full
  const span = current.t1 - current.t0
  if (!(span > 0) || !(scale > 0)) return clampWindow(current.t0, current.t1, full, minSpan)
  const nextSpan = span / scale
  const anchor = Math.min(current.t1, Math.max(current.t0, anchorT))
  const fraction = (anchor - current.t0) / span
  const t0 = anchor - nextSpan * fraction
  return clampWindow(t0, t0 + nextSpan, full, minSpan)
}

export function panWindow(window, full, deltaMs) {
  const current = window || full
  return clampWindow(current.t0 + deltaMs, current.t1 + deltaMs, full)
}

export function timeAt(clientX, bounds, window, padLeft, padRight) {
  const width = bounds.width || 1
  const plotLeft = bounds.left + (padLeft / (bounds.viewWidth || width)) * width
  const plotWidth = Math.max(1, width - ((padLeft + padRight) / (bounds.viewWidth || width)) * width)
  const fraction = Math.min(1, Math.max(0, (clientX - plotLeft) / plotWidth))
  return window.t0 + fraction * (window.t1 - window.t0)
}

export function pointerDistance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function pointerMidpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

export const GESTURE_SLOP = 8

// Null until the finger has moved far enough to tell a pan from a page scroll.
// A tie stays vertical so a slightly diagonal swipe still scrolls the page.
export function gestureAxis(dx, dy, slop = GESTURE_SLOP) {
  if (Math.hypot(dx, dy) < slop) return null
  return Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
}
