import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LiftStatus, { resetLiftShare } from './LiftStatus'

const MEADOWS = { id: 'nwac:43', name: 'Mt. Hood Meadows Base' }

const READY = {
  status: 'ready',
  stations: {
    'nwac:43': {
      status: 'ready',
      areaName: 'Mt. Hood Meadows',
      sourceUrl: 'https://www.skihood.com/mountain-report',
      sourceLabel: 'Mt. Hood Meadows mountain report',
      updatedAt: '2026-12-30T17:49:00.000Z',
      fetchedAt: '2026-12-30T18:00:00.000Z',
      lifts: [
        { kind: 'lift', name: 'Heather', status: 'Open', detail: 'Scheduled 9AM-3PM', area: '' },
        { kind: 'lift', name: 'Vista Express', status: 'Forecast', detail: 'Unlikely, less than 50%', area: '' },
      ],
      gates: [{ kind: 'gate', name: 'Timberline Trail Gate', status: 'Closed', detail: '', area: 'Heather Canyon Gates' }],
    },
  },
}

beforeEach(() => {
  resetLiftShare()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  resetLiftShare()
})

describe('lift and gate status', () => {
  it('stays off stations that are not mapped to a ski area', () => {
    const { container } = render(<LiftStatus station={{ id: 'nwac:42', name: 'Blue' }} />)
    expect(container.querySelector('[data-testid="lift-status"]')).toBeNull()
  })

  it('loads Meadows lifts and gates when the section is expanded', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => READY,
      })),
    )
    render(<LiftStatus station={MEADOWS} />)
    expect(screen.getByRole('button', { name: 'Collapse lifts and gates' }).getAttribute('aria-expanded')).toBe('true')
    await waitFor(() => expect(screen.getByText('Heather')).toBeTruthy())
    expect(screen.getByText('Forecast')).toBeTruthy()
    expect(screen.getByText('Timberline Trail Gate')).toBeTruthy()
    expect(screen.getByText('Closed')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Mt. Hood Meadows mountain report' }).getAttribute('href')).toBe(
      'https://www.skihood.com/mountain-report',
    )
    expect(screen.getByText(/Updated /)).toBeTruthy()
  })

  it('does not fetch while collapsed and shows unavailable without inventing a status', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ status: 'ready', stations: { 'nwac:43': { status: 'unavailable', lifts: [], gates: [] } } }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const { rerender } = render(<LiftStatus station={MEADOWS} collapsed onToggleCollapsed={() => {}} />)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Expand lifts and gates' })).toBeTruthy()
    rerender(<LiftStatus station={MEADOWS} collapsed={false} onToggleCollapsed={() => {}} />)
    await waitFor(() => expect(screen.getByTestId('lift-unavailable').textContent).toMatch(/unavailable/))
    expect(screen.queryByText('Open')).toBeNull()
  })

  it('keeps last-good rows and the last update time when a later fetch is stale', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          status: 'ready',
          stations: {
            'nwac:43': {
              ...READY.stations['nwac:43'],
              status: 'stale',
              stale: true,
              error: 'Lift and gate status is unavailable',
            },
          },
        }),
      })),
    )
    render(<LiftStatus station={MEADOWS} />)
    await waitFor(() => expect(screen.getByText('Heather')).toBeTruthy())
    expect(screen.getByTestId('lift-unavailable').textContent).toMatch(/Last good update/)
  })
})
