export const RETRY_BACKOFF_MS = [60 * 1000, 2 * 60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000]

export function retryDelay(attempt) {
  const index = Math.min(RETRY_BACKOFF_MS.length - 1, Math.max(0, Number(attempt) || 0))
  return RETRY_BACKOFF_MS[index]
}

export function cleanErrorMessage(error) {
  const raw = String(error?.message || error || 'Forecast fetch failed')
  const text = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  const http = text.match(/HTTP (\d{3})/)
  if (http) {
    const host = text.match(/https?:\/\/([^/\s]+)/)
    const lead = text.slice(0, http.index).trim().replace(/[:.\s]+$/, '')
    const body = `HTTP ${http[1]}${host ? ` from ${host[1]}` : ''}`
    return (lead ? `${lead}: ${body}` : body).slice(0, 180)
  }
  if (/aborted|timed out|timeout/i.test(text)) return 'Upstream timed out'
  return text.slice(0, 180) || 'Forecast fetch failed'
}

// 429, 5xx, and timeouts are worth another host. A 4xx that names a bad
// request is not: the next host would reject it the same way.
export function isRetryableUpstream(error) {
  const status = Number(error?.status)
  if ([400, 401, 404, 422].includes(status)) return false
  const message = String(error?.message || '')
  if (/HTTP (400|401|404|422)/.test(message)) return false
  if (status === 429 || (status >= 500 && status <= 599)) return true
  if (/HTTP (429|5\d\d)/.test(message)) return true
  if (/aborted|timed out|timeout|fetch failed|ECONN|ENOTFOUND|socket/i.test(message)) return true
  return false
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
