import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cache')

export function cacheDir() {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function readJson(name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(cacheDir(), name), 'utf8'))
  } catch {
    return null
  }
}

export function writeJson(name, value) {
  const file = path.join(cacheDir(), name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value))
  fs.renameSync(tmp, file)
}

export function seriesFile(id) {
  return path.join('series', id.replace(/[^a-zA-Z0-9._-]+/g, '_') + '.json')
}

export function listSeries() {
  const folder = path.join(cacheDir(), 'series')
  try {
    return fs.readdirSync(folder).filter((name) => name.endsWith('.json')).map((name) => path.join('series', name))
  } catch {
    return []
  }
}
