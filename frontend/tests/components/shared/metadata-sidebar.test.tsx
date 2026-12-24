/** The Details status label: fixed labels for known statuses, else the name capitalized. */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as sidebar from '@/components/shared/metadata-sidebar'
import { MetadataSidebar } from '@/components/shared/metadata-sidebar'

function renderSidebar(status: string, testId = 'metadata-sidebar') {
  return render(
    <MetadataSidebar
      testId={testId}
      description="Nightly regression"
      status={status}
      tags={['release']}
      createdAt="2026-03-01T00:00:00Z"
      updatedAt="2026-03-02T00:00:00Z"
      variables={{}}
      onEditDetails={vi.fn()}
      onEditVariables={vi.fn()}
    />,
  )
}

describe('MetadataSidebar', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the fixed label of a known status', () => {
    renderSidebar('never_run')

    expect(screen.getByText('Never Run')).toBeInTheDocument()
  })

  it('shows an unknown status by its own name with a capital first letter', () => {
    renderSidebar('running')

    expect(screen.getByText('Running')).toBeInTheDocument()
    expect(screen.queryByText('running')).not.toBeInTheDocument()
  })
})

describe('MetadataSidebar - sections kept for the browser session (REQ-5.2.1.50)', () => {
  const section = (name: string) => screen.getByRole('button', { name })

  it.each([
    ['Details', 'Variables'],
    ['Variables', 'Details'],
  ])('%s comes back closed on its own kind of page, for itself only', async (title, other) => {
    const user = userEvent.setup()
    renderSidebar('passed', 'suite-metadata-sidebar')
    expect(section(title)).toHaveAttribute('aria-expanded', 'true')
    await user.click(section(title))
    expect(section(title)).toHaveAttribute('aria-expanded', 'false')
    cleanup()

    renderSidebar('failed', 'suite-metadata-sidebar')
    expect(section(title)).toHaveAttribute('aria-expanded', 'false')
    expect(section(other)).toHaveAttribute('aria-expanded', 'true')
    cleanup()

    renderSidebar('passed', 'regression-metadata-sidebar')
    expect(section(title)).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('CollapsibleSection - shared by the detail pages and the Execution page', () => {
  it('has no edit button when nothing can be edited, and keeps its open state under its key', () => {
    expect(sidebar).toHaveProperty('CollapsibleSection')
    const { CollapsibleSection } = sidebar
    const section = (
      <CollapsibleSection layoutKey="executions.detail.Execution Info.open" title="Execution Info">
        <p>Totals</p>
      </CollapsibleSection>
    )
    const { unmount } = render(section)
    const buttons = screen.getAllByRole('button')
    expect(buttons).toHaveLength(1)
    fireEvent.click(buttons[0])
    expect(screen.queryByText('Totals')).not.toBeInTheDocument()
    unmount()
    render(section)
    expect(screen.queryByText('Totals')).not.toBeInTheDocument()
  })
})
