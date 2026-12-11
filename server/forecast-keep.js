export const RETRY_BACKOFF_MS = [60 * 1000, 2 * 60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000]

export function retryDelay(attempt) {
  const index = Math.min(RETRY_BACKOFF_MS.length - 1, Math.max(0, Number(attempt) || 0))
  return RETRY_BACKOFF_MS[index]
}

export function cleanErrorMessage(error) {
  const raw = String(error?.message || error || 'Forecast fetch failed')
  const text = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  const http = text.match(/HTTP (\d{3})/)
  if (http && text.length > 80) return `HTTP ${http[1]} from the forecast source`
  return text.slice(0, 180) || 'Forecast fetch failed'
}

export function hasForecastData(record) {
  return Boolean(record?.runTime && record.stations && Object.keys(record.stations).length)
}

// A failed fetch keeps the last parsed run. The disk cache is only replaced
// after a successful ingest, so an error response never becomes the cache.
export function retainForecast(previous, error) {
  const message = cleanErrorMessage(error)
  if (!hasForecastData(previous)) {
    return {
      ...(previous || {}),
      status: 'error',
      stale: false,
      error: message,
      stations: previous?.stations || {},
    }
  }
  return {
    ...previous,
    status: 'stale',
    stale: true,
    error: message,
  }
}

export function applyModelFailure(records, id, error) {
  return { ...(records || {}), [id]: retainForecast(records?.[id], error) }
}
