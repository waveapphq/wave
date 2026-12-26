/** The error card at the top of the app (REQ-5.2.1.22). */

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import { caughtErrorReport } from '../utils/caught-error-log'
import { clipboardMock } from '../setup'

const MESSAGE = 'This section encountered an error.'
const REASON = 'Cannot read properties of undefined (reading "nodes")'

// React reports every error a boundary catches; each test that throws asserts the reports.
let consoleError: MockInstance<typeof console.error>
let failing = true

function Page() {
  if (failing) throw new Error(REASON)
  return <div>The page</div>
}

/** The app draws the boundary around its router, so no router stands around it here either. */
function renderFailingApp() {
  return render(
    <ErrorBoundary>
      <Page />
    </ErrorBoundary>,
  )
}

beforeEach(() => {
  failing = true
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  consoleError.mockRestore()
  vi.unstubAllGlobals()
})

describe('ErrorBoundary', () => {
  it('draws the card with its one message and its two buttons, with no router around it', () => {
    renderFailingApp()
    expect(consoleError).toHaveBeenCalledWith(...caughtErrorReport(REASON, 'ErrorBoundary', 'Page'))

    const card = screen.getByRole('alert')
    expect(card).toHaveTextContent(MESSAGE)
    expect(screen.getByText(MESSAGE)).toBeInTheDocument()
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Details',
      'Try Again',
      'Reload Page',
    ])
    expect(screen.queryByText('Go to Dashboard')).not.toBeInTheDocument()
    expect(screen.queryByText(REASON)).not.toBeInTheDocument()
  })

  it('says the same each time the error comes back', async () => {
    const user = userEvent.setup()
    renderFailingApp()
    for (let press = 0; press < 3; press += 1) {
      expect(screen.getByText(MESSAGE)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Try Again' }))
    }

    expect(await screen.findByText(MESSAGE)).toBeInTheDocument()
    expect(screen.queryByText(/contact support/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload Page' })).toBeInTheDocument()
  })

  it('Try Again draws the app again', async () => {
    const user = userEvent.setup()
    renderFailingApp()
    expect(screen.getByText(MESSAGE)).toBeInTheDocument()
    failing = false

    await user.click(screen.getByRole('button', { name: 'Try Again' }))

    expect(await screen.findByText('The page')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('Reload Page reloads the page', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { ...globalThis.location, reload })
    const user = userEvent.setup()
    renderFailingApp()

    await user.click(screen.getByRole('button', { name: 'Reload Page' }))

    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('Details opens to the text of the error with the copy control of the blocked card', async () => {
    const user = userEvent.setup()
    renderFailingApp()
    const details = screen.getByRole('button', { name: 'Details' })
    expect(details).toHaveAttribute('aria-expanded', 'false')

    await user.click(details)

    expect(details).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent(REASON)
    Object.defineProperty(navigator, 'clipboard', { value: clipboardMock, configurable: true, writable: true })
    await user.click(screen.getByRole('button', { name: 'Copy failure details' }))
    await waitFor(() => expect(clipboardMock.writeText).toHaveBeenCalled())
    expect(clipboardMock.writeText.mock.lastCall![0]).toContain(REASON)
  })
})
