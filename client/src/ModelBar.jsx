import { RANGES } from './format'
import { FORECAST_MODELS } from './models'

const BAR_RANGES = RANGES.filter((item) => item.id !== '14d')

export default function ModelBar({ model, models, onModel, status, range, onRange }) {
  return (
    <div className="model-bar">
      <div className="model-controls">
        <div className="segmented" role="group" aria-label="Forecast model" data-testid="model-switch">
          {FORECAST_MODELS.map((item) => {
            const info = (models || []).find((row) => row.id === item.id)
            const hint =
              info?.status === 'error'
                ? ' unavailable'
                : info?.stale
                  ? ' stale'
                  : info?.status === 'loading' || info?.status === 'empty'
                    ? ' loading'
                    : ''
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={model === item.id}
                aria-label={`${item.label}${hint}`}
                title={info?.error || item.label}
                onClick={() => onModel(item.id)}
              >
                {item.short}
              </button>
            )
          })}
        </div>
        <div className="segmented range-switch" role="group" aria-label="Time range" data-testid="range-switch">
          {BAR_RANGES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={range === item.id}
              onClick={() => onRange?.(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <span className="model-status">{status}</span>
    </div>
  )
}
