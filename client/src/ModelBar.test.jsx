import { createElement } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import ModelBar from './ModelBar'
import { describeForecast } from './models'

describe('forecast model switch', () => {
  afterEach(() => cleanup())

  it('switches models and describes a stale run without dropping the other statuses', () => {
    const models = [
      { id: 'gfs_pgrb2_0p25', status: 'stale', stale: true, error: 'HTTP 503 from the forecast source', runTime: 10 },
      { id: 'ecmwf_ifs025', status: 'ready', runTime: 20 },
      { id: 'ecmwf_aifs025_single', status: 'loading', runTime: null },
    ]
    let chosen = 'gfs_pgrb2_0p25'
    const view = () =>
      createElement(ModelBar, {
        model: chosen,
        models,
        range: '7d',
        onRange: () => {},
        status: describeForecast({
          model: 'gfs_pgrb2_0p25',
          modelLabel: 'GFS 0.25°',
          runTime: Date.parse('2026-12-10T18:00:00Z'),
          status: 'stale',
          stale: true,
        }),
        onModel: (id) => {
          chosen = id
        },
      })
    render(view())
    expect(screen.getByTestId('model-switch')).toBeTruthy()
    expect(screen.getByTestId('range-switch')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'GFS 0.25° stale' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'ECMWF AIFS 0.25° loading' })).toBeTruthy()
    expect(screen.getByText(/GFS 0\.25°/).textContent).toMatch(/stale/)
    fireEvent.click(screen.getByRole('button', { name: 'ECMWF IFS 0.25°' }))
    expect(chosen).toBe('ecmwf_ifs025')
    expect(describeForecast({ model: 'ecmwf_ifs025', modelLabel: 'ECMWF IFS 0.25°', status: 'loading' })).toBe(
      'ECMWF IFS 0.25° loading…',
    )
    expect(describeForecast({ modelLabel: 'ECMWF AIFS 0.25°', status: 'error' })).toBe('ECMWF AIFS 0.25° unavailable')
    expect(
      describeForecast({
        modelLabel: 'ECMWF IFS 0.25°',
        runTime: Date.parse('2026-12-13T12:00:00Z'),
        status: 'ready',
        sourceLabel: 'ECMWF Open Data',
      }),
    ).toMatch(/ECMWF IFS 0\.25° · .+ · ECMWF Open Data$/)
    expect(screen.getByRole('button', { name: 'Google AI (AIGFS)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Google AI (AIGFS)' }))
    expect(chosen).toBe('graphcast025')
    expect(
      describeForecast({
        model: 'graphcast025',
        modelLabel: 'Google AI (AIGFS)',
        runTime: Date.parse('2026-12-14T06:00:00Z'),
        status: 'ready',
        sourceLabel: 'NOAA NOMADS',
        fieldNote: 'no gusts or freezing level',
      }),
    ).toMatch(/Google AI \(AIGFS\) · .+ · NOAA NOMADS · no gusts or freezing level$/)
  })

  it('shows 24h, 3d, 7d, 10d, and 14d beside the model pills and switches the range', () => {
    let range = '7d'
    const view = () =>
      createElement(ModelBar, {
        model: 'gfs_pgrb2_0p25',
        models: [],
        status: 'GFS 0.25°',
        onModel: () => {},
        range,
        onRange: (next) => {
          range = next
        },
      })
    const { rerender } = render(view())
    const group = screen.getByTestId('range-switch')
    expect(group.getAttribute('aria-label')).toBe('Time range')
    expect([...group.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['24h', '3d', '7d', '10d', '14d'])
    expect(screen.getByTestId('model-switch').contains(screen.getByRole('button', { name: '24h' }))).toBe(false)
    expect(screen.getByRole('button', { name: '7d' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '24h' }))
    expect(range).toBe('24h')
    rerender(view())
    expect(screen.getByRole('button', { name: '24h' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: '7d' }).getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: '3d' }))
    expect(range).toBe('3d')
    rerender(view())
    fireEvent.click(screen.getByRole('button', { name: '10d' }))
    expect(range).toBe('10d')
    rerender(view())
    fireEvent.click(screen.getByRole('button', { name: '14d' }))
    expect(range).toBe('14d')
  })
})
