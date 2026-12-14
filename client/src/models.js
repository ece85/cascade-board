import { fmtWhen } from './format'

export const FORECAST_MODELS = [
  { id: 'gfs_pgrb2_0p25', short: 'GFS', label: 'GFS 0.25°' },
  { id: 'ecmwf_ifs025', short: 'Euro', label: 'ECMWF IFS 0.25°' },
  { id: 'ecmwf_aifs025_single', short: 'AI', label: 'ECMWF AIFS 0.25°' },
  { id: 'graphcast025', short: 'Google', label: 'Google AI (AIGFS)' },
]

const MODEL_ALIAS = { ecmwf_aifs025: 'ecmwf_aifs025_single', aigfs025: 'graphcast025' }
const MODEL_IDS = new Set(FORECAST_MODELS.map((model) => model.id))

export function normalizeModel(id) {
  const key = MODEL_ALIAS[id] || id
  return MODEL_IDS.has(key) ? key : FORECAST_MODELS[0].id
}

export function modelById(id) {
  const key = normalizeModel(id)
  return FORECAST_MODELS.find((model) => model.id === key) || FORECAST_MODELS[0]
}

export function describeForecast(forecast) {
  const name = forecast?.modelLabel || modelById(forecast?.model).label
  if (!forecast?.runTime) {
    if (forecast?.status === 'error') return `${name} unavailable`
    return `${name} loading…`
  }
  const when = fmtWhen(forecast.runTime)
  const parts = [name, when]
  if (forecast.sourceLabel) parts.push(forecast.sourceLabel)
  if (forecast.fieldNote) parts.push(forecast.fieldNote)
  if (forecast.stale || forecast.status === 'stale') parts.push('stale')
  return parts.join(' · ')
}
