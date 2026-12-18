import { FORECAST_MODELS } from './models'

export default function ModelBar({ model, models, onModel, status }) {
  return (
    <div className="model-bar">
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
      <span className="model-status">{status}</span>
    </div>
  )
}
