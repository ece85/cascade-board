// Phones and portrait tablets, plus landscape phones that are short even when wide.
export const COMPACT_MEDIA = '(max-width: 900px), (max-height: 520px) and (max-width: 1100px)'

export function isCompactLayout(width, height) {
  const w = Number(width)
  const h = Number(height)
  if (!(w > 0) || !(h > 0)) return false
  if (w <= 900) return true
  if (h <= 520 && w <= 1100) return true
  return false
}

export function compactNow() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    if (typeof window === 'undefined') return false
    return isCompactLayout(window.innerWidth, window.innerHeight)
  }
  return window.matchMedia(COMPACT_MEDIA).matches
}
