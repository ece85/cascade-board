export const USER_AGENT = 'CascadeBoard/1.0 (personal PNW mountain weather dashboard)'

export async function fetchJson(url, { retries = 3, timeout = 45000, headers = {} } = {}) {
  let last
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const response = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          ...headers,
        },
        signal: AbortSignal.timeout(timeout),
      })
      if (!response.ok) {
        const text = await response.text()
        const error = new Error(`HTTP ${response.status} ${text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)}`)
        error.status = response.status
        error.permanent = [400, 401, 404, 422].includes(response.status)
        throw error
      }
      return await response.json()
    } catch (error) {
      last = error
      if (error.permanent) break
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt))
    }
  }
  throw last
}

export async function fetchBuffer(url, { timeout = 45000, headers = {} } = {}) {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/octet-stream', ...headers },
    signal: AbortSignal.timeout(timeout),
  })
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status} for ${url}`)
    error.status = response.status
    throw error
  }
  return Buffer.from(await response.arrayBuffer())
}

export async function fetchText(url, { timeout = 20000 } = {}) {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
    signal: AbortSignal.timeout(timeout),
  })
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status} for ${url}`)
    error.status = response.status
    throw error
  }
  return response.text()
}
