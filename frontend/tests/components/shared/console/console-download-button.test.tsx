/** REQ-3.4.2.7: Download logs, at once or by its menu when something is filtered. */

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConsoleDownloadButton } from '@/components/shared/console/console-download-button'

function show(props: Partial<Parameters<typeof ConsoleDownloadButton>[0]> = {}) {
  const calls = { onDownloadAll: vi.fn(), onDownloadVisible: vi.fn() }
  render(<ConsoleDownloadButton filtered={false} counts={{ all: 4207, visible: 38 }} {...calls} {...props} />)
  return calls
}
const button = () => screen.getByRole('button', { name: 'Download logs' })

describe('ConsoleDownloadButton', () => {
  it('downloads every line at once when nothing is filtered', async () => {
    const { onDownloadAll } = show()
    await userEvent.click(button())
    expect(onDownloadAll).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('offers all and visible lines with their counts when something is filtered', async () => {
    const { onDownloadAll, onDownloadVisible } = show({ filtered: true })
    await userEvent.click(button())
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Download All4,207 lines',
      'Download Visible38 lines',
    ])
    await userEvent.click(screen.getByRole('menuitem', { name: /Download Visible/ }))
    expect(onDownloadVisible).toHaveBeenCalledTimes(1)
    expect(onDownloadAll).not.toHaveBeenCalled()
  })

  it('counts one line as one line', async () => {
    show({ filtered: true, counts: { all: 12, visible: 1 } })
    await userEvent.click(button())
    expect(screen.getByRole('menuitem', { name: /Download Visible/ })).toHaveTextContent('1 line')
    expect(screen.queryByText('1 lines')).not.toBeInTheDocument()
  })

  it('is off for an empty console', () => {
    show({ disabled: true })
    expect(button()).toBeDisabled()
  })
})
