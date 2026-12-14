// The palette's open state kept for the browser session (REQ-5.2.1.50, SHELL-9).

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LivePalette } from '@/features/workbench/live/palette'
import { HistoryPalette } from '@/features/workbench/history/palette'
import { useLayoutSessionStore } from '@/stores/layout-session-store'

vi.mock('@/features/functions/library/functions-library-modal', () => ({
  FunctionsLibraryModal: () => null,
}))

const palette = () => screen.getByTestId('block-palette')

async function openPalette(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId('palette-expand-button'))
}

describe('LivePalette - open state kept', () => {
  it('a new tab starts with the closed strip', () => {
    render(<LivePalette />)

    expect(palette()).toHaveAttribute('data-state', 'collapsed')
  })

  it('is open again after leaving the Workbench and returning, and closed once closed', async () => {
    const user = userEvent.setup()
    const first = render(<LivePalette />)
    expect(palette()).toHaveAttribute('data-state', 'collapsed')
    await openPalette(user)
    expect(palette()).toHaveAttribute('data-state', 'expanded')
    first.unmount()

    const second = render(<LivePalette />)
    expect(palette()).toHaveAttribute('data-state', 'expanded')

    await user.click(screen.getByRole('button', { name: 'Collapse palette' }))
    second.unmount()
    render(<LivePalette />)
    expect(palette()).toHaveAttribute('data-state', 'collapsed')
  })
})

describe('HistoryPalette - leaves the choice alone', () => {
  it('shows the closed strip while the choice is open, and the Workbench gets its open palette back', async () => {
    const user = userEvent.setup()
    const live = render(<LivePalette />)
    await openPalette(user)
    expect(palette()).toHaveAttribute('data-state', 'expanded')
    live.unmount()
    const kept = JSON.stringify(useLayoutSessionStore.getState().values)

    const history = render(<HistoryPalette />)
    expect(palette()).toHaveAttribute('data-state', 'collapsed')
    history.unmount()

    expect(JSON.stringify(useLayoutSessionStore.getState().values)).toBe(kept)
    render(<LivePalette />)
    expect(palette()).toHaveAttribute('data-state', 'expanded')
  })
})
